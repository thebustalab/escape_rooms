// Editing this? Find your function in the router in shared/AGENTS.md, then read the _agent_reference/ doc it names.
/*
 * pano-player.js — the shared pseudo-360 room player, scenario-agnostic.
 *
 * A scenario shell (play.html) is tiny: link the Pannellum CSS + pano-player.css,
 * load the Pannellum script, then `<script type="module" src=".../shared/pano-player.js">`.
 * This module fetches the scenario's own `scenario.json` (relative to play.html) and
 * injects its own DOM to drive it. (Renamed 2026-07-16 from the old window.CHAPTER
 * global to a fetched scenario.json — the single source of truth also read by the
 * authoring harness; the object is the *scenario*, formerly "chapter".)
 *
 * A scenario is a set of pseudo-360 rooms. Each room has a `panorama` (+ optional
 * `panoramaOpen`), a `wrap` {haov,vaov,hfov,vOffset,pitch}, and `hotspots` with
 * boxes [x0,y0,x1,y1] (fractions of the flat scene) + per-type content:
 *   puzzle → { starterCode, question:{prompt,options,correct,maxAttempts,feedback} }  (multiple choice)
 *          OR { starterCode, check:{prompt,requires,expr,hint,maxAttempts,feedback} }  (Phase 4: graded on
 *             the LIVE R session — expr is a single R logical run against the student's globalenv)
 *   clue   → { body }
 *   plaque → { title, body, image?, credit? } — a WONDER PLAQUE (2026-10-19): information about the real
 *            place/creature/structure a scenery room depicts. NOT puzzle material: never a gate, never
 *            logged to the field notebook, never counted toward solve state, never a door's `requires`.
 *            Distinct marker + brass plaque modal so students learn it is not a clue (openPlaque).
 *   instrument → { kind, ...per-kind fields } — a READ-BY-EYE INSTRUMENT (2026-10-20) opened in a wide modal:
 *            a painted still with code-drawn, physics-driven parts. Like a plaque it never gates, never
 *            solves, never logs to the notebook; the player reads it and carries the number away.
 *            kind "drawdown" (shared/drawdown.js) → { geometry:"<json path>", art:{board, peg?, spring?,
 *            rod?, leverThrown?} } (paths relative to play.html). Unknown kinds open an apology card.
 *            kind "tide" (shared/tide_machine.js, dunes) → { geometry, config:"<machine.json>", art:{board},
 *            pulleys:{<itemKey>: <pulleyId>} } — only the pulleys the player CARRIES reach its shelf.
 *   door   → (box) + optional { direction:"forward"|"back", to:"<roomKey>", requires:"<gateId>"|[ids] }.
 *            forward (default): opens on its GATE — `requires` (a puzzle/lock hotspot id, or array) if
 *            set, else the room's PRIMARY gate — swaps to panoramaOpen, shows the target's entry,
 *            advances. back: always live, no gate, NO entry; returns to `to`. A door with no
 *            direction/to uses the legacy linear fallback (goThrough → next unsolved room / finish).
 *            A door may ALSO carry `availableWhen` (+ diegetic `lockedBody`) — a cross-room condition
 *            ({solved:key}|{allSolved}|{gte}) that seals it regardless of direction until met (e.g. a
 *            mast the player is too queasy to climb until the cure has cycled). 2026-07-31.
 *            ITEM DOORS (2026-10-24): `needsItem:"<item>"` (+ consumes/useBody/wrongItemBody/onUse) keeps
 *            the door shut until the player picks that carried item on its card; gates and clues
 *            `gives` items; catalogue in SCENARIO.items. Contract: shared/inventory.js.
 *   lock   → { answer, length?, maxAttempts?, feedback? } — a NO-INSTRUCTIONS keypad gate for the
 *            escape objective: matches a fixed, derivable code; not in the codec (two-phase design).
 *   dial   → { key, states:[{value,label}], hint? } — a world-state control; sets gameState[key]
 *            among labelled states (no gate, no codec). Pairs with mapview (the multiple-mappings mechanic).
 *   mapview→ { key, images:{<state>:path}, caption?, empty? } — shows the image mapped to the CURRENT
 *            gameState[key], so a distant chart re-renders as the dial turns.
 *   Per-gate solve (2026-07-18): a room's puzzle + lock hotspots are independent GATES. The PRIMARY
 *   gate (first puzzle, else first lock) advances the room + records the codec; other gates just open
 *   their own `requires` door — so a boss room can hold a graded puzzle AND a separate escape lock.
 * A room may also carry `entry` (a string, or { title?, text?, button? }) — an optional
 * interstitial "loading" card shown as the player passes INTO that room (no x500 gate).
 * A room may also carry `sfx` — a sound effect (or an array of them) that plays while you're IN
 * that room: { src (path rel. to play.html), volume?=0.7, loop?=true, duckMusicTo?, delay?=0 }.
 * SFX start on room entry and stop on leave, are NOT muted by the music on/off toggle (a sound can
 * BE the puzzle, e.g. a dripped key code), and `duckMusicTo` (a 0–1 fraction of base music volume)
 * dips the music while they play. Authored per-room in the harness (Step 4).
 * Field notebook (case file): a persistent bottom-right chip holds a running list. Solving a room's
 * PUZZLE auto-logs its confirmed fact — the puzzle's `feedback.correct` text, reused so there's no
 * second field to author (the same short line confirms the answer in the modal AND is the notebook
 * entry). A `clue` hotspot may set `pickup` (true, or a string = the text to log) to show an
 * opt-in "Add to notebook" button; the clue's `image` (if any) is logged with the entry, so a picked-up
 * visual fragment (a mask/template) can be overlaid by eye in the notebook. The minted **submission code** is also logged here on analysis
 * completion, so it survives closing the code window. Session-only (cleared on Enter). It's the vehicle
 * for the meta-puzzle: e.g. an escape keypad whose code is the initials of each room's logged answer.
 * Nav is ‹ › arrows (yaw only). WebR boots once and mounts into the puzzle modal.
 *
 * scenario.json (the window.SCENARIO shape): { chapter, scenario, id, title, subtitle,
 *   story, enterLabel?, ambient?:"fireflies"|"snow"|"embers"|"leaves"|"dust"|"rays"|"none", cover?, coverPrompt?, done?:{title,body},
 *   packages, datasets:[{name,url}], setup,
 *   state?, rooms:[…], boss? }. Phase 4: the LINEAR graph fields are now EVALUATED — a room's
 *   `unlockedWhen` (`true` | {solved:key} | {allSolved:[keys]}) gates advancement and `onSolve`
 *   effects (`set`/`inc`) record into a `state` bag. Non-linear shapes (counter gates) are read
 *   as data but not yet evaluated (locked + a console warning). `boss` is still not played here.
 *   Phase 5: at the finish the player mints a submission code via `window.EscapeCodec` (load
 *   `shared/codec.js` in the shell before this module) using the scenario's `id` + `SECRET`.
 *   Two-objective (2026-07-17, Slice 1): a room may carry `phase:"analysis"|"escape"` (default
 *   analysis). ANALYSIS rooms are the graded set — the Canvas code mints (shown with scenario.done)
 *   the moment ALL analysis puzzles are solved (analysisComplete(), any room/order), and that window
 *   just CLOSES back to the room. ESCAPE rooms play on afterwards, are EXCLUDED from the codec (and
 *   from decoder/validate_keys.py), and end on scenario.escapeDone {title,body}. The player reaches
 *   the escape phase by walking through a door themselves (no auto hand-off — the code window is
 *   independent of room structure). See notes/two_phase_escape_design_notes.md.
 */
// NB: keep the ?v= on these local imports in LOCKSTEP with the ?v= on pano-player.js in every play.html.
// A bare `./variant_resolve.js` import is NOT refreshed by bumping the <script> tag's ?v, so a changed
// helper module (e.g. a new export) leaves browsers on a stale cached copy → "doesn't provide an export
// named X" SyntaxError → blank page (the 2026-08-05 airship regression). Bump all three together.
import { WebRConsole } from "./webr-console.js?v=185";
import { pickActiveVariants, activeDoorVariant, fullSceneState, pickCinemagraphs, pickSfxLayers, pickTransit } from "./variant_resolve.js?v=185";   // Phase 3: per-hotspot state variants; monorail switch-door nav
import * as PQ from "./puzzle_queue.js?v=185";   // dynamic puzzle queue: location-independent puzzle serving
import * as CP from "./corr_panel.js?v=185";   // lower-triangle layout of the grid gate (clouds correlation panel)
import { particleCount } from "./particles.js?v=185";
import { mountLandingBackdrop } from "./landing_backdrop.js?v=185";   // landing text over a pan of the first room's clip   // ambient-particle vocabulary + per-kind field density
import { buildLedgerCard, buildElevmapCard } from "./widgets.js?v=185";
import { condHolds, lockedMessage } from "./cond.js?v=185";
import { gridMatches } from "./grid_check.js?v=185";   // grid answer check; `partition:true` accepts any relabelling of the buckets   // ledger + elevation-map card DOM
import * as LIVE from "./live_session.js?v=185";   // live scenarios: join the in-class session, HUD, deal/answer/deliver
import * as RIDE from "./ride.js?v=185";
import { mountPcaPlate } from "./pca_plate.js?v=185";   // the PCA plate instrument (voyage beach)
import { mountFishBoard } from "./fish_board.js?v=185";   // the fish board instrument (harbour berth)
import { mountDrawdown } from "./drawdown.js?v=185";
import { mountTide } from "./tide_machine.js?v=185";   // the tide machine instrument (dunes escape)
import { mountVarianceMeter } from "./variance_meter.js?v=185";   // the variance meter instrument (anova cellars escape)
import { mountAnovaInstrument } from "./anova_instrument.js?v=185";   // the ANOVA instrument (Fisher's board, anova rooms; also the book, ch.12b)
import { mountPermanovaInstrument } from "./permanova_instrument.js?v=185";   // its PERMANOVA sibling: the board's optional second tab
import { mountGhostLines } from "./ghost_lines.js?v=185";   // the ghost-line board instrument (regression pits hub)
import { mount as mountDatasetExplorer } from "./dataset_explorer.js?v=185";   // a dataset's STRUCTURE (instrument kind + the graded rooms' chip)
import { mount as mountSigmoidBoard } from "./sigmoid_board.js?v=185";   // the S-curve board (classification day one, toy data)
import { mount as mountScoreboard } from "./scoreboard.js?v=185";   // the scoreboard (classification day two, toy data)
import { mountBank } from "./showpiece_bank.js?v=185";   // the showpiece bank (observatory's dome; card data inline on the hotspot)
   // the drawdown board instrument (diamonds escape)   // THE RIDE (subway): express lever + clip-sequence planner
import * as BELL from "./bell_pull.js?v=185";
import * as TCOUNT from "./transit_counter.js?v=185";   // the date plaque over a flat door transit (dunes time-skip)
import * as DATEB from "./date_board.js?v=185";   // date lock: lock mode:"date", two slide-levers (dunes departure board)
import * as INVY from "./inventory.js?v=185";   // carried items + the door that asks which to use (dunes)   // bell-pull (#16): dial mode:"pull" + lock mode:"state" (spa belfry)
import { entryYaw } from "./entry_facing.js?v=185";   // face the way out on entering a room (every scenario)
import * as HINTS from "./escape_hints.js?v=185";
import * as LOCKC from "./lock_console.js?v=185";   // limited-attempt lock: lockout across openings, eyepiece views, failure + retry (observatory)   // escape-phase Hint chip: time-unlocked tiers (SCENARIO.escapeHints)
import * as WARD from "./wardrobe.js?v=185";   // what the player wears + the outfit scanners on doors (lair)
import * as WUI from "./wardrobe_ui.js?v=185";   // the wardrobe's drawings: figure, scan log, scanner dial, tote icons

let SCENARIO = null;   // assigned once scenario.json loads (see the fetch at the foot of this file)

// ---- inject the player DOM ----
const root = document.createElement("div");
root.innerHTML = `
  <section id="screen1" class="screen active">
    <div class="intro">
      <img id="s1cover" alt="" />
      <div class="introtext">
      <h1 id="s1title"></h1>
      <p id="s1story"></p>
      <div class="x500">
        <button id="enter"></button>
      </div>
      </div>
    </div>
  </section>
  <section id="screen2" class="screen">
    <div id="pano"></div>
    <div id="fxLayer"></div>
    <div id="sickness"></div>
    <div id="musicChip" style="display:none;position:absolute;bottom:10px;left:14px;z-index:20;background:rgba(0,0,0,.4);padding:4px 11px;border-radius:14px;font:12px system-ui;color:rgba(255,216,140,.9);user-select:none">♪ <a id="musicCredit" target="_blank" rel="noopener" title="Open the track on YouTube" style="color:inherit;text-decoration:underline"></a>: <span id="musicState" title="Toggle music on/off" style="cursor:pointer;text-decoration:underline;font-weight:600"></span></div>
    <div id="sfxChip" style="display:none;position:absolute;bottom:10px;left:14px;z-index:20;background:rgba(0,0,0,.4);padding:4px 11px;border-radius:14px;font:12px system-ui;color:rgba(255,216,140,.9);user-select:none">♫ sound effects: <span id="sfxState" title="Toggle sound effects on/off" style="cursor:pointer;text-decoration:underline;font-weight:600"></span></div>
    <button id="notebookChip" style="display:none;position:absolute;bottom:10px;right:14px;z-index:20;background:rgba(0,0,0,.42);padding:5px 12px;border-radius:14px;border:1px solid rgba(255,216,140,.35);font:12px system-ui;color:rgba(255,216,140,.92);cursor:pointer;user-select:none" title="Everything you've confirmed or picked up so far">🗒 Field notebook <span id="notebookCount" style="opacity:.7"></span></button>
    <button id="mapChip" style="display:none;position:absolute;bottom:42px;right:14px;z-index:20;background:rgba(0,0,0,.42);padding:5px 12px;border-radius:14px;border:1px solid rgba(255,216,140,.35);font:12px system-ui;color:rgba(255,216,140,.92);cursor:pointer;user-select:none" title="The rooms you have found so far, and how they connect">🗺 Map</button>
    <button id="explorerChip" style="display:none;position:absolute;bottom:74px;right:14px;z-index:20;background:rgba(0,0,0,.42);padding:5px 12px;border-radius:14px;border:1px solid rgba(255,216,140,.35);font:12px system-ui;color:rgba(255,216,140,.92);cursor:pointer;user-select:none" title="How this scenario's dataset is laid out: one row, the columns, the groups">▦ Dataset explorer</button>
    <button id="debriefChip" style="display:none;position:absolute;bottom:10px;left:50%;transform:translateX(-50%);z-index:20;background:rgba(0,0,0,.42);padding:5px 12px;border-radius:14px;border:1px solid rgba(255,216,140,.35);font:12px system-ui;color:rgba(255,216,140,.92);cursor:pointer;user-select:none" title="A look behind the scenes — how this world was built to teach the technique">🔎 Reveal how this world worked</button>
    <button id="skipChip" style="display:none;position:absolute;bottom:10px;left:50%;transform:translateX(-50%);z-index:20;background:rgba(0,0,0,.42);padding:5px 12px;border-radius:14px;border:1px solid rgba(255,216,140,.35);font:12px system-ui;color:rgba(255,216,140,.92);cursor:pointer;user-select:none" title="Open your submission — you can come back to it as often as you like">Prepare submission / skip the ungraded escape phase →</button>
    <button id="hintChip" style="display:none;position:absolute;bottom:42px;left:50%;transform:translateX(-50%);z-index:20;background:rgba(0,0,0,.42);padding:5px 12px;border-radius:14px;border:1px solid rgba(255,216,140,.35);font:12px system-ui;color:rgba(255,216,140,.92);cursor:pointer;user-select:none" title="Stuck? Hints unlock as time passes — open one only if you want it">💡 Hint</button>
    <div id="hud"><span id="hudroom"></span></div>
    <div id="motifHud"></div>
    <div id="headingHud" style="display:none"><div class="hdgDial"><div class="hdgNeedle"></div></div><span class="hdgText"></span></div>

    <button class="arrow l" id="prev">‹</button>
    <button class="arrow r" id="next">›</button>
    <div id="toast"></div>
    <div id="modal">
      <div class="mbox">
        <button class="mclose" id="mback" aria-label="Close" title="Close">✕</button>
        <div class="mtitle" id="mtitle"></div>
        <div id="mbody"></div>
      </div>
    </div>
    <div id="done">
      <div class="card">
        <button class="mclose" id="doneClose" aria-label="Close" title="Close">✕</button>
        <h2 id="doneTitle"></h2>
        <p id="doneBody"></p>
        <div id="codeWrap" style="display:none;margin:14px 0">
          <div style="font-size:13px;opacity:.75;margin-bottom:6px">Your submission code — paste it into Canvas:</div>
          <div id="codeVal" style="font:700 22px/1.3 ui-monospace,Menlo,Consolas,monospace;letter-spacing:2px;color:#ffd88c;background:rgba(0,0,0,.35);padding:10px 14px;border-radius:8px;user-select:all"></div>
          <button class="ghost" id="copyCode" style="margin-top:8px">Copy code</button>
        </div>
        <button class="ghost" id="continueOut" style="display:none">Close</button>
        <button class="ghost" id="doneDebrief" style="display:none">Reveal how this world worked</button>
        <button id="doneToSubmit" style="display:none"></button>
        <button class="ghost" id="replay">Play again</button>
      </div>
    </div>
    <div id="submitPrep">
      <div class="subintro">
        <div class="subcard">
          <button class="mclose" id="subClose" aria-label="Close" title="Close">✕</button>
          <div class="subtabs">
            <button class="subtab on" id="subTabPrep">Prepare submission</button>
            <button class="subtab" id="subTabDebrief" style="display:none">How this world worked</button>
          </div>
          <div id="subPanePrep">
            <div id="subId" style="display:none">
              <div class="lbl">Enter your x500 to generate your figures:</div>
              <div class="idrow"><input id="subX500" placeholder="your x500 (e.g. bust0037)" autocomplete="off" /><button id="subX500Go">Confirm</button></div>
            </div>
            <div id="subBody" style="display:none">
              <div id="subWork"></div>
              <div class="subactions">
                <button id="subPdf">⬇ Download PDF (figures + code)</button>
              </div>
            </div>
          </div>
          <div id="subPaneDebrief" style="display:none">
            <h2 id="debriefTitle" style="text-align:left;margin-top:4px"></h2>
            <div id="debriefBody"></div>
          </div>
        </div>
      </div>
    </div>
    <div id="loading">
      <div class="intro loadcard">
        <h1 id="loadTitle"></h1>
        <p id="loadText"></p>
        <button id="loadBtn"></button>
      </div>
    </div>
  </section>
  <div id="console-holder">
    <div id="console-block" class="console">
      <div id="webr-status">R console</div>
      <textarea id="code-input" spellcheck="false"></textarea>
      <div class="crow"><button id="run-btn" disabled>▶ Run</button></div>
      <div id="webr-output"></div>
    </div>
  </div>`;
document.body.appendChild(root);

const $ = s => document.querySelector(s);
let viewer = null, rconsole = null, roomIdx = 0, room = null, solved = false;
// True once the analysis objective has been finished (code minted, finish shown) — makes finishAnalysis
// idempotent so the door path and the "all analysis puzzles solved" auto-trigger can't double-fire it.
let analysisFinished = false;
// True once the ESCAPE objective has been finished (escape-done card shown). Only used to decide
// whether the exit-debrief spoiler guard is still needed (opening the debrief after the escape is
// solved never needs to warn). Set in showEscapeDone(), reset on a fresh run.
let escapeFinished = false;
// Per-phase timing (2026-07-30, plain Date.now() ms — GitHub-Pages-safe, human-facing only, NOT in the
// codec/decoder). startTime is stamped when the player hits Enter; analysisFinishedTime once in
// finishAnalysis(); escapeFinishedTime once in showEscapeDone(). All reset to null on a fresh run.
// Durations surface on the submission-prep screen + the submission PDF (see computeTimings/timingLines).
let startTime = null, analysisFinishedTime = null, escapeFinishedTime = null;
// yaw the player was facing when the puzzle was opened — restored after the door swaps in,
// so solving keeps your orientation (and the "where's the door now?" hunt) instead of snapping to front.
let resumeYaw = 0;
// Graph-evaluator state (Phase 4): which rooms are completed + the world-state bag.
// The player still advances linearly, but advancement is GATED through condOK() reading each
// room's `unlockedWhen`, and `onSolve` effects are recorded — so non-linear scenarios (counter
// gates, out-of-order rooms) drop in later with no re-authoring.
let gameState = {};
let riding = null;   // THE RIDE in progress ({plan, stop()}) — while set, no hotspot answers (see startRide)
const solvedRooms = new Set();
const visitedRooms = new Set();   // physically-entered rooms (incl. puzzle-less junctions) — first-visit entry cards
// Per-GATE solve state (per-gate model, 2026-07-18): hotspot ids of solved puzzle/lock gates. Lets one
// room carry two independent gates (e.g. a graded puzzle AND a separate escape lock) — each door opens
// on its own gate (`door.requires`), and only the room's PRIMARY graded gate records the codec.
const solvedGates = new Set();
// Carried items (keys, a rope) and the item doors already opened with them — see shared/inventory.js.
// Session state like solvedGates: cleared on Enter, not persisted across a reload.
const INV = INVY.createInventory();
// What the player WEARS (shared/wardrobe.js): one item per slot, the scanner doors passed (D1: they stay open) and
// the refused scans counted against a door's budget. Session state, cleared in beginGame; inert without wearables.
const WR = WARD.createWardrobe();
// Date-lock hotspot id → the date posted on it ({day, month, year}), read by `transit.counter.toFromLock`. Kept out of
// gameState (whose keys feed `cond` readers) and, like solvedGates, not persisted: after a reload the plaque ends on
// the authored `to`.
const postedDates = new Map();
// Per-room result for the submission codec (Phase 5): key -> { answer, attempts }.
// MCQ rooms store the chosen option index; console-check rooms store answer=1 (solved).
const roomResults = new Map();
// DYNAMIC PUZZLE QUEUE state (inert unless SCENARIO.puzzleQueue is authored). Results are keyed by
// QUEUE INDEX, not room, because under a queue the puzzle served at a given room differs between
// students — see the codec note in puzzle_queue.js.
const queueSolved = new Set();         // queue indices already answered
const queueResults = new Map();        // queue index -> { answer, attempts }
const queueAssign = new Map();         // slotKey -> queue index (keeps a slot's puzzle stable)
let mintedCode = null;               // the submission code, minted at analysis finish; shown on the submit-prep screen
const submissionWork = new Map();      // work key -> { roomKey, title, code, figure(dataURL|null) } captured at solve, for the PDF.
                                       // Key = room.key, or "q:<rung>" for a puzzle-queue rung (several rungs can share a room).
function escHtml(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }
// Attempts per puzzle hotspot, persisted across modal close/reopen within a session (hotspot id ->
// count). A plain in-memory Map keeps this static / GitHub-Pages-safe (no server, no storage) and
// consistent with the rest of the game state, which also resets on a full page reload.
const attemptCounts = new Map();
// grid `lockout: {after, seconds}`: every `after` wrong tries locks the panel for `seconds` (survives reopening).
const gridLocks = new Map();   // pid -> { wrong, until }
// Scrambling secret for shared/codec.js — MUST match decoder/decode_codes.R's SECRET
// (it moved here from the archived escape-engine.js). Change it per course, in BOTH files.
const SECRET = "chem5725-noatak-2026";
// Background music (optional): scenario.music (path relative to play.html) + scenario.musicVolume
// (0–1). Loops; starts on the Enter click (a user gesture, so autoplay policy is satisfied). An
// in-room button toggles it, and the choice is remembered in localStorage.
let music = null, musicOn = true, musicBaseVol = 0.5;   // musicBaseVol remembered for sfx ducking
let sfxOn = true;   // global sound-effects on/off (per-room ambience layers + solve/door stings); its own bottom-left chip, independent of the music toggle

// screen 1 — wired once scenario.json has loaded
function init(data) {
  SCENARIO = data;
  // `window.SCENARIO` too — the header comment above has always called this "the window.SCENARIO shape"
  // and TWO opt-out switches read it, but nothing ever assigned it (found 2026-09-15 by the map's e2e).
  // `fitWrap()` and `mapEnabled()` both test `!(window.SCENARIO && SCENARIO.<flag> === false)`, which on
  // an undefined `window.SCENARIO` is `!undefined` → **always true**: `SCENARIO.fitWrap: false` has never
  // been able to turn anything off. Behaviour-neutral to fix — no scenario sets `fitWrap: false` today
  // (canyon sets it TRUE, already the default) — and it makes both documented switches real.
  window.SCENARIO = data;
  document.title = SCENARIO.title || "Escape room";
  const ambient = SCENARIO.ambient || "fireflies";   // fireflies | snow | embers | leaves | dust | rain | rays | streams | bokeh | none
  if (ambient !== "none") {
    spawnParticles($("#screen1"), ambient, particleCount(ambient, true));   // landing screen
    spawnParticles($("#loading"), ambient, particleCount(ambient, false));   // inter-room interstitial
  }
  // The landing card sits over a slow pan of the first room (its clip, else its still); the particles
  // stay on top as an overlay because the backdrop is PREPENDED behind them. Stopped on Begin.
  _stopLandingBackdrop = mountLandingBackdrop($("#screen1"), SCENARIO);
  $("#s1title").textContent = SCENARIO.title || "";
  $("#s1story").textContent = SCENARIO.story || "";
  tpEditable($("#s1title"), () => SCENARIO.title || "", v => { SCENARIO.title = v; return tpPersist("/api/scenario-patch", { fields: { title: v } }); });
  tpEditable($("#s1story"), () => SCENARIO.story || "", v => { SCENARIO.story = v; return tpPersist("/api/scenario-patch", { fields: { story: v } }); });
  const s1cover = $("#s1cover");                       // landing-screen thumbnail (scenario.cover, beside play.html)
  if (SCENARIO.cover) { s1cover.src = SCENARIO.cover; s1cover.style.display = "block"; }
  else s1cover.style.display = "none";
  $("#enter").textContent = SCENARIO.enterLabel || "Begin →";
  // Editable, but NOT by contenteditable: this is a <button>, and typing inside one that also starts the
  // game means every keystroke risks firing it. Alt-click opens a prompt instead.
  if (isTestPlay()) {
    $("#enter").title = "Test play: alt-click to edit this label";
    $("#enter").addEventListener("click", async e => {
      if (!e.altKey) return;
      e.preventDefault(); e.stopImmediatePropagation();
      const v = window.prompt("Enter-button label", SCENARIO.enterLabel || "Begin →");
      if (v == null) return;
      SCENARIO.enterLabel = v; $("#enter").textContent = v;
      await tpPersist("/api/scenario-patch", { fields: { enterLabel: v } });
    }, true);
  }
  $("#doneTitle").textContent = (SCENARIO.done && SCENARIO.done.title) || ((SCENARIO.title || "Scenario") + " — complete");
  $("#doneBody").textContent = (SCENARIO.done && SCENARIO.done.body) || "Nice work — you've finished this scenario.";
  $("#replay").onclick = () => location.reload();
  $("#copyCode").onclick = () => {
    const t = $("#codeVal").textContent;
    if (navigator.clipboard) navigator.clipboard.writeText(t).catch(() => {});
    const b = $("#copyCode"); b.textContent = "Copied ✓";
    setTimeout(() => { b.textContent = "Copy code"; }, 1500);
  };
  // submission-prep screen buttons (static — the work is filled when it opens)
  $("#subClose").onclick = () => $("#submitPrep").classList.remove("open");
  $("#subPdf").onclick = exportSubmissionPdf;
  // Two tabs in the submission card: prepare the submission, or read "how this world worked". The debrief
  // now renders INSIDE this card as a tab (fixes it opening behind the submission modal), not a separate one.
  $("#subTabPrep").onclick = () => switchSubTab("prep");
  $("#subTabDebrief").onclick = () => switchSubTab("debrief");
  // x500 is collected HERE (on the submission-prep screen), not on the landing screen — the figures are
  // personalised only at compile time.
  $("#subX500Go").onclick = confirmX500;
  $("#subX500").addEventListener("keydown", e => { if (e.key === "Enter") confirmX500(); });
  $("#notebookChip").onclick = openNotebook;
  $("#mapChip").onclick = openMap;
  $("#explorerChip").onclick = openDatasetExplorer;
  $("#skipChip").onclick = openSubmitPrep;   // the one persistent in-room route to submission (showSubmitChip)
  $("#hintChip").onclick = openHints;
  setInterval(updateHintChip, 1000);         // countdown + visibility; a no-op unless SCENARIO.escapeHints is set
  // Two-player scenarios start their players in DIFFERENT rooms, so the landing screen may
  // offer one button per role instead of a single Begin. Additive: a scenario with no
  // `enterButtons` behaves exactly as before. (embeddings/submarine, 2026-09-10.)
  const beginGame = (role, startKey) => {
    $("#screen1").classList.remove("active");
    _stopLandingBackdrop(); _stopLandingBackdrop = () => {};
    $("#screen2").classList.add("active");
    gameState = JSON.parse(JSON.stringify(SCENARIO.state || {}));
    if (role) gameState.role = role;                                  // set by which landing button was taken
    solvedRooms.clear();
    postedDates.clear();
    // visitedRooms was NOT cleared here (bug, found 2026-09-15 building the map). It only suppressed
    // repeat entry cards, so a "play again" without a page reload silently skipped them; with a map it
    // would also open pre-explored. Session state, like everything else cleared in this block.
    visitedRooms.clear();
    solvedGates.clear();
    INVY.resetInventory(INV);                                         // carried items + item doors opened
    WARD.resetWardrobe(WR);                                           // worn items, scanner doors passed, refusals
    WARD.startOutfit(WR, SCENARIO, INV, gameState);                   // startingItems: granted, the wearables worn
    attemptCounts.clear();
    queueSolved.clear(); queueResults.clear(); queueAssign.clear();   // dynamic puzzle queue
    analysisFinished = false; escapeFinished = false;                // fresh objective state
    cancelFinale();
    startTime = Date.now();                                           // per-phase timing: game starts now
    analysisFinishedTime = null; escapeFinishedTime = null;           // fresh timing state
    caseFile.length = 0; pickedClues.clear(); scratchPad = "";        // fresh field notebook + scratch pad
    if (SCENARIO.story) logToNotebook("Your assignment", SCENARIO.story);  // the opening premise stays re-readable once per-room entry cards are dropped
    updateNotebookChip();
    $("#notebookChip").style.display = "";                            // persistent chip, in-room only
    $("#mapChip").style.display = mapEnabled() ? "" : "none";         // stacked above the notebook; hidden when opted out
    _explorerState = undefined;                                       // the explorer's tab + drawn row (session state)
    $("#explorerChip").style.display = explorerEnabled() ? "" : "none";   // stacked above the map (or the notebook)
    $("#explorerChip").style.bottom = mapEnabled() ? "74px" : "42px";
    updateWardrobeHud();                                              // the worn-outfit figure above the chips (lair)
    $("#debriefChip").style.display = "none";                        // appears only once analysis completes
    $("#skipChip").style.display = "none";                           // shown once analysis is done, then permanent (showSubmitChip)
    $("#hintChip").style.display = "none";                           // escape phase only (updateHintChip)
    if (SCENARIO.heel) $("#pano").classList.add("heel");              // slow crash-heel of the horizon (opt-in)
    initMotif();                                                      // story-motif HUD (e.g. infection lesion)
    bootConsole();
    if (liveMode()) LIVE.showHud($("#screen2"));                      // live scenario: class total, clock, what you carry
    // Live: the class reaching its goal sets world state `liveWon`, so a hotspot variant `when:{eq:["liveWon",
    // true]}` can show the payoff in the room (bathhouse: the tub runs clean). Re-render only on a change.
    // Each filled SINK sets `liveFilled_<id>` (bathhouse: liveFilled_bath_1), so a bath can show its water.
    // This player's own world state from the server (bathhouse's lantern chest, 2026-11-13: `chest_open` once they
    // have opened it), so the open art shows, and survives a page refresh.
    if (liveMode()) LIVE.onState(st => {
      const won = !!(st && st.phase === "won");
      if (!!gameState.liveWon !== won) { gameState.liveWon = won; rerenderCurrentRoom(); }
      const world = (st && st.me && st.me.world) || {};
      if (Object.keys(world).some(k => gameState[k] !== world[k])) { Object.assign(gameState, world); rerenderCurrentRoom(); }
      markFilled((st && st.filled) || []);
      renderPuzzleLabels();                  // payouts arrive with the first poll (idempotent)
    });
    if (music && musicOn) music.play().catch(() => {});   // Enter is the user gesture autoplay needs
    const named = startKey ? SCENARIO.rooms.findIndex(r => r.key === startKey && isBuilt(r)) : -1;
    const first = named >= 0 ? named
                             : SCENARIO.rooms.findIndex(r => isBuilt(r) && condOK(r.unlockedWhen));
    if (first < 0) {                               // nothing built to play yet
      if (liveMode()) { toast("The island is still being built: no rooms yet."); return; }   // live has no finish/submission
      finishAnalysis(); return;
    }
    startRoom(first);
  };
  $("#enter").onclick = () => beginGame(null, null);
  const entryBtns = Array.isArray(SCENARIO.enterButtons) ? SCENARIO.enterButtons : [];
  if (entryBtns.length) {
    $("#enter").style.display = "none";
    const holder = $("#enter").parentElement;
    for (const b of entryBtns) {
      const el = document.createElement("button");
      el.textContent = b.label || "Begin \u2192";
      el.className = $("#enter").className;
      el.onclick = () => beginGame(b.role || null, b.startRoom || null);
      holder.appendChild(el);
    }
  }
  // Live scenario: the join box sits above Enter and holds it back until the player has a callsign.
  // SOLO (bathhouse): off the live server the player plays alone, with its own sound (setupMusic again).
  if (liveMode()) LIVE.mountJoin($("#enter"), SCENARIO, () => { setupMusic(); setupSfxToggle(); });
  setupMusic();
  setupSfxToggle();
}
// A LIVE scenario (scenario.live) is joined to the in-class session server (shared/live_session.js).
// Off in harness test play, which has no session to join.
const liveMode = () => !!(SCENARIO && SCENARIO.live) && !isTestPlay();

// optional looping background music as ONE bottom-left chip: "♪ <credit link>: <on/off>".
// The credit (scenario.musicCredit = { text, url }) links out; the trailing on/off word
// toggles playback (remembered per browser).
// LIVE MODE IS SILENT (2026-10-20, Lucas: "all sound comes through my console"). A student joined to a
// live session plays no audio at all: the whole class in one room would be thirty unsynced copies of the
// track. The console plays the music instead (authoring_v2/live_class/static/admin.html). This is the ONE
// switch: setupMusic leaves `music` null and setupSfxToggle pins `sfxOn` false with both chips hidden, and
// every other audio path (room layers, solve/dial stings, transit sfx) already checks one of those two;
// instruments get `sound:false`. Pinned by tests/live_silent.mjs.
const liveSilent = () => liveMode() && !LIVE.isSolo();   // a solo game (no class console) has its own sound
function setupMusic() {
  const chip = $("#musicChip"), credit = $("#musicCredit"), state = $("#musicState");
  if (!SCENARIO.music || liveSilent()) { chip.style.display = "none"; return; }
  music = new Audio(SCENARIO.music);
  music.loop = true;
  music.preload = "auto";
  // Attach to the DOM. A DETACHED `new Audio()` loop is fragile on mobile — heavy work elsewhere
  // (rebuilding the WebGL panorama on solve) can interrupt it and reset it to the start, which reads
  // as "the music restarts". A DOM-attached, controls-less element plays invisibly and stays stable.
  music.setAttribute("aria-hidden", "true"); music.style.display = "none";
  document.body.appendChild(music);
  musicBaseVol = (SCENARIO.musicVolume != null) ? SCENARIO.musicVolume : 0.1;   // default 10% — keep sfx audible over the music
  music.volume = musicBaseVol;
  musicOn = localStorage.getItem("panoMusic") !== "off";   // default on; remembers "off"
  const mc = SCENARIO.musicCredit;
  credit.textContent = (mc && mc.text) || "music";
  if (mc && mc.url) { credit.href = mc.url; }
  else { credit.removeAttribute("href"); credit.style.textDecoration = "none"; }  // plain text, no link
  chip.style.display = "";
  updateMusicBtn();
  state.onclick = () => {
    musicOn = !musicOn;
    localStorage.setItem("panoMusic", musicOn ? "on" : "off");
    if (musicOn) music.play().catch(() => {}); else music.pause();
    updateMusicBtn();
  };
  // Resilience: resume playback interrupted by something OTHER than the user toggle or a hidden tab —
  // e.g. a mobile browser pausing background audio when a full-screen modal overlay appears. The toggle
  // sets `musicOn = false` BEFORE calling pause(), so an intentional "off" is never fought; and we
  // resume from the current position (not the start), so this can't itself cause a restart.
  music.addEventListener("pause", () => {
    if (musicOn && !document.hidden)
      setTimeout(() => { if (musicOn && music.paused && !document.hidden) music.play().catch(() => {}); }, 60);
  });
}
function updateMusicBtn() {
  $("#musicState").textContent = musicOn ? "on" : "off";
}

// optional global sound-effects on/off as a SECOND bottom-left chip, sibling to the music chip:
// "♫ sound effects: <on/off>". SFX (per-room ambience layers + solve/door stings) are otherwise
// independent of the music toggle; this lets a player silence them without silencing the music.
// Shown ONLY if the scenario actually has sfx somewhere; stacked above the music chip when both show;
// the choice is remembered per browser. NOTE: a few scenarios use a sound AS a puzzle clue (e.g. a
// dripped key code) — turning sfx off would silence those too; none in the current data_vis scenarios.
function setupSfxToggle() {
  const chip = $("#sfxChip"), state = $("#sfxState");
  if (liveSilent()) { sfxOn = false; chip.style.display = "none"; return; }   // live: no sfx, no chip (see setupMusic)
  const rooms = SCENARIO.rooms || [];
  const anySfx = rooms.some(r => sfxListFor(r).length) ||
    rooms.some(r => r.solveSfx || (r.hotspots || []).some(h => h.solveSfx)) ||
    !!SCENARIO.solveSfx || !!SCENARIO.scanSfx;
  if (!anySfx) { chip.style.display = "none"; return; }
  // default on; remembers "off" — EXCEPT in test play, which always starts on: a remembered "off" there
  // silently emptied the mixer ("No sound effects in this room") with the music still playing, so a
  // room full of authored sfx looked unsounded (diamonds, 2026-11-06). Regression: e2e/sfx_testplay_on.spec.js
  sfxOn = isTestPlay() || localStorage.getItem("panoSfx") !== "off";
  chip.style.bottom = SCENARIO.music ? "42px" : "10px";   // stack above the music chip when both show
  chip.style.display = "";
  updateSfxBtn();
  state.onclick = () => {
    sfxOn = !sfxOn;
    localStorage.setItem("panoSfx", sfxOn ? "on" : "off");
    if (sfxOn) { if (room) startRoomSfx(room); }   // turn back on → restart the current room's layers
    else stopRoomSfx();                            // turn off → silence layers now (also un-ducks music)
    updateSfxBtn();
  };
}
function updateSfxBtn() {
  $("#sfxState").textContent = sfxOn ? "on" : "off";
}

// ---- per-room sound effects (optional) ----
// A room may carry `sfx`: one object, or an array of them (layers that play together). Each entry:
//   { src (path rel. to play.html), volume?=0.7, duckMusicTo?, delay?=0 (SECONDS before first start),
//     mode?: "loop" (default) | "interval",
//     gapMin?, gapMax?  (interval mode: the sound plays ONCE, then repeats after a gap of a random
//                        number of seconds in [gapMin,gapMax] — fixed if only gapMin; for occasional
//                        one-shots like a distant beep or a clunk),
//     crossfade?        (loop mode: seconds of overlap at the loop seam — default 4, clamped to ≤ clip/3) }
// LOOP MODE CROSSFADES ITS OWN SEAM (2026-07-21): a native `<audio loop>` clicks/dips on any clip that
// isn't sample-perfect, so a looping sfx instead ping-pongs two elements and EQUAL-POWER (cos/sin)
// crossfades the tail of one into the head of the next — constant summed power, so there's no dip at the
// loop point. `crossfade` sets the overlap seconds (clamped to ≤ clip/3); clips too short to overlap fall
// back to a native loop. (The old explicit "crossfade" mode is folded into loop; a legacy mode:"crossfade"
// still works — it's treated as loop.) They START on ENTER (a genuine room change via startRoom — NOT the
// in-room re-render that swaps in the open-door image) and STOP on leave. SFX are deliberately NOT gated
// by the music on/off toggle: a sound can BE the puzzle (e.g. a dripped key code). `duckMusicTo` (0–1)
// dips the music while the room's sfx play; the deepest duck across active sfx wins, restored on leave.
let sfxHandles = [];       // each: { stop(), setVolume(v) } — every started sound/timer for the active room
let sfxMixer = [];         // [{label,mode,vol,cfg,handle}] — active layers, exposed for the test-play mixer
function notifySfxChange() { try { if (window.__onSfxChange) window.__onSfxChange(); } catch (e) {} }

// A ONE-SHOT sfx — a solve / door-open sting. Plays once, not looped, not tracked as a room layer and not
// shown in the mixer. Authored per-puzzle as `hotspot.solveSfx` (a path string rel. to play.html, or
// { src, volume? }), with a room-level (`room.solveSfx`) then scenario-level (`SCENARIO.solveSfx`)
// fallback. NOT gated by the music on/off toggle. Fires when a gate is solved — a graded puzzle OR a lock
// releasing (i.e. the door opening).
function playOneShot(src, volume) {
  if (!src || !sfxOn) return;
  try { const a = new Audio(src); a.volume = (volume != null) ? volume : 0.9; a.play().catch(() => {}); }
  catch (e) {}
}

function sfxListFor(r) {
  const s = r && r.sfx;
  if (!s) return [];
  return (Array.isArray(s) ? s : [s]).filter(x => x && x.src);
}
function sfxLabel(cfg, i) {
  const base = (cfg.src || "").split("/").pop().replace(/\.[a-z0-9]+$/i, "");
  return (base || ("layer " + (i + 1))).replace(/[_-]+/g, " ");
}
// mode "interval": play once, then replay after a (random) gap — occasional one-shots
function _sfxInterval(src, vol, cfg) {
  const lo = (cfg.gapMin != null) ? cfg.gapMin : 8;
  const hi = (cfg.gapMax != null) ? Math.max(lo, cfg.gapMax) : Math.max(lo, 20);
  let a = null, timer = null, stopped = false, curVol = vol;
  const playOnce = () => {
    if (stopped) return;
    a = new Audio(src); a.loop = false; a.volume = curVol;
    a.addEventListener("ended", () => {
      if (!stopped) timer = setTimeout(playOnce, (lo + Math.random() * (hi - lo)) * 1000);
    });
    a.play().catch(() => {});
  };
  playOnce();
  return {
    stop() { stopped = true; if (timer) clearTimeout(timer); if (a) { try { a.pause(); } catch (e) {} } },
    setVolume(v) { curVol = v; if (a) try { a.volume = v; } catch (e) {} }
  };
}
// looping sfx with an equal-power crossfade at the seam (no dip). Two elements ping-pong: as `cur`
// nears its end, `nxt` starts and the tail fades into the head over `xf` seconds on a cos/sin curve.
function _sfxCrossfade(src, vol, cfg) {
  const want = Math.max(0.15, (cfg.crossfade != null) ? cfg.crossfade : 4);
  const a = new Audio(src), b = new Audio(src);
  a.preload = b.preload = "auto"; a.loop = b.loop = false;
  let cur = a, nxt = b, curVol = vol, stopped = false, watch = null, ramp = null, native = false;
  a.volume = curVol; b.volume = 0;
  const clearRamp = () => { if (ramp) { clearInterval(ramp); ramp = null; } };
  const cross = () => {
    clearRamp();
    const d = cur.duration, xf = (d && isFinite(d)) ? Math.min(want, d / 3) : want;
    try { nxt.currentTime = 0; } catch (e) {}
    nxt.volume = 0; nxt.play().catch(() => {});
    const steps = 24, dt = Math.max(15, (xf * 1000) / steps); let i = 0;
    ramp = setInterval(() => {
      i++; const f = Math.min(1, i / steps), g = f * Math.PI / 2;   // equal-power: cos²+sin²=1 → no dip
      try { cur.volume = curVol * Math.cos(g); nxt.volume = curVol * Math.sin(g); } catch (e) {}
      if (i >= steps) { clearRamp(); try { cur.pause(); cur.currentTime = 0; } catch (e) {} const t = cur; cur = nxt; nxt = t; }
    }, dt);
  };
  cur.play().catch(() => {});
  watch = setInterval(() => {
    if (stopped || ramp || native) return;
    try {
      const d = cur.duration;
      if (!d || !isFinite(d)) return;
      if (d < 1.2) { native = true; cur.loop = true; return; }              // too short to overlap → native loop
      if ((d - cur.currentTime) <= Math.min(want, d / 3)) cross();
    } catch (e) {}
  }, 100);
  return {
    stop() { stopped = true; if (watch) clearInterval(watch); clearRamp(); [a, b].forEach(x => { try { x.pause(); x.currentTime = 0; } catch (e) {} }); },
    setVolume(v) { curVol = v; try { if (!ramp) cur.volume = v; } catch (e) {} }   // ramp reads curVol live
  };
}
// STATE-AWARE LAYERS (2026-09-16). A layer may carry `states: [...]` ("base", "night", …) and then plays only
// while that backdrop is showing (variant_resolve.js → pickSfxLayers; absent = every state). Each started
// layer is tracked with its cfg, so when the backdrop changes INSIDE a room (beacons goes to night the
// moment whistlegate is solved, while you're standing in it) syncRoomSfx stops only the layers that no
// longer apply and starts only the new ones — a layer true of both states plays on without a cut.
let sfxLayers = [];        // [{cfg, handles:[…]}] — one per started layer of the active room
let sfxScene;              // backdrop state the active layers were chosen for (undefined = none started)
function roomSceneState(r) { try { return fullSceneState(activeVariants(r)); } catch (e) { return null; } }
// A door's transit for the backdrop showing in room `r` (default: the room the player is leaving):
// `transit.byState` carries other world states' clips (variant_resolve.js → pickTransit).
function doorTransit(h, r = room) { return pickTransit(h && h.transit, r ? roomSceneState(r) : null); }
function applySfxDuck() {
  let deepest = null;
  sfxLayers.forEach(({ cfg }) => {
    if (cfg.duckMusicTo != null) deepest = (deepest == null) ? cfg.duckMusicTo : Math.min(deepest, cfg.duckMusicTo);
  });
  if (music) music.volume = (deepest != null) ? musicBaseVol * deepest : musicBaseVol;
}
function startSfxLayer(cfg, idx) {
  const entry = { cfg, handles: [] };
  const vol = (cfg.volume != null) ? cfg.volume : 0.7;
  const mode = (cfg.mode === "interval") ? "interval" : "loop";   // legacy "crossfade" ⇒ loop (now always crossfades)
  const begin = () => {
    const handle = (mode === "interval") ? _sfxInterval(cfg.src, vol, cfg) : _sfxCrossfade(cfg.src, vol, cfg);
    entry.handles.push(handle); sfxHandles.push(handle);
    sfxMixer.push({ label: sfxLabel(cfg, idx), mode, vol, cfg, handle });
    notifySfxChange();
  };
  const delayMs = (cfg.delay || 0) * 1000;
  if (delayMs) { const t = setTimeout(begin, delayMs); const h = { stop: () => clearTimeout(t) }; entry.handles.push(h); sfxHandles.push(h); }
  else begin();
  sfxLayers.push(entry);
}
function stopSfxLayer(entry) {
  entry.handles.forEach(h => { try { h.stop(); } catch (e) {} });
  sfxHandles = sfxHandles.filter(h => !entry.handles.includes(h));
  sfxMixer = sfxMixer.filter(m => m.cfg !== entry.cfg);
  sfxLayers = sfxLayers.filter(e => e !== entry);
}
function startRoomSfx(r) {
  sfxMixer = []; sfxLayers = [];
  sfxScene = roomSceneState(r);
  const all = sfxListFor(r);
  const list = pickSfxLayers(all, sfxScene);
  if (!sfxOn || !list.length) { notifySfxChange(); return; }   // sfx toggled off → start no layers (music undisturbed)
  list.forEach(cfg => startSfxLayer(cfg, all.indexOf(cfg)));
  applySfxDuck();
}
// Called after every viewer build: if the backdrop state moved since the layers were chosen, swap only the
// layers that differ. A no-op when nothing has been started (room entry starts its own layers right after).
function syncRoomSfx() {
  if (!room || !sfxOn || sfxScene === undefined) return;
  const st = roomSceneState(room);
  if (st === sfxScene) return;
  sfxScene = st;
  const all = sfxListFor(room);
  const want = pickSfxLayers(all, st);
  sfxLayers.slice().forEach(e => { if (!want.includes(e.cfg)) stopSfxLayer(e); });
  want.forEach(cfg => { if (!sfxLayers.some(e => e.cfg === cfg)) startSfxLayer(cfg, all.indexOf(cfg)); });
  applySfxDuck();
  notifySfxChange();
}
function stopRoomSfx() {
  sfxHandles.forEach(h => { try { h.stop(); } catch (e) {} });
  sfxHandles = [];
  sfxMixer = [];
  sfxLayers = [];
  sfxScene = undefined;
  if (music) music.volume = musicBaseVol;                   // un-duck
  notifySfxChange();
}

// ---- test-play sound mixer API (used by shared/sfx-mixer.js on shared/test_play.html; harmless in
// normal play — nothing reads it there). Lets the mixer jump rooms and set live volumes. ----
window.PanoMixer = {
  rooms: () => (SCENARIO ? SCENARIO.rooms.filter(isBuilt).map(r => ({ key: r.key, title: r.title || r.key })) : []),
  current: () => (room ? room.key : null),
  gotoRoom: (key) => { const i = SCENARIO ? SCENARIO.rooms.findIndex(r => r.key === key && isBuilt(r)) : -1; if (i >= 0) startRoom(i); },
  layers: () => sfxMixer.map((m, i) => ({ i, label: m.label, mode: m.mode, vol: m.vol, src: m.cfg && m.cfg.src })),
  setLayerVolume: (i, v) => { const m = sfxMixer[i]; if (m) { m.vol = v; if (m.cfg) m.cfg.volume = v; if (m.handle && m.handle.setVolume) m.handle.setVolume(v); } },
  // The current room's solve / door-open stings, resolved per-gate (puzzle+lock hotspots) with the
  // room- then scenario-level fallback, deduped by src — so the mixer can fire each one WITHOUT solving
  // the puzzle. Empty until a room is entered.
  solveSounds: () => {
    if (!room) return [];
    const gates = (room.hotspots || []).filter(h => h.type === "puzzle" || h.type === "lock" || h.type === "grid" || h.type === "ledger");
    const out = [], seen = new Set();
    const add = (label, ss) => {
      if (!ss) return;
      const src = (typeof ss === "string") ? ss : ss.src;
      const vol = (ss && typeof ss === "object") ? ss.volume : undefined;
      if (!src || seen.has(src)) return;
      seen.add(src);
      out.push({ label, src, volume: vol });
    };
    gates.forEach(h => add(h.label || h.id || "gate", (h && h.solveSfx) || room.solveSfx || SCENARIO.solveSfx));
    // A DIAL's one-shot `sfx` is an authored sound too (the Pharos lamp dial's lever throw, the deck
    // cast-off). It lives on `sfx`, not `solveSfx`, so it used to fall outside solveSounds() entirely —
    // invisible in the test-play mixer, and therefore unbalanceable and unflaggable. List it here so it
    // gets a slider, a ▶ test button and a ⚑ flag like every other sting (2026-08-07).
    (room.hotspots || []).filter(h => h.type === "dial" && h.sfx)
      .forEach(h => add(h.label || h.id || "dial", h.sfx));
    if (!out.length) add("solve", room.solveSfx || SCENARIO.solveSfx);   // room with no gate-level sting
    return out;
  },
  // Which BUILT rooms actually reference `src`. Exists so the test-play mixer can offer an OPT-IN
  // "link across rooms" control on a sound used in more than one room (Lucas, 2026-09-28). Deliberately
  // NOT automatic: several scenarios reuse ONE recording at different distances on purpose — waterfalls
  // puts the same weir on the catwalk and at its base so one well reads as one body of water heard from
  // two heights — and forcing those to a single level throws that away.
  //
  // `kind` is "layer" (a room's `sfx` ambience list) or "solve" (a sting a gate, the room, or a dial
  // DEFINES). A room that merely inherits the scenario-level sting is excluded on purpose: it does not
  // own that value, and harness_server._apply_mix refuses to write one for exactly that reason, so
  // counting it here would promise the user a room the save would then skip.
  roomsUsing: (src, kind) => {
    if (!SCENARIO || !src) return [];
    const srcOf = ss => (typeof ss === "string" ? ss : (ss && ss.src) || null);
    const defines = (r) => {
      if (kind === "layer") {
        const s0 = r.sfx, ls = Array.isArray(s0) ? s0 : (s0 ? [s0] : []);
        return ls.some(l => srcOf(l) === src);
      }
      if (srcOf(r.solveSfx) === src) return true;
      return (r.hotspots || []).some(h => srcOf(h.solveSfx) === src ||
                                          (h.type === "dial" && srcOf(h.sfx) === src));
    };
    return SCENARIO.rooms.filter(isBuilt).filter(defines)
                         .map(r => ({ key: r.key, title: r.title || r.key }));
  },
  fireSolve: (src, volume) => playOneShot(src, volume),
  hasMusic: () => !!music,
  musicSrc: () => (SCENARIO && SCENARIO.music) || null,   // for the mixer's amplitude auto-balance
  musicVolume: () => musicBaseVol,
  setMusicVolume: (v) => { musicBaseVol = v; if (music) music.volume = v; },
  onChange: (cb) => { window.__onSfxChange = cb; }
};

// ---- field notebook / case file (session) ----
// A running "case file" the player reads from a persistent bottom-right chip. Two ways things land in
// it: (1) AUTO — solving a room's puzzle logs its CONFIRMED fact, which is just that puzzle's
// `feedback.correct` text reused (deliberately one field, not two: the same short line confirms the
// answer in the modal AND is the notebook entry); (2) PICK-UP — a `clue` hotspot flagged `pickup`
// shows an "Add to notebook" button the student may choose to click. Session-only: cleared on Enter,
// like solvedRooms/attempts. Holds fragments the meta-puzzle later combines (e.g. Alaska's helicopter
// code = the initials of each room's logged answer), so it stops us punishing weaker working memory
// rather than weaker analysis.
const caseFile = [];              // [{ source, text, image, overlay, pos }] in the order they were logged
// The SCRATCH PAD — free text the player types into the notebook themselves (2026-08-07). The case file
// is everything the game gives you; this is the only place you can write your own working — a jotted
// intermediate value, a tally of the piles you've sorted, a candidate answer to come back to. Session
// state, exactly like `caseFile`: cleared on Enter, not persisted across a reload.
let scratchPad = "";
                                  // overlay: render the board tile semi-transparent (mask-overlay puzzles);
                                  // pos: {col,row} on the collage board, set lazily + updated on drag (session)
const pickedClues = new Set();    // room|hotspotId of clues already taken (guards double-add)

// the text a solved puzzle logs = its correct-feedback (a single authored source for both uses)
function puzzleNoteText(h) {
  const q = h && h.question, c = h && h.check, p = h && h.pick;   // MCQ / console-check / pick-the-point
  return (q && q.feedback && q.feedback.correct)
    || (c && c.feedback && c.feedback.correct)
    || (p && p.feedback && p.feedback.correct) || "";
}
// The R the player had in the console when they solved a puzzle (2026-09-21) — logged under the answer
// so the notebook records HOW they got there, not just what it was. Blank when the console still holds
// only the untouched starter code (the bare data object): that is our code, not their working.
function puzzleSolveCode(h) {
  const ci = $("#code-input");
  const code = ci ? (ci.value || "").trim() : "";
  const starter = ((h && h.starterCode) || "").trim();
  return code && code !== starter ? code : "";
}
// A notebook entry may carry TEXT and/or an IMAGE (path rel. to play.html). Image-carrying entries let
// pick-up clues log a visual fragment — e.g. a mask/template a later meta-puzzle overlays by eye in the
// notebook (Alaska's three filtered-glass templates). At least one of text/image must be present.
function logToNotebook(source, text, image, overlay, code) {
  if (!text && !image) return;
  caseFile.push({ source: source || "", text: text || "", image: image || "", overlay: !!overlay, code: code || "" });
  updateNotebookChip();
}
function updateNotebookChip() {
  const cnt = $("#notebookCount"); if (cnt) cnt.textContent = caseFile.length ? "(" + caseFile.length + ")" : "";
}

// A board tile is a 120px SQUARE painted with object-fit:cover, so anything that isn't square is
// CENTRE-CROPPED on the board — temple's 900x360 figure plates showed only their middle figure
// (2026-08-27). Pickup art should be authored square; this is the other half of the fix, and it is worth
// having anyway: nine plates at 120px are arrangeable but not READABLE, and the comparison the escape
// asks for needs the detail. Click a tile (as opposed to dragging it) and it opens full size.
// `stack` (optional): every tile sharing the clicked tile's cell, bottom first, as [{image, overlay}]. A
// stack opens AS A STACK at full size — the overlay puzzles (subway's line maps laid on the survey sheet,
// Alaska's masks) are only readable enlarged, and opening just the clicked tile would show a line map with
// no grid under it (found 2026-09-19: the grid letters are ~1px in a 120px tile).
function openTileLightbox(src, caption, stack) {
  const box = document.createElement("div");
  box.className = "nblightbox";
  if (stack && stack.length > 1) {
    const st = document.createElement("div");
    st.className = "nbstack";
    stack.forEach((t, i) => {
      const img = document.createElement("img");
      img.src = t.image; img.alt = i ? "" : (caption || "");
      if (t.overlay) img.className = "overlay";
      st.appendChild(img);
    });
    box.appendChild(st);
  } else {
    const img = document.createElement("img");
    img.src = src; img.alt = caption || "";
    box.appendChild(img);
  }
  if (caption) {
    const cap = document.createElement("div"); cap.className = "nbcap"; cap.textContent = caption;
    box.appendChild(cap);
  }
  const close = () => { box.remove(); document.removeEventListener("keydown", onKey); };
  const onKey = e => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
  box.addEventListener("pointerdown", close);          // click anywhere (including the image) dismisses
  document.addEventListener("keydown", onKey);
  document.body.appendChild(box);
  return box;
}

// ---- collage board: pure grid helpers (a draggable snap-grid of collected image fragments) ----
// index -> {col,row} in raster order (left-to-right, top-to-bottom) for the auto-layout on collection.
function nbRasterCell(i, cols) { return { col: i % cols, row: Math.floor(i / cols) }; }
// snap a dragged pixel offset (relative to the board's top-left) to the nearest cell, clamped in-grid.
function nbSnap(leftPx, topPx, cell, cols, maxRow) {
  return {
    col: Math.max(0, Math.min(cols - 1, Math.round(leftPx / cell))),
    row: Math.max(0, Math.min(maxRow, Math.round(topPx / cell))),
  };
}
function nbStrip(html) { const x = document.createElement("div"); x.innerHTML = html || ""; return x.textContent || ""; }
const NB_CELL = 132;   // px per board cell (tile 120 + 12 gutter) — keep in sync with .nbtile in the CSS
let nbTopZ = 10;       // z-index high-water mark so a dragged tile lifts above its neighbours

// The field notebook renders in two sections: a COLLECTED-ITEMS BOARD (a draggable snap-grid holding
// every collected image) and a CLUES list (text-only entries — auto-logged puzzle answers, the submission
// code, textual pickups). Collected images auto-tile in raster order; the player drags them into any
// arrangement, snapping to the grid, and MAY stack several in one cell. This is the shared engine behind
// the hospital facet-collage escape (read a row of postcards as a code) and Alaska's Secret-of-the-Unicorn
// overlay (three translucent masks stacked on one cell). Board positions live on the caseFile entries, so
// an arrangement survives closing + reopening the notebook within a session. A tile CLICKED rather
// than dragged opens full size (openTileLightbox) — the board is for arranging, not for reading.
// The player's own working space, appended to the bottom of the notebook. Kept deliberately plain: a
// labelled textarea bound straight to `scratchPad`, so whatever is typed survives closing and reopening
// the notebook (and moving between rooms) within the session. No global key handlers exist in the engine,
// so typing here can't trigger a shortcut; `stopPropagation` guards against any modal-level handler a
// future change might add closing the notebook mid-sentence.
function nbScratchSection() {
  const sec = document.createElement("div");
  sec.style.cssText = "margin-top:14px";
  sec.innerHTML = `<div style="font:600 12px system-ui;opacity:.6;margin:0 0 6px">Scratch pad — your own notes</div>`;
  const ta = document.createElement("textarea");
  ta.id = "nbScratch";
  ta.placeholder = "Jot anything here — a running tally, a value to come back to, a hunch…";
  ta.value = scratchPad;
  ta.rows = 5;
  ta.style.cssText = "width:100%;box-sizing:border-box;resize:vertical;min-height:84px;" +
    "background:rgba(0,0,0,.28);color:inherit;border:1px solid rgba(255,255,255,.18);border-radius:8px;" +
    "padding:8px 10px;font:13px/1.5 system-ui;outline:none";
  ta.addEventListener("input", () => { scratchPad = ta.value; });
  ta.addEventListener("keydown", e => e.stopPropagation());
  sec.appendChild(ta);
  return sec;
}

// The CARRYING row at the top of the notebook: the items the player holds (shared/inventory.js). Read-only —
// items are used by tapping a locked door, which asks which one to try.
function nbCarryingSection() {
  if (!INV.held.length) return null;
  const tote = WARD.hasWardrobe(SCENARIO);                  // THE TOTE (lair): wearables get Wear / wearing
  const sec = document.createElement("div");
  sec.className = "nbcarry" + (tote ? " nbtote" : "");
  sec.style.cssText = "margin:0 0 14px";
  sec.innerHTML = `<div style="font:600 12px system-ui;opacity:.6;margin:0 0 6px">Carrying</div>`;
  const row = document.createElement("div");
  row.style.cssText = "display:flex;flex-wrap:wrap;gap:8px";
  INV.held.forEach(k => row.appendChild(tote && WARD.isWearable(SCENARIO.items, k) ? toteTile(k) : itemTile(INVY.itemInfo(SCENARIO, k))));
  sec.appendChild(row);
  return sec;
}
// ---- THE WARDROBE (shared/wardrobe.js + wardrobe_ui.js; first consumer classification/lair) ----
// A wearable in the tote: its icon, its name, and "Wear" (or "wearing" if it is on). Wearing one puts the item worn
// in that slot back in the tote (it stays held). Picking a wearable up never puts it on.
function toteTile(k) {
  const info = INVY.itemInfo(SCENARIO, k), on = WARD.isWorn(WR, k);
  const t = itemTile(info);
  t.classList.toggle("worn", on);
  t.insertAdjacentHTML("afterbegin", WUI.itemIconSvg(SCENARIO.items[k], 34));
  if (on) t.insertAdjacentHTML("beforeend", `<span class="wearing">wearing</span>`);
  else {
    const b = document.createElement("button"); b.type = "button"; b.className = "wearbtn"; b.textContent = "Wear";
    b.onclick = () => wearItem(k);
    t.appendChild(b);
  }
  return t;
}
function wearItem(k) {
  if (!WARD.wear(WR, SCENARIO.items, k, INV.held, gameState).ok) return;
  updateWardrobeHud();
  document.querySelectorAll("#modal .nbtote").forEach(s => { const n = nbCarryingSection(); if (n) s.replaceWith(n); });
  const fig = document.querySelector("#modal .totefig");
  if (fig) fig.innerHTML = WUI.figureSvg(WARD.outfitWords(WR, SCENARIO.items), { size: 132 });
}
// The corner figure (above the chips): what the player has on, slot by slot. Tap opens the tote. Off in live mode
// and in any scenario with nothing to wear; it lives in #screen2, so the landing card never shows it.
function updateWardrobeHud() {
  let el = document.getElementById("wardrobeHud");
  if (!SCENARIO || !WARD.hasWardrobe(SCENARIO) || liveMode()) { if (el) el.style.display = "none"; return; }
  WUI.ensureWardrobeStyles(document);
  if (!el) {
    el = document.createElement("button"); el.id = "wardrobeHud"; el.type = "button";
    el.setAttribute("aria-label", "What you are wearing"); el.onclick = openTote;
    $("#explorerChip").after(el);        // beside the chips, BEFORE #modal/#done (same z 20): cards cover it as they do the chips
  }
  el.innerHTML = WUI.figureSvg(WARD.outfitWords(WR, SCENARIO.items), { size: 64 });
  el.style.bottom = (explorerEnabled() ? (mapEnabled() ? 106 : 74) : (mapEnabled() ? 74 : 42)) + "px";
  el.style.display = "";
}
function openTote() {
  WUI.ensureWardrobeStyles(document);
  const d = document.createElement("div");
  const fig = document.createElement("div"); fig.className = "totefig";
  fig.innerHTML = WUI.figureSvg(WARD.outfitWords(WR, SCENARIO.items), { size: 132 });
  d.appendChild(fig);
  const carry = nbCarryingSection();
  if (carry) d.appendChild(carry);
  openModal("Your tote", d);
}
// THE SCANNER DOOR: a door with `scannerWeights` weighs the outfit before it lets the player through. It runs AFTER
// the door's own availableWhen/lockedBodies gate (handleDoor), and once passed the door stays open for the session
// (D1). Pass (Lucas, 2026-11-29): the door OPENS and the player stays put: its `onPass` effects apply now, so its
// open-state art shows, and the card closes after the `scanLines.passed` line; the next click walks through (onPass,
// transit) as an ordinary open door. Refuse: the world's line; at a door whose
// `scanner.scanBudget` is spent, the lockdown line and then the `scanner.lockdownTo` room, budget reset.
const scanKey = h => gateKey(room.key, h.id || h.label || "door");
function playScanSfx(kind) {
  const s = SCENARIO.scanSfx && SCENARIO.scanSfx[kind];
  if (s) playOneShot(typeof s === "string" ? s : s.src, typeof s === "object" ? s.volume : undefined);   // behind sfxOn
}
function openScanner(h) {
  WUI.ensureWardrobeStyles(document);
  const dk = scanKey(h), W = h.scannerWeights, budget = WARD.budgetOf(h), time = WARD.scanTimeOf(SCENARIO);
  const lines = Object.assign({ prompt: "Step into the scanner", refused: "Refused. The door stays shut.", passed: "Cleared. The door opens.",
    lockdown: "Too many refused scans. The doors lock down." }, h.scanLines || {});
  const words = n => ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"][n] || String(n);
  const card = document.createElement("div"); card.className = "scancard";
  card.innerHTML = `<div class="scancard-top"><div class="scancard-fig">${WUI.figureSvg(WARD.outfitWords(WR, SCENARIO.items), { size: 110 })}</div>` +
    `<div class="scancard-time">${WUI.timeSvg(time, 34)}</div></div>` + WUI.dialSvg(0, WARD.opensAbove(W)) +
    `<div class="scancard-lamps">${WUI.budgetLampsHtml(budget, WARD.refusalsSoFar(WR, dk))}</div>` +
    `<div class="qfeedback"></div><button class="qsubmit scango" type="button"></button>`;
  const fb = card.querySelector(".qfeedback"), go = card.querySelector(".scango"), lampsEl = card.querySelector(".scancard-lamps");
  go.textContent = lines.prompt;
  go.onclick = () => {
    go.disabled = true; fb.className = "qfeedback"; fb.textContent = "";
    const p = WARD.scanProb(W, WARD.wornKeys(WR), time), ok = p > WARD.opensAbove(W);
    const res = ok ? null : WARD.recordRefusal(WR, dk, budget);   // counted at the scan: closing the card dodges nothing
    if (ok) WARD.markPassed(WR, dk);
    const gen = _viewGen, at = room;
    let reduced = false; try { reduced = matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) {}
    playScanSfx("tick");
    WUI.animateDial(card.querySelector(".scandial"), p, { reduced, onDone: () => {
      if (_viewGen !== gen || room !== at) return;               // the player has left: nothing more to do here
      if (ok) {
        playScanSfx("pass");
        if (Array.isArray(h.onPass)) applyEffects(h.onPass);    // the door opens in the world (its open-state art)
        let yaw = resumeYaw; try { yaw = viewer.getYaw(); } catch (e) {}
        buildViewer(basePanorama(room, portalUnlocked(room)), yaw);
        applyFx();
        if (!card.isConnected) return;                           // closed mid-scan: the door is open for the next click
        fb.className = "qfeedback ok"; fb.textContent = lines.passed;
        go.style.display = "none";
        setTimeout(() => { if (card.isConnected && room === at) closeModal(); }, 1600);   // not _viewGen: the rebuild above bumped it
        return;
      }
      lampsEl.innerHTML = WUI.budgetLampsHtml(budget, res.lockdown ? budget : WARD.refusalsSoFar(WR, dk));
      fb.className = "qfeedback no";
      if (!res.lockdown) {
        playScanSfx("refuse");
        fb.innerHTML = String(lines.refused).replace(/\{left\}/g, words(res.left));
        go.disabled = false;
        return;
      }
      playScanSfx("lockdown");
      fb.innerHTML = lines.lockdown;
      const to = h.scanner && h.scanner.lockdownTo;
      const i = to ? SCENARIO.rooms.findIndex(r => r.key === to && isBuilt(r)) : -1;
      setTimeout(() => {
        if (_viewGen !== gen || room !== at) return;
        if (card.isConnected) closeModal();
        if (i >= 0) navigateTo(i, false, undefined, at.key);
      }, 2600);
    } });
  };
  // Test play: a tester may walk through without scanning (the locked-door bypass's courtesy). Not marked passed.
  if (isTestPlay()) {
    const skip = document.createElement("button"); skip.type = "button"; skip.className = "ghost";
    skip.textContent = "Test-play: walk through without scanning";
    skip.onclick = () => { closeModal(); handleDoor(h, true); };
    card.appendChild(skip);
  }
  openModal(h.label || "Scanner", card, null, h);
}
// Read-only probe for tests / the author console (like PanoRide): the worn outfit and the scanner state.
window.PanoWardrobe = {
  worn: () => WARD.worn(WR),
  wornKeys: () => WARD.wornKeys(WR),
  passed: () => [...WR.passed],
  refusals: () => Object.fromEntries(WR.refusals),
};
// One item as a tile (image + name, or the name alone). Shared by the notebook row and the door card.
function itemTile(info, asButton) {
  const t = document.createElement(asButton ? "button" : "div");
  t.className = "itemtile";
  t.dataset.item = info.key;
  t.style.cssText = "display:flex;flex-direction:column;align-items:center;gap:4px;min-width:84px;max-width:120px;" +
    "padding:8px;border-radius:10px;border:1px solid rgba(255,216,140,.35);background:rgba(0,0,0,.28);" +
    "color:inherit;font:13px/1.3 system-ui;text-align:center" + (asButton ? ";cursor:pointer" : "");
  t.innerHTML = (info.image ? `<img src="${escHtml(info.image)}" alt="" style="width:64px;height:64px;object-fit:contain">` : "") +
    `<span>${escHtml(info.name)}</span>`;
  return t;
}
// Newly taken items: say so (the notebook's Carrying row is where they live).
function announceItems(keys) {
  if (!keys || !keys.length) return;
  toast("You take " + keys.map(k => INVY.itemInfo(SCENARIO, k).name).join(" and ") + ".");
}
// THE DOOR THAT ASKS (Lucas, 2026-10-24): an item door that is otherwise ready opens a card showing what the
// player carries; they pick one. Wrong → an in-world line on the card; right → the door unlocks for the
// session, the room re-renders with it open (like any solved gate), and onUse effects run.
function openItemDoor(h) {
  const d = document.createElement("div");
  d.className = "itemdoor";
  const p = document.createElement("p");
  p.innerHTML = h.lockedBody || "It's locked.";
  d.appendChild(p);
  const msg = document.createElement("p");
  msg.className = "itemdoormsg";
  msg.style.cssText = "min-height:1.3em;opacity:.85;font-style:italic";
  if (!INV.held.length) {
    msg.textContent = "You aren't carrying anything to try.";
    d.appendChild(msg);
    return openModal(h.label || "Locked", d, null, h);
  }
  const lab = document.createElement("div");
  lab.style.cssText = "font:600 12px system-ui;opacity:.6;margin:4px 0 6px";
  lab.textContent = "Use something you're carrying:";
  d.appendChild(lab);
  const row = document.createElement("div");
  row.style.cssText = "display:flex;flex-wrap:wrap;gap:8px";
  INV.held.slice().forEach(k => {
    const info = INVY.itemInfo(SCENARIO, k);
    const b = itemTile(info, true);
    b.onclick = () => {
      const res = INVY.useItem(INV, room.key, h, k, gameState);
      if (!res.ok) { msg.textContent = h.wrongItemBody || ("The " + info.name.replace(/^the\s+/i, "") + " is no use here."); return; }
      closeModal();
      if (Array.isArray(h.onUse)) applyEffects(h.onUse);
      let yaw = resumeYaw; try { yaw = viewer.getYaw(); } catch (e) {}
      buildViewer(basePanorama(room, portalUnlocked(room)), yaw);   // the door now shows open, like a solved gate
      applyFx();
      toast(h.useBody || ("You use " + info.name + ". It opens."));
    };
    row.appendChild(b);
  });
  d.appendChild(row);
  d.appendChild(msg);
  openModal(h.label || "Locked", d, null, h);
}

function openNotebook() {
  const d = document.createElement("div");
  const carry = nbCarryingSection();
  if (carry) d.appendChild(carry);
  if (!caseFile.length) {
    d.innerHTML = `<p style="opacity:.75">Your notebook is empty. Solve a room's puzzle and its answer is noted here automatically; pick up a clue to add it yourself.</p>`;
    d.appendChild(nbScratchSection());   // the pad is available from the very start, empty case file or not
    openModal("🗒 Field notebook", d, null, null, "wide");
    return;
  }
  const imgEntries = caseFile.filter(e => e.image);
  const textEntries = caseFile.filter(e => e.text && !e.image);

  if (imgEntries.length) {
    const cols = (SCENARIO && SCENARIO.boardCols) || 3;   // columns for the initial tidy raster tiling
    imgEntries.forEach((e, i) => { if (!e.pos) e.pos = nbRasterCell(i, cols); });
    // The draggable board is always kept a bit BIGGER than the tiles occupy — spare columns to the right
    // and spare rows below — so there's always plenty of empty space to rearrange into (never a cramped
    // exact-fit grid). Grows dynamically as tiles are dragged outward.
    const PAD_COLS = 2, PAD_ROWS = 2;
    const gridCols = cols + PAD_COLS;
    const usedRows = () => Math.max(0, ...imgEntries.map(e => e.pos.row)) + 1;
    const gridRows = () => usedRows() + PAD_ROWS;

    const sec = document.createElement("div");
    sec.innerHTML = `<div style="font:600 12px system-ui;opacity:.6;margin:0 0 6px">Collected items — drag to arrange</div>`;
    const scroll = document.createElement("div");
    scroll.style.cssText = "overflow:auto;max-width:100%";
    const board = document.createElement("div");
    board.id = "nbBoard";
    const sizeBoard = () => {
      board.style.width = (gridCols * NB_CELL) + "px";
      board.style.height = (gridRows() * NB_CELL) + "px";
    };
    sizeBoard();

    const tiles = new Map();            // caseFile entry -> its tile, so a click can gather the whole cell
    // Everything in `e`'s cell, bottom first: opaque tiles under overlays (a sheet laid on last must not
    // hide the maps on it), and within each group the board's own stacking order.
    const cellStack = e => imgEntries
      .filter(o => o.pos.col === e.pos.col && o.pos.row === e.pos.row)
      .map(o => ({ image: o.image, overlay: !!o.overlay, z: +(tiles.get(o).style.zIndex || 0) }))
      .sort((a, b) => (a.overlay - b.overlay) || (a.z - b.z));
    // On the board too: an opaque tile dropped onto overlays slides UNDER them.
    const settleZ = e => {
      if (e.overlay) return;
      const lays = imgEntries.filter(o => o !== e && o.overlay && o.pos.col === e.pos.col && o.pos.row === e.pos.row);
      if (lays.length) tiles.get(e).style.zIndex = String(Math.min(...lays.map(o => +(tiles.get(o).style.zIndex || 0))) - 1);
    };

    imgEntries.forEach(e => {
      const t = document.createElement("img");
      tiles.set(e, t);
      t.className = "nbtile" + (e.overlay ? " overlay" : "");
      t.src = e.image; t.alt = nbStrip(e.text); if (e.text) t.title = nbStrip(e.text);
      t.draggable = false;
      const place = () => { t.style.left = (e.pos.col * NB_CELL) + "px"; t.style.top = (e.pos.row * NB_CELL) + "px"; };
      place();
      t.addEventListener("pointerdown", ev => {
        ev.preventDefault();
        t.setPointerCapture(ev.pointerId);
        t.style.zIndex = String(++nbTopZ);
        t.classList.add("dragging");
        const sx = ev.clientX, sy = ev.clientY, ol = e.pos.col * NB_CELL, ot = e.pos.row * NB_CELL;
        const move = ev2 => { t.style.left = (ol + ev2.clientX - sx) + "px"; t.style.top = (ot + ev2.clientY - sy) + "px"; };
        const up = ev2 => {
          t.removeEventListener("pointermove", move);
          t.removeEventListener("pointerup", up);
          t.classList.remove("dragging");
          // A press that never really moved is a CLICK, not a drag — open the tile full size. The 5px
          // slop matters: a pointer almost always jitters a pixel or two, so an exact-zero test would
          // make the lightbox unreachable on a trackpad or a touchscreen.
          if (Math.abs(ev2.clientX - sx) < 5 && Math.abs(ev2.clientY - sy) < 5) {
            place();
            openTileLightbox(e.image, nbStrip(e.text) || e.source || "", cellStack(e));
            return;
          }
          e.pos = nbSnap(ol + ev2.clientX - sx, ot + ev2.clientY - sy, NB_CELL, gridCols, gridRows() - 1);
          place(); sizeBoard(); settleZ(e);
        };
        t.addEventListener("pointermove", move);
        t.addEventListener("pointerup", up);
      });
      board.appendChild(t);
    });
    scroll.appendChild(board); sec.appendChild(scroll); d.appendChild(sec);
  }

  if (textEntries.length) {
    const sec = document.createElement("div");
    sec.style.cssText = imgEntries.length ? "margin-top:16px;padding-top:12px;border-top:1px solid rgba(255,255,255,.12)" : "";
    sec.innerHTML =
      (imgEntries.length ? `<div style="font:600 12px system-ui;opacity:.6;margin:0 0 6px">Clues</div>` : "") +
      textEntries.map(e =>
        `<div style="margin:0 0 12px;padding:0 0 12px;border-bottom:1px solid rgba(255,255,255,.08)">
           ${e.source ? `<div style="font:600 12px system-ui;opacity:.6;margin-bottom:3px">${e.source}</div>` : ""}
           <div>${e.text}</div>
           ${e.code ? `<div style="font:600 11px system-ui;opacity:.55;margin:8px 0 3px">Your code</div>
           <pre class="nbcode" style="margin:0;padding:8px 10px;background:rgba(0,0,0,.28);border:1px solid rgba(255,255,255,.12);border-radius:6px;font:12px/1.45 ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap;word-break:break-word;user-select:text">${escHtml(e.code)}</pre>` : ""}
         </div>`).join("");
    d.appendChild(sec);
  }
  d.appendChild(nbScratchSection());
  openModal("🗒 Field notebook", d, null, null, "wide");
}

// ---- DYNAMIC WRAP FIT (2026-08-31) -------------------------------------------------------------
// The panorama fills the whole window (`#pano { position:fixed; inset:0 }`), so the viewer's VERTICAL
// field of view is not a setting — it falls out of hfov and the window's shape:
//     vFOV = 2*atan( tan(hfov/2) / (W/H) )
// `vaov` is how many degrees of sphere the image band occupies. Therefore:
//     vFOV > vaov  ->  BLACK bands above/below the band
//     vFOV < vaov  ->  the image is CROPPED (you cannot see it all without tilting)
// Both are avoided only when vFOV === vaov exactly. That is a knife edge, not a range — and because
// vFOV depends on the viewer's window, NO single authored constant can satisfy it for everyone.
//
// Measured at the house hfov of 120: vFOV is 88.5 deg on 16:9 but 94.5 deg on a 16:10 laptop and
// 104.8 deg on 4:3. The authored house value of vaov 90 is therefore very slightly cropped on 16:9
// (fine) but shows ~4.5 deg of BLACK on a 16:10 screen and ~15 deg on 4:3 — the "I'm always cutting
// off the view / seeing black" problem, which no amount of dragging can fix because it is the wrong
// constant for that window.
//
// So compute it per viewport instead. The ceiling is the image's TRUE angular height: a 3:1 panorama
// at haov 360 spans 360*(H/W) = 120 deg, and going beyond that would stretch it. The floor stops an
// ultra-wide window squashing the scene to nothing. Hotspots are stored as image FRACTIONS and are
// projected through boxToYP with this same effective wrap, so they track it automatically.
//
// DEFAULT ON since 2026-08-31 (validated by Lucas on three screens). Opt OUT per scenario with
// `SCENARIO.fitWrap: false`, or per URL with `?fitwrap=0`; `?fitwrap=1` forces it on. The authored
// `wrap.vaov` is then only a fallback for the opted-out case — every other room fits its viewport.
const WRAP_FIT_MIN = 60, WRAP_FIT_MAX = 120;
function wrapFitOn() {
  try {
    const q = new URLSearchParams(location.search).get("fitwrap");
    if (q === "1") return true;
    if (q === "0") return false;
  } catch (e) {}
  // default ON: only an explicit `fitWrap: false` turns it off
  return !(window.SCENARIO && SCENARIO.fitWrap === false);
}
function viewportVFov(hfov) {
  const W = window.innerWidth || 1, H = window.innerHeight || 1;
  const half = Math.tan((hfov * Math.PI / 180) / 2) / (W / H);
  return 2 * Math.atan(half) * 180 / Math.PI;
}
// The effective wrap actually handed to pannellum AND to boxToYP. Keeping them on one function is the
// point: if the viewer and the hotspot projection ever used different vaov values, every marker would
// sit at the wrong height.
function fitWrap(c) {
  // A FULL-SPHERE room (`wrap.sphere`, 2026-09-21 — clouds' Eye, the first dome test) covers the whole 180
  // degrees; its vaov is a fact about the image, not a viewport choice, so it is never fitted.
  if (c && c.sphere) return c;
  if (!c || !wrapFitOn()) return c;
  const ceiling = c.vaovMax || WRAP_FIT_MAX;
  const v = Math.max(WRAP_FIT_MIN, Math.min(ceiling, viewportVFov(c.hfov || 110)));
  return { ...c, vaov: v };
}

// box [x0,y0,x1,y1] fractions -> yaw/pitch across the room's wrap coverage
function boxToYP(box, c) {
  const cx = (box[0] + box[2]) / 2, cy = (box[1] + box[3]) / 2;
  return { yaw: cx * c.haov - c.haov / 2, pitch: c.vaov / 2 - cy * c.vaov + (c.vOffset || 0) };
}

// a room is playable once it has a committed panorama; stub rooms (built:false, no art)
// are carried in rooms[] for authoring but skipped by the player + the codec (Phase 7).
const isBuilt = r => !!(r && r.panorama);

// A room belongs to the ANALYSIS objective (default — graded, in the codec) or the ESCAPE
// objective (phase:"escape" — ungraded, excluded from the codec + key validation). The boss ends
// the analysis phase and mints the Canvas code; escape rooms play on afterwards (two_phase design).
const phaseOf = r => (r && r.phase) || "analysis";

// The ANALYSIS objective is complete when every built analysis room that carries a graded puzzle is
// solved — regardless of room order or which door you walk through. This is the sole trigger for the
// analysis finish (mint the Canvas code, then Close back to the room): a scenario may put escape puzzles in
// early rooms and the last analysis puzzle in a later room, so completion — not position — is what ends
// the objective. Returns false if there are no graded analysis rooms (an all-escape scenario never
// "finishes analysis").
// A room tagged `role` belongs to one player of a two-player scenario (heist: "A" front door, "B" back
// door). Each player's analysis objective is THEIR branch only, so a room for the other role is not
// counted once a role is chosen. Untagged rooms (every other scenario) always count. (2026-10-15)
function roomInRole(r, role) {
  return !r.role || !role || r.role === role;
}
function analysisComplete() {
  // DYNAMIC QUEUE: the objective is the LADDER, not the rooms. Which rooms served which rung
  // varies per student, and a queue scenario may leave puzzle-bearing slots unvisited entirely
  // once the ladder runs out — so room-completion is the wrong question to ask.
  if (PQ.usesQueue(SCENARIO)) return PQ.queueComplete(SCENARIO.puzzleQueue, queueSolved);
  const need = (SCENARIO.rooms || []).filter(r =>
    isBuilt(r) && phaseOf(r) === "analysis" && roomInRole(r, gameState.role) &&
    (r.hotspots || []).some(h => h.type === "puzzle"));
  return need.length > 0 && need.every(r => solvedRooms.has(r.key));
}

// ---- condition evaluator ----
// Condition shapes: `true` (or absent), { solved:key }, { allSolved:[keys] }, and { gte:[stateKey,n] }
// (a counter/world-state gate reading gameState — e.g. { gte:["rooms_solved",3] } or the maze's
// { gte:["heights_read",7] }). Used by room `unlockedWhen` AND (2026-07-26) by the OPEN-WORLD MAZE
// fields — all optional + backward-compatible (absent ⇒ open):
//   • puzzle/lock `availableWhen` (+ `lockedBody`): a gated puzzle shows its diegetic lockedBody instead
//     of launching until met — free roam, ordered puzzles (see onHotspot / openLocked).
//   • door `direction:"open"`: an always-walkable maze passage (entry card on first visit; see doorIsOpen).
//   • clue `onPickup` (effects like {inc:"heights_read"}): runs applyEffects when a pickup is taken, so a
//     downstream gate can require e.g. all N junction heights read (see openClue).
// First consumer: hierarchical_clustering/canyon ("The Confluence"). Browser-tested 2026-07-26 via
// Playwright (headless Chromium): a synthetic maze exercised open-door nav, availableWhen+lockedBody on
// puzzle AND lock, onPickup→counter, and the {gte} gate — 8/8; alaska+henges still boot clean (no regression).
// The "not yet" line for a gated hotspot: its first matching `lockedBodies` entry, else `lockedBody` (shared/cond.js).
const lockedText = (h, fallback) => lockedMessage(h, { solved: solvedRooms, state: gameState }, fallback);

function condOK(cond) {
  // Thin wrapper over the pure evaluator in shared/cond.js — the grammar (and why `all`/`any` exist)
  // is documented there, and tests/cond.test.mjs pins it. Kept as a wrapper so every existing call
  // site stays unchanged.
  const ok = condHolds(cond, { solved: solvedRooms, state: gameState });
  if (!ok && cond && typeof cond === "object"
      && !["solved", "allSolved", "gte", "eq", "ne", "all", "any", "not"].some(k => k in cond)) {
    console.warn("pano-player: unsupported unlockedWhen (treating as locked):", cond);
  }
  return ok;
}
// record a room's onSolve effects into the world-state bag (data-only for now; a future
// counter-gate evaluator reads these back)
function applyEffects(effects) {
  (effects || []).forEach(e => {
    if (!e || typeof e !== "object") return;
    if ("set" in e) gameState[e.set] = ("to" in e) ? e.to : true;
    if ("inc" in e) gameState[e.inc] = (gameState[e.inc] || 0) + (e.by || 1);
  });
}

// ---- per-gate solve model (2026-07-18) ----
// A room's GATES are its puzzle + lock hotspots. The PRIMARY gate (first puzzle, else first lock) is the
// one that advances the room + records the codec; other gates (e.g. an escape lock beside a graded
// puzzle) are independent. A door opens on its own requirement: `door.requires` (a gate id, or array of
// ids) if set, else the room's primary gate. Back doors are always open. This keeps every existing
// single-puzzle room working (no `requires` → gate on the primary) while letting a boss room carry a
// separate escape lock that gates its own exit.
// Gates are tracked per hotspot id, but ids are only unique WITHIN a room (the harness reuses
// obj_1/obj_2/… across rooms), so the solved-set is keyed by room + hotspot id — otherwise solving
// room1's obj_3 would mark room3's obj_3 solved too. `door.requires` names gate ids in the SAME room,
// so it resolves against that room's key.
const gateKey = (roomKey, id) => roomKey + "|" + id;
function primaryGate(r) {
  const gates = (r.hotspots || []).filter(h => h.type === "puzzle" || h.type === "lock" || h.type === "grid" || h.type === "ledger");
  return gates.find(h => h.type === "puzzle") || gates[0] || null;
}
function isPrimarySolved(r) {
  const g = primaryGate(r);
  return g ? solvedGates.has(gateKey(r.key, g.id)) : false;
}
// A door's EFFECTIVE navigation, honouring an active state variant (the monorail switch). A switch-door
// carries variants that each name a `to` + `direction`; a world-state lever picks which is live, so the one
// door leads back OR forward per state. With no variants (every ordinary door) this is just the door's own
// fields. `direction` defaults to "forward"; `to` falls back to the door's base `to` (a sane default the
// door_graph test also reads). See activeDoorVariant in variant_resolve.js.
function doorNav(h) {
  const av = activeDoorVariant(h, condOK);
  return {
    direction: (av && av.direction) || h.direction || "forward",
    to: (av && av.to) || h.to || null,
    variant: av,
  };
}
function doorIsOpen(h, r, ignoreItem) {
  if (h.availableWhen != null && !condOK(h.availableWhen)) return false;  // cross-room door gate (e.g. cured) — 2026-07-31
  // ITEM DOOR (2026-10-24, dunes): shut until the player picks the right carried item on its card. Checked
  // ABOVE the `open`/`back` short-circuits for the same reason `requires` is: puzzle-less rooms use
  // direction:"open", and an item door there must not be walkable. `ignoreItem` asks "is the item the only
  // thing missing?" — handleDoor offers the item card only then.
  if (!ignoreItem && INVY.itemLocked(INV, r.key, h)) return false;
  const dir = doorNav(h).direction;                            // effective direction (a switch-door's active variant may override)
  // AN EXPLICIT `requires` OUTRANKS THE DIRECTION (2026-09-26). It used to sit BELOW the `open`/`back`
  // short-circuits, so a door that was both `direction:"open"` and `requires:[...]` returned true before
  // its gates were ever read — the `requires` was silently dead. That is not a hypothetical: all four of
  // flat_clustering/heist's handshake doors are open-world doors gated on the partner's spoken token, and
  // every one of them let a solo player walk straight through, which unmade the two-player scenario
  // entirely. Caught in a browser by tests/e2e/heist_playthrough.spec.js.
  // `requires` is OPT-IN and heist is the only scenario in the corpus that puts it on a non-forward door,
  // so nothing else changes: every other `requires` door is `direction:"forward"`, where this check
  // already ran. An author who wants an always-walkable passage simply does not write `requires`.
  if (h.requires != null) {                                    // gate on specific gate(s) in THIS room
    const ids = Array.isArray(h.requires) ? h.requires : [h.requires];
    return ids.every(id => solvedGates.has(gateKey(r.key, id)));
  }
  if (dir === "open") return true;                             // maze passage: always walkable (entry on first visit)
  if (dir === "back") return true;                             // back doors always live
  return isPrimarySolved(r);                                    // legacy: the room's primary gate
}

// --- Door name-plates (opt-in: SCENARIO.doorLabels) -------------------------------------------------
// Captions a door's marker with the TITLE of the room it leads to, so a roamable world can be navigated
// by name instead of by memory of which arch was which. Two deliberate limits (Lucas, 2026-09-15), both
// the same fog-of-war posture the player map already takes:
//   (1) a LOCKED door is never named — the caption would leak what sits behind a gate the player has not
//       earned (and `doorIsOpen` is the single source of truth for that, so an `availableWhen` seal, a
//       `requires` gate and an unsolved primary all suppress it for free); and
//   (2) a door into a room the player has NEVER ENTERED is never named — a label is a reminder of where
//       you have been, not a preview of where you have not.
// The caption is a CHILD of the pannellum marker, so it rides the marker's own transform as the player
// pans and needs no projection maths of its own; `pointer-events:none` keeps it from eating the click (and
// from blocking the test-play drag). Switch-doors resolve through `doorNav`/`resolveDoorTarget`, so a
// monorail car's caption names its LIVE destination, and since throwing a dial re-renders the room the
// caption re-resolves with it. Default OFF — only an explicit `doorLabels: true` turns it on, with
// `?doorlabels=1|0` as a per-URL override so a scenario can be A/B'd on a live room without editing it.
function doorLabelsEnabled() {
  const q = new URLSearchParams(location.search).get("doorlabels");
  if (q === "1") return true;
  if (q === "0") return false;
  return !!(window.SCENARIO && SCENARIO.doorLabels);
}
// The caption text for one door, or null if this door should stay anonymous.
function doorLabelText(h, r) {
  if (!doorIsOpen(h, r)) return null;                       // locked => no name (rule 1)
  const idx = resolveDoorTarget(h, doorNav(h).direction);
  if (idx < 0) return null;                                 // unbuilt / unresolved target
  const t = SCENARIO.rooms[idx];
  if (!t || !t.key) return null;
  // Same "have they been here" predicate `navigateTo` uses for the first-visit entry card, so a room
  // counts as seen by exactly one rule everywhere in the engine.
  if (!(visitedRooms.has(t.key) || solvedRooms.has(t.key))) return null;   // never been => no name (rule 2)
  return t.title || null;
}
// Attach the captions to the markers pannellum has just rendered. Called from `reveal`, which can fire
// TWICE (the viewer's `load` event and the 1200ms safety net), so this has to be idempotent.
function renderDoorLabels() {
  if (!doorLabelsEnabled()) return;
  const stage = $("#pano"); if (!stage || !room) return;
  stage.querySelectorAll(".hsmark.door").forEach(el => {
    if (el.querySelector(".doorname")) return;              // already captioned by the first reveal
    const idCls = [...el.classList].find(k => k.startsWith("hs-"));
    if (!idCls) return;                                     // an id-less door can't be matched back
    const h = (room.hotspots || []).find(x => x.type === "door" &&
      "hs-" + String(x.id).replace(/[^\w-]/g, "_") === idCls);
    if (!h) return;
    const txt = doorLabelText(h, room);
    if (!txt) return;
    const lab = document.createElement("div");
    lab.className = "doorname";
    lab.textContent = txt;
    el.appendChild(lab);
  });
}

// --- Puzzle labels (opt-in: SCENARIO.puzzleLabels; live scenarios) ---------------------------------
// Captions a live `station` marker with what solving it PAYS ("+2 herb bundles", "+1 bath token"), so a
// player can choose where to go. The numbers are never authored in the scenario: the live server derives
// them from the pool (`payouts` in /api/state, one row per tier/track/item) and the units from the pool's
// own wording, so the pool stays the one source of truth. Before the first state poll (or off the live
// server) there is nothing to say, so no caption; the onState hook re-runs this once state arrives.
// Same idempotent child-of-the-marker pattern as the door plates. `?puzzlelabels=1|0` overrides per URL.
function puzzleLabelsEnabled() {
  const q = new URLSearchParams(location.search).get("puzzlelabels");
  if (q === "1") return true;
  if (q === "0") return false;
  return !!(window.SCENARIO && SCENARIO.puzzleLabels);
}
function puzzleLabelText(h, st) {
  if (!st || !Array.isArray(st.payouts)) return null;
  const rows = st.payouts.filter(p => p.tier === h.tier && (p.track || "") === (h.track || ""));
  if (!rows.length) return null;
  return rows.map(p => {
    const unit = p.item ? ((st.items || {})[p.item] || {}).unit : st.unit;
    const u = Array.isArray(unit) && unit.length === 2 ? unit : ["point", "points"];
    const n = p.min === p.max ? String(p.max) : p.min + "–" + p.max;
    return "+" + n + " " + (p.max === 1 ? u[0] : u[1]);
  }).join(" or ");
}
function renderPuzzleLabels() {
  if (!puzzleLabelsEnabled() || !liveMode()) return;
  const stage = $("#pano"); if (!stage || !room) return;
  const st = LIVE.state();
  stage.querySelectorAll(".hsmark.station").forEach(el => {
    if (el.querySelector(".puzzlename")) return;            // already captioned
    const idCls = [...el.classList].find(k => k.startsWith("hs-"));
    if (!idCls) return;
    const h = (room.hotspots || []).find(x => x.type === "station" &&
      "hs-" + String(x.id).replace(/[^\w-]/g, "_") === idCls);
    if (!h) return;
    const txt = puzzleLabelText(h, st);
    if (!txt) return;
    const lab = document.createElement("div");
    lab.className = "puzzlename";
    lab.textContent = txt;
    el.appendChild(lab);
  });
}

// --- The in-game map (opt-out: SCENARIO.playerMap === false) ----------------------------------------
// A read-only fog-of-war map of the rooms, opened from a chip above the field notebook. Connectivity and
// room NAMES only — no hotspots (Lucas, 2026-09-15): the harness draws a dot per puzzle/clue/switch on
// this same graph, and shipping those would spoil every room at a glance. Plus a pin / tick on visited
// graded-puzzle rooms (Lucas, 2026-11-08; mapPuzzleMarks below). The renderer is the shared
// `map_graph.js` (window.MapGraph, a classic script like codec.js/debrief.js — NOT an ES import, so the
// authoring harness can load the same file). Plan + phases: notes/z_archive/player_map_plan.md (archived).
//
// Default ON; only an explicit `playerMap: false` turns it off — the same posture as `fitWrap`. It is
// `playerMap`, not `map`, because `map` is already a puzzle `type` (pick-a-point) and `"map": false` in a
// scenario.json would read as "map puzzles off". `?playermap=1|0` overrides per URL, so a scenario can be
// A/B'd on a live room without editing anything.
function mapEnabled() {
  const q = new URLSearchParams(location.search).get("playermap");
  if (q === "1") return true;
  if (q === "0") return false;
  if (typeof MapGraph === "undefined" && !window.MapGraph) return false;   // shell didn't load the module
  return !(window.SCENARIO && SCENARIO.playerMap === false);
}

// The graph the player can actually WALK: built rooms, and door targets read from the COMMITTED
// `hotspots` — not from `authoring.sceneSpec`, which the harness draws and which can drift from what
// shipped. Switch-doors (the monorail) resolve through `doorNav`, so a state-dependent door shows its
// LIVE destination rather than a stale base `to`.
function mapSpec() {
  const built = (SCENARIO.rooms || []).filter(isBuilt);
  const keys = new Set(built.map(r => r.key));
  return built.map(r => ({
    key: r.key,
    title: r.title || r.key,
    mapPos: r.mapPos || null,                   // hand-authored grid cell; absent => the auto-layout
    doors: (r.hotspots || [])
      .filter(h => h.type === "door")
      .map(h => {
        const nav = doorNav(h);
        return { to: nav.to, direction: nav.direction, x: Array.isArray(h.box) ? (h.box[0] + h.box[2]) / 2 : 0.5 };
      })
      .filter(d => d.to && keys.has(d.to)),     // a door to an unbuilt room is not a connection yet
    planned: [],                                // player mode ignores this; kept explicit so it can't leak
  }));
}

// Which rooms the map may mark (Lucas, 2026-11-08: a pin on each visited room holding a graded puzzle, a
// tick once solved). "Graded" is exactly the codec's set — gradedAnalysisRooms(), the same filter as
// analysisComplete(): built, phase "analysis", in this player's role, carrying a `puzzle` hotspot. Locks,
// grids and escape rooms never qualify. map_graph.js adds the visited test. A room holding a `queueSeries`
// slot (clouds' console serves rung after rung) is solved once its first rung is, so it ticks only once
// the whole ladder is done.
function mapPuzzleMarks() {
  const graded = gradedAnalysisRooms();
  const ladderDone = !PQ.usesQueue(SCENARIO) || PQ.queueComplete(SCENARIO.puzzleQueue, queueSolved);
  const solved = graded.filter(r => solvedRooms.has(r.key) &&
    (ladderDone || !(r.hotspots || []).some(h => PQ.isSeriesSlot(h, SCENARIO))));
  return { graded: graded.map(r => r.key), solved: solved.map(r => r.key) };
}

// The chip's handler: the drawn (tolkien) sheet when the scenario ships one, else the grid map. Any failure
// to load or draw the sheet falls back to the grid, so a broken bundle never costs a student their map.
function openMap() {
  if (artMapEnabled()) return openArtMap();
  return openGridMap();
}

// THE DATASET EXPLORER CHIP (2026-11-19): a graded scenario that declares `datasetExplorer` (the path of its dataset's
// descriptor, beside the CSV) gets a chip stacked above the map that opens shared/dataset_explorer.js in the wide modal,
// the same module a home world places as an `instrument` of kind `dataset_explorer`. Structure only, never graded or
// logged; its tab and drawn row are session state (_explorerState, cleared in beginGame).
let _explorerState;
function explorerEnabled() {
  return !!(window.SCENARIO && typeof SCENARIO.datasetExplorer === "string" && SCENARIO.datasetExplorer);
}
function openDatasetExplorer() {
  if (!explorerEnabled()) return;
  const card = document.createElement("div"); card.className = "instrumentcard dataset_explorer";
  openModal("Dataset explorer", card, null, null, "wide");
  const inst = mountDatasetExplorer(card, { descriptor: SCENARIO.datasetExplorer, pegs: _explorerState,
                                            onPegs: v => { _explorerState = v; } });
  _modalTeardown = () => inst.destroy();
}

function openGridMap() {
  const MG = window.MapGraph;
  const d = document.createElement("div");
  if (!MG) { d.textContent = "The map is unavailable."; return openModal("🗺 Map", d); }
  const marks = mapPuzzleMarks();
  const g = MG.buildNetSvg(mapSpec(), {
    mode: "player",
    fog: { visited: [...visitedRooms], current: room ? room.key : null, graded: marks.graded, solved: marks.solved },
  });
  d.className = "mapcard";
  d.innerHTML = `<svg class="mapsvg" viewBox="0 0 ${g.W} ${g.H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Map of the rooms you have visited">${g.html}</svg>`
    + `<div class="maplegend"><span class="mk-cur"></span> where you are`
    + `<span class="mk-unknown"></span> somewhere you have not been yet`
    + (marks.graded.length ? `<span class="mk-pin"></span> a puzzle waits here<span class="mk-tick"></span> solved` : "")
    + `</div>`;
  openModal("🗺 Map", d, null, null, "wide");
}

// --- The drawn map (opt-in: SCENARIO.playerMapArt) ---------------------------------------------------
// A scenario that ships a code-drawn, Thrór's-map-style sheet (authoring_v2/tolkien_map, exported to
// `<scenario>/map/` by its export.py) gets it IN PLACE OF the grid: the base sheet, then each visited room's
// layer and every way out of it, everything else under parchment fog, the frame and cartouche on top, and
// the grid's pin / tick marks at the rooms' markers. Same fog source (visitedRooms), same marks
// (mapPuzzleMarks), same opt-outs (`playerMap: false`, `?playermap=0`); `?mapart=0` shows the grid instead.
// Read-only like the grid: no click-to-travel, no hotspot dots. Opens zoomed on the player's room (labels
// are sized for a sheet shown at twice phone width), with drag/pinch/wheel zoom and a whole-map button.
function artMapEnabled() {
  if (new URLSearchParams(location.search).get("mapart") === "0") return false;
  const MG = window.MapGraph;
  return !!(window.SCENARIO && typeof SCENARIO.playerMapArt === "string" && SCENARIO.playerMapArt
            && MG && typeof MG.parseArtMap === "function");   // an old cached map_graph.js => the grid
}

let _artMap = null;              // {url, promise} for the parsed bundle: a static asset, not run state
const _artImgs = new Map();      // absolute image url -> Promise<HTMLImageElement>
function loadArtMap() {
  // document.baseURI, not location.href: test_play.html sets a <base> at the scenario folder, and resolving
  // against location.href looked for shared/map/map.json there, 404'd and dropped to the grid.
  const url = new URL(SCENARIO.playerMapArt, document.baseURI).href;
  if (!_artMap || _artMap.url !== url) {
    const promise = fetch(url)
      .then(r => { if (!r.ok) throw new Error("map.json HTTP " + r.status); return r.json(); })
      .then(j => ({ art: window.MapGraph.parseArtMap(j), url }));
    _artMap = { url, promise };
    promise.catch(() => { if (_artMap && _artMap.promise === promise) _artMap = null; });   // retry next open
  }
  return _artMap.promise;
}
function artImg(src, baseUrl) {
  const u = new URL(src, baseUrl).href;
  if (!_artImgs.has(u)) {
    const p = new Promise((res, rej) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = () => rej(new Error("map image failed: " + src));
      im.src = u;
    });
    p.catch(() => _artImgs.delete(u));
    _artImgs.set(u, p);
  }
  return _artImgs.get(u);
}

function openArtMap() {
  const MG = window.MapGraph;
  const card = document.createElement("div");
  card.className = "mapcard artmap";
  card.innerHTML = `<div class="artmap-vp" role="img" aria-label="Map of the places you have been">`
    + `<div class="artmap-stage"></div><div class="artmap-wait">Unrolling the map…</div></div>`
    + `<div class="artmap-ctl"><button type="button" class="ghost" data-z="in" aria-label="Zoom in">+</button>`
    + `<button type="button" class="ghost" data-z="out" aria-label="Zoom out">−</button>`
    + `<button type="button" class="ghost" data-z="here">Where I am</button>`
    + `<button type="button" class="ghost" data-z="all">Whole map</button></div>`
    + `<div class="maplegend"></div>`;
  openModal("🗺 Map", card, null, null, "wide");
  const fog = {
    visited: [...visitedRooms], current: room ? room.key : null,
    // the rooms that exist for THIS player: built, and in their role (two-player scenarios)
    inPlay: (SCENARIO.rooms || []).filter(r => isBuilt(r) && roomInRole(r, gameState.role)).map(r => r.key),
  };
  const marks = mapPuzzleMarks();
  loadArtMap().then(({ art, url }) => {
    if (!card.isConnected) return;
    const shown = MG.artReveal(art, fog);
    const need = [artImg(art.base, url), artImg(art.fog, url)]
      .concat(shown.paths.map(n => artImg(art.paths[n].layer.src, url)))
      .concat(shown.rooms.map(k => artImg(art.rooms[k].layer.src, url)))      .concat(art.furniture ? [artImg(art.furniture.src, url)] : []);
    return Promise.all(need).then(imgs => { if (card.isConnected) drawArtMap(card, art, shown, imgs, fog, marks); });
  }).catch(e => {
    console.warn("The drawn map is unavailable; showing the grid map instead.", e);
    if (card.isConnected) openGridMap();
  });
}

// The fog: the shipped parchment over the whole sheet, with soft holes cut where the player has been. The
// hole mask is drawn at 1/k scale and scaled up, which feathers its edge without needing canvas `filter`
// (missing on older Safari).
function artFogLayer(art, shown, fogImg) {
  const W = art.w, H = art.h, R = art.reveal;
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const f = c.getContext("2d");
  f.drawImage(fogImg, 0, 0, W, H);
  const k = Math.max(4, Math.min(16, Math.round(R.soft * 0.75)));
  const m = document.createElement("canvas"); m.width = Math.ceil(W / k); m.height = Math.ceil(H / k);
  const mc = m.getContext("2d");
  mc.scale(1 / k, 1 / k);
  mc.fillStyle = mc.strokeStyle = "#000";
  mc.lineCap = mc.lineJoin = "round";
  const line = (pts, w) => {
    if (!pts || pts.length < 2) return;
    mc.lineWidth = w; mc.beginPath(); mc.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) mc.lineTo(pts[i][0], pts[i][1]);
    mc.stroke();
  };
  shown.rooms.forEach(key => {
    const r = art.rooms[key], [x0, y0, x1, y1] = r.label, p = R.labelPad;
    mc.beginPath(); mc.arc(r.x, r.y, R.roomR, 0, 2 * Math.PI); mc.fill();
    mc.fillRect(x0 - p, y0 - p, x1 - x0 + 2 * p, y1 - y0 + 2 * p);
    line(r.leader, R.leaderW);
  });
  shown.paths.forEach(n => art.paths[n].pieces.forEach(q => line(q, R.pathW)));
  // a panel holding no room is scenery a visit can never reveal: never fogged (MapGraph.artOpenPanels)
  const MG = window.MapGraph;
  (MG && MG.artOpenPanels ? MG.artOpenPanels(art) : []).forEach(([x0, y0, x1, y1]) => mc.fillRect(x0, y0, x1 - x0, y1 - y0));
  f.globalCompositeOperation = "destination-out";
  f.imageSmoothingEnabled = true; f.imageSmoothingQuality = "high";
  f.drawImage(m, 0, 0, W, H);
  return c;
}

function drawArtMap(card, art, shown, imgs, fog, marks) {
  const MG = window.MapGraph, W = art.w, H = art.h, R = art.markerR;
  const nP = shown.paths.length, nR = shown.rooms.length;
  const cv = document.createElement("canvas");
  cv.width = W; cv.height = H; cv.className = "artmap-canvas";
  const g = cv.getContext("2d");
  g.drawImage(imgs[0], 0, 0, W, H);
  shown.paths.forEach((n, i) => { const L = art.paths[n].layer; g.drawImage(imgs[2 + i], L.x, L.y, L.w, L.h); });
  shown.rooms.forEach((k, i) => { const L = art.rooms[k].layer; g.drawImage(imgs[2 + nP + i], L.x, L.y, L.w, L.h); });
  g.drawImage(artFogLayer(art, shown, imgs[1]), 0, 0);
  if (art.furniture) { const L = art.furniture; g.drawImage(imgs[2 + nP + nR], L.x, L.y, L.w, L.h); }

  // "you are here" ring + the grid map's pin / tick, in sheet units (inline stroke widths beat the grid CSS)
  const cur = fog.current && shown.rooms.includes(fog.current) ? art.rooms[fog.current] : null;
  let svg = cur ? `<circle class="am-here" cx="${cur.x}" cy="${cur.y}" r="${(R * 2.3).toFixed(1)}" style="stroke-width:${(R * 0.45).toFixed(1)}"/>` : "";
  MG.artMarks(art, shown.rooms, marks.graded, marks.solved).forEach(m => {
    const r = R * 1.5, a = MG.esc(m.key);
    svg += m.kind === "tick"
      ? `<g class="rmmark rm-tick" data-room="${a}"><circle cx="${m.x}" cy="${m.y}" r="${r.toFixed(1)}" style="stroke-width:${(R * 0.2).toFixed(1)}"/>`
        + `<path d="M ${(m.x - r * 0.5).toFixed(1)} ${m.y} l ${(r * 0.37).toFixed(1)} ${(r * 0.37).toFixed(1)} l ${(r * 0.63).toFixed(1)} ${(-r * 0.75).toFixed(1)}" style="stroke-width:${(R * 0.28).toFixed(1)}"/></g>`
      : `<g class="rmmark rm-pin" data-room="${a}"><circle cx="${m.x}" cy="${m.y}" r="${r.toFixed(1)}" style="stroke-width:${(R * 0.25).toFixed(1)}"/>`
        + `<circle class="rmpindot" cx="${m.x}" cy="${m.y}" r="${(r * 0.38).toFixed(1)}"/></g>`;
  });

  const vp = card.querySelector(".artmap-vp"), stage = card.querySelector(".artmap-stage");
  const wait = card.querySelector(".artmap-wait"); if (wait) wait.remove();
  stage.style.width = W + "px"; stage.style.height = H + "px";
  stage.appendChild(cv);
  stage.insertAdjacentHTML("beforeend", `<svg class="artmap-marks" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${svg}</svg>`);
  card.querySelector(".maplegend").innerHTML = (cur ? `<span class="mk-here"></span> where you are` : "")
    + (marks.graded.length ? `<span class="mk-pin"></span> a puzzle waits here<span class="mk-tick"></span> solved` : "");
  card.dataset.rooms = shown.rooms.join(" ");        // what is drawn (tests read these)
  card.dataset.paths = shown.paths.join(" ");

  const size = () => [vp.clientWidth || Math.max(200, innerWidth - 40), vp.clientHeight || Math.max(200, innerHeight * 0.6)];
  let v = null;
  const apply = nv => {
    v = nv;
    stage.style.transform = `translate(${v.tx}px, ${v.ty}px) scale(${v.s})`;
    vp.dataset.scale = v.s.toFixed(4); vp.dataset.tx = v.tx.toFixed(1); vp.dataset.ty = v.ty.toFixed(1);
  };
  const home = () => { const [w, h] = size(); apply(MG.artInitialView(art, cur ? fog.current : null, w, h)); };
  const whole = () => { const [w, h] = size(); apply(MG.artClampView(art, { s: 0, tx: 0, ty: 0 }, w, h)); };
  const zoom = (f, cx, cy) => { const [w, h] = size(); apply(MG.artZoomAt(art, v, f, cx == null ? w / 2 : cx, cy == null ? h / 2 : cy, w, h)); };
  home();

  // drag to pan, two fingers to pinch, wheel to zoom about the cursor
  const pts = new Map();
  let last = null;
  const gesture = () => {
    const a = [...pts.values()], n = a.length;
    const cx = a.reduce((s, p) => s + p[0], 0) / n, cy = a.reduce((s, p) => s + p[1], 0) / n;
    return { n, cx, cy, d: n >= 2 ? Math.hypot(a[0][0] - a[1][0], a[0][1] - a[1][1]) : 0 };
  };
  vp.addEventListener("pointerdown", e => {
    try { vp.setPointerCapture(e.pointerId); } catch (_) { /* synthetic pointer */ }
    pts.set(e.pointerId, [e.clientX, e.clientY]); last = gesture(); e.preventDefault();
  });
  vp.addEventListener("pointermove", e => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, [e.clientX, e.clientY]);
    const now = gesture();
    if (last && now.n === last.n) {
      const [w, h] = size(), rect = vp.getBoundingClientRect();
      const moved = { s: v.s, tx: v.tx + now.cx - last.cx, ty: v.ty + now.cy - last.cy };
      apply(now.n >= 2 && last.d > 0
        ? MG.artZoomAt(art, moved, now.d / last.d, now.cx - rect.left, now.cy - rect.top, w, h)
        : MG.artClampView(art, moved, w, h));
    }
    last = now;
  });
  const lift = e => { pts.delete(e.pointerId); last = pts.size ? gesture() : null; };
  vp.addEventListener("pointerup", lift);
  vp.addEventListener("pointercancel", lift);
  vp.addEventListener("wheel", e => {
    e.preventDefault();
    const rect = vp.getBoundingClientRect();
    zoom(Math.exp(-e.deltaY * 0.0015), e.clientX - rect.left, e.clientY - rect.top);
  }, { passive: false });
  card.querySelector(".artmap-ctl").addEventListener("click", e => {
    const z = e.target.closest("button") && e.target.closest("button").dataset.z;
    if (z === "in") zoom(1.4); else if (z === "out") zoom(1 / 1.4); else if (z === "here") home(); else if (z === "all") whole();
  });
  if (!cur) card.querySelector('[data-z="here"]').remove();
  const onResize = () => { const [w, h] = size(); apply(MG.artClampView(art, v, w, h)); };
  addEventListener("resize", onResize);
  _modalTeardown = () => removeEventListener("resize", onResize);
  card.dataset.state = "ready";
}

// --- Three-phase portals (opt-in: SCENARIO.stonePortals) --------------------------------------------
// A forward arch is ASLEEP (black) until the analysis (primary puzzle) is solved -> AWAKENED (a dim
// starfield kindles in the arch) -> UNLOCKED (open galaxy, walkable) once its keypad lock is keyed.
// Everything here is gated on SCENARIO.stonePortals so no other scenario's behaviour changes.
// A hotspot hidden by `shownWhen` is not in the room right now, so it can be neither the room's forward
// door nor the door we turn to face on entry (canyon: the dry hall must not face the flooded-state escape
// door, which would leave the only live exit, the ladder, off-screen).
const isShown = h => condOK(h.shownWhen);
function forwardDoor(r) {
  return (r.hotspots || []).find(h => h.type === "door" && isShown(h) && (h.direction || "forward") === "forward") || null;
}
function portalUnlocked(r) {            // show the open panorama + make the forward door walkable
  const fd = forwardDoor(r);
  return fd ? doorIsOpen(fd, r) : isPrimarySolved(r);
}
function portalAwakened(r) {            // analysis solved (or a pre-awakened room), keypad not yet
  return !!(SCENARIO && SCENARIO.stonePortals) && (r.preAwakened || isPrimarySolved(r)) && !portalUnlocked(r);
}

// yaw of a room's forward (closed) door hotspot, so we can face it on entry; 0 if none.
// Prefer a forward door; fall back to whatever door exists (a room may have only a back door).
function doorYaw(r) {
  const c = r.wrap || { haov: 360, vaov: 90 };
  const doors = (r.hotspots || []).filter(h => h.type === "door" && Array.isArray(h.box) && isShown(h));
  const door = doors.find(h => (h.direction || "forward") === "forward") || doors[0];
  return door ? boxToYP(door.box, c).yaw : 0;
}

// The yaw to face on walking into room r from room `fromKey`: the way out (shared/entry_facing.js). Call after
// roomIdx is set to r, since a legacy back door with no `to` resolves against the current room.
function arrivalYaw(r, fromKey) {
  const c = r.wrap || { haov: 360, vaov: 90 };
  const doors = (r.hotspots || []).filter(h => h && h.type === "door" && Array.isArray(h.box));
  return entryYaw(doors, fromKey, {
    targetKey: h => { const j = resolveDoorTarget(h, doorNav(h).direction); return j >= 0 ? SCENARIO.rooms[j].key : null; },
    isShown, yawOf: h => boxToYP(h.box, c).yaw, haov: c.haov, fallback: doorYaw(r),
    // a dead end faces what it holds (entry_facing.js): every shown, boxed, non-door, non-ambient hotspot
    featureYaws: (r.hotspots || []).filter(h => h && h.type !== "door" && h.type !== "ambient"
      && Array.isArray(h.box) && isShown(h)).map(h => boxToYP(h.box, c).yaw),
  });
}

// arriveYaw: keep the player's gaze (a portal transit). fromKey: the room walked in from by a door, so the
// player faces the way out (arrivalYaw); with neither (game start, a ride, a jump) face the forward door.
function startRoom(i, arriveYaw, fromKey) {
  if (riding) cancelRide();          // a test-play jump mid-ride: drop the ride, don't arrive anywhere
  transiting = null;                 // ...and likewise a portal transit (its loop stops with the viewer rebuild)
  stopRoomSfx();                   // stop the previous room's ambience + restore music volume
  clearStateFade();                // a crossfade snapshot belongs to the room it was taken in
  roomIdx = i; room = SCENARIO.rooms[i];
  if (room && room.key) visitedRooms.add(room.key);   // mark entered (so a puzzle-less junction's entry card won't re-show)
  // A `dial` may declare `resetOnEnter` (+ its `default` value): entering the room returns the lever to that
  // default so the space always starts in a known state — the monorail drive-lever snaps back to "neutral"
  // (car still, door shut) every time you board. Dials WITHOUT the flag (the cross-referencing mapview dials)
  // keep persisting across rooms as before. Must run before basePanorama/doorYaw so the door reads shut.
  (room && room.hotspots || []).forEach(h => {
    if (h && h.type === "dial" && h.resetOnEnter) gameState[h.key || h.id] = h.default;
  });
  applyFx();                         // setting-matched environment overlays (scenario.fx + room.fx)
  applyHeading();                    // the vessel's bearing in this room, if the room declares one
  // Re-entry: a room already solved (reached again via a back door) opens in its solved state —
  // open panorama, forward door live, puzzle short-circuits as done.
  solved = !!(room.key && solvedRooms.has(room.key));
  $("#hudroom").textContent = room.title || "";
  tpEditable($("#hudroom"), () => room.title || "",
             v => { room.title = v; return tpPersist("/api/room-patch", { roomKey: room.key, fields: { title: v } }); });
  const openState = portalUnlocked(room);   // open panorama once the room's FORWARD door is actually open (its gate solved) — generalised from `solved` 2026-07-31 so a door gated on a SECONDARY lock (airship room2's bridge hatch) opens the art at the right moment; a no-op where the forward door gates on the primary
  const img = basePanorama(room, openState);
  buildViewer(img, arriveYaw != null ? arriveYaw : arrivalYaw(room, fromKey));   // the way out (or the forward door)
  preloadTransits(room);             // fetch this room's portal-transit clips now, so walking through doesn't wait
  armFinale(room);                   // a room `finale` starts its countdown (or a previous room's is dropped)
  startRoomSfx(room);            // start this room's sound effect(s) (+ optional music duck)
  updateEnvironment();               // progressive heel/sickness reflect current state (persist across rooms)
  if (room.outro) runOutro(room.outro);   // the day's end (bathhouse): look, fade to black, back to the start
}

// Re-render the current room's viewer in place (same room, no sfx churn, no entry card) — used when a
// world-state lever flips a switch-door so its composited state view updates live. Preserves the current
// yaw so the view doesn't jump.
function rerenderCurrentRoom() {
  if (!room) return;
  let yaw = doorYaw(room);
  try { if (viewer && typeof viewer.getYaw === "function") yaw = viewer.getYaw(); } catch (e) {}
  buildViewer(basePanorama(room, portalUnlocked(room)), yaw);
}

// Re-fit on resize / screen change. vaov cannot be changed on a live pannellum viewer, so the room is
// re-rendered — but only when the aspect actually moved enough to matter (>2%), and debounced, so
// dragging a window edge doesn't rebuild the scene on every pixel.
let _lastAspect = (window.innerWidth || 1) / (window.innerHeight || 1), _fitTimer = null;
window.addEventListener("resize", () => {
  if (!wrapFitOn()) return;
  clearTimeout(_fitTimer);
  _fitTimer = setTimeout(() => {
    const a = (window.innerWidth || 1) / (window.innerHeight || 1);
    if (Math.abs(a - _lastAspect) / _lastAspect < 0.02) return;
    _lastAspect = a;
    if (riding || transiting) return;  // the ride / a portal transit owns the viewer; arrival re-renders at the new fit anyway
    if (room && viewer) rerenderCurrentRoom();
  }, 250);
});

// Ambient particles behind the card on an entry screen, chosen by scenario.ambient
// ("fireflies" | "snow" | "embers" | "leaves" | "dust" | "rain" | "rays" | "streams" | "bokeh" | "none"); ANY other value falls through to fireflies.
// Each particle gets a random position/size/timing (negative animation-delay starts it mid-cycle) so the field
// moves organically. Decorative; GitHub-Pages-safe.
// NB: these render ONLY on the landing screen, the per-room `entry` interstitial and the submission screen —
// never over the panorama. So `ambient` is entry/bookend dressing; in-room atmosphere lives in the scene art.
function spawnParticles(parent, kind, n) {
  if (!parent || parent.querySelector(".particles")) return;   // once per screen
  const layer = document.createElement("div"); layer.className = "particles";
  // streams: 3-4 fall-lines spread across the width, kept clear of the very edges
  const nFalls = 3 + Math.floor(Math.random() * 2);
  const falls = Array.from({ length: nFalls }, (_, k) => 8 + (k + 0.5) * (84 / nFalls) + (Math.random() - 0.5) * 10);
  for (let i = 0; i < n; i++) {
    const f = document.createElement("span");
    if (kind === "snow") {
      const drifts = ["snowFall", "snowFall2", "snowFall3"];
      const size = (2 + Math.random() * 4).toFixed(1);         // 2–6px flakes
      const fd = 15 + Math.random() * 13;                      // 15–28s fall (gentle, slow drift)
      f.className = "snowflake";
      f.style.left = (Math.random() * 100).toFixed(2) + "%";
      f.style.width = f.style.height = size + "px";
      f.style.opacity = (0.5 + Math.random() * 0.5).toFixed(2);
      f.style.animation = `${drifts[i % drifts.length]} ${fd.toFixed(1)}s linear ${(-Math.random() * fd).toFixed(1)}s infinite`;
    } else if (kind === "leaves") {
      const drifts = ["leafBlow", "leafBlow2", "leafBlow3"];
      const size = (9 + Math.random() * 9).toFixed(1);        // 9–18px leaves
      const fd = 9 + Math.random() * 8;                        // 9–17s crossing on the wind
      f.className = "leaf";
      f.style.left = (Math.random() * 100).toFixed(2) + "%";
      f.style.top = (Math.random() * 70).toFixed(2) + "%";     // scattered through the upper/mid field
      f.style.width = f.style.height = size + "px";
      f.style.opacity = (0.55 + Math.random() * 0.4).toFixed(2);
      f.style.animation = `${drifts[i % drifts.length]} ${fd.toFixed(1)}s linear ${(-Math.random() * fd).toFixed(1)}s infinite`;
    } else if (kind === "dust") {
      const drifts = ["dustDrift", "dustDrift2", "dustDrift3"];
      const size = (2.5 + Math.random() * 4).toFixed(1);      // 2.5–6.5px motes (was 1.5–4: too subtle, Lucas 2026-09-17)
      const fd = 20 + Math.random() * 18;                      // wander 20–38s: suspended, not falling
      const gd = 4 + Math.random() * 5;                        // glint 4–9s as it turns in the light
      f.className = "dustmote";
      f.style.left = (Math.random() * 100).toFixed(2) + "%";
      f.style.top = (Math.random() * 100).toFixed(2) + "%";    // hangs throughout the field, no source edge
      f.style.width = f.style.height = size + "px";
      f.style.animation =
        `${drifts[i % drifts.length]} ${fd.toFixed(1)}s ease-in-out ${(-Math.random() * fd).toFixed(1)}s infinite, ` +
        `dustGlint ${gd.toFixed(1)}s ease-in-out ${(-Math.random() * gd).toFixed(1)}s infinite`;
    } else if (kind === "rain") {
      // A SLOW DRIZZLE, not a downpour. These particles only ever draw on the landing, the entry card and
      // the submission screen — quiet screens with text on them — so the brief here is weather you read
      // THROUGH, not weather that competes with the words. The heavy version of this rain is the in-room
      // `fx-rain` overlay, which is a separate effect with its own CSS.
      // Still deliberately unlike snow, the only other kind that falls: snow is round and drifts sideways,
      // drizzle is a short 1px line falling almost straight, and the tilt stays narrow across the field so
      // it reads as ONE weather rather than as spray going in all directions.
      const drifts = ["rainFall", "rainFall2", "rainFall3"];
      const len = (6 + Math.random() * 8).toFixed(1);           // 6-14px — short strokes, not streaks
      const fd = 1.8 + Math.random() * 1.6;                      // 1.8-3.4s — unhurried; was 0.6-1.3s
      f.className = "raindrop";
      f.style.left = (Math.random() * 100).toFixed(2) + "%";
      f.style.height = len + "px";
      f.style.opacity = (0.16 + Math.random() * 0.26).toFixed(2);
      f.style.animation = `${drifts[i % drifts.length]} ${fd.toFixed(2)}s linear ${(-Math.random() * fd).toFixed(2)}s infinite`;
    } else if (kind === "streams") {
      // Threads of falling water, as off a ledge — waterfalls' landing. Strands are GROUPED around a few
      // fall-lines (real water leaves a lip in bundles, not evenly spaced like rain), and every fourth
      // particle is a mist puff billowing up at the foot of one of them. The strand itself never moves:
      // its striped gradient scrolls down inside it, which reads as water flowing rather than a bar falling.
      // Mist takes every 4th slot, so it must index the fall-lines by i/4 — `i % falls.length` would
      // park every puff under ONE line (i = 3, 7, 11… are all ≡ 3 mod 4) and starve that line of strands.
      const mist = i % 4 === 3;
      const fall = mist ? falls[Math.floor(i / 4) % falls.length] : falls[(i - Math.floor(i / 4)) % falls.length];
      if (mist) {
        const size = (160 + Math.random() * 140).toFixed(0);    // 160-300px diffuse spray
        const md = 6 + Math.random() * 5;                        // billow 6-11s
        f.className = "mistpuff";
        f.style.left = `calc(${(fall + (Math.random() - 0.5) * 6).toFixed(2)}% - ${size / 2}px)`;
        f.style.top = (74 + Math.random() * 16).toFixed(2) + "%";
        f.style.width = size + "px"; f.style.height = (size * 0.6).toFixed(0) + "px";
        f.style.setProperty("--mx", ((Math.random() - 0.5) * 6).toFixed(2) + "vw");
        f.style.animation = `mistBillow ${md.toFixed(1)}s ease-out ${(-Math.random() * md).toFixed(1)}s infinite`;
      } else {
        const w = (2 + Math.random() * 6).toFixed(1);           // 2-8px threads
        const fd = 0.7 + Math.random() * 0.9;                    // one 140px stripe cycle every 0.7-1.6s
        const sd = 3 + Math.random() * 4;                        // slow sway/swell 3-7s
        f.className = "waterstrand";
        f.style.left = (fall + (Math.random() - 0.5) * 7).toFixed(2) + "%";
        f.style.width = w + "px";
        f.style.opacity = (0.22 + Math.random() * 0.3).toFixed(2);
        f.style.animation =
          `streamFlow ${fd.toFixed(2)}s linear ${(-Math.random() * fd).toFixed(2)}s infinite, ` +
          `streamSway ${sd.toFixed(1)}s ease-in-out ${(-Math.random() * sd).toFixed(1)}s infinite`;
      }
    } else if (kind === "rays") {
      const drifts = ["rayDrift", "rayDrift2", "rayDrift3"];
      const tilt = (14 + Math.random() * 6).toFixed(1);       // 14–20deg: PARALLEL shafts, only a few deg apart
      const w = (34 + Math.random() * 78).toFixed(0);         // 34–112px wide bars
      const fd = 14 + Math.random() * 12;                      // slow sway 14–26s
      const bd = 8 + Math.random() * 7;                        // breathe 8–15s as cloud passes over
      f.className = "sunray";
      f.style.setProperty("--tilt", tilt + "deg");             // keyframes read this; see the CSS note
      f.style.left = (-10 + Math.random() * 115).toFixed(2) + "%";
      f.style.width = w + "px";
      f.style.animation =
        `${drifts[i % drifts.length]} ${fd.toFixed(1)}s ease-in-out ${(-Math.random() * fd).toFixed(1)}s infinite, ` +
        `rayBreathe ${bd.toFixed(1)}s ease-in-out ${(-Math.random() * bd).toFixed(1)}s infinite`;
    } else if (kind === "bokeh") {
      // Out-of-focus city lights, as seen through a lens racked to the foreground — heist's landing. Mostly
      // warm gold/amber (streetlamps, chandeliers) with a few cool blue-white (shop signs, harbour lights).
      // Depth is faked by tying blur and opacity to size: the BIG discs are the most out of focus, so they
      // are the softest and the dimmest; small ones are crisper and brighter. They hang and wander slowly
      // rather than fall or rise, and fade in and out as if lights were passing behind something.
      const pal = ["255,214,140", "255,214,140", "255,214,140", "255,184,112", "176,204,255"];
      const t = Math.random();                                 // 0 = near-focus, 1 = far out of focus
      const size = (20 + t * 44).toFixed(0);                   // 20–64px discs
      const fd = 28 + Math.random() * 22;                      // wander 28–50s
      const bd = 6 + Math.random() * 7;                        // fade in/out 6–13s
      f.className = "bokeh";
      f.style.setProperty("--bk", pal[Math.floor(Math.random() * pal.length)]);
      f.style.setProperty("--bkpeak", (0.55 - t * 0.25).toFixed(2));
      f.style.left = `calc(${(Math.random() * 100).toFixed(2)}% - ${size / 2}px)`;
      f.style.top = `calc(${(Math.random() * 100).toFixed(2)}% - ${size / 2}px)`;
      f.style.width = f.style.height = size + "px";
      f.style.filter = `blur(${(1 + t * 3.5).toFixed(1)}px)`;
      f.style.animation =
        `${["bokehDrift", "bokehDrift2", "bokehDrift3"][i % 3]} ${fd.toFixed(1)}s ease-in-out ${(-Math.random() * fd).toFixed(1)}s infinite, ` +
        `bokehBreathe ${bd.toFixed(1)}s ease-in-out ${(-Math.random() * bd).toFixed(1)}s infinite`;
    } else if (kind === "embers") {
      const drifts = ["ffFloat", "ffFloat2", "ffFloat3"];
      const size = (2 + Math.random() * 3).toFixed(1);        // 2–5px sparks
      const fd = 7 + Math.random() * 8;                        // drift 7–15s
      const pd = 1.6 + Math.random() * 2.2;                    // flicker 1.6–3.8s
      f.className = "ember";
      f.style.left = (Math.random() * 100).toFixed(2) + "%";
      f.style.top = (55 + Math.random() * 45).toFixed(2) + "%";   // rise from the lower half
      f.style.width = f.style.height = size + "px";
      f.style.animation =
        `${drifts[i % drifts.length]} ${fd.toFixed(1)}s ease-in-out ${(-Math.random() * fd).toFixed(1)}s infinite, ` +
        `ffPulse ${pd.toFixed(1)}s ease-in-out ${(-Math.random() * pd).toFixed(1)}s infinite`;
    } else {
      const drifts = ["ffFloat", "ffFloat2", "ffFloat3"];
      const size = (3 + Math.random() * 4).toFixed(1);         // 3–7px
      const fd = 9 + Math.random() * 10;                       // drift 9–19s
      const pd = 2.2 + Math.random() * 2.6;                    // pulse 2.2–4.8s
      f.className = "firefly";
      f.style.left = (Math.random() * 100).toFixed(2) + "%";
      f.style.top = (Math.random() * 100).toFixed(2) + "%";
      f.style.width = f.style.height = size + "px";
      f.style.animation =
        `${drifts[i % drifts.length]} ${fd.toFixed(1)}s ease-in-out ${(-Math.random() * fd).toFixed(1)}s infinite, ` +
        `ffPulse ${pd.toFixed(1)}s ease-in-out ${(-Math.random() * pd).toFixed(1)}s infinite`;
    }
    layer.appendChild(f);
  }
  parent.insertBefore(layer, parent.firstChild);
}

// ---- story-motif HUD (opt-in: scenario.hud = { kind:"infection", healAt?:"analysis"|"escape" }) ----
// A small in-room emblem that tracks the narrative — currently the alien-infection lesion: it pulses,
// SPREADS (grows) as analysis rooms are solved, and HEALS (fades away) at the cure. Purely cosmetic;
// no gate, no codec. Generalise `kind` for other scenarios' motifs.
const MOTIF_KINDS = ["infection", "vitals"];
const motifOn = () => SCENARIO.hud && MOTIF_KINDS.includes(SCENARIO.hud.kind);
function initMotif() {
  const m = $("#motifHud");
  if (!motifOn()) { m.style.display = "none"; return; }
  const kind = SCENARIO.hud.kind;
  m.className = "motif-" + kind;                    // reset any prior state (resolved) + set kind
  m.innerHTML = kind === "vitals" ? '<div class="vitals"></div>' : '<div class="lesion"></div>';
  m.style.transform = "";
  m.style.display = "block";
  updateMotif();
}
function updateMotif() {
  if (!motifOn()) return;
  const m = $("#motifHud");
  if (m.classList.contains("resolved")) return;
  // infection: the lesion SPREADS (grows) with each analysis room solved. vitals: a steady weak beat until cured.
  if (SCENARIO.hud.kind === "infection") {
    const solvedA = SCENARIO.rooms.filter(r => phaseOf(r) === "analysis" && solvedRooms.has(r.key)).length;
    m.style.transform = "scale(" + (1 + solvedA * 0.16) + ")";
  }
}
function healMotif() {
  if (motifOn()) $("#motifHud").classList.add("resolved");   // per-kind: lesion fades, vitals steadies + strengthens
}

// heading — the vessel's bearing in this room (2026-09-21, clouds / THE SHADOW CITY). Opt-in: `room.heading` is a
// compass bearing in degrees (0 = north, clockwise). A small dial under the top-right HUD turns its needle to
// that bearing and prints it, so a scenario whose PLACES are directions (clouds' ring of headings round the
// city, two of them a quarter-turn apart) lets the player FEEL the angle between rooms instead of being told.
// Absent ⇒ hidden, so every other scenario is unchanged. Pure display: nothing gates on it.
export function headingText(deg) {
  const d = ((Math.round(Number(deg)) % 360) + 360) % 360;
  return String(d).padStart(3, "0") + "°";
}
function applyHeading() {
  const hud = $("#headingHud"); if (!hud) return;
  const deg = room && room.heading;
  if (deg === undefined || deg === null || isNaN(Number(deg))) { hud.style.display = "none"; return; }
  hud.style.display = "";
  hud.querySelector(".hdgNeedle").style.transform = `rotate(${Number(deg)}deg)`;
  hud.querySelector(".hdgText").textContent = headingText(deg);
  hud.title = "Heading " + headingText(deg);
}

// fx — setting-matched environment overlays over the room (opt-in: scenario.fx and/or room.fx, an array
// of names: "flicker" | "frost" | "godrays" | "rain" | "dust" | "haze" | …). Data-driven: each name maps to
// a .fx-<name> CSS overlay in pano-player.css, so adding an effect is CSS-only. Gentle by design, never a
// horror strobe. Re-applied per room.
function applyFx() {
  const layer = $("#fxLayer"); if (!layer) return;
  layer.innerHTML = "";
  // An entry is EITHER a bare name (always on — the original form, unchanged) OR {fx, when}, whose `when`
  // runs through the same `condOK` grammar as door and puzzle gating. That is what lets weather arrive on
  // a story beat rather than being a constant: canyon's rain starts when the storm does, after the second
  // survey, and only in the rooms that are open to the sky.
  const entries = (SCENARIO.fx || []).concat((room && room.fx) || []);
  const names = [...new Set(entries
    .map(e => (typeof e === "string" ? e : (e && condOK(e.when) ? e.fx : null)))
    .filter(Boolean))];
  names.forEach(n => { const d = document.createElement("div"); d.className = "fx-" + n; layer.appendChild(d); });
}

// ---- progressive, state-driven ENVIRONMENT (opt-in; backward-compatible) ----------------------------
// Two effects that ride WORLD-STATE instead of a HUD emblem, so tension is felt in the scene itself:
//   • scenario.heel = { mode:"progressive", by:"analysis", toward:"left"|"right", maxDeg } — the ship
//     LISTS further to one side as graded analysis rooms are solved (0 → maxDeg at the last one). A plain
//     `heel:true` stays the constant nautical roll (no listing). Realised via the CSS var `--heel-base`
//     that the heelRoll keyframe rolls ±1.3° around.
//   • scenario.sickness = { ramp:"analysis", clearOn:"cure", maxDim } — a vignette that DEEPENS over the
//     practice rooms (0 → maxDim) then CLEARS when the cure completes (analysisComplete()). No health bar.
// Both recompute on every room-enter and every solve, so they persist across free-roam nav. Counts mirror
// analysisComplete()'s "built analysis room with a graded puzzle" set. Absent fields ⇒ no-op (unchanged).
function gradedAnalysisRooms() {
  return (SCENARIO.rooms || []).filter(r =>
    isBuilt(r) && phaseOf(r) === "analysis" && roomInRole(r, gameState.role) &&
    (r.hotspots || []).some(h => h.type === "puzzle"));
}
// pure (unit-testable): base list angle in deg for the current solve count
function heelBaseDeg(heel, solvedA, totalA) {
  if (!heel || typeof heel !== "object" || heel.mode !== "progressive" || !totalA) return 0;
  const maxDeg = Number(heel.maxDeg) || 6;
  return (heel.toward === "left" ? -1 : 1) * maxDeg * Math.min(1, solvedA / totalA);
}
// pure (unit-testable): sickness vignette opacity (0..maxDim), cleared when cured
function sicknessDim(sick, solvedPractice, totalPractice, cured) {
  if (!sick || typeof sick !== "object" || cured) return 0;
  const maxDim = (sick.maxDim != null) ? Number(sick.maxDim) : 0.5;
  return totalPractice ? +(maxDim * Math.min(1, solvedPractice / totalPractice)).toFixed(3) : 0;
}
function updateEnvironment() {
  const graded = gradedAnalysisRooms();
  const solvedA = graded.filter(r => solvedRooms.has(r.key)).length;
  if (SCENARIO.heel && typeof SCENARIO.heel === "object" && SCENARIO.heel.mode === "progressive") {
    const pano = $("#pano");
    if (pano) { pano.classList.add("heel"); pano.style.setProperty("--heel-base", heelBaseDeg(SCENARIO.heel, solvedA, graded.length).toFixed(2) + "deg"); }
  }
  const el = $("#sickness");
  if (SCENARIO.sickness && el) {
    const practice = graded.filter(r => !r.isBoss);        // the boss IS the cure — it clears, doesn't add
    const solvedP = practice.filter(r => solvedRooms.has(r.key)).length;
    const cured = (SCENARIO.sickness.clearOn === "cure") ? analysisComplete() : false;
    el.style.opacity = String(sicknessDim(SCENARIO.sickness, solvedP, practice.length, cured));
  }
}

// Optional per-room interstitial "loading" card (schema: room.entry — a string, or
// { title?, text?, button? }). Shown as you pass into a room; rooms with no `entry` go
// straight through. No x500 gate — that's only on the landing screen.
function showInterstitial(r, onContinue) {
  const e = r.entry;
  const text = !e ? "" : (typeof e === "string" ? e : (e.text || ""));
  const title = (e && typeof e === "object" && e.title) || r.title || "";
  if (!text) return onContinue();                    // nothing authored → skip the card
  // per-room ambient override on this interstitial (e.g. jungle fireflies vs. an underground room's none)
  const amb = r.ambient || SCENARIO.ambient || "fireflies";
  const load = $("#loading"); const oldP = load.querySelector(".particles"); if (oldP) oldP.remove();
  if (amb !== "none") spawnParticles(load, amb, particleCount(amb, false));
  $("#loadTitle").textContent = title;
  // normal play renders the entry's HTML; test-play shows the raw source so edits round-trip (not flattened)
  if (isTestPlay()) $("#loadText").textContent = text; else $("#loadText").innerHTML = text;
  // test-play: edit the entry card in place. Writes r.entry as an object {title,text,button}; persists it.
  const _tpEntry = patch => {
    const cur = (r.entry && typeof r.entry === "object") ? r.entry : (r.entry ? { text: String(r.entry) } : {});
    r.entry = { ...cur, ...patch };
    return tpPersist("/api/room-patch", { roomKey: r.key, fields: { entry: r.entry } });
  };
  tpEditable($("#loadTitle"), () => title, v => _tpEntry({ title: v }));
  tpEditable($("#loadText"), () => text, v => _tpEntry({ text: v }));
  $("#loadBtn").textContent = (e && e.button) || "Continue →";
  $("#loadBtn").onclick = () => { $("#loading").classList.remove("open"); onContinue(); };
  $("#loading").classList.add("open");
}

// Bake a dim starfield INTO the equirectangular texture at the forward arch's box, so it tracks the
// view perfectly and wraps to 360 (a DOM hotspot overlay stays flat and drifts as you rotate around).
function drawStarfield(ctx, bx, by, bw, bh) {
  const w = Math.max(2, Math.round(bw)), h = Math.max(2, Math.round(bh));
  const off = document.createElement("canvas"); off.width = w; off.height = h;
  const o = off.getContext("2d"); const cx = w / 2, cy = h / 2;
  const g = o.createRadialGradient(cx, cy, 0, cx, cy, Math.max(cx, cy));
  g.addColorStop(0, "rgba(40,70,130,0.85)"); g.addColorStop(0.55, "rgba(14,26,54,0.6)"); g.addColorStop(1, "rgba(6,10,24,0.15)");
  o.fillStyle = g; o.fillRect(0, 0, w, h);
  const n = Math.max(24, Math.round(w * h / 850));
  for (let i = 0; i < n; i++) {
    const sx = Math.random() * w, sy = Math.random() * h, r = Math.random() * 1.6 + 0.35;
    o.globalAlpha = 0.45 + Math.random() * 0.55;
    o.fillStyle = "rgb(" + (200 + (Math.random() * 55 | 0)) + "," + (215 + (Math.random() * 40 | 0)) + ",255)";
    o.beginPath(); o.arc(sx, sy, r, 0, 6.29); o.fill();
  }
  o.globalAlpha = 1;
  o.globalCompositeOperation = "destination-in";     // feather the edges so it isn't a hard rectangle
  const m = o.createRadialGradient(cx, cy, Math.min(cx, cy) * 0.35, cx, cy, Math.max(cx, cy));
  m.addColorStop(0, "rgba(0,0,0,1)"); m.addColorStop(0.82, "rgba(0,0,0,1)"); m.addColorStop(1, "rgba(0,0,0,0)");
  o.fillStyle = m; o.fillRect(0, 0, w, h);
  ctx.drawImage(off, bx, by);
}
function compositeAwakened(room, baseUrl, cb, onFail) {
  const fd = forwardDoor(room);
  if (!fd || !Array.isArray(fd.box)) return cb(baseUrl);
  const base = new Image();
  base.onload = () => {
    try {
      const w = base.naturalWidth || base.width, h = base.naturalHeight || base.height;
      const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
      const ctx = cv.getContext("2d"); ctx.drawImage(base, 0, 0);
      const b = fd.box; drawStarfield(ctx, b[0] * w, b[1] * h, (b[2] - b[0]) * w, (b[3] - b[1]) * h);
      cb(cv.toDataURL("image/png"));
    } catch (e) { console.error("awakened composite failed", e); cb(baseUrl); }
  };
  base.onerror = () => { cb(baseUrl); if (onFail) onFail(); };   // stars missing: buildViewer retries (pano_load_retry spec)
  base.src = baseUrl;
}
// --- Per-hotspot state variants (Phase 3 / Option 2) ------------------------------------------------
// A hotspot may carry `variants:[{state,when,box,panorama}]`. The ACTIVE variant per object is the last
// whose `when` (condOK) holds; multiple objects can be active at once. We composite each active
// variant's box region over the base panorama on a canvas, so independent object states render together.
// Inert for every room without variants (the vast majority) — activeVariants returns [] and buildViewer
// renders exactly as before.
function activeVariants(r) {
  const vs = pickActiveVariants(r.hotspots, condOK);
  // Per-door open art: a door carrying `openImage` composites (exactly like a variant — box region stamped
  // from a base-sized image) when it is open. `doorIsOpen` already handles per-door gating (each door's own
  // `requires` gate, back doors, cross-room availability), so MULTIPLE doors can be open at once, each
  // showing its own art, and the base panorama stays "all closed" (see basePanorama). Inert for rooms with
  // no `openImage` door (they use the legacy room-level `panoramaOpen` swap).
  const openDoors = (r.hotspots || [])
    .filter(h => h && h.type === "door" && h.openImage && Array.isArray(h.box) && doorIsOpen(h, r))
    .map(h => ({ box: h.box, panorama: h.openImage }));
  return openDoors.length ? vs.concat(openDoors) : vs;
}
// The base panorama for a room: the closed scene — UNLESS the room uses the legacy room-level
// `panoramaOpen` whole-scene swap (and has NO per-door `openImage`) and its forward door is open. A per-door
// room keeps the closed base and composites each open door (activeVariants). Guards the two mechanisms from
// double-opening if a room ever carries both.
function basePanorama(room, openState) {
  const perDoor = (room.hotspots || []).some(h => h && h.type === "door" &&
    (h.openImage || (Array.isArray(h.variants) && h.variants.some(v => v && v.panorama))));  // per-door open art OR a switch-door's state views
  return (openState && room.panoramaOpen && !perDoor) ? room.panoramaOpen : room.panorama;
}
function _loadImg(src) {
  return new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error("img " + src)); im.src = src; });
}
function compositeVariants(baseUrl, active, cb, onFail) {
  _loadImg(baseUrl).then(base => {
    const w = base.naturalWidth || base.width, h = base.naturalHeight || base.height;
    const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
    const ctx = cv.getContext("2d"); ctx.drawImage(base, 0, 0);
    return Promise.all(active.map(v => _loadImg(v.panorama).then(img => ({ v, img })))).then(loaded => {
      loaded.forEach(({ v, img }) => {
        const b = v.box, iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
        // Copy just this object's box region from the (base-sized) variant PNG onto the base canvas.
        // Source rect is taken from the variant's OWN dimensions so a size mismatch still maps correctly.
        ctx.drawImage(img,
          Math.round(b[0] * iw), Math.round(b[1] * ih), Math.round((b[2] - b[0]) * iw), Math.round((b[3] - b[1]) * ih),
          Math.round(b[0] * w),  Math.round(b[1] * h),  Math.round((b[2] - b[0]) * w),  Math.round((b[3] - b[1]) * h));
      });
      cb(cv.toDataURL("image/png"));
    });
  }).catch(e => {                                  // never block render on a bad variant: the base goes up now...
    console.error("variant composite failed", e); cb(baseUrl);
    if (onFail) onFail();                          // ...and buildViewer retries the composite (pano_load_retry spec)
  });
}
// --- Ambient cinemagraphs (Phase: living scenes) ----------------------------------------------------
// A hotspot may carry `cinemagraph:{box, video}` — a small looping video that animates ONLY its box over
// the (otherwise still) scene. At render time we draw the composited still base once per frame, stamp each
// cinemagraph's box region from its <video> (feathered), and feed the canvas to Pannellum with
// dynamic:true so it re-uploads each frame. Everything else — pan, hotspots, doors, variants — is
// unchanged. Inert for every room without a `cinemagraph` field (the vast majority).
let _stopLandingBackdrop = () => {};   // set when the landing screen mounts its backdrop
let _cineStop = null;   // tears down the current room's cinemagraph rAF + <video>s (set by startCinemagraph)
// Only the clips belonging to the backdrop actually on screen. A full-scene variant (Egypt's `night`
// wash) replaces the whole image, and a clip generated from the day scene would stamp day-lit motion
// onto it — so clips are matched to the state they were generated from (absent = the base scene). See
// variant_resolve.js → *Which cinemagraphs belong to the backdrop currently on screen*.
function activeCinemagraphs(r) {
  return pickCinemagraphs(r.hotspots, fullSceneState(activeVariants(r)));
}
function startCinemagraph(baseUrl, cines, yaw, live = () => true, onFail) {
  _loadImg(baseUrl).then(baseImg => {
    if (!live()) return;                               // a newer view (another room, a portal transit) has taken over
    const W = baseImg.naturalWidth || baseImg.width, H = baseImg.naturalHeight || baseImg.height;
    const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
    const ctx = cv.getContext("2d");
    const vids = cines.map(c => {
      const v = document.createElement("video");
      v.src = c.video; v.muted = true; v.loop = true; v.playsInline = true; v.autoplay = true;
      v.play().catch(() => {});
      return { v, box: c.box };
    });
    _renderViewer(cv, yaw, true);                       // dynamic:true → Pannellum re-uploads the canvas
    let raf = 0;
    const draw = () => {
      ctx.drawImage(baseImg, 0, 0, W, H);               // the crisp composited still, every frame
      vids.forEach(({ v, box }) => {
        if (v.readyState < 2) return;
        const [x0, y0, x1, y1] = box;
        // A WRAP box (x0 > x1) straddles the L/R seam: region [x0..1] ∪ [0..x1]. The clip was generated from a
        // rolled, contiguous crop (see cinemagraph_gen), so we feather the whole thing then draw it in TWO
        // slices — left part onto the right edge, right part onto the left edge. Normal boxes are one draw.
        // FULL-SCENE clip (box [0,0,1,1]) — the whole panorama animates, which is what the LTX pipeline
        // now renders (cine_scenario.py). Two reasons it needs its own path rather than falling through
        // the boxed one: the radial feather below fades a clip's EDGES into the still, which on a
        // full-frame clip means a soft oval of motion ringed by frozen corners; and the boxed path
        // allocates a temp canvas every clip every frame, which at 3072x1024 is an allocation storm.
        // Draw it straight over the base — no feather to hide (there is no surrounding still to blend
        // into) and no intermediate surface.
        if (x0 === 0 && y0 === 0 && x1 === 1 && y1 === 1) { ctx.drawImage(v, 0, 0, W, H); return; }
        const wrap = x0 > x1;
        const wfrac = wrap ? (1 - x0) + x1 : (x1 - x0), bh = (y1 - y0) * H, bw = wfrac * W;
        if (bw < 1 || bh < 1) return;
        const fc = document.createElement("canvas"); fc.width = Math.round(bw); fc.height = Math.round(bh);
        const fx = fc.getContext("2d");
        fx.drawImage(v, 0, 0, v.videoWidth, v.videoHeight, 0, 0, fc.width, fc.height);
        fx.globalCompositeOperation = "destination-in";  // feather edges → blends into the still, no seam
        const g = fx.createRadialGradient(fc.width/2, fc.height/2, Math.min(fc.width,fc.height)*0.12,
                                          fc.width/2, fc.height/2, Math.max(fc.width,fc.height)*0.62);
        g.addColorStop(0, "rgba(0,0,0,1)"); g.addColorStop(0.7, "rgba(0,0,0,1)"); g.addColorStop(1, "rgba(0,0,0,0)");
        fx.fillStyle = g; fx.fillRect(0, 0, fc.width, fc.height);
        if (!wrap) {
          ctx.drawImage(fc, x0 * W, y0 * H);
        } else {
          const leftW = Math.round((1 - x0) * W);          // right-edge slice width (feather intact at the seam)
          ctx.drawImage(fc, 0, 0, leftW, fc.height, x0 * W, y0 * H, leftW, fc.height);            // → right edge
          ctx.drawImage(fc, leftW, 0, fc.width - leftW, fc.height, 0, y0 * H, fc.width - leftW, fc.height);  // → left edge
        }
      });
      try { viewer && viewer.setUpdate && viewer.setUpdate(true); } catch (e) {}
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    _cineStop = () => { cancelAnimationFrame(raf); vids.forEach(({ v }) => { try { v.pause(); v.removeAttribute("src"); v.load(); } catch (e) {} }); };
  }).catch(e => {                                   // the still goes up now; the clip comes back on buildViewer's retry
    console.error("cinemagraph start failed", e);
    if (live()) { _renderViewer(baseUrl, yaw); if (onFail) onFail(); }
  });
}
// VIEW GENERATIONS. A room view is built asynchronously (composite the awakened stars, then the variants, then
// load the clip) and only then handed to _renderViewer. On a slow connection that can land SECONDS later, after
// the player has already walked into a portal transit (or another room), and it used to paint the stale room
// over the live view: the transit's clip and sound kept running underneath an old picture (henges, 2026-10-15,
// on a phone). Each buildViewer / transit takes a new generation; a continuation whose generation is no longer
// current drops itself. Pinned by tests/e2e/portal_transit.spec.js ("a slow room redraw").
let _viewGen = 0;
// SLOW STATE FADE (2026-10-22, Seedfall's first snow; opt-in by `SCENARIO.stateFadeMs`): when the room's whole-scene
// state changes while the player stands in it (a solve bringing the snow), the old view is frozen as a picture over
// the panorama (Pannellum's own render-to-image, which it uses for its scene fades), the new state is built under it,
// and the picture fades out over stateFadeMs once the new view has loaded AND no modal or card is covering the scene,
// so the change is seen rather than happening behind the answer box. Room entries and same-state rebuilds snap.
let _lastScene = null;
const FADE_CAP_MS = 12000;
function clearStateFade() { document.querySelectorAll("img.state-fade").forEach(p => p.remove()); }
function stateFade() {
  const ms = +SCENARIO.stateFadeMs || 0, key = room && room.key, st = roomSceneState(room), prev = _lastScene;
  _lastScene = { key, state: st };
  if (_blackFade) { _blackFade = false; return; }        // a fade through black is already covering this change
  if (!ms || !viewer || !prev || prev.key !== key || prev.state === st) return;
  try { if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return; } catch (e) {}
  let url = null;
  try {
    const d = Math.PI / 180;
    url = viewer.getRenderer().render(viewer.getPitch() * d, viewer.getYaw() * d, viewer.getHfov() * d, { returnImage: true });
  } catch (e) {}
  if (!url) return;
  const old = viewer, r = $("#pano").getBoundingClientRect(), pic = new Image();
  pic.className = "state-fade"; pic.src = url;
  pic.style.cssText = `position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;z-index:5;pointer-events:none;opacity:1`;
  // Inside the game screen, right after #pano — NOT on <body>. #screen2 is position:fixed, so it is its own
  // stacking context: a body-level z-index:5 picture painted over the WHOLE screen, dial box included, while
  // `go` below waited for that box to close — a frozen game until the cap (diamonds lock 1, 2026-11-06).
  $("#pano").after(pic);
  const t0 = performance.now();
  // FAIL-SAFE (2026-11-06): the snapshot is a full-screen still over the live view, so if it never lifts the
  // game looks frozen — no panning, no hotspots (diamonds lock 1 in Firefox on the Mac). Whatever holds it,
  // it goes after FADE_CAP_MS, with a console warning naming what held it. Regression: e2e/state_fade_cap.spec.js
  const go = () => {
    if (!pic.isConnected) return;
    let ready = false; try { ready = viewer !== old && viewer.isLoaded && viewer.isLoaded(); } catch (e) {}
    const covered = $("#modal").classList.contains("open") || $("#loading").classList.contains("open");
    const waited = performance.now() - t0;
    if (waited >= FADE_CAP_MS) {
      console.warn("state fade: snapshot held " + Math.round(waited) + " ms, lifting it", JSON.stringify({
        ready, sameViewer: viewer === old, modal: $("#modal").classList.contains("open"),
        loading: $("#loading").classList.contains("open") }));
    } else if ((!ready && waited < 8000) || covered) return setTimeout(go, 100);
    pic.style.transition = `opacity ${ms}ms ease-in-out`;
    requestAnimationFrame(() => requestAnimationFrame(() => { pic.style.opacity = "0"; }));
    setTimeout(() => pic.remove(), ms + 150);
  };
  setTimeout(go, 100);
}
// FADE THROUGH BLACK on a dial throw (opt-in per dial: `fadeBlackMs`; bathhouse's lake train, 2026-10-25,
// Lucas: "fade out of one and into another"). The screen fades to black over ms, the room re-renders into its
// new state under the black, and the black lifts once the NEW viewer has loaded and revealed. It replaces the
// scenario's crossfade (stateFadeMs) for that one change, which `_blackFade` tells stateFade to skip.
let _blackFade = false;
function fadeThroughBlack(ms, change) {
  let reduce = false;
  try { reduce = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches); } catch (e) {}
  if (reduce || !ms) return change();
  const veil = document.createElement("div");
  veil.className = "black-fade";
  veil.style.cssText = `position:fixed;inset:0;background:#000;z-index:6;pointer-events:all;opacity:0;transition:opacity ${ms}ms ease-in-out`;
  document.body.appendChild(veil);
  requestAnimationFrame(() => requestAnimationFrame(() => { veil.style.opacity = "1"; }));
  setTimeout(() => {
    const old = viewer, t0 = performance.now();
    _blackFade = true;
    change();
    const lift = () => {
      let ready = false;
      try { ready = viewer !== old && viewer.isLoaded && viewer.isLoaded() && $("#pano").style.opacity === "1"; } catch (e) {}
      if (!ready && performance.now() - t0 < 8000) return setTimeout(lift, 100);
      veil.style.opacity = "0";
      setTimeout(() => veil.remove(), ms + 150);
    };
    setTimeout(lift, 150);
  }, ms + 50);
}
// FLY (opt-in per door: `fly: true`; bathhouse's sky, 2026-11-16, Lucas: "like you're flying out one of the windows").
// The view rushes forward (the panorama zooms in) as a pale dusk-sky veil rises over it; the next room loads under the
// veil, which then clears. Like fadeThroughBlack, the veil lifts once the NEW viewer has loaded (or a card has opened
// over it), and never later than 8 s. prefers-reduced-motion walks straight through.
const FLY_MS = 900;
function flyThrough(go, ms = FLY_MS) {
  let reduce = false;
  try { reduce = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches); } catch (e) {}
  if (reduce) return go();
  const veil = document.createElement("div");
  veil.className = "fly-veil";
  veil.style.cssText = `position:fixed;inset:0;z-index:6;pointer-events:all;opacity:0;transition:opacity ${ms}ms ease-in;` +
    "background:radial-gradient(ellipse at center,#fffaf2 0%,#f6e3ea 40%,#c9b6e0 75%,#8f7fc0 100%)";
  document.body.appendChild(veil);
  try { if (viewer && viewer.setHfov) viewer.setHfov(Math.max(25, viewer.getHfov() * 0.35), ms); } catch (e) {}
  requestAnimationFrame(() => requestAnimationFrame(() => { veil.style.opacity = "1"; }));
  setTimeout(() => {
    const old = viewer, t0 = performance.now();
    go();
    const lift = () => {
      let ready = false;
      try { ready = viewer !== old && viewer.isLoaded && viewer.isLoaded() && $("#pano").style.opacity === "1"; } catch (e) {}
      const card = $("#modal").classList.contains("open");
      if (!ready && !card && performance.now() - t0 < 8000) return setTimeout(lift, 100);
      veil.style.transition = `opacity ${ms}ms ease-out`;
      veil.style.opacity = "0";
      setTimeout(() => veil.remove(), ms + 150);
    };
    setTimeout(lift, 150);
  }, ms + 50);
}
// A PANORAMA THAT FAILS TO LOAD IS RETRIED, AND NEVER STRANDS THE PLAYER (2026-11-25, lair playthrough). Pannellum
// attaches markers only after a successful load, so one failed request (campus wifi, a slow phone) left a room with
// no hotspots and no way on but a reload, which wipes the whole graded run. Now a failed view — pannellum's own load,
// or a state-variant image the composite needs — is rebuilt after PANO_RETRY_MS[n] (same view generation, so a newer
// view drops it, and never mid-ride or mid-transit); after the last retry a small "Try again" control re-runs the
// build in place, keeping all run state. A variant failure still renders the base art at once, as before, so the
// markers are up throughout. Pinned by tests/e2e/pano_load_retry.spec.js.
const PANO_RETRY_MS = [800, 2000];
let _panoLoad = null;                 // { gen, img, yaw, at, attempt, failed } for the view being built
function _clearPanoRetry() { const el = document.getElementById("panoRetry"); if (el) el.remove(); }
function _panoLoadFailed(gen, what) {
  const L = _panoLoad;
  if (!L || L.gen !== gen || gen !== _viewGen || room !== L.at) return;    // a newer view has taken over
  if (what === "pano") $("#pano").classList.add("pano-load-failed");      // hide pannellum's raw error (a URL)
  if (L.failed) return;               // one report per attempt (a variant fallback whose base then fails too)
  L.failed = true;
  const yawNow = () => { try { if (viewer && viewer.getYaw) return viewer.getYaw(); } catch (e) {} return L.yaw; };
  if (L.attempt < PANO_RETRY_MS.length) {
    console.warn("view load failed (" + what + "), retrying", L.attempt + 1, "of", PANO_RETRY_MS.length);
    return setTimeout(() => {
      if (gen !== _viewGen || room !== L.at || riding || transiting) return;
      buildViewer(L.img, yawNow(), L.attempt + 1);
    }, PANO_RETRY_MS[L.attempt]);
  }
  _clearPanoRetry();
  const box = document.createElement("div");
  box.id = "panoRetry";
  const msg = document.createElement("span"); msg.setAttribute("role", "alert"); msg.textContent = "This view didn't load.";
  const btn = document.createElement("button"); btn.type = "button"; btn.textContent = "Try again";
  btn.onclick = () => {
    _clearPanoRetry();
    if (gen !== _viewGen || room !== L.at || riding || transiting) return;
    buildViewer(L.img, yawNow());
  };
  box.append(msg, btn);
  ($("#screen2") || document.body).appendChild(box);   // inside the game screen's stacking context, under any modal
  const typing = document.activeElement && document.activeElement.matches("input, textarea, [contenteditable]");
  if (!typing) btn.focus({ preventScroll: true });     // never pull focus out of the console or the notebook
}
function buildViewer(img, yaw = 0, attempt = 0) {
  if (!attempt) _clearPanoRetry();    // a fresh view (another room, a solve, Try again) drops the old control
  syncRoomSfx();   // the backdrop may have changed state (a solve flipping the scene to night) — follow it with sound
  stateFade();
  const gen = ++_viewGen, live = () => gen === _viewGen;
  _panoLoad = { gen, img, yaw, at: room, attempt, failed: false };
  const withCinemagraph = url => {
    if (!live()) return;
    const cines = activeCinemagraphs(room);
    if (!cines.length) return _renderViewer(url, yaw);   // no cinemagraph → static render (all existing rooms)
    startCinemagraph(url, cines, yaw, live, () => _panoLoadFailed(gen, "clip"));
  };
  const withVariants = url => {
    if (!live()) return;
    const active = activeVariants(room);
    if (!active.length) return withCinemagraph(url);     // no variants → straight to cinemagraph check
    compositeVariants(url, active, withCinemagraph, () => _panoLoadFailed(gen, "variant"));
  };
  // Awakened portal: bake the starfield into the texture so it tracks + wraps (see compositeAwakened),
  // THEN stamp any active variants, THEN run any ambient cinemagraphs on top of that composited base.
  if (SCENARIO.stonePortals && portalAwakened(room) && img === room.panorama) {
    return compositeAwakened(room, img, withVariants, () => _panoLoadFailed(gen, "stars"));
  }
  withVariants(img);
}
function _renderViewer(img, yaw = 0, dynamic = false, bare = false) {   // bare: no markers (THE RIDE)
  // Stop any prior room's cinemagraph rAF + <video>s before we tear down its viewer (else the loop keeps
  // drawing into a destroyed viewer). No-op for non-cinemagraph rooms.
  if (_cineStop) { try { _cineStop(); } catch (e) {} _cineStop = null; }
  // Snapshot music position: tearing down + rebuilding the WebGL viewer can interrupt/reset the
  // background loop on some browsers. We restore it once the new scene is in (see `reveal`), so a
  // door-swap rebuild can't make the music jump back to the start.
  const musicPos = (music && !music.paused) ? music.currentTime : -1;
  if (viewer) { try { viewer.destroy(); } catch (e) {} }
  // A built room should carry a tuned `wrap`, but a room committed before its wrap was
  // saved (harness "Send to room" with no wrap.json) is built:true + panorama with NO wrap.
  // Guard so that case degrades to a sane pseudo-360 instead of a TypeError on `c.pitch`.
  const c = fitWrap(room.wrap || { haov: 360, vaov: 90 });
  tpWrapCfg = c;                      // test-play hotspot drag needs the same projection the markers used
  const p = c.pitch || 0, f = c.hfov || 110;
  // Build hotspots up front and pass them in the config (the reliable path on a
  // static, non-draggable viewer — addHotSpot-after-load leaves them unpositioned).
  // `ambient` hotspots are decoration-only: they carry a cinemagraph (composited by activeCinemagraphs,
  // independent of markers) but get NO player marker/ring and aren't clickable. Every other type gets a marker.
  // `shownWhen` (2026-09-18, canyon): a hotspot that exists only in one world state of the room — the
  // dry hall's ladder before the flood, the escape lock after it. False ⇒ no marker at all (unlike
  // `availableWhen`, which keeps the marker and answers with a `lockedBody`). Absent ⇒ always shown.
  const hotSpots = (bare ? [] : (room.hotspots || [])).filter(h => h.type !== "ambient" && isShown(h)).map(h => {
    const { yaw, pitch } = boxToYP(h.box, c);
    // Every marker also carries `hs-<id>`, so a hotspot is addressable by WHICH ONE IT IS rather than by
    // its position among its siblings. Pannellum puts no id on the div, so a test/stylesheet otherwise has
    // to count markers — and an nth() index silently means a different door the moment a room is
    // re-authored or the viewer rebuilds mid-composite (cost a debugging round, 2026-08-27).
    let cssClass = "hsmark " + h.type + (h.id ? " hs-" + String(h.id).replace(/[^\w-]/g, "_") : "");
    if (h.type === "door") { cssClass += doorIsOpen(h, room) ? " open" : " locked"; if ((h.direction || "forward") === "forward" && portalAwakened(room)) cssClass += " awakened"; }
    if (h.type === "dial" && h.mode === "pull") cssClass += " pullcord" + (BELL.isOn(gameState, BELL.pullKey(h)) ? " pulled" : "");
    if ((h.type === "puzzle" || h.type === "lock" || h.type === "grid" || h.type === "ledger") && solvedGates.has(gateKey(room.key, h.id))
        && (!PQ.isSeriesSlot(h, SCENARIO) || PQ.queueComplete(SCENARIO.puzzleQueue, queueSolved))) cssClass += " done";   // a series slot is done only when the ladder is
    return { id: h.id, yaw, pitch, cssClass, clickHandlerFunc: onHotspot, clickHandlerArgs: h };
  });
  // (Awakened starfield is now baked into the texture by compositeAwakened — no DOM overlay hotspot.)
  // No up/down / no zoom is enforced by disabling drag + zoom and only moving yaw
  // via the arrows — NOT by min===max pitch/hfov locks (those break hotspot projection).
  const stage = $("#pano");
  // hidden until the new scene loads, so no white/blank flash — except across THE RIDE's own viewer swaps
  // (departure, arrival), where a dip to black between two frames of the same cab reads as a glitch.
  if (!_keepStage) stage.style.opacity = "0";
  _keepStage = false;
  stage.classList.remove("pano-load-failed");   // a new viewer replaces any error a failed one left up
  viewer = pannellum.viewer("pano", {
    type: "equirectangular", panorama: img, dynamic: dynamic,
    haov: c.haov, vaov: c.vaov, vOffset: c.vOffset || 0,
    hfov: f, pitch: p, yaw,
    autoLoad: true, showControls: false, autoRotate: 0,
    // A full-sphere room is the one place looking UP matters (the sky IS the scene), so it alone is
    // draggable; every other room keeps the yaw-only arrows (see the comment above).
    draggable: !!c.sphere, mouseZoom: false, doubleClickZoom: false,
    keyboardZoom: false, disableKeyboardCtrl: true,
    hotSpots: hotSpots,
    backgroundColor: [0.02, 0.05, 0.09],
  });
  const reveal = () => {
    stage.style.opacity = "1";               // fade up from black once the panorama is in
    tpEnableHotspotDrag();                   // markers only exist once pannellum has rendered them
    renderDoorLabels();                      // ...and so do the door name-plates
    renderPuzzleLabels();                    // ...and the live stations' payout captions
    // If rebuilding the viewer interrupted the music (paused it, or reset it toward the start) while
    // it should be playing, resume from where it was — so the loop is continuous across a scene swap.
    if (music && musicOn && musicPos >= 0 && (music.paused || music.currentTime < musicPos - 1)) {
      try { music.currentTime = musicPos; } catch (e) {}
      music.play().catch(() => {});
    }
  };
  viewer.on("load", reveal);
  setTimeout(reveal, 1200);                   // safety net if 'load' doesn't fire (e.g. image error)
  // A room image that fails to load is retried by buildViewer (see PANO_RETRY_MS); clip canvases cannot fail this way.
  if (typeof img === "string") {
    const gen = _viewGen, mine = viewer;
    viewer.on("error", () => { if (viewer === mine) _panoLoadFailed(gen, "pano"); });
  }
}
const TURN = 45;
$("#prev").onclick = () => viewer && viewer.setYaw(viewer.getYaw() - TURN, 600);
$("#next").onclick = () => viewer && viewer.setYaw(viewer.getYaw() + TURN, 600);
// Left/right arrow keys press the ‹ › buttons. Only when that button is actually the topmost thing
// on screen (so a puzzle, notebook, map or lightbox over the room swallows the key) and focus is not
// in a text field or the R console.
document.addEventListener("keydown", e => {
  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.defaultPrevented) return;
  const t = e.target;
  if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
  const btn = $(e.key === "ArrowLeft" ? "#prev" : "#next");
  if (!btn || !viewer) return;
  const r = btn.getBoundingClientRect();
  if (!r.width || !r.height) return;
  const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  if (!top || !(top === btn || btn.contains(top))) return;
  e.preventDefault();
  btn.click();
});

function onHotspot(evt, h) {   // Pannellum calls clickHandlerFunc(event, clickHandlerArgs)
  try {
    if (riding || transiting) return;                 // THE RIDE / a portal transit: nothing is clickable until arrival
    if (h.type === "clue") return openClue(h);
    if (h.type === "plaque") return openPlaque(h);   // information only — no gate, no notebook
    if (h.type === "instrument") return openInstrument(h);   // read by eye — no gate, no notebook
    if (h.type === "station") return openStation(h);   // LIVE: the server deals a task of h.tier (never a gate)
    if (h.type === "deliver") return deliverLoad(h);   // LIVE: unload what you carry into the class total
    if (h.type === "backpack") return openBackpack(h); // LIVE: sign a tile, check out a bigger carry (bathhouse)
    if (h.type === "menu") return openMenu(h);         // LIVE: order a dish, solve its sum, the class clock gains time
    if (h.type === "lever") {
      // THE RIDE's one cab control (scenario.ride). Gated like a dial; see openLever.
      if (!condOK(h.availableWhen)) return openLocked(h);
      return openLever(h);
    }
    if (h.type === "dial") {
      // A dial may be GATED like a puzzle/lock (`availableWhen` + diegetic `lockedBody`) — the Pharos lamp
      // dial only becomes turnable once the lantern door's grid is solved. Undefined ⇒ always open, so
      // every existing mapview/mapping dial is unchanged.
      if (!condOK(h.availableWhen)) return openLocked(h);
      if (h.mode === "pull") return pullCord(h);      // bell-pull (#16): one click toggles, no modal
      return openDial(h);
    }
    if (h.type === "mapview") return openMapview(h);
    if (h.type === "puzzle") {
      // A SERIES queue slot is never spent by a solve, only by an exhausted queue (resolveSlot -> queueEmptyBody).
      if (!PQ.isSeriesSlot(h, SCENARIO) && solvedGates.has(gateKey(room.key, h.id))) return toast("You've already solved this one.");
      if (!condOK(h.availableWhen)) return openLocked(h);   // maze: puzzle gated by availableWhen (undefined ⇒ open)
      // DYNAMIC QUEUE: a slot serves the NEXT unsolved rung of the ladder rather than a fixed
      // puzzle, so order comes from the queue and not from where the player happens to be.
      if (h.queue && PQ.usesQueue(SCENARIO)) {
        const got = PQ.resolveSlot(SCENARIO.puzzleQueue, queueSolved, queueAssign,
                                   PQ.slotKey(room.key, h.id));
        if (!got) return toast(h.queueEmptyBody || "Nothing left to run here.");
        return openPuzzle(PQ.mergeSlot(h, got.puzzle), got.index);
      }
      return openPuzzle(h);
    }
    if (h.type === "lock") {
      if (solvedGates.has(gateKey(room.key, h.id))) return toast("The lock is already open.");
      if (!condOK(h.availableWhen)) return openLocked(h);   // e.g. the escape panel until the map is complete
      if (SCENARIO.stonePortals) {                     // a keypad behind an unsolved analysis is inert
        const pg = primaryGate(room);
        if (pg && pg.type === "puzzle" && pg.id !== h.id && !solvedGates.has(gateKey(room.key, pg.id)))
          return toast("This portal must be awakened first.");
      }
      return openLock(h);
    }
    if (h.type === "grid") {                          // matrix selector (#15) — the data-free grouping escape
      if (solvedGates.has(gateKey(room.key, h.id))) return toast("The cache-frame is already set.");
      if (!condOK(h.availableWhen)) return openLocked(h);
      return openGrid(h);
    }
    if (h.type === "ledger") {                        // deduction ledger (#9) — the classification escape
      if (solvedGates.has(gateKey(room.key, h.id))) return toast("The ledger is already closed.");
      if (!condOK(h.availableWhen)) return openLocked(h);
      return openLedger(h);
    }
    if (h.type === "elevmap") return openElevmap(h);   // transcription TOOL, never a gate
    if (h.type === "door") return handleDoor(h);
  } catch (e) { console.error("hotspot handler error", e); }  // Pannellum swallows handler throws
}

// Door navigation. A door is `direction:"forward"` (default) or `"back"`, with an optional explicit
// target `to:"<roomKey>"`. forward is gated on the room being solved and shows the target's entry;
// back is always live and shows no entry. Absent direction/to ⇒ the legacy linear fallback.
function handleDoor(h, scanned) {   // scanned: the outfit scanner has let the player through (openScanner)
  const nav = doorNav(h);                                     // effective direction/to (a switch-door follows its active variant)
  // `onPass` (2026-09-18, subway): world-state effects applied when the player actually walks through —
  // a berth's boarding door records which station the cab stands at ({set:"at_<line>", to:<berth>}).
  // Same {set,to}/{inc} grammar as `onSolve`/`onPickup`. Absent on every other door, so nothing changes.
  const passed = () => { if (Array.isArray(h.onPass)) applyEffects(h.onPass); };
  if (nav.direction === "back") {
    passed();
    const back = resolveDoorTarget(h, "back");
    if (h.transit && back >= 0 && startTransit(h, back, false)) return;   // the forward transit's clip, reversed
    const from = room.key;
    if (h.fly && back >= 0) return flyThrough(() => navigateTo(back, false, undefined, from));   // a flight (the sky)
    return navigateTo(back, false, undefined, room.key);       // back: no gate, no entry
  }
  if (!doorIsOpen(h, room)) {
    // Test-play only: authors walk through locked doors so they can check downstream rooms without
    // solving each gate. isTestPlay() is set by shared/test_play.html; a real student run (play.html)
    // sets neither flag, so this bypass never fires for students — the door stays gated for them.
    if (isTestPlay()) toast("Test-play: locked door bypassed.");
    else if (INVY.itemLocked(INV, room.key, h) && doorIsOpen(h, room, true)) return openItemDoor(h);
    else if (h.availableWhen != null && !condOK(h.availableWhen))
      return toast(lockedText(h, "Not yet — something else must be done first."));  // diegetic cross-room gate (e.g. too queasy to climb)
    // A `requires` door may also carry a `lockedBody` (2026-09-26): its gate can be something other
    // than this room's own puzzle — heist's handshake doors wait on a token the PARTNER speaks — and
    // the generic "solve the puzzle first" is then simply wrong. Falls through to the generic line
    // when no lockedBody is authored, so every existing door reads exactly as it did.
    else return toast(lockedText(h, null) || ((SCENARIO.stonePortals && portalAwakened(room))
      ? "The portal is awake, but sealed — key the stones to open it."
      : "The door won't budge — solve the puzzle first."));
  }
  // An outfit SCANNER (lair): after the door's own gate, weigh what is worn; once passed it stays open (D1).
  if (!scanned && h.scannerWeights && !WARD.hasPassed(WR, scanKey(h))) return openScanner(h);
  if (h.endsEscape) {                                         // a terminal escape exit inside any room
    if (h.transit && startTransit(h, -1, false, showEscapeDone)) return;   // the victory transit, then the card
    return showEscapeDone();
  }
  passed();
  if (nav.to) {                                               // explicit forward target (or the active variant's)
    const idx = SCENARIO.rooms.findIndex(r => r.key === nav.to && isBuilt(r));
    if (idx >= 0) {
      if (h.transit && startTransit(h, idx)) return;           // portal transit clip, then arrive (see startTransit)
      const from = room.key;
      if (h.fly) return flyThrough(() => navigateTo(idx, true, undefined, from));   // out of a window, down from the sky
      return navigateTo(idx, true, undefined, room.key);
    }
    // the day's end (bathhouse, 2026-10-28) whose art is not drawn yet: end the day from where the player stands
    const end = SCENARIO.rooms.find(r => r.key === nav.to && r.outro);
    if (end) return runOutro(end.outro);
  }
  return goThrough();                                          // linear fallback (also boss → finish)
}

// Resolve a door's destination room index: its effective `to` (an active variant's, else its own) first;
// for a back door, fall back to the nearest earlier built room.
function resolveDoorTarget(h, dir) {
  const to = doorNav(h).to;
  if (to) {
    const idx = SCENARIO.rooms.findIndex(r => r.key === to && isBuilt(r));
    if (idx >= 0) return idx;
  }
  if (dir === "back") {
    for (let j = roomIdx - 1; j >= 0; j--) if (isBuilt(SCENARIO.rooms[j])) return j;
  }
  return -1;
}

// Go to a room by index. `withEntry` shows the target's interstitial ONLY on a first visit — a
// re-visited (already-solved) room, forward or back, never re-shows its entry text.
function navigateTo(idx, withEntry, arriveYaw, fromKey) {
  if (idx == null || idx < 0) return;
  const target = SCENARIO.rooms[idx];
  const firstVisit = !(target.key && (visitedRooms.has(target.key) || solvedRooms.has(target.key)));
  if (withEntry && firstVisit) return showInterstitial(target, () => startRoom(idx, arriveYaw, fromKey));
  startRoom(idx, arriveYaw, fromKey);
}

// ---- PORTAL TRANSIT (henges, 2026-10-15) ------------------------------------------------------------
// A door may carry `transit: {video, rollFrom, rollTo}`: ONE equirectangular travel clip (this
// room's panorama → into the portal → the next room's panorama, rendered as chained two-ended segments)
// played AS the panorama, so wherever the player is looking they are pulled through and arrive already
// wrapped. The clip was rendered with each room's panorama rolled sideways so its arch sat at the centre;
// `rollFrom`/`rollTo` are those rolls in DEGREES OF YAW (clip yaw = room yaw + roll). The transit viewer
// starts at the player's yaw + rollFrom and the arrival room opens at the transit yaw − rollTo, so the gaze
// never jumps (the arrival does NOT snap to doorYaw). The last TRANSIT_FADE s crossfade onto the real
// arrival panorama, which hides the clip's small end-frame mismatch. Tap skips to the arrival.
// prefers-reduced-motion, a missing clip or a refused play() all fall back to the plain walk-through.
// A BACK door's transit is the forward clip reversed (its rolls swap: rollFrom = the forward rollTo).
let transiting = null;
const TRANSIT_FADE = 0.4;
const BACKOUT_HOLD_MS = 1000;   // the back-out finale's hold on its last (flat) frame before the escape card
const _transitVideos = {};
function _transitVideo(src) {
  // A failed or slow load is not cached, so the next trip (or the walk-through's next room) tries again.
  if (!_transitVideos[src]) _transitVideos[src] = _loadVideo(src).then(v => { if (v) v.loop = false; else delete _transitVideos[src]; return v; });
  return _transitVideos[src];
}
// Only the CURRENT room's clips stay loaded: a released clip drops its buffer and decoder, so a full playthrough does not
// end up holding every 3072x1024 clip it has passed through.
function _releaseTransitVideo(src) {
  const p = _transitVideos[src]; delete _transitVideos[src];
  if (p) p.then(v => { if (v && v !== (transiting && transiting.video)) { try { v.pause(); v.removeAttribute("src"); v.load(); } catch (e) {} } });
}
function preloadTransits(r) {
  const want = new Set();
  (r && r.hotspots || []).forEach(h => { const t = h && h.type === "door" ? doorTransit(h, r) : null; if (t && t.video) want.add(t.video); });
  if (r && r.finale && r.finale.video) want.add(r.finale.video);
  Object.keys(_transitVideos).forEach(src => { if (!want.has(src)) _releaseTransitVideo(src); });
  want.forEach(src => _transitVideo(src));
}
// ROOM FINALE: `room.finale: {video, delay?, morph?, holdMs?, sfx?, sfxVolume?}` — standing in the room for `delay` s
// (default 5) once the escape is finished (a `deferCard` lock; test play too: entry alone never arms it,
// finale_testplay_entry.spec.js) plays `video` as the flat
// back-out finale (startTransit's `flat` escape path), then the escape card. Once per room entry; re-entry re-arms.
// Leaving the room (or starting a door transit / ride) drops it; a popup pauses it, and closing the popup restarts
// the full countdown. Missing clip / refused play() / reduced motion: the card alone (startTransit's fallbacks).
let _finale = null;   // { key, timer } while armed
function cancelFinale() { if (_finale) clearTimeout(_finale.timer); _finale = null; }
function armFinale(r) {
  cancelFinale();
  const f = r && r.finale;
  if (!f || !f.video || !escapeFinished) return;
  _finale = { key: r.key, timer: 0 };
  _finaleCountdown();
}
function _finaleBlocked() {
  return ["#modal", "#done", "#loading"].some(s => { const el = $(s); return !!(el && el.classList.contains("open")); });
}
function _finaleCountdown() {
  const run = _finale;
  if (!run) return;
  clearTimeout(run.timer);
  const f = room && room.key === run.key ? room.finale : null;
  if (!f) return cancelFinale();
  const d = f.delay != null && isFinite(+f.delay) ? Math.max(0, +f.delay) : 5;
  run.timer = setTimeout(() => {
    if (_finale !== run) return;
    if (!room || room.key !== run.key || transiting || riding) return cancelFinale();   // on the way out
    if (_finaleBlocked()) return _finaleCountdown();   // e.g. an entry card about to lead elsewhere: wait again
    _finale = null;
    const { delay, ...t } = f;
    if (!startTransit({ id: "__finale", transit: { ...t, flat: true } }, -1, false, showEscapeDone)) showEscapeDone();
  }, d * 1000);
}
function _pauseFinale() { if (_finale) clearTimeout(_finale.timer); }
// Firefox can suspend the picture (not the sound) of a <video> it judges invisible, and a clip that is only ever drawn
// into a canvas is never in the page. While a transit plays, its <video> sits in the page as a near-invisible 2 px
// element so it counts as visible.
function _showForDecode(v) {
  v.style.cssText = "position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.01;pointer-events:none;z-index:-1";
  if (!v.isConnected) document.body.appendChild(v);
}
function _hideAfterDecode(v) { try { if (v && v.isConnected) v.remove(); } catch (e) {} }
const _wrapYaw = y => ((((y + 180) % 360) + 360) % 360) - 180;
// The BACK-OUT finale's un-wrap (Lucas, 2026-10-22): a WebGL overlay over the stage that draws the clip through a
// projection blended from pannellum's own perspective view (s = 0: identical to the player's 360 view at their
// yaw/pitch/hfov, same maths as pannellum 2.5.6's equirectangular shader) into the flat letterboxed strip centred on
// the clip's heading (s = 1). Returns null without WebGL; the caller then falls back to the plain flat picture.
function _backoutMorph(stage, wrap) {
  const r = stage.getBoundingClientRect();
  const el = document.createElement("canvas");
  el.className = "transit-flat transit-backout";
  el.style.cssText = `position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;z-index:5;opacity:0;transition:opacity .25s linear;background:#000`;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  el.width = Math.max(1, Math.round(r.width * dpr)); el.height = Math.max(1, Math.round(r.height * dpr));
  let gl = null;
  try { gl = el.getContext("webgl", { preserveDrawingBuffer: true }) || el.getContext("experimental-webgl", { preserveDrawingBuffer: true }); } catch (e) {}
  if (!gl) return null;
  const vs = "attribute vec2 p; varying vec2 v; void main(){ v = p; gl_Position = vec4(p, 0.0, 1.0); }";
  const fs = [
    "precision highp float;",
    "varying vec2 v;",
    "uniform sampler2D img;",
    "uniform float aspect, f, yaw, pitch, h, vv, vo, s, sw, sh;",
    "const float PI = 3.14159265358979;",
    "void main(){",
    // A: pannellum's rectilinear view (its psi = yaw, theta = pitch; roll is always 0 here)
    "  float x = v.x * aspect, y = v.y;",
    "  float a = f * cos(pitch) - y * sin(pitch);",
    "  float root = sqrt(x * x + a * a);",
    "  float lamA = atan(x / root, a / root) + yaw;",
    "  float phiA = atan((y * cos(pitch) + f * sin(pitch)) / root);",
    // B: the flat strip, letterboxed (u, w in [-1, 1] inside it)
    "  float u = v.x / sw, w = v.y / sh;",
    "  float lamB = u * h * PI;",
    "  float phiB = (w * vv + vo) * PI * 0.5;",
    "  float d = mod(lamA - lamB + PI, 2.0 * PI) - PI;",   // shortest way round, so a player facing away swings back
    "  float lam = mod(lamB + d * (1.0 - s) + PI, 2.0 * PI) - PI;",
    "  float phi = mix(phiA, phiB, s);",
    "  vec2 c = vec2(lam / PI, phi / (PI * 0.5));",
    "  vec3 col = vec3(0.02, 0.05, 0.09);",
    "  if (c.x >= -h && c.x <= h && c.y >= -vv + vo && c.y <= vv + vo)",
    "    col = texture2D(img, vec2((c.x + h) / (h * 2.0), (-c.y + vv + vo) / (vv * 2.0))).rgb;",
    "  float outside = (abs(u) > 1.0 || abs(w) > 1.0) ? 1.0 : 0.0;",
    "  gl_FragColor = vec4(col * (1.0 - outside * s), 1.0);",
    "}"].join("\n");
  const sh = (type, src) => { const o = gl.createShader(type); gl.shaderSource(o, src); gl.compileShader(o); return gl.getShaderParameter(o, gl.COMPILE_STATUS) ? o : null; };
  const prog = gl.createProgram(), a = sh(gl.VERTEX_SHADER, vs), b = sh(gl.FRAGMENT_SHADER, fs);
  if (!a || !b) return null;
  gl.attachShader(prog, a); gl.attachShader(prog, b); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);
  const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, "p"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
  [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]
    .forEach(([k, val]) => gl.texParameteri(gl.TEXTURE_2D, k, val));
  const U = n => gl.getUniformLocation(prog, n);
  const w = wrap || { haov: 360, vaov: 90 }, rad = Math.PI / 180;
  const morph = {
    el, s: 0,
    // view: {yaw, pitch, hfov} in degrees, clip coordinates (read from the transit's pannellum viewer)
    draw(src, s, view) {
      morph.s = s; el.dataset.s = s.toFixed(3); el.dataset.t = (+src.currentTime || 0).toFixed(2);   // read by tests/e2e/portal_transit.spec.js
      gl.viewport(0, 0, el.width, el.height);
      try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, src); } catch (e) { return; }
      const aspect = el.width / el.height, srcAspect = (src.videoWidth || src.width || 3) / (src.videoHeight || src.height || 1);
      const vfov = 2 * Math.atan(Math.tan(view.hfov * rad / 2) / aspect);
      gl.uniform1f(U("aspect"), aspect); gl.uniform1f(U("f"), 1 / Math.tan(vfov / 2));
      gl.uniform1f(U("yaw"), view.yaw * rad); gl.uniform1f(U("pitch"), view.pitch * rad);
      gl.uniform1f(U("h"), (w.haov || 360) / 360); gl.uniform1f(U("vv"), (w.vaov || 90) / 180); gl.uniform1f(U("vo"), (w.vOffset || 0) / 90);
      gl.uniform1f(U("s"), s);
      gl.uniform1f(U("sw"), aspect > srcAspect ? srcAspect / aspect : 1); gl.uniform1f(U("sh"), aspect > srcAspect ? 1 : aspect / srcAspect);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
  };
  return morph;
}
// onArrive (the escape door): no room to arrive in — the clip's last frame stays up as the panorama (marker-less)
// and onArrive runs instead of navigateTo; the fade target is `transit.endPanorama` if given (the clip already
// ends on it, so it is optional).
function startTransit(h, idx, withEntry = true, onArrive = null) {   // withEntry: as navigateTo (a back door passes false)
  const t = doorTransit(h);
  if (!t || !t.video || transiting || riding) return false;
  try { if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return false; } catch (e) {}
  if (t.flat && !onArrive) return startFlatDoorTransit(h, idx, withEntry);   // an ordinary door's flat clip (below)
  if (t.flat && t.fade && onArrive) return startFlatDoorTransit(h, idx, withEntry, onArrive);   // a faded flat escape ride (below)
  const target = idx >= 0 ? SCENARIO.rooms[idx] : null, from = room;
  const rollFrom = +t.rollFrom || 0, rollTo = +t.rollTo || 0;
  let yaw = 0; try { yaw = viewer.getYaw(); } catch (e) {}
  const run = {};
  transiting = run;
  ++_viewGen;                                  // any room view still being built must not paint over the transit
  _clearPanoRetry();                           // ...and a stale "Try again" must not sit over the clip
  const walk = () => { if (transiting === run) { transiting = null; if (onArrive) onArrive(); else navigateTo(idx, withEntry, undefined, from && from.key); } };
  // Fade onto the art the arrival room will actually show: its last active FULL-SCENE variant (an awakened
  // room re-entered by a back door), else its base/open panorama.
  const fullVar = target && activeVariants(target).filter(v => v && v.panorama && Array.isArray(v.box) && v.box.join() === "0,0,1,1").pop();
  const endSrc = target ? (fullVar ? fullVar.panorama : basePanorama(target, portalUnlocked(target))) : (t.endPanorama || null);
  Promise.all([_transitVideo(t.video), endSrc ? _loadImg(endSrc).catch(() => null) : Promise.resolve(null)])
  .then(([video, endImg]) => {
    if (transiting !== run || room !== from) return;
    if (!video) return walk();
    run.video = video;
    const W = video.videoWidth || 3072, H = video.videoHeight || 1024;
    const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
    const ctx = cv.getContext("2d");
    const dx = ((Math.round(rollTo / 360 * W) % W) + W) % W;
    const drawEnd = a => {                     // the arrival panorama, rolled into the clip's coordinates
      if (!endImg) return;
      ctx.globalAlpha = a; ctx.drawImage(endImg, dx, 0, W, H); ctx.drawImage(endImg, dx - W, 0, W, H); ctx.globalAlpha = 1;
    };
    const stage = $("#pano");
    let raf = 0, done = false, snd = null;
    const finish = () => {
      if (done || transiting !== run) return;
      done = true; cancelAnimationFrame(raf); stage.removeEventListener("click", finish);
      if (snd && !video.ended) {               // skipped: fade the track out rather than cut it dead
        const a = snd, v0 = a.volume; let k = 0;
        const iv = setInterval(() => { k++; a.volume = Math.max(0, v0 * (1 - k / 8)); if (k >= 8) { clearInterval(iv); a.pause(); } }, 40);
      }
      try { video.pause(); } catch (e) {}
      _hideAfterDecode(video);
      drawEnd(1);
      let y = yaw + rollFrom; try { y = viewer.getYaw(); } catch (e) {}
      transiting = null;
      if (onArrive) {                          // stay on the last frame
        try { viewer && viewer.setUpdate && viewer.setUpdate(true); } catch (e) {}
        if (morph) {                           // the back-out: lay the frame fully flat, hold it, then the card
          morph.draw(video, 1, view());
          const hold = video.ended ? (t.holdMs != null ? +t.holdMs : BACKOUT_HOLD_MS) : 0;   // a skip goes straight to the card
          if (hold > 0) { setTimeout(onArrive, hold); return; }
        }
        return onArrive();
      }
      _keepStage = true;                       // no dip to black between the clip's last frame and the room
      navigateTo(idx, withEntry, _wrapYaw(y - rollTo));
    };
    // `transit.look` (2026-10-18, clouds' climb-out): [{at, yaw?, pitch?, ms?}, ...] — at clip time `at` (s) the
    // camera swings to that yaw/pitch (clip coordinates, degrees) over `ms`. A clip that cuts to a downward view
    // must take the player's gaze with it, since a transit otherwise plays at whatever angle they happened to be
    // looking. Absent ⇒ the player keeps full control of the view, as before.
    const looks = Array.isArray(t.look) ? t.look.filter(k => k && isFinite(+k.at)) : [];
    const lookFired = new Set();
    const applyLooks = () => {
      looks.forEach((k, i) => {
        if (lookFired.has(i) || video.currentTime < +k.at) return;
        lookFired.add(i);
        try {
          const p = k.pitch != null ? +k.pitch : viewer.getPitch(), y = k.yaw != null ? +k.yaw + rollFrom : viewer.getYaw();
          viewer.lookAt(p, _wrapYaw(y), undefined, k.ms != null ? +k.ms : 800);
        } catch (e) {}
      });
    };
    // `transit.flat` on an escape door = the BACK-OUT finale (Lucas, 2026-10-22, Seedfall's lever pull-outs). The clip
    // starts as the player's own 360 view and UN-WRAPS as it plays (`_backoutMorph`): by `morph[1]` of the clip
    // (default 0.85) the whole strip lies flat and letterboxed, centred on the clip's heading, so a pull-back reads as
    // a pull-back whichever way they faced. The last frame holds `holdMs` (default 1000) and then the escape card lands
    // over it. No fade through black: fades belong to rides (startFlatDoorTransit; an escape door that wants one sets
    // `transit.fade` and never reaches this code). Without WebGL it falls back to the plain flat picture crossfading
    // in. Anything else ignores the flag.
    const flat = !!(t.flat && onArrive);
    let flatEl = null, morph = null, view0 = null;
    const view = () => {
      if (view0) return view0;
      try { view0 = { yaw: viewer.getYaw(), pitch: viewer.getPitch(), hfov: viewer.getHfov() }; } catch (e) { return { yaw: _wrapYaw(yaw + rollFrom), pitch: 0, hfov: 100 }; }
      return view0;
    };
    const mA = Array.isArray(t.morph) && isFinite(+t.morph[0]) ? +t.morph[0] : 0;
    const mB = Array.isArray(t.morph) && +t.morph[1] > mA ? +t.morph[1] : 0.85;
    const morphAt = () => {
      const d = video.duration || 0; if (!d || !isFinite(d)) return 0;
      const x = Math.min(1, Math.max(0, (video.currentTime / d - mA) / (mB - mA)));
      return x * x * (3 - 2 * x);
    };
    if (flat) morph = _backoutMorph($("#pano"), tpWrapCfg);
    if (morph) flatEl = morph.el;
    else if (flat) {
      flatEl = document.createElement("div");
      flatEl.className = "transit-flat";
      flatEl.style.cssText = "position:fixed;inset:0;z-index:5;background:#000;opacity:0;transition:opacity .7s ease;display:flex;align-items:center;justify-content:center";
      cv.style.cssText = `display:block;width:min(100vw, calc(100vh * ${W} / ${H}));height:auto`;
      flatEl.appendChild(cv);
    }
    const frame = () => {
      if (transiting !== run || done) return;
      if (looks.length) applyLooks();
      if (video.readyState >= 2) ctx.drawImage(video, 0, 0, W, H);
      const left = (video.duration || 0) - video.currentTime;
      if (isFinite(left) && left < TRANSIT_FADE) drawEnd(1 - Math.max(0, left) / TRANSIT_FADE);
      if (!flat) try { viewer && viewer.setUpdate && viewer.setUpdate(true); } catch (e) {}
      if (morph && video.readyState >= 2) morph.draw(video, morphAt(), view());
      if (video.ended) return finish();
      raf = requestAnimationFrame(frame);
    };
    const go = () => {
      if (transiting !== run) return;
      ctx.drawImage(video, 0, 0, W, H);
      _keepStage = true;
      _renderViewer(cv, _wrapYaw(yaw + rollFrom), true, true);   // one dynamic, marker-less viewer for the clip
      _cineStop = () => { cancelAnimationFrame(raf); try { video.pause(); } catch (e) {} _hideAfterDecode(video); if (flatEl) flatEl.remove(); };   // set AFTER _renderViewer
      if (flatEl) {                              // the room viewer underneath is already the marker-less clip
        // Inside #screen2, never on <body>: a fixed element makes its own stacking context, so on <body> this
        // z-index 5 sat ABOVE the whole screen, #done included, and the escape card's buttons were dead
        // (Seedfall, 2026-10-23; pinned by tests/e2e/squirrel_playthrough.spec.js, which clicks through to submission).
        ($("#screen2") || document.body).appendChild(flatEl);
        if (morph) morph.draw(video, 0, view());   // frame 0 at s = 0 is the player's own view: no visible change
        requestAnimationFrame(() => { flatEl.style.opacity = "1"; });
        setTimeout(() => { if (transiting === run && !done) flatEl.addEventListener("click", finish); }, 400);
      }
      // Arm tap-to-skip only AFTER the click that opened the portal has finished. When everything is already loaded
      // (the escape: no arrival art to fetch) this code runs in a microtask DURING that click's dispatch, so a
      // listener added now caught the very same click bubbling up to #pano and skipped the transit at once: the
      // escape card opened over a frozen first frame while the sound played on (Lucas, 2026-10-16). Script-dispatched
      // test clicks never showed it; tests/e2e/portal_transit.spec.js now walks through with a real mouse click.
      setTimeout(() => { if (transiting === run && !done) stage.addEventListener("click", finish); }, 400);
      _showForDecode(video);
      video.play().then(() => {
        raf = requestAnimationFrame(frame);
        // `transit.sfx` (+ `sfxVolume`): one bespoke track timed to the clip, started with it. Its tail rings
        // on into the arrival room; a skip fades it out with the clip. Gated by the sfx chip like any one-shot.
        if (t.sfx && sfxOn) {
          try { snd = new Audio(t.sfx); snd.volume = t.sfxVolume != null ? t.sfxVolume : 0.9; snd.play().catch(() => {}); } catch (e) {}
        }
      }).catch(() => finish());
    };
    if (video.currentTime > 0) { video.addEventListener("seeked", go, { once: true }); video.currentTime = 0; }   // a second trip
    else go();
  })
  .catch(e => { console.error("portal transit failed; walking through", e); walk(); });
  return true;
}

// `transit.flat` on an ORDINARY door (2026-10-22, Seedfall's garden carts): a flat third-person clip (a drone
// following the cart down the cliff) played full screen with black bars, faded through black at both ends:
// fade to black, the clip fades in already running (`skip` s in), fades to black `endEarly` s before its end,
// then the arrival room fades in facing the door back to where the player came from. Timings tuned by Lucas in
// authoring_v2/ui/cart_ride_proto/; a door may override any of them with `transit.timing`. The return door
// carries a REVERSED copy of the clip (browsers cannot play video backwards reliably). No rolls: the clip is
// not a panorama. Escape doors keep the letterboxed `flat` handling inside startTransit (the back-out morph),
// UNLESS the transit also sets `fade: true` (lair's monorail ride down to the harbour, 2026-11-24): then this same
// fade-through-black path runs with `onArrive` (showEscapeDone) and no target room. It fades to black, the clip fades
// in (`skip`, `fadeIn` as above) and plays to its END (no `endEarly`/`fadeClip` fade-out), the last frame holds
// `holdMs` (default BACKOUT_HOLD_MS, 1000), then that frame is copied to a canvas INSIDE #screen2 (so the escape card
// lands over it), the clip and the veil are removed and only then does onArrive run: the body-level veil (z 6) sits
// above all of #screen2, #done included, so a veil left up kills the card's buttons. A missing clip or a refused
// play() goes straight to the card; reduced motion never gets here (startTransit returns false → the card alone).
// Pinned by tests/e2e/escape_ride_fade.spec.js. Without `onArrive` nothing below changes.
// `transit.fadeEnd: true` on such a ride (lair's monorail, Lucas 2026-11-29: "fade to black before and after, like
// the other transits") swaps the held last frame for the ordinary ride's ending: the clip fades to black `endEarly` s
// before its end over `fadeClip` ms, and the card lands over black (a black backdrop inside #screen2, same z as the
// held frame), not over the room the player has ridden away from. Absent: the held frame, unchanged (observatory).
const FLAT_DOOR_TIMING = { fadeOut: 500, skip: 0.3, fadeIn: 500, endEarly: 0.3, fadeClip: 500, fadeRoom: 500 };
// `transit.counter` (dunes time-skip, 2026-11-11): a brass date plaque over the flat clip, ticking from `from` to
// `to` (linearly, or at each `steps` clip time), forced to `to` as the clip fades out. Maths in transit_counter.js.
function _counterPlaque() {
  const el = document.createElement("div");
  el.className = "transit-counter";
  el.style.cssText = "position:fixed;left:50%;bottom:7vh;transform:translateX(-50%);z-index:5;pointer-events:none;"
    + "padding:.45em 1.3em;font:700 clamp(18px,3.2vw,34px) Georgia,'Times New Roman',serif;letter-spacing:.06em;"
    + "color:#2a1606;background:linear-gradient(#f1dca4,#c29a52);border:2px solid #6b4a1c;border-radius:6px;"
    + "box-shadow:0 3px 10px rgba(0,0,0,.55);white-space:nowrap;font-variant-numeric:tabular-nums";
  return el;
}
function startFlatDoorTransit(h, idx, withEntry, onArrive = null) {
  const t = doorTransit(h), target = idx >= 0 ? SCENARIO.rooms[idx] : null, from = room;
  if (!target && !onArrive) return false;
  const T = { ...FLAT_DOOR_TIMING, ...(t.timing || {}) };
  const run = {};
  transiting = run;
  const veil = document.createElement("div");
  veil.className = "transit-veil";            // under #loading (z 30), so a first-visit entry card shows above it
  veil.style.cssText = "position:fixed;inset:0;z-index:6;background:#000;opacity:0;pointer-events:auto";
  document.body.appendChild(veil);
  const sleep = ms => new Promise(res => setTimeout(res, ms));
  const fade = (to, ms) => {
    veil.style.transition = `opacity ${ms}ms linear`;
    requestAnimationFrame(() => requestAnimationFrame(() => { veil.style.opacity = String(to); }));
    return sleep(ms + 40);
  };
  const back = target ? (target.hotspots || []).find(d => d && d.type === "door" && d.to === (from && from.key) && Array.isArray(d.box)) : null;
  const arriveYaw = back ? boxToYP(back.box, target.wrap || { haov: 360, vaov: 90 }).yaw : undefined;
  let video = null, counterEl = null;
  const fadeEnd = !!(onArrive && t.fadeEnd);
  const arrive = async (held = false) => {
    if (counterEl) { counterEl.remove(); counterEl = null; }
    if (onArrive) return _flatEscapeEnd(run, video, veil, held, onArrive, fadeEnd && held);   // the escape: no room to arrive in
    if (video) { try { video.pause(); } catch (e) {} video.style.cssText = ""; _hideAfterDecode(video); }
    if (transiting !== run) { veil.remove(); return; }
    transiting = null;
    const old = viewer;
    navigateTo(idx, withEntry, arriveYaw);
    // Hold the black until the ARRIVAL room's own viewer has loaded — `viewer !== old`, because the departure
    // room's viewer stays up (its cinemagraph still running) until the arrival view is built asynchronously, and
    // it reports isLoaded() at once: lifting the veil on it flashed the departure clip for a second before the
    // arrival swapped in (squirrel, 2026-10-24). A first-visit entry card opens ABOVE the veil and the room is
    // only started when it is dismissed, so the wait carries on under the card, and the cap's clock restarts
    // while the card is open (reading it is not loading). Timed by the WALL CLOCK, never by counting polls: on
    // a loaded machine each 50 ms sleep ran ~130 ms and a "5 s" cap became 13 s of black. #pano's opacity is no
    // signal either: a re-visited room can swap in without ever hiding it.
    let t0 = performance.now();
    while (performance.now() - t0 < 4000) {
      if ($("#loading").classList.contains("open")) { t0 = performance.now(); await sleep(50); continue; }
      try { if (room === target && viewer && viewer !== old && viewer.isLoaded && viewer.isLoaded()) break; } catch (e) {}
      await sleep(50);
    }
    await fade(0, T.fadeRoom);
    veil.remove();
  };
  // Fetch the arrival art while the clip plays, so the room is ready the moment it ends (the browser cache
  // then serves buildViewer's own load). Best effort: a failure here just means the normal load after arrival.
  if (target) try {
    [target.panorama, ...activeVariants(target).map(v => v.panorama)].filter(Boolean)
      .forEach(src => _loadImg(src).catch(() => {}));
  } catch (e) {}
  (async () => {
    const [v] = await Promise.all([_transitVideo(t.video).catch(() => null), fade(1, T.fadeOut)]);
    if (transiting !== run || room !== from) return arrive();
    if (!v) return arrive();                  // a missing clip: plain walk-through, still through black
    video = v; run.video = v;
    video.loop = false;
    video.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;object-fit:contain;background:#000;z-index:5;pointer-events:none";
    if (!video.isConnected) document.body.appendChild(video);
    await new Promise(res => {
      const want = Math.min(+T.skip || 0, Math.max(0, (video.duration || 1) - 1));
      if (Math.abs(video.currentTime - want) < 0.05) return res();
      video.addEventListener("seeked", res, { once: true }); setTimeout(res, 1500);
      video.currentTime = want;
    });
    try { await video.play(); } catch (e) { return arrive(); }
    if (onArrive) run.snd = _rideSfx(t);       // a faded escape ride's own sound, started with its clip (lair's monorail)
    const want = +T.skip || 0;                 // a seek on a not-yet-playing element can be dropped: re-apply it
    if (video.currentTime < want - 0.05) { try { video.currentTime = want; } catch (e) {} }
    const outAt = onArrive && !fadeEnd ? () => video.duration || 0                       // the escape plays to the end
                           : () => (video.duration || 0) - (+T.endEarly || 0) - (+T.fadeClip || 0) / 1000;
    const C = t.counter && t.counter.from && t.counter.to ? t.counter : null;
    const posted = C && C.toFromLock ? postedDates.get(C.toFromLock) || null : null;
    const tick = () => {
      if (!counterEl) return;
      counterEl.textContent = TCOUNT.counterLabel(C, video.currentTime, { start: want, end: outAt(), posted });
    };
    if (C) { counterEl = _counterPlaque(); document.body.appendChild(counterEl); tick(); }   // under the veil (z 6)
    await fade(0, T.fadeIn);
    // Wall-clock backstop: a clip that stalls (decoder suspended, network hiccup) must never strand the
    // player behind the veil, so give up 3 s after the clip should have reached its fade-out.
    const deadline = performance.now() + Math.max(0, outAt() - want) * 1000 + 3000;
    while (transiting === run && !video.ended && !(video.currentTime >= outAt()) && performance.now() < deadline) {
      if (video.paused) { try { await video.play(); } catch (e) { break; } }
      tick();
      await sleep(30);
    }
    if (counterEl) counterEl.textContent = TCOUNT.counterDay(C.from, TCOUNT.counterTo(C, posted), 1);
    if (fadeEnd) {                             // fade to black like an ordinary ride, then the card over black
      if (transiting === run) await fade(1, T.fadeClip);
      return arrive(true);
    }
    if (onArrive) {                            // hold the last frame, then the card over it
      const hold = t.holdMs != null && isFinite(+t.holdMs) ? Math.max(0, +t.holdMs) : BACKOUT_HOLD_MS;
      if (hold > 0 && transiting === run) await sleep(hold);
      return arrive(true);
    }
    await fade(1, T.fadeClip);
    arrive();
  })().catch(e => { console.error("flat transit failed; walking through", e); arrive(); });
  return true;
}
// The end of a faded flat ESCAPE ride (`transit.fade` with onArrive). `held`: the clip played (or stalled) through
// and its last frame has been held, so that frame stays up under the card; otherwise (missing clip, refused play(),
// a throw) the card lands straight over the room. The frame is COPIED into a canvas inside #screen2 rather than the
// <video> being kept: the clip sits on <body> above the whole screen (as an ordinary ride's does), and inside #screen2
// at z 19 the copy is above the HUD and arrows but under the chips (z 20) and #done, so the card's buttons and the
// submission chip stay live. It blocks clicks on the room underneath (as the back-out overlay does) and goes with
// the next view build (_cineStop). The veil is removed BEFORE onArrive, never after.
// `transit.sfx` (+ `sfxVolume`) on a FADED escape ride: one track started with the clip (startFlatDoorTransit), a plain
// Audio behind the sfx chip, so its tail rings on under the card (showEscapeDone's stopRoomSfx never reaches it). No clip
// played (missing, refused, reduced motion): no ride, so no ride sound. Ordinary flat doors ignore `sfx`, as before.
function _rideSfx(t) {
  if (!t || !t.sfx || !sfxOn) return null;
  try { const a = new Audio(t.sfx); a.volume = t.sfxVolume != null ? +t.sfxVolume : 0.9; a.play().catch(() => {}); return a; }
  catch (e) { return null; }
}
function _flatEscapeEnd(run, video, veil, held, onArrive, black = false) {
  let still = null;
  if (black && transiting === run) {           // `transit.fadeEnd`: the ride faded to black, so the card lands on black
    still = document.createElement("div");
    still.className = "transit-flat transit-fade-black";
    still.style.cssText = "position:fixed;inset:0;background:#000;z-index:19";
    ($("#screen2") || document.body).appendChild(still);
  } else if (held && video && transiting === run) {
    try {
      const W = video.videoWidth, H = video.videoHeight;
      if (W && H && video.readyState >= 2) {
        still = document.createElement("canvas");
        still.width = W; still.height = H;
        still.getContext("2d").drawImage(video, 0, 0, W, H);
        still.className = "transit-flat transit-fade-last";
        still.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;object-fit:contain;background:#000;z-index:19";
        ($("#screen2") || document.body).appendChild(still);
      }
    } catch (e) { if (still) still.remove(); still = null; }
  }
  if (video) { try { video.pause(); } catch (e) {} video.style.cssText = ""; _hideAfterDecode(video); }
  veil.remove();
  if (transiting !== run) { if (still) still.remove(); return; }
  transiting = null;
  if (still) {
    const prev = _cineStop;                    // the room's own cinemagraph keeps its stop; ours rides along
    _cineStop = () => { if (prev) { try { prev(); } catch (e) {} } still.remove(); };
  }
  onArrive();
}

// ---- modal helpers ----
// Test-play only. The generic test player (shared/test_play.html) sets these flags; a real student run
// (play.html) never does — so the "Solve" shortcut below is invisible to students.
const isTestPlay = () => !!(window.TEST_PLAY || window.SFX_MIXER);

// ---- test-play hotspot MOVE (drag the marker; size is never changed) --------------------------------
// The inverse of boxToYP: a marker sits at the CENTRE of its box, so dragging it re-centres the box and
// leaves width/height exactly as authored. Resizing deliberately stays in the harness — a box's size is a
// click-target decision made against the full-resolution panorama, not something to nudge by eye at
// playing distance, and the two would be easy to confuse in one gesture.
let tpWrapCfg = null;
function tpBoxAt(box, yaw, pitch, c) {
  const w = box[2] - box[0], hh = box[3] - box[1];
  let cx = (yaw + c.haov / 2) / c.haov;
  let cy = (c.vaov / 2 + (c.vOffset || 0) - pitch) / c.vaov;
  cx = Math.min(1 - w / 2, Math.max(w / 2, cx));          // keep the whole box on the panorama
  cy = Math.min(1 - hh / 2, Math.max(hh / 2, cy));
  return [+(cx - w / 2).toFixed(4), +(cy - hh / 2).toFixed(4),
          +(cx + w / 2).toFixed(4), +(cy + hh / 2).toFixed(4)];
}
function tpEnableHotspotDrag() {
  if (!isTestPlay() || !viewer || !tpWrapCfg) return;
  const stage = $("#pano"); if (!stage) return;
  stage.querySelectorAll(".hsmark").forEach(el => {
    if (el.dataset.tpdrag) return;
    el.dataset.tpdrag = "1";
    el.style.cursor = "grab";
    el.title = (el.title || "") + " — test play: drag to move";
    const idCls = [...el.classList].find(k => k.startsWith("hs-"));
    if (!idCls) return;
    const h = (room.hotspots || []).find(x => "hs-" + String(x.id).replace(/[^\w-]/g, "_") === idCls);
    if (!h || !Array.isArray(h.box)) return;
    let sx = 0, sy = 0, moved = false;
    el.addEventListener("pointerdown", e => {
      sx = e.clientX; sy = e.clientY; moved = false;
      el.setPointerCapture(e.pointerId);
      e.stopPropagation();
    });
    el.addEventListener("pointermove", e => {
      if (!el.hasPointerCapture || !el.hasPointerCapture(e.pointerId)) return;
      if (!moved && Math.abs(e.clientX - sx) + Math.abs(e.clientY - sy) < 5) return;  // a click, not a drag
      moved = true; el.classList.add("tpdragging");
      el.style.transform = `translate(${e.clientX - sx}px, ${e.clientY - sy}px)`;
      e.stopPropagation();
    });
    el.addEventListener("pointerup", async e => {
      el.releasePointerCapture && el.releasePointerCapture(e.pointerId);
      if (!moved) return;                                  // a plain click still opens the hotspot
      e.stopPropagation();
      el.classList.remove("tpdragging"); el.style.transform = "";
      let coords = null;
      try { coords = viewer.mouseEventToCoords(e); } catch (err) { coords = null; }
      if (!coords) return;
      h.box = tpBoxAt(h.box, coords[1], coords[0], tpWrapCfg);
      h.boxSource = "moved:testplay";
      await tpSaveRoom(room);
      toast("Moved " + (h.label || h.id));
      // Match line 959's call exactly: `basePanorama` takes the OPEN state, and dropping it would revert
      // a solved room to its closed art the moment you nudged one of its hotspots.
      buildViewer(basePanorama(room, portalUnlocked(room)), viewer.getYaw());
    });
    // Swallow the click that follows a real drag, or letting go opens the puzzle you just moved.
    el.addEventListener("click", e => { if (moved) { e.stopPropagation(); e.preventDefault(); moved = false; } }, true);
  });
}

// ---- test-play inline text editing (gated on isTestPlay) --------------------------------------------
// In the test player ONLY, key TEXT surfaces — the opening story, room entry cards, clue bodies, and the
// finish screens — are click-to-edit; edits persist to the harness (scenario.json) via the same
// cross-origin API + chapter/scenario/harness URL params the sound mixer already uses. Puzzles are
// intentionally NOT editable here (their content/answers are complex — author them in the harness). A
// real student run (play.html) sets neither TEST_PLAY nor SFX_MIXER, so isTestPlay() is false and none of
// this attaches — students see plain, non-editable text.
const _tpQ = () => new URLSearchParams(location.search);
async function tpPersist(route, body) {
  const h = (_tpQ().get("harness") || "").replace(/\/$/, "");
  if (!h) return { ok: false, error: "no harness link — open via ▶ Test play" };
  const q = _tpQ();
  const r = await fetch(h + route, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chapter: q.get("chapter") || "", scenario: q.get("scenario") || "", ...body })
  });
  return r.json();
}
// Make a text element inline-editable in test-play. getVal() → current string; save(newText) → a promise
// resolving to {ok}. A coloured outline shows saving/saved/error. No-op outside test-play. Idempotent —
// re-binding a shared element (e.g. #doneTitle for done vs escapeDone) overwrites via the onblur property.
// Persist a room's hotspots from test play — and MIRROR every edit onto `plannedHotspots`.
// Re-committing a room's boxes in the harness REBUILDS its hotspots from the planned manifest, so
// anything written only onto the placed hotspot is silently dropped by Lucas's next save. That has
// already eaten a set of wired solve stings once. Matching is by `id`.
// Planned entries often carry NO id (they are keyed by type + label — the harness's own attach rule,
// `_attach_planned_content`), so matching on id alone silently mirrored nothing for those scenarios
// (beacons, 2026-09-16). Match by id, then type + label, then — when a room has exactly one of that type
// on each side — by type alone, which is what survives a label that was itself just edited here.
function tpPlannedTwin(planned, placed, h) {
  const live = x => x && typeof x === "object";
  let p = planned.find(x => live(x) && x.id && x.id === h.id);
  if (!p) p = planned.find(x => live(x) && x.type === h.type && x.label === h.label);
  if (!p) {
    const a = planned.filter(x => live(x) && x.type === h.type), b = placed.filter(x => live(x) && x.type === h.type);
    if (a.length === 1 && b.length === 1) p = a[0];
  }
  return p || null;
}
function tpSaveRoom(r) {
  const planned = r.plannedHotspots || [];
  const placed = r.hotspots || [];
  placed.forEach(h => {
    const p = tpPlannedTwin(planned, placed, h);
    if (!p) return;
    ["question", "check", "pick", "feedback", "body", "label", "lockedBody", "prompt", "hint",
     "pickup", "rows", "options", "states", "items", "buckets", "submitLabel", "title", "credit"].forEach(k => {
      if (k in h) p[k] = JSON.parse(JSON.stringify(h[k]));
    });
  });
  const fields = { hotspots: r.hotspots };
  if (planned.length) fields.plannedHotspots = planned;
  return tpPersist("/api/room-patch", { roomKey: r.key, fields });
}

// A test-play-only block of labelled, editable strings for text the player sees only in passing — the
// wrong-answer hints appear one at a time by attempt number, the "not yet" body only when a gate is
// shut, and the lock's messages only on a wrong code. Authoring them means seeing them all at once.
// Nothing here is engine state: the correct-option INDEX is deliberately not editable, because it has
// to stay in lockstep with decoder/decode_codes.R and a silent change there mis-scores every
// submission. It is shown, so you can see which option is keyed, and marked read-only.
function tpAuthorPanel(host, rows) {
  if (!isTestPlay() || !host) return;
  const box = document.createElement("div");
  box.className = "tpauthor";
  box.innerHTML = `<div class="tpauthor-h">Test-play authoring — everything the player can read</div>`;
  rows.forEach(row => {
    if (row.note) {
      const n = document.createElement("div"); n.className = "tpauthor-note"; n.textContent = row.note;
      box.appendChild(n); return;
    }
    const lab = document.createElement("div"); lab.className = "tpauthor-l"; lab.textContent = row.label;
    const val = document.createElement("div"); val.className = "tpauthor-v";
    val.textContent = row.get() || "";
    box.appendChild(lab); box.appendChild(val);
    tpEditable(val, row.get, row.set);
  });
  host.appendChild(box);
}

// The authoring rows every console-graded card shares (check + pick): the correct line (also the notebook
// entry), each escalating wrong-answer hint, the nudge `hint`, and the hotspot's "not yet" lockedBody.
function tpFeedbackRows(spec, h, note) {
  const save = () => tpSaveRoom(room);
  const rows = [];
  if (note) rows.push({ note });
  rows.push({ label: "On the correct answer (also the field-notebook entry)",
              get: () => (spec.feedback && spec.feedback.correct) || "",
              set: v => { spec.feedback = spec.feedback || {}; spec.feedback.correct = v; return save(); } });
  ((spec.feedback && spec.feedback.wrong) || []).forEach((_, i) => rows.push({
    label: "Wrong-answer hint " + (i + 1) + " (shown on attempt " + (i + 1) + ")",
    get: () => spec.feedback.wrong[i] || "", set: v => { spec.feedback.wrong[i] = v; return save(); } }));
  rows.push({ label: "Nudge (shown before an answer exists / as the chart hint)", get: () => spec.hint || "",
              set: v => { spec.hint = v; return save(); } });
  if (h) rows.push({ label: "Shown while the puzzle is still locked (lockedBody)", get: () => h.lockedBody || "",
                     set: v => { h.lockedBody = v; return save(); } });
  return rows;
}

function tpEditable(el, getVal, save) {
  if (!el || !isTestPlay()) return;
  el.classList.add("tpedit"); el.setAttribute("contenteditable", "true"); el.spellcheck = false;
  el.title = "Test edit — type to change, click away to save to the harness";
  el.onkeydown = e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); el.blur(); } };
  el.onblur = async () => {
    const v = el.innerText.replace(/\n+$/, "");
    if (v === (getVal() || "")) return;
    el.classList.remove("tpok", "tperr"); el.classList.add("tpsaving");
    try { const j = await save(v); el.classList.remove("tpsaving"); el.classList.add(j && j.ok ? "tpok" : "tperr"); if (!(j && j.ok)) console.warn("test edit save failed:", j && j.error); }
    catch (err) { el.classList.remove("tpsaving"); el.classList.add("tperr"); console.warn("test edit save error:", err); }
  };
}

// The result a correct solve of hotspot h would report to solveRoom — used by the test-play "Solve"
// shortcut so a skipped puzzle still records the RIGHT codec answer (MCQ: the correct option index;
// everything else: answer=1 "solved"). attempts=1 so a skipped puzzle doesn't read as a struggle.
function correctResult(h) {
  if (h && h.question && typeof h.question.correct === "number") return { answer: h.question.correct, attempts: 1 };
  return { answer: 1, attempts: 1 };
}
// The test-play dev-solve action for a puzzle/lock hotspot: mirror the card's own success path
// (close the modal, then solveRoom with the correct result) with no answering required.
const devSolveThunk = (h, qIndex) => () => { closeModal(); solveRoom(correctResult(h), h, qIndex); };
// A solved PUZZLE or LOCK (keypad, grid, ledger) stays open (Lucas, 2026-11-11/12): the player reads the result and leaves with the X.
// solveRoom runs once per open, so a second correct submission cannot log the note or re-run effects twice;
// solveRoom itself closes the popup when the solve hands off to another screen (escape finish, analysis
// finish, auto-advance). The test-play Solve button still closes on solve.
function solveKeepingOpen(h, qIndex) {
  let done = false;
  return (result) => {
    if (done) return;
    done = true;
    $("#modal").dataset.solved = "1";             // tests: the solve ran (the popup no longer closes to say so)
    solveRoom(result, h, qIndex);
  };
}

/*
 * `size` — "wide" for the full-bleed box, anything else (the default) for a snug, content-sized one.
 * Added 2026-09-22: every popup shared one 97vw box, so a one-sentence clue filled the screen. Pass
 * "wide" whenever the body holds the WebR console, a plot, the notebook collage, the map, or a
 * width:100% table (ledger / elevation map) — those measure or fill their container. The console one
 * is not cosmetic: student plot geometry is measured from the pane, so a narrow puzzle modal silently
 * shrinks the figures that go into a submission.
 */
function openModal(title, node, onDevSolve, tpLabelOf, size) {
  modalTeardown();
  delete $("#modal").dataset.solved;               // set by solveKeepingOpen; per open
  _pauseFinale();                    // a room finale waits while a popup is open (closeModal restarts it)
  document.querySelector("#modal .mbox").classList.toggle("wide", size === "wide");
  $("#mtitle").textContent = title;
  // The modal title is the hotspot's `label` — player-facing on every single open, so it is editable
  // too. `tpLabelOf` is the hotspot it came from; callers that pass none get a plain title.
  if (tpLabelOf) tpEditable($("#mtitle"), () => tpLabelOf.label || "",
                            v => { tpLabelOf.label = v; return tpSaveRoom(room); });
  const body = $("#mbody"); body.innerHTML = ""; body.appendChild(node);
  // Test-play only: a one-click "Solve" so the author can skip a puzzle while testing. Gated on the
  // test player's flag, so students never see it. Re-created per open (ids repeat across modals).
  const old = document.getElementById("devSolveBtn"); if (old) old.remove();
  if (onDevSolve && isTestPlay()) {
    const b = document.createElement("button");
    b.id = "devSolveBtn"; b.className = "ghost"; b.textContent = "⏭ Solve";
    b.title = "Test play only — mark this puzzle solved and move on";
    b.onclick = onDevSolve;
    document.querySelector("#modal .mbox").appendChild(b);
  }
  $("#modal").classList.add("open");
}
$("#mback").onclick = closeModal;
function closeModal() { modalTeardown(); unmountConsole(); $("#modal").classList.remove("open"); _finaleCountdown(); }
// A modal body that runs its own animation loop or audio (an instrument) registers its teardown here; it
// runs when the modal closes or another modal replaces it.
let _modalTeardown = null;
function modalTeardown() { const f = _modalTeardown; _modalTeardown = null; if (f) { try { f(); } catch (e) { console.error(e); } } }
function unmountConsole() { $("#console-holder").appendChild($("#console-block")); }

// A clue modal. If the clue is flagged `pickup` (true, or a string = the exact text to log), it shows
// an "Add to notebook" button the student must CHOOSE to click — pickups are opt-in, unlike the
// automatic puzzle-answer log. `pickup:true` logs the clue body; a string logs that string (concise).
// A clue's `image` (if any) is ALSO logged with the entry, so a picked-up visual fragment (a mask /
// template) lands in the notebook and can be overlaid there by eye — the meta-puzzle vehicle.
// A puzzle/lock whose `availableWhen` isn't met yet shows its diegetic `lockedBody` (a "not yet"
// message) instead of launching — the open-world ordering mechanic: roam freely, puzzles gate.
function openLocked(h) {
  const d = document.createElement("div");
  const p = document.createElement("p");
  p.innerHTML = lockedText(h, "Not yet — something else must be done first.");
  d.appendChild(p);
  if (isTestPlay()) p.textContent = h.lockedBody || "";       // raw source, so an HTML edit round-trips
  tpEditable(p, () => h.lockedBody || "", v => { h.lockedBody = v; return tpSaveRoom(room); });
  // Test-play only (2026-09-16): an author must be able to read and edit a gated puzzle without solving
  // everything upstream of it — the same courtesy locked DOORS already get. The gate is lifted for this
  // one open (availableWhen restored straight after the synchronous open), so nothing is solved or saved.
  if (isTestPlay()) {
    const btn = document.createElement("button"); btn.className = "ghost";
    btn.textContent = "Test-play: open it anyway";
    btn.onclick = () => {
      const gate = h.availableWhen;
      closeModal();
      h.availableWhen = undefined;
      try { onHotspot(null, h); } finally { h.availableWhen = gate; }
    };
    d.appendChild(btn);
  }
  openModal(h.label || "Not yet", d, null, h);
}

function openClue(h) {
  // A clue carrying `availableWhen` is gated like a puzzle (its lockedBody/lockedBodies speak until it holds): lair's
  // copy stations. Only clues that carry the field change; every other clue opens exactly as before.
  if (h.availableWhen != null && !condOK(h.availableWhen)) return openLocked(h);
  const d = document.createElement("div");
  // a clue may carry an `image` (path rel. to play.html — a generated artwork), shown above the body. An IMAGE-ONLY
  // clue (no body: the picture IS the clue, e.g. glasshouses' duty roster and timetable, Lucas 2026-11-19) shows it
  // large; `alt` carries its words for screen readers and for the tests that pin the facts it shows.
  const imgW = h.body ? "50%" : "92%";
  const img = h.image ? `<img src="${h.image}" alt="${escHtml(h.alt || "")}" style="max-width:${imgW};display:block;margin:0 auto 8px;border-radius:8px">` : "";
  d.innerHTML = img;
  // clue body as its own element so test-play can make it editable (persists back to the room's hotspots)
  const bodyEl = document.createElement("p");
  if (isTestPlay()) bodyEl.textContent = h.body || "";   // test-play: show the raw source so HTML edits round-trip
  else bodyEl.innerHTML = h.body || "";                  // normal play: render the clue's HTML properly
  if (h.body || isTestPlay()) d.appendChild(bodyEl);
  tpEditable(bodyEl, () => h.body || "", v => { h.body = v; return tpSaveRoom(room); });
  if (typeof h.pickup === "string") tpAuthorPanel(d, [
    { label: "Logged to the field notebook when picked up", get: () => h.pickup,
      set: v => { h.pickup = v; return tpSaveRoom(room); } }]);
  if (h.gives) {                         // a carried THING (a key, a rope), not a notebook fact — see shared/inventory.js
    const want = Array.isArray(h.gives) ? h.gives : [h.gives];
    const btn = document.createElement("button"); btn.className = "qsubmit";
    const tk = gateKey(room.key, "gives:" + (h.id || h.label || ""));   // taken once per session, even if since used up
    const taken = () => pickedClues.has(tk);
    const setTaken = () => { btn.textContent = "✓ Taken"; btn.disabled = true; };
    if (taken()) setTaken();
    else {
      btn.textContent = h.pickupLabel || ("Take " + want.map(k => INVY.itemInfo(SCENARIO, k).name).join(" and "));
      btn.onclick = () => {
        if (taken()) return;
        pickedClues.add(tk);
        announceItems(INVY.grantItems(INV, h.gives, gameState));
        setTaken();
      };
    }
    d.appendChild(btn);
  }
  if (h.pickup) {
    const gk = gateKey(room.key, h.id || h.label || "");
    const btn = document.createElement("button"); btn.className = "qsubmit";
    const setTaken = () => { btn.textContent = "✓ In your notebook"; btn.disabled = true; };
    if (pickedClues.has(gk)) setTaken();
    else {
      btn.textContent = h.pickupLabel || "Add to notebook";   // `pickupLabel`: the verb the world uses (lair: copy onto the stick)
      btn.onclick = () => {
        if (pickedClues.has(gk)) return;
        pickedClues.add(gk);
        logToNotebook(h.label || room.title,
          (typeof h.pickup === "string") ? h.pickup : (h.body || h.label || ""),
          h.image || "", h.overlay);
        if (h.onPickup) applyEffects(Array.isArray(h.onPickup) ? h.onPickup : [h.onPickup]);   // e.g. inc a heights-read counter
        setTaken();
      };
    }
    d.appendChild(btn);
  }
  openModal(h.label || "Clue", d, null, h);
}

// A WONDER PLAQUE (2026-10-19, Lucas): teaches the real place/creature/structure a scenery room is built
// on. It is deliberately NOT a clue — the course runs a zero-clue budget — so it never touches the field
// notebook (no "Add to notebook", no logToNotebook), never solves or gates anything, and wears its own
// brass-and-enamel frame so students learn on sight that it is not puzzle material. The title is rendered
// INSIDE the card because `.mtitle` is hidden in the player. All text is real text (never baked into the
// optional card image), and the image's alt is the title.
// THE NOTICE-BOARD LINK (2026-11-06, Harvest Home): a plaque with `link` {href, label?} gets an "Open <label>"
// button that goes to another scenario's play.html (a relative path inside rooms/, which validate_assets.py
// checks exists). It is how a chapter's home world reaches its graded pair. HIDDEN in a live class session,
// joined or not (liveMode() && !isSolo()): the class server serves only this scenario's folder, and a class
// mid-lecture should stay in the game. Shown in ordinary play, test play and a solo game.
function plaqueLink(h) {
  const L = h.link;
  if (!L || typeof L.href !== "string" || !L.href) return null;
  if (liveMode() && !LIVE.isSolo()) return null;
  const a = document.createElement("a");
  a.className = "qsubmit plaquelink";
  a.href = new URL(L.href, document.baseURI).href;
  a.textContent = "Open " + (L.label || h.title || h.label || "it");
  a.style.cssText = "display:inline-block;margin-top:10px;text-decoration:none";
  return a;
}
function openPlaque(h) {
  // IMAGE-ONLY PLAQUE (voyage, Lucas 2026-10-20): an `image` with no `title` and no `body` is a card whose
  // text is baked into the picture, so nothing else is drawn: no kicker, no title, no body, no modal title.
  if (h.image && !h.title && !h.body) {
    const card = document.createElement("div"); card.className = "plaquecard imageonly";
    const img = document.createElement("img"); img.className = "plaqueimg";
    img.src = h.image; img.alt = h.alt || h.label || "";
    card.appendChild(img);
    const go = plaqueLink(h);
    if (go) card.appendChild(go);
    openModal("", card, null, null, "wide");
    return;
  }
  const card = document.createElement("div"); card.className = "plaquecard";
  const kicker = document.createElement("div"); kicker.className = "plaquekicker";
  kicker.textContent = h.kicker || "Wonder of the world";    // a notice board says something else ("Notice")
  card.appendChild(kicker);
  if (h.image) {
    const img = document.createElement("img"); img.className = "plaqueimg";
    img.src = h.image; img.alt = h.title || h.label || "";
    card.appendChild(img);
  }
  const title = document.createElement("h3"); title.className = "plaquetitle";
  title.textContent = h.title || h.label || "";
  card.appendChild(title);
  tpEditable(title, () => h.title || "", v => { h.title = v; return tpSaveRoom(room); });
  const body = document.createElement("p"); body.className = "plaquebody";
  if (isTestPlay()) body.textContent = h.body || "";     // raw source, so an HTML edit round-trips
  else body.innerHTML = h.body || "";
  card.appendChild(body);
  tpEditable(body, () => h.body || "", v => { h.body = v; return tpSaveRoom(room); });
  if (h.credit || isTestPlay()) {
    const credit = document.createElement("div"); credit.className = "plaquecredit";
    credit.textContent = h.credit || "";
    card.appendChild(credit);
    tpEditable(credit, () => h.credit || "", v => { h.credit = v; return tpSaveRoom(room); });
  }
  const go = plaqueLink(h);
  if (go) card.appendChild(go);
  openModal(h.title || h.label || "Plaque", card, null, h);
}

// A READ-BY-EYE INSTRUMENT (2026-10-20): a painted still with code-drawn, physics-driven parts in a wide
// modal. Like a plaque it is never a gate, never a clue and never logged; the player reads a number off it.
// `kind` picks the renderer; each kind's fields are documented in the header. Peg positions survive
// closing and reopening within a visit (in memory only: nothing about an instrument is saved or graded).
const INSTRUMENTS = { drawdown: mountDrawdown, pca_plate: mountPcaPlate, fish_board: mountFishBoard, tide: mountTide,
                      variance_meter: mountVarianceMeter, ghost_lines: mountGhostLines,
                      anova_board: mountAnovaBoard, dataset_explorer: mountDatasetExplorer,
                      sigmoid_board: mountSigmoidBoard, scoreboard: mountScoreboard, bank: mountBank,
                      scan_log: WUI.mountScanLog };   // a scanner door's entry log (lair): rows on the hotspot's scanLog
// Fisher's board. A config carrying a `permanova` block (a PERMANOVA instrument config) gets two tabs, "ANOVA" and
// "PERMANOVA"; without one it is the plain ANOVA board, unchanged. The PERMANOVA tab mounts on first open; the
// tab last shown is remembered per config for the visit (in memory only, like the board's visited steps).
const _boardTab = new WeakMap();
function mountAnovaBoard(host, o) {
  const anovaOpts = Object.assign({}, o, { params: Object.assign({ skin: "board" }, o.params) });
  const pcfg = o.config && o.config.permanova;
  if (!pcfg) return mountAnovaInstrument(host, anovaOpts);
  const wrap = document.createElement("div"); wrap.className = "boardtabbed";
  const bar = document.createElement("div"); bar.className = "boardtabs"; bar.setAttribute("role", "tablist");
  const paneA = document.createElement("div"), paneP = document.createElement("div");
  paneA.className = "boardpane boardpane-anova"; paneP.className = "boardpane boardpane-permanova";
  wrap.append(bar, paneA, paneP); host.appendChild(wrap);
  const inst = { anova: mountAnovaInstrument(paneA, anovaOpts), permanova: null };
  const tabs = {};
  const show = which => {
    if (which === "permanova" && !inst.permanova)
      inst.permanova = mountPermanovaInstrument(paneP, { config: pcfg, params: Object.assign({ skin: "board" }, pcfg.params) });
    paneA.hidden = which !== "anova"; paneP.hidden = which !== "permanova";
    for (const k in tabs) { tabs[k].classList.toggle("on", k === which); tabs[k].setAttribute("aria-selected", String(k === which)); }
    _boardTab.set(o.config, which);
  };
  for (const [k, label] of [["anova", "ANOVA"], ["permanova", "PERMANOVA"]]) {
    const b = document.createElement("button"); b.type = "button"; b.className = "boardtab boardtab-" + k;
    b.setAttribute("role", "tab"); b.textContent = label; b.onclick = () => show(k);
    bar.appendChild(b); tabs[k] = b;
  }
  show(_boardTab.get(o.config) || "anova");
  return { destroy: () => { for (const k in inst) if (inst[k]) inst[k].destroy(); wrap.remove(); } };
}
// Opening zooms from the hotspot's marker into the close-up (settled design, notes §5 of diamonds), so the
// student sees the board on the wall become the board in their hands. Skipped under reduced motion.
function zoomFromHotspot(h) {
  const box = document.querySelector("#modal .mbox");
  const mk = document.querySelector(".hsmark.hs-" + String(h.id || "").replace(/[^\w-]/g, "_"));
  if (!box || !mk || !box.animate || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const a = mk.getBoundingClientRect(), b = box.getBoundingClientRect();
  if (!b.width || !b.height) return;
  const dx = (a.left + a.width / 2) - (b.left + b.width / 2), dy = (a.top + a.height / 2) - (b.top + b.height / 2);
  const k = Math.max(0.04, Math.min(0.3, (a.width * 4) / b.width));
  box.animate([{ transform: `translate(${dx}px, ${dy}px) scale(${k})`, opacity: 0.3 },
               { transform: "none", opacity: 1 }], { duration: 320, easing: "cubic-bezier(.2,.7,.2,1)" });
}
const _instrumentGeom = new Map(), _instrumentState = new Map();
async function openInstrument(h) {
  const card = document.createElement("div"); card.className = "instrumentcard " + (h.kind || "");
  const mount = INSTRUMENTS[h.kind];
  const sk = (room && room.key) + "/" + h.id;
  openModal(h.label || "Instrument", card, null, h, "wide");
  zoomFromHotspot(h);
  if (!mount) {
    const p = document.createElement("p"); p.textContent = "This instrument cannot be opened here.";
    card.appendChild(p); console.error("instrument: unknown kind", h.kind);
    return;
  }
  try {
    // `geometry` is optional only for a kind with no painted still (dataset_explorer); every other kind's validator demands it.
    let geometry = h.geometry ? _instrumentGeom.get(h.geometry) : {};
    if (!geometry) {
      geometry = await (await fetch(h.geometry)).json();
      _instrumentGeom.set(h.geometry, geometry);
    }
    // `config` (optional): a second JSON the instrument reads its numbers from (the tide machine's machine.json).
    let config;
    if (h.config) {
      config = _instrumentGeom.get(h.config);
      if (!config) { config = await (await fetch(h.config)).json(); _instrumentGeom.set(h.config, config); }
    }
    if (!card.isConnected) return;                       // closed while the geometry loaded
    // `pulleys` (optional, {itemKey: partId}): parts that come from the player's CARRIED items (shared/inventory.js);
    // only the ones held reach the instrument's shelf. `params.mountedUntilTaken` (dunes' town bench machine) inverts
    // it: the parts are on the machine until the player takes them, so only the ones NOT carried are passed.
    const untilTaken = !!(h.params && h.params.mountedUntilTaken);
    const held = h.pulleys ? Object.entries(h.pulleys).filter(([k]) => INV.held.includes(k) !== untilTaken).map(([, pid]) => pid) : undefined;
    // `params` (optional): per-hotspot settings the kind reads (the variance meter: utility, powered).
    // `configUrl`: where `config` came from, so a config naming its own files (the dataset explorer's CSV) resolves beside it.
    // `hotspot`: the hotspot itself, for a kind whose data ride inline on it (the showpiece bank's cards).
    const inst = mount(card, { geometry, config, configUrl: h.config, held, params: h.params || {}, art: h.art || {}, hotspot: h, pegs: _instrumentState.get(sk), sound: !liveSilent(),
                               onPegs: v => _instrumentState.set(sk, v) });
    _modalTeardown = () => inst.destroy();
  } catch (e) {
    console.error("instrument failed to open", e);
    const p = document.createElement("p"); p.textContent = "This instrument could not be loaded.";
    card.appendChild(p);
  }
}

// ---- dial (world-state control) + map-view (state-conditioned image) — the multiple-mappings
// mechanic (2026-07-18). A `dial` writes gameState[key] among labelled states (no gate, no codec); a
// `mapview` in a possibly-distant room shows the image mapped to the CURRENT dial state, so the same
// chart re-reads differently as the dial is flipped. Cross-referencing the states IS the puzzle.
//   dial    → { key, states:[{value,label}], hint?, restsCaption? }
//   mapview → { key, images:{<state>:"path"}, caption?, empty? }
function dialLabel(h, val) {
  const s = (h.states || []).find(x => x.value === val);
  return s ? (s.label || s.value) : (val == null ? "—" : val);
}
function openDial(h) {
  const key = h.key || h.id;
  const states = h.states || [];
  const wrap = document.createElement("div");
  // brass gauge face + swinging needle (decorative; the sigil buttons below are what you click)
  const face = document.createElement("div"); face.className = "dialface";
  const needle = document.createElement("div"); needle.className = "needle";
  const hub = document.createElement("div"); hub.className = "hub";
  face.appendChild(needle); face.appendChild(hub);
  const row = document.createElement("div");
  row.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;justify-content:center;margin:10px 0";
  const caption = document.createElement("div"); caption.className = "qfeedback";
  const angleFor = i => states.length > 1 ? (-52 + 104 * i / (states.length - 1)) : 0;
  const refresh = () => {
    const cur = gameState[key];
    const idx = states.findIndex(s => s.value === cur);
    needle.style.transform = "translateX(-50%) rotate(" + (idx < 0 ? 0 : angleFor(idx)) + "deg)";
    // `restsCaption: false` (per dial, 2026-10-06) drops the "rests on" line — the highlighted button already
    // says where the dial sits — and shows the authored `hint` in its place. Needed where a dial ALWAYS has a
    // value (a scenario `state` default, as on waterfalls' gates), or the hint can never appear at all.
    caption.textContent = (cur != null && h.restsCaption !== false)
      ? ("The dial rests on " + dialLabel(h, cur) + ".")
      : (cur != null) ? (h.hint || "")
      // The fallback must be WORLD-NEUTRAL. It used to say "somewhere in the ship" — written for airship,
      // and then shown verbatim in a jungle temple, which read as a bug to the player (2026-08-27).
      // Author a `hint` per dial; this is only the safety net.
      : (h.hint || "Turn the dial — somewhere, something answers.");
    row.querySelectorAll("button").forEach(b => {
      const on = b.dataset.v === cur;
      b.style.outline = on ? "2px solid #ffd88c" : "";
      b.style.opacity = on ? "1" : ".75";
    });
  };
  states.forEach(s => {
    const b = document.createElement("button"); b.className = "ghost"; b.dataset.v = s.value;
    b.textContent = s.label || s.value;
    b.onclick = async () => {
      // THE TRAIN TICKETS (bathhouse, Lucas 2026-10-28): a dial flagged `ride` is a train line. In a live (or solo)
      // game, moving it from one stop to another asks the session first: free between stops this player has
      // already linked, else it spends one ticket and links them for good; refused, the lever does not move.
      let rideNote = "";
      const from = gameState[key] != null ? gameState[key] : h.default;
      if (h.ride && liveMode() && LIVE.isJoined() && from != null && from !== s.value) {
        const r = await LIVE.ride(from, s.value).catch(() => null);
        if (!r) return toast("Can't reach the class session. Check your connection.");
        if (!r.ok) return toast(r.j.error || "You need a train ticket for that ride.");
        if (r.j.spent) rideNote = " You used a train ticket: ride between these stops as often as you like now.";
      }
      // A state may carry its own `toast` (2026-09-16): "The dial clicks to Put the torch to the brazier." read
      // badly on a ceremonial gesture. Absent keeps the stock line; an empty string suppresses it.
      const msg = (s.toast != null) ? s.toast : ("The dial clicks to " + (s.label || s.value) + ".");
      gameState[key] = s.value; if (msg || rideNote) toast((msg + rideNote).trim()); refresh();
      // A dial may carry `sfx` (path string or {src,volume}) — the lever/valve throw sound (a monorail
      // switch-door's clunk). One-shot on each throw. Absent ⇒ silent, so every existing dial is unchanged.
      if (h.sfx) playOneShot(typeof h.sfx === "string" ? h.sfx : h.sfx.src, (typeof h.sfx === "object") ? h.sfx.volume : undefined);
      // If ANYTHING in this room shows a state view, re-render so the art (and, for a switch-door, where it
      // leads) follows the lever immediately: a monorail door's open-view, or the Pharos lamp's beam swinging
      // onto the player's ship. Guarded so ordinary dial rooms (mapview only) are untouched.
      const hasVariantArt = (room.hotspots || []).some(h2 => h2 && Array.isArray(h2.variants) && h2.variants.length);
      if (hasVariantArt && h.fadeBlackMs && !h.endsEscape) { closeModal(); fadeThroughBlack(+h.fadeBlackMs, rerenderCurrentRoom); }
      else if (hasVariantArt) rerenderCurrentRoom();
      // A dial flagged `endsEscape` IS the finale — the player's own hand performing the last gesture (the
      // Pharos beam). Let the sound land and the new state-variant actually render, THEN show the escape
      // finish; jumping straight there would hide the very image the gesture produces.
      if (h.endsEscape) {
        closeModal();
        setTimeout(showEscapeDone, hasVariantArt ? 1600 : 900);
      }
    };
    row.appendChild(b);
  });
  wrap.appendChild(face); wrap.appendChild(row); wrap.appendChild(caption);
  tpAuthorPanel(wrap, [
    { note: "State values are not editable here — world-state conditions and art variants key on them." },
    { label: "Caption before it is turned (hint)", get: () => h.hint || "", set: v => { h.hint = v; return tpSaveRoom(room); } },
    ...states.map((s, i) => ({ label: "Button " + (i + 1) + " (" + s.value + ")", get: () => s.label || "",
                               set: v => { s.label = v; return tpSaveRoom(room); } })),
    ...states.map((s, i) => ({ label: "Message when turned to " + s.value + " (toast)", get: () => s.toast || "",
                               set: v => { s.toast = v; return tpSaveRoom(room); } })),
    { label: "Shown while it is still locked (lockedBody)", get: () => h.lockedBody || "",
      set: v => { h.lockedBody = v; return tpSaveRoom(room); } },
  ]);
  openModal(h.label || "The dial", wrap, null, h);
  refresh();
}
// ---- bell-pull (#16, spa 2026-10-20) — a dial with `mode:"pull"` ---------------------------------------
// One click on the cord IS the pull: no modal, it flips gameState[key] (lit ⇄ dark, so a wrong pull is undone
// by pulling again), rings (authored `sfx`, else a synthesised bell, lower on the "off" pull) and toasts
// `onToast`/`offToast`. The far effect is read elsewhere: a `lock` with `mode:"state"` (buildStateLockCard),
// or any condition `{eq:[key, true]}`. The marker carries `pulled` while on, the cord's own local state.
let _bellCtx = null;
function pullCord(h) {
  const key = BELL.pullKey(h);
  const on = BELL.togglePull(gameState, key);
  if (sfxOn) {
    if (h.sfx) playOneShot(typeof h.sfx === "string" ? h.sfx : h.sfx.src, (typeof h.sfx === "object") ? h.sfx.volume : undefined);
    else {
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) { _bellCtx = _bellCtx || new AC(); if (_bellCtx.state === "suspended") _bellCtx.resume(); BELL.ringBell(_bellCtx, on); }
      } catch (e) {}
    }
  }
  const msg = BELL.pullToast(h, on);
  if (msg) toast(msg);
  if (h.id) document.querySelectorAll("#pano .hs-" + String(h.id).replace(/[^\w-]/g, "_"))
    .forEach(el => el.classList.toggle("pulled", on));
  // Same rule as a dial: if this room shows state art, re-render so it follows the pull at once.
  if ((room.hotspots || []).some(h2 => h2 && Array.isArray(h2.variants) && h2.variants.length)) rerenderCurrentRoom();
}
// ---- THE RIDE (networks/subway, settled 2026-09-17) ------------------------------------------------
// A cab's one control is a `lever` hotspot: {type:"lever", line, availableWhen?, lockedBody?, hint?, sfx?}.
// It offers up-line / down-line (only the directions with a next berth — ride.js), and a pull runs the
// train EXPRESS to the next berth: a sequence of full-scene clip states on the cab's own panorama
// (running / live / ghost …), crossfaded where the state changes, then arrival on the stopped state. The
// planning is pure and unit-tested in ride.js; this block only turns the plan into pictures and time.
// Inert unless SCENARIO.ride is authored AND a hotspot is typed `lever`, so no other scenario can reach it.
function openLever(h) {
  const cfg = SCENARIO.ride;
  const line = h.line;
  const wrap = document.createElement("div");
  const p = document.createElement("p");
  if (!RIDE.usesRide(SCENARIO) || !cfg.lines[line]) {
    p.textContent = "The lever is seized solid.";
    console.warn("pano-player: lever with no scenario.ride line", line);
    wrap.appendChild(p);
    return openModal(h.label || "The lever", wrap, null, h);
  }
  const here = RIDE.currentStation(cfg, line, gameState[RIDE.atKey(cfg, line)]);
  const opts = RIDE.leverOptions(cfg, line, here);
  p.textContent = opts.length ? (h.hint || "Pull the lever and the train runs through to the next station.")
                              : "The line runs nowhere from here.";
  wrap.appendChild(p);
  const row = document.createElement("div");
  row.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;justify-content:center;margin:10px 0";
  opts.forEach(o => {
    const b = document.createElement("button"); b.className = "ghost"; b.dataset.dir = o.dir;
    b.textContent = o.label;
    b.onclick = () => {
      closeModal();
      if (h.sfx) playOneShot(typeof h.sfx === "string" ? h.sfx : h.sfx.src, (typeof h.sfx === "object") ? h.sfx.volume : undefined);
      startRide(RIDE.planRide(cfg, line, here, o.dir));
    };
    row.appendChild(b);
  });
  wrap.appendChild(row);
  tpAuthorPanel(wrap, [
    { note: "Directions and destinations come from scenario.ride (line " + line + "), not from this card." },
    { label: "Caption above the buttons (hint)", get: () => h.hint || "", set: v => { h.hint = v; return tpSaveRoom(room); } },
    { label: "Shown while it is still locked (lockedBody)", get: () => h.lockedBody || "",
      set: v => { h.lockedBody = v; return tpSaveRoom(room); } },
  ]);
  openModal(h.label || "The lever", wrap, null, h);
}

// The still for a clip state in this room: a full-scene variant carrying that state (the house carriers:
// night_wash→energised, ride_live, ride_ghost, ride_running), else the convention `<room>/scene_<state>.png`.
function rideStill(r, state) {
  for (const h of (r.hotspots || [])) {
    for (const v of (h && Array.isArray(h.variants) ? h.variants : [])) {
      const b = Array.isArray(v.box) ? v.box : h.box;
      if (v && v.state === state && v.panorama && Array.isArray(b) && b.join() === "0,0,1,1") return v.panorama;
    }
  }
  return r.key + "/scene_" + state + ".png";
}
// The committed FULL-SCENE clip baked from that state (carrier `cinemagraph.state`), or null.
function rideClip(r, state) {
  const c = pickCinemagraphs(r.hotspots, state).find(c => c.box.join() === "0,0,1,1");
  return c ? c.video : null;
}
function _loadVideo(src) {
  // Resolves to a playing-ready <video> or null (missing/failed file => the state's still stands in).
  return new Promise(res => {
    if (!src) return res(null);
    const v = document.createElement("video");
    v.muted = true; v.loop = true; v.playsInline = true; v.preload = "auto";
    let done = false;
    const fin = ok => { if (done) return; done = true; res(ok ? v : null); };
    v.addEventListener("loadeddata", () => fin(true), { once: true });
    v.addEventListener("error", () => fin(false), { once: true });
    setTimeout(() => fin(v.readyState >= 2), 6000);
    v.src = src;
  });
}

function cancelRide() {
  const r = riding; riding = null;
  if (r && r.stop) { try { r.stop(); } catch (e) {} }
  delete gameState.ride_segment;
}

function startRide(plan) {
  if (!plan || riding) return;
  const cfg = SCENARIO.ride, cab = room;
  const xf = cfg.crossfade != null ? cfg.crossfade : RIDE.DEFAULT_CROSSFADE;
  const loopS = cfg.loopSeconds || RIDE.DEFAULT_LOOP_SECONDS;
  let yaw = 0; try { yaw = viewer.getYaw(); } catch (e) {}
  const log = [];
  riding = { plan, stop: null, log };            // set NOW: markers go dead while the media loads
  _clearPanoRetry();                             // a stale "Try again" must not sit over the ride
  const want = [...new Set([plan.arrival.state, ...plan.segments.map(s => s.state)])];
  Promise.all(want.map(st =>
    _loadImg(rideStill(cab, st)).catch(() => _loadImg(cab.panorama)).catch(() => null)
      .then(img => _loadVideo(rideClip(cab, st)).then(video => [st, { img, video }]))))
  .then(pairs => {
    if (!riding || riding.plan !== plan || room !== cab) return;   // cancelled while loading
    const media = Object.fromEntries(pairs);
    const first = media[plan.arrival.state].img || pairs.find(([, m]) => m.img)[1].img;
    const W = first.naturalWidth || first.width, H = first.naturalHeight || first.height;
    // Timeline: departure (the stopped state, fading straight into the first tunnel), the planned
    // segments, then arrival. A segment lasts loops × its clip's own length (the still's: loopSeconds);
    // where the state changes the next segment starts `xf` early and fades up over it (ride_preview.py).
    const clipLen = st => { const v = media[st].video; return (v && isFinite(v.duration) && v.duration > 0) ? v.duration : loopS; };
    const segs = [{ state: plan.arrival.state, dur: xf }]
      .concat(plan.segments.map(s => ({ state: s.state, station: s.station, dur: s.loops * clipLen(s.state) })))
      .concat([{ state: plan.arrival.state, dur: xf, arrive: true }]);
    let t = 0;
    segs.forEach((s, i) => {
      if (i > 0) t -= (segs[i - 1].state !== s.state) ? xf : 0;
      s.start = Math.max(0, t); t = s.start + s.dur; s.end = t;
    });
    const arriveAt = segs[segs.length - 1].start + xf;
    const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
    const ctx = cv.getContext("2d");
    const draw = st => {
      const m = media[st];
      if (m.video && m.video.readyState >= 2) ctx.drawImage(m.video, 0, 0, W, H);
      else if (m.img) ctx.drawImage(m.img, 0, 0, W, H);
    };
    let raf = 0, t0 = 0, cur = null;
    const playing = new Set();
    const setPlaying = states => {
      Object.entries(media).forEach(([st, m]) => {
        if (!m.video) return;
        if (states.has(st) && !playing.has(st)) { m.video.play().catch(() => {}); playing.add(st); }
        if (!states.has(st) && playing.has(st)) { m.video.pause(); playing.delete(st); }
      });
    };
    const frame = now => {
      if (!riding || riding.plan !== plan) return;
      if (!t0) t0 = now;
      const el = (now - t0) / 1000;
      if (el >= arriveAt) return arriveRide(plan);
      const live = segs.filter(s => s.start <= el && el < s.end);
      const top = live[live.length - 1] || segs[segs.length - 1];
      setPlaying(new Set(live.map(s => s.state)));
      if (top !== cur) {                      // a new segment is on screen: world state + sound follow
        cur = top;
        gameState.ride_segment = top.state;
        log.push(top.station ? top.state + ":" + top.station : top.state);
        try { syncRoomSfx(); } catch (e) {}
      }
      ctx.globalAlpha = 1;
      live.forEach((s, i) => {
        ctx.globalAlpha = i === 0 ? 1 : Math.min(1, Math.max(0, (el - s.start) / xf));
        draw(s.state);
      });
      ctx.globalAlpha = 1;
      try { viewer && viewer.setUpdate && viewer.setUpdate(true); } catch (e) {}
      raf = requestAnimationFrame(frame);
    };
    draw(plan.arrival.state);
    _keepStage = true;
    _renderViewer(cv, yaw, true, true);          // one dynamic, marker-less viewer for the whole run
    // Registered AFTER _renderViewer (which tears down whatever was there), so the next viewer rebuild —
    // arrival, or a test-play jump — stops this loop and releases the videos.
    _cineStop = () => {
      cancelAnimationFrame(raf);
      Object.values(media).forEach(m => { if (m.video) { try { m.video.pause(); m.video.removeAttribute("src"); m.video.load(); } catch (e) {} } });
    };
    riding.stop = _cineStop;
    raf = requestAnimationFrame(frame);
  })
  .catch(e => { console.error("ride failed; arriving directly", e); arriveRide(plan); });
}

function arriveRide(plan) {
  if (!riding || riding.plan !== plan) return;
  const log = riding.log;
  riding = null;
  delete gameState.ride_segment;
  gameState[RIDE.atKey(SCENARIO.ride, plan.line)] = plan.toRoom;   // the platform door now opens here
  // A completed run marks its LINE as ridden (`rode_<line>` = "1"). Subway's escape lock is gated on every
  // line being ridden (Lucas, 2026-09-19): the answer is read off the stacked line maps, which the player can
  // only hold by riding every line, so the lock should not open before that. Gate with
  // {"all": [{"eq": ["rode_<line>", "1"]}, ...]}.
  gameState["rode_" + plan.line] = "1";
  const tail = log[log.length - 1] === plan.arrival.state ? [] : [plan.arrival.state];
  lastRide = { from: plan.from, to: plan.to, toRoom: plan.toRoom, log: log.concat(tail) };
  _keepStage = true;
  rerenderCurrentRoom();                         // stopped state, markers back, door leads to the new berth
}
let lastRide = null;
let _keepStage = false;   // one-shot: the next _renderViewer keeps #pano visible (ride swaps)
// Read-only probe for tests / the author console (harmless in play, like window.PanoMixer).
window.PanoRide = {
  riding: () => !!riding,
  segment: () => (riding ? gameState.ride_segment || null : null),
  at: line => (SCENARIO && SCENARIO.ride ? gameState[RIDE.atKey(SCENARIO.ride, line)] : undefined),
  last: () => lastRide,
  rode: line => gameState["rode_" + line] === "1",
};
// Read-only probe for the portal transit (tests / the author console), like PanoRide.
window.PanoTransit = {
  active: () => !!transiting,
  time: () => (transiting && transiting.video ? transiting.video.currentTime : null),   // clip playback position
  room: () => (room ? room.key : null),
  yaw: () => { try { return viewer ? viewer.getYaw() : null; } catch (e) { return null; } },
  pitch: () => { try { return viewer ? viewer.getPitch() : null; } catch (e) { return null; } },
};

function openMapview(h) {
  const key = h.key || "dial";
  const state = gameState[key];
  const src = (h.images && h.images[state]) || null;
  const d = document.createElement("div");
  if (src) {
    const img = document.createElement("img");
    img.src = src; img.alt = "";
    img.style.cssText = "max-width:100%;border-radius:8px;display:block;margin:0 auto";
    d.appendChild(img);
  } else {
    const p = document.createElement("div"); p.className = "qfeedback";
    p.textContent = h.empty || "The chart is dark — the dial hasn't been set to a mapping yet.";
    d.appendChild(p);
  }
  if (h.caption) {
    const c = document.createElement("div"); c.className = "qfeedback"; c.style.marginTop = "8px";
    c.textContent = (state != null ? (dialLabel(h, state) + " — ") : "") + h.caption;
    d.appendChild(c);
  }
  openModal(h.label || "The chart", d, null, h, "wide");
}

// Pick-a-point-on-the-plot puzzle (used by the escape "map on the wall"). `h.map` =
// { image (path rel. to play.html), points:[{lake, box:[x0,y0,x1,y1] as image fractions}],
//   answer:"<lake>", instructions?, feedback?:{correct, wrong} }. The plot is deliberately UNLABELLED
// (built from the real data), so the player recreates it with geom_text to find their lake, then clicks
// its point. Ungraded (escape phase) — clicking the correct point's box solves the room.
function openMapPuzzle(h, qIndex) {
  if (viewer) resumeYaw = viewer.getYaw();
  openModal(h.label || "The survey chart", buildMapCard(h.map, solveKeepingOpen(h, qIndex)), devSolveThunk(h, qIndex), h, "wide");
}
function buildMapCard(map, onSolved) {
  const card = document.createElement("div"); card.className = "mapcard";
  // No instructions by default — deliberately blank, like the combination lock (the absence of a prompt
  // IS the puzzle). Only shows a line if a scenario explicitly authors `map.instructions`.
  const instrHTML = map.instructions ? `<div class="mapinstr">${map.instructions}</div>` : "";
  card.innerHTML =
    `${instrHTML}
     <div class="mapholder"><img class="mapimg" src="${map.image}" alt=""><div class="mappts"></div></div>
     <div class="qfeedback"></div>`;
  const pts = card.querySelector(".mappts"), fb = card.querySelector(".qfeedback");
  let done = false;
  (map.points || []).forEach(p => {
    const b = p.box || [0, 0, 0, 0];
    const dot = document.createElement("button"); dot.className = "mappt"; dot.type = "button";
    dot.setAttribute("aria-label", "a lake");
    dot.style.left = (b[0] * 100) + "%"; dot.style.top = (b[1] * 100) + "%";
    dot.style.width = ((b[2] - b[0]) * 100) + "%"; dot.style.height = ((b[3] - b[1]) * 100) + "%";
    dot.addEventListener("click", () => {
      if (done) return;
      if (p.lake === map.answer) {
        done = true; dot.classList.add("hit");
        fb.className = "qfeedback ok"; fb.innerHTML = (map.feedback && map.feedback.correct) || "That's the one.";
        setTimeout(() => onSolved({ answer: 1, attempts: 1 }), 900);
      } else {
        // Neutral, no hint (matches the combination lock's "Nothing happens.") — the puzzle stays blank.
        fb.className = "qfeedback no";
        fb.innerHTML = (map.feedback && map.feedback.wrong) || "Nothing happens.";
      }
    });
    pts.appendChild(dot);
  });
  return card;
}

// `qIndex` (optional) = the dynamic-queue index this opening is serving, threaded through to
// solveRoom so the result is recorded against the QUEUE rung rather than the room. Undefined for
// every normal fixed-puzzle scenario.
function openPuzzle(h, qIndex) {
  if (h.map) return openMapPuzzle(h, qIndex);   // pick-a-point-on-the-plot puzzle (static image, no console)
  if (h.pick) return openPickPuzzle(h, qIndex); // Type 4: make-the-plot, click the tagged point (live console + picker)
  if (viewer) resumeYaw = viewer.getYaw();   // remember where we're facing, to restore after the door opens
  // Set code/output while the console block is still in the document — querying
  // #code-input after moving it into a detached div would return null.
  $("#code-input").value = h.starterCode || "";
  $("#webr-output").innerHTML = "";
  const cb = $("#console-block");
  const grid = document.createElement("div"); grid.className = "qa";
  const left = document.createElement("div");   // console pane
  const right = document.createElement("div");   // question pane
  left.appendChild(cb);                          // move the live console in
  const onSolved = solveKeepingOpen(h, qIndex);
  // A puzzle grades EITHER on the live R session (`check`) OR by multiple choice (`question`).
  const pid = PQ.attemptKey(gateKey(room.key, h.id), h, qIndex);   // per-room attempt-count key (ids repeat across rooms); per rung on a series slot
  right.appendChild(h.check ? buildCheckCard(h.check, onSolved, pid, h) : buildQuestion(h.question, onSolved, pid));
  grid.appendChild(left); grid.appendChild(right);
  openModal(h.label || "Puzzle", grid, devSolveThunk(h, qIndex), h, "wide");
}

// multiple-choice card — gate is the *product* of running the analysis
function buildQuestion(q, onSolved, pid) {
  const maxA = q.maxAttempts || 4; let attempts = attemptCounts.get(pid) || 0, sel = -1;
  const card = document.createElement("div"); card.className = "qcard";
  const grp = "q" + Math.round(performance.now());
  card.innerHTML =
    `<div class="qprompt">${q.prompt}</div><div class="qopts"></div>
     <div class="qfeedback"></div><button class="qsubmit" disabled>Submit answer</button>`;
  const opts = card.querySelector(".qopts"), fb = card.querySelector(".qfeedback"), sub = card.querySelector(".qsubmit");
  const save = () => tpSaveRoom(room);
  tpEditable(card.querySelector(".qprompt"), () => q.prompt || "", v => { q.prompt = v; return save(); });
  q.options.forEach((o, i) => {
    const l = document.createElement("label"); l.className = "qopt";
    l.innerHTML = `<input type="radio" name="${grp}"><span></span>`;
    const span = l.querySelector("span");
    span.textContent = o;
    if (isTestPlay() && i === q.correct) l.classList.add("tpcorrect");   // which option is keyed
    l.querySelector("input").addEventListener("change", () => { sel = i; sub.disabled = false; });
    // Editing an option must not toggle its radio, or every correction silently answers the question.
    tpEditable(span, () => q.options[i] || "", v => { q.options[i] = v; return save(); });
    span.addEventListener("click", e => { if (isTestPlay()) e.preventDefault(); });
    opts.appendChild(l);
  });
  // Everything the player can read that is NOT on screen right now.
  tpAuthorPanel(card, [
    { note: "Option " + (q.correct + 1) + " is the keyed answer (ringed above). The index is NOT editable "
          + "here — it must stay in lockstep with decoder/decode_codes.R." },
    { label: "On the correct answer (also the field-notebook entry)",
      get: () => (q.feedback && q.feedback.correct) || "",
      set: v => { q.feedback = q.feedback || {}; q.feedback.correct = v; return save(); } },
    ...((q.feedback && q.feedback.wrong) || []).map((_, i) => ({
      label: "Wrong-answer hint " + (i + 1) + " (shown on attempt " + (i + 1) + ")",
      get: () => q.feedback.wrong[i] || "",
      set: v => { q.feedback.wrong[i] = v; return save(); } })),
  ]);
  sub.addEventListener("click", () => {
    if (sel < 0) return;
    attempts++; attemptCounts.set(pid, attempts);
    if (sel === q.correct) {
      fb.className = "qfeedback ok"; fb.innerHTML = q.feedback.correct;
      sub.disabled = true; opts.style.pointerEvents = "none";
      setTimeout(() => onSolved({ answer: sel, attempts }), 900);   // MCQ: report chosen index + tries
    } else if (attempts >= maxA) {
      fb.className = "qfeedback out"; fb.innerHTML = q.feedback.reveal || "Out of attempts.";
      sub.disabled = true; opts.style.pointerEvents = "none";
    } else {
      fb.className = "qfeedback no";
      const hints = q.feedback.wrong || [];
      fb.innerHTML = (hints[Math.min(attempts - 1, hints.length - 1)] || "Not quite.") +
        ` <span class="attempts">(attempt ${attempts} of ${maxA})</span>`;
    }
  });
  // restore state if the student closed the modal and came back (attempts persist for the session)
  if (attempts >= maxA) {
    fb.className = "qfeedback out"; fb.innerHTML = q.feedback.reveal || "Out of attempts.";
    sub.disabled = true; opts.style.pointerEvents = "none";
  } else if (attempts > 0) {
    fb.className = "qfeedback no";
    fb.innerHTML = `<span class="attempts">(${attempts} of ${maxA} attempts used)</span>`;
  }
  return card;
}

// console-check card (Phase 4) — grade on the LIVE R session, not a radio index. The answer is
// the *product* of running the analysis: the student assigns result var(s), hits "Check my
// answer", and the engine evaluates check.expr (a single R logical) against their session. Same
// feedback ladder as the MCQ card. A puzzle carries EITHER `check` OR `question`.
// check: { prompt, requires:[vars], expr, hint, maxAttempts?, feedback?:{correct,wrong[],reveal} }
function buildCheckCard(check, onSolved, pid, h) {
  const maxA = check.maxAttempts || 4; let attempts = attemptCounts.get(pid) || 0;
  const fbk = check.feedback || {};
  const card = document.createElement("div"); card.className = "qcard";
  card.innerHTML =
    `<div class="qprompt">${check.prompt || "Assign your result, then check it."}</div>
     <div class="qfeedback"></div><button class="qsubmit">Check my answer</button>`;
  const fb = card.querySelector(".qfeedback"), sub = card.querySelector(".qsubmit");
  tpEditable(card.querySelector(".qprompt"), () => check.prompt || "", v => { check.prompt = v; return tpSaveRoom(room); });
  tpAuthorPanel(card, tpFeedbackRows(check, h, "The grader (check.expr) is not editable here — it is pinned "
    + "by the scenario's tests. Required object(s): " + ((check.requires || []).join(", ") || "none") + "."));
  sub.addEventListener("click", async () => {
    if (!rconsole || !rconsole.ready) {
      fb.className = "qfeedback no"; fb.innerHTML = "R is still starting — give it a moment, run your code, then check.";
      return;
    }
    sub.disabled = true; const label = sub.textContent; sub.textContent = "checking…";
    const res = await checkAnswer(check, rconsole.webR);
    sub.textContent = label;
    if (res.reason === "missing") {   // required var not defined yet — nudge, don't spend an attempt
      fb.className = "qfeedback no";
      fb.innerHTML = check.hint ||
        ("Assign your result to " + (check.requires || []).map(v => `<code>${v}</code>`).join(", ") + " first, then run it.");
      sub.disabled = false; return;
    }
    /*
     * The check itself ERRORED — it did not return an answer, so it has not told us the student is
     * wrong. This used to fall straight through to attempts++ and the generic "Not quite — check your
     * pipeline and rerun.", which burned one of (usually) four graded attempts and told the student
     * their ANSWER was wrong when in fact their object was the wrong type or shape for the check to run
     * against at all. No attempt is spent here, for the same reason "missing" spends none: an error
     * carries no evidence about correctness.
     */
    if (res.reason === "error") {
      fb.className = "qfeedback no";
      fb.innerHTML = "That didn't cost you an attempt — the check couldn't run against your result, " +
        "which usually means " + (check.requires || []).map(v => `<code>${v}</code>`).join(", ") +
        " holds something of an unexpected type or shape. Run it on its own and look at what comes back.";
      sub.disabled = false; return;
    }
    attempts++; attemptCounts.set(pid, attempts);
    if (res.ok) {
      fb.className = "qfeedback ok"; fb.innerHTML = fbk.correct || "Correct — the door gives way.";
      setTimeout(() => onSolved({ answer: 1, attempts }), 900);   // console-check: answer=1 (solved) + tries
    } else if (attempts >= maxA) {
      fb.className = "qfeedback out"; fb.innerHTML = fbk.reveal || check.hint || "Out of attempts.";
    } else {
      fb.className = "qfeedback no";
      const hints = fbk.wrong || (check.hint ? [check.hint] : []);
      fb.innerHTML = (hints[Math.min(attempts - 1, hints.length - 1)] || "Not quite — check your pipeline and rerun.") +
        ` <span class="attempts">(attempt ${attempts} of ${maxA})</span>`;
      sub.disabled = false;
    }
  });
  // restore state if the student closed the modal and came back (attempts persist for the session)
  if (attempts >= maxA) {
    fb.className = "qfeedback out"; fb.innerHTML = fbk.reveal || check.hint || "Out of attempts.";
    sub.disabled = true;
  } else if (attempts > 0) {
    fb.className = "qfeedback no";
    fb.innerHTML = `<span class="attempts">(${attempts} of ${maxA} attempts used)</span>`;
  }
  return card;
}

// evaluate a check against the live R session: every `requires` var must exist, then `expr`
// must return a single TRUE. Returns { ok } or { ok:false, reason:"missing"|"error" }.
async function checkAnswer(check, webR) {
  for (const v of (check.requires || [])) {
    let ex = false;
    try { ex = await webR.evalRBoolean(`exists(${JSON.stringify(v)})`); } catch (e) { ex = false; }
    if (!ex) return { ok: false, reason: "missing" };
  }
  try {
    const val = await webR.evalRBoolean(check.expr);
    return { ok: !!val };
  } catch (e) {
    return { ok: false, reason: "error" };
  }
}

// ---- Type 4: pick-the-point (make the plot, click the answer) ----
// The student builds their OWN plot in the live console (left pane) and assigns it to `p`; the engine
// then renders THAT plot as the clickable surface (right pane) by swapping each layer's geom for its
// ggiraph interactive twin and splicing `data_id`/`tooltip = <idColumn>` (renderStudentPickSvg). Clicking
// the mark whose `data-id` === `pick.answer` solves the room. Graded like a `check`: reports { answer:1,
// attempts } so it flows through solveRoom -> roomResults -> codec with NO schema change (a pick room's
// decoder-key slot is therefore 1, the "solved" byte, same as a console-check). ggiraph is installed
// LAZILY on first use so only picker rooms pay its ~6.5s install (it's off the scenario-wide boot).
// Rendering the student's own plot (2026-07-28): robust to aes() in ggplot() OR the geom, coord_flip,
// points/bars, piped data — validated in tests/student_pick_smoke.mjs. `pick.plotCode` (the authored
// plot) is retained as a reference/fallback but is NOT rendered in normal play.
// pick: { prompt, answer, idColumn, idNoun?, plotCode?, width?, height?, maxAttempts?, hint?, feedback?:{correct,wrong[],reveal} }
let ggiraphReady = false;
async function ensureGgiraph(webR) {
  if (ggiraphReady) return;
  let have = false;
  try { have = await webR.evalRBoolean('requireNamespace("ggiraph", quietly = TRUE)'); } catch (e) { have = false; }
  if (!have) await webR.installPackages(["ggiraph"], { quiet: true });
  ggiraphReady = true;
}
// LEGACY / reference: render the AUTHORED plot code (which must leave its ggplot in `p`) through
// ggiraph's dsvg device. Retained for the smoke test + as an optional fallback; NOT used in normal play
// now that the picker renders the student's own plot (renderStudentPickSvg below).
async function renderPickSvg(webR, pick) {
  const w = pick.width || 7, h = pick.height || 4.2;
  const rcode =
    "{ suppressWarnings(suppressMessages({ library(ggplot2); library(ggiraph); library(dplyr) }))\n" +
    pick.plotCode + "\n" +
    ".er_f <- tempfile(fileext = \".svg\")\n" +
    "ggiraph::dsvg(file = .er_f, width = " + w + ", height = " + h + ")\n" +
    "print(p); grDevices::dev.off()\n" +
    "paste(readLines(.er_f), collapse = \"\\n\") }";
  return webR.evalRString(rcode);
}
// Render the STUDENT'S own plot (the ggplot they assigned to `p` in the console) as the clickable picker:
// swap each layer's geom for its ggiraph interactive twin and splice data_id/tooltip = <pick.idColumn>,
// so the marks on their chart become clickable + identity-tagged. `data_id` only needs the id column to
// exist in the layer data, so it's robust to WHERE aes() lives (ggplot() vs the geom), to coord_flip,
// points/bars, and piped data (validated: tests/student_pick_smoke.mjs). Throws if `p` isn't a taggable
// ggplot — the caller turns that into a "use a standard ggplot" nudge.
async function renderStudentPickSvg(webR, pick) {
  const w = pick.width || 7, h = pick.height || 4.2;
  const idcol = JSON.stringify(pick.idColumn || "");
  const ans = JSON.stringify(String(pick.answer ?? ""));
  const rcode = `{ suppressWarnings(suppressMessages({ library(ggplot2); library(ggiraph); library(dplyr) }))
.er_make_interactive <- function(p, idcol, ans = "") {
  if (!inherits(p, "ggplot")) stop("not a ggplot")
  ns <- asNamespace("ggiraph")
  # ---- TREES (ggtree) take a different route entirely (2026-09-28) --------------------------------
  # Swapping geoms cannot work on a ggtree plot, for two reasons found by inspecting a real one:
  #   1. the TIP LABELS -- the things a student actually wants to click -- are 'GeomTextGGtree', a
  #      ggtree-specific geom, and ggiraph has no 'GeomInteractiveTextGGtree' twin for it; and
  #   2. the only twinnable layers are the two 'GeomSegment' BRANCH layers, so the generic path would
  #      happily make branches clickable as if they were samples -- exactly the edges-not-nodes bug
  #      the note further down warns about.
  # So for a tree we ignore every existing layer and add ONE interactive point layer sitting on the
  # tip coordinates, one mark per tip. The tree still LOOKS like the book's tree; the points are a
  # visible, clickable target on each tip (alpha 0.32 -- deliberately painted, because a fully
  # transparent SVG mark is not reliably hit-testable under 'pointer-events: visiblePainted').
  # Detected by DATA SHAPE, not by class(p): 'isTip' is the tidytree marker and survives any '+'.
  tree_tips <- function(p) {
    d <- p$data
    if (!is.data.frame(d) || !all(c("isTip", "x", "y") %in% names(d))) return(NULL)
    tips <- d[which(d$isTip %in% TRUE), , drop = FALSE]
    if (!nrow(tips)) return(NULL)
    # The hclust frame does NOT carry the author's id column: runMatrixAnalysis renames a single
    # 'columns_w_sample_ID_info' to 'sample_unique_ID', and ggtree copies it into 'label'. Both hold
    # the sample name, so either satisfies a pick whose answer is that name.
    col <- if (idcol %in% names(tips) && any(nzchar(as.character(tips[[idcol]])), na.rm = TRUE)) idcol
           else if ("label" %in% names(tips)) "label"
           else if ("sample_unique_ID" %in% names(tips)) "sample_unique_ID"
           else return(NULL)
    tips$.er_id <- as.character(tips[[col]])
    tips <- tips[!is.na(tips$.er_id) & nzchar(tips$.er_id), , drop = FALSE]
    if (nrow(tips)) tips else NULL
  }
  .er_tips <- tree_tips(p)
  if (!is.null(.er_tips)) {
    return(p + ggiraph::geom_point_interactive(
      data = .er_tips,
      ggplot2::aes(x = x, y = y, data_id = .er_id, tooltip = .er_id),
      inherit.aes = FALSE, size = 3.2, alpha = 0.32, colour = "#1f6feb"))
  }
  # ---- everything else: swap each layer's geom for its ggiraph twin ------------------------------
  twin <- function(geom) {
    cand <- paste0("GeomInteractive", sub("^Geom", "", class(geom)[1]))
    if (exists(cand, envir = ns, inherits = FALSE)) get(cand, envir = ns) else NULL
  }
  # The id column the student's plot actually carries. Students name their own columns: a summary key
  # (origin / station...) or a count (summarize(group_size = n()) rather than n = n()). So when idcol is
  # absent from the layer's data, use the column that holds the keyed ANSWER (a text one first), then
  # the first text column; in a one-row-per-entity summary those are the entity / the measure clicked.
  pick_col <- function(d) {
    if (!is.data.frame(d) || idcol %in% names(d)) return(idcol)
    txt <- names(d)[vapply(d, function(x) is.character(x) || is.factor(x), logical(1))]
    hit <- if (nzchar(ans)) names(d)[vapply(d, function(x) ans %in% as.character(x), logical(1))] else character(0)
    if (length(hit)) { th <- intersect(txt, hit); return(if (length(th)) th[1] else hit[1]) }
    if (length(txt)) txt[1] else idcol
  }
  layer_df <- function(i) { ld <- p$layers[[i]]$data; if (is.data.frame(ld)) ld else p$data }
  # If ANY layer carries idcol, tag only those layers. A drawn network has a segment layer (edges: start_node,
  # end_node...) and a point layer (nodes: node_name); falling back on the edges would make a LINE clickable
  # as if it were a station (2026-09-16, beacons' boss). The fallback is for plots where no layer has idcol.
  has_id <- vapply(seq_along(p$layers), function(i) { d <- layer_df(i); is.data.frame(d) && idcol %in% names(d) }, logical(1))
  changed <- FALSE
  lines <- integer(0)
  for (i in seq_along(p$layers)) {
    if (any(has_id) && !has_id[i]) next
    # A line/path/step is ONE mark per group, so it can carry only one id: a geom_line()-only elbow plot
    # had nothing per-point to click (2026-10-19). Leave lines as drawn; give them points below.
    if (inherits(p$layers[[i]]$geom, "GeomPath")) { lines <- c(lines, i); next }
    g <- twin(p$layers[[i]]$geom)
    if (is.null(g)) next
    p$layers[[i]]$geom <- g
    col <- pick_col(layer_df(i))
    add <- ggplot2::aes(data_id = !!rlang::sym(col), tooltip = !!rlang::sym(col))
    m <- p$layers[[i]]$mapping
    p$layers[[i]]$mapping <- if (is.null(m)) add else utils::modifyList(m, add)
    changed <- TRUE
  }
  # Lines with no other clickable layer: add an interactive point at each vertex (painted, alpha 0.32,
  # because a fully transparent SVG mark is not reliably hit-testable).
  if (!changed) for (i in lines) {
    ld <- p$layers[[i]]$data
    col <- pick_col(layer_df(i))
    add <- ggplot2::aes(data_id = !!rlang::sym(col), tooltip = !!rlang::sym(col))
    m <- p$layers[[i]]$mapping
    p <- p + ggiraph::geom_point_interactive(
      mapping = if (is.null(m)) add else utils::modifyList(m, add),
      data = if (is.data.frame(ld)) ld else NULL, inherit.aes = p$layers[[i]]$inherit.aes,
      size = 3.2, alpha = 0.32, colour = "#1f6feb")
    changed <- TRUE
  }
  if (!changed) stop("no taggable layer")
  p
}
.er_p <- .er_make_interactive(p, ${idcol}, ${ans})
.er_f <- tempfile(fileext = ".svg")
ggiraph::dsvg(file = .er_f, width = ${w}, height = ${h})
print(.er_p); grDevices::dev.off()
paste(readLines(.er_f), collapse = "\\n") }`;
  return webR.evalRString(rcode);
}
function openPickPuzzle(h, qIndex) {
  if (viewer) resumeYaw = viewer.getYaw();
  // Seed the console while it's still in the document (querying #code-input after the move returns null).
  $("#code-input").value = h.starterCode || "";
  $("#webr-output").innerHTML = "";
  // Clear any `p` left over from an earlier pick room so THIS room requires the student to build their
  // own plot (the draw gate is `p` being a fresh ggplot). Best-effort, fire-and-forget.
  if (rconsole && rconsole.ready) rconsole.webR.evalRVoid('suppressWarnings(if (exists("p")) rm(p))').catch(() => {});
  const cb = $("#console-block");
  const grid = document.createElement("div"); grid.className = "qa";
  const left = document.createElement("div");    // live console pane
  const right = document.createElement("div");    // prompt + interactive picker
  left.appendChild(cb);
  const onSolved = solveKeepingOpen(h, qIndex);
  const pid = PQ.attemptKey(gateKey(room.key, h.id), h, qIndex);   // per-room attempt-count key; per rung on a series slot
  right.appendChild(buildPickCard(h.pick, onSolved, pid, h));
  grid.appendChild(left); grid.appendChild(right);
  openModal(h.label || "Puzzle", grid, devSolveThunk(h, qIndex), h, "wide");
}
function buildPickCard(pick, onSolved, pid, h) {
  const maxA = pick.maxAttempts || 4; let attempts = attemptCounts.get(pid) || 0;
  const fbk = pick.feedback || {};
  // STUDENT mode (`pick.idColumn` set) renders the student's own plot (`p`) tagged by idColumn; LEGACY
  // mode (no idColumn) renders the authored `pick.plotCode`. Both no longer auto-draw.
  const studentMode = !!pick.idColumn;
  const card = document.createElement("div"); card.className = "qcard";
  card.innerHTML =
    `<div class="qprompt">${pick.prompt || "Plot the data, then click your answer on the chart."}</div>
     <div class="pickholder" style="margin:8px 0;min-height:60px"></div>
     <div class="qfeedback"></div>
     <button class="qsubmit">${studentMode ? "Draw the clickable chart" : "Draw the chart"}</button>`;
  const holder = card.querySelector(".pickholder"), fb = card.querySelector(".qfeedback"),
        btn = card.querySelector(".qsubmit");
  tpEditable(card.querySelector(".qprompt"), () => pick.prompt || "", v => { pick.prompt = v; return tpSaveRoom(room); });
  tpAuthorPanel(card, tpFeedbackRows(pick, h, "The keyed answer is “" + (pick.answer || "") + "” (id column: "
    + (pick.idColumn || "—") + "). Not editable here — it is pinned by the scenario's tests."));
  let done = attempts >= maxA;
  // STUDENT mode: they build a ggplot in the console and assign it to `p`, and the engine renders THAT.
  // `p` is cleared on modal open, so this gate only passes once they've built a fresh plot in THIS puzzle.
  const hasStudentPlot = async () => {
    try { return await rconsole.webR.evalRBoolean('exists("p") && inherits(p, "ggplot")'); }
    catch (e) { return false; }
  };

  // LIVE task (`pick.liveGrade`): the answer is not in the browser, so every click goes to the server.
  // No attempt limit; a wrong click starts the server's cooldown instead.
  let liveBusy = false;
  const liveClick = async (id) => {
    if (liveBusy) return;
    liveBusy = true;
    try {
      const r = await pick.liveGrade(id);
      if (r.correct) {
        done = true; holder.style.pointerEvents = "none";
        fb.className = "qfeedback ok"; fb.textContent = r.feedback || "That's the one.";
        setTimeout(() => onSolved(r), 1600);
      } else if (r.error) {
        done = true; holder.style.pointerEvents = "none";
        fb.className = "qfeedback out"; fb.textContent = r.error;
      } else {
        fb.className = "qfeedback no";
        fb.textContent = (r.feedback || "Not that one. Look again.") +
          (r.cooldown_s ? " Try again in " + r.cooldown_s + " s." : "");
      }
    } finally { liveBusy = false; }
  };

  const wireClicks = () => {
    holder.querySelectorAll("[data-id]").forEach(el => {
      el.style.cursor = "pointer";
      el.addEventListener("click", () => {
        if (done) return;
        if (pick.liveGrade) return liveClick(el.getAttribute("data-id"));
        if (el.getAttribute("data-id") === pick.answer) {
          done = true; holder.style.pointerEvents = "none";
          fb.className = "qfeedback ok"; fb.innerHTML = fbk.correct || "That's the one.";
          setTimeout(() => onSolved({ answer: 1, attempts: attempts + 1 }), 900);   // graded like a check
        } else {
          attempts++; attemptCounts.set(pid, attempts);
          if (attempts >= maxA) {
            done = true; holder.style.pointerEvents = "none";
            fb.className = "qfeedback out"; fb.innerHTML = fbk.reveal || pick.hint || "Out of attempts.";
          } else {
            fb.className = "qfeedback no";
            const hints = fbk.wrong || (pick.hint ? [pick.hint] : []);
            fb.innerHTML = (hints[Math.min(attempts - 1, hints.length - 1)] || "Not that one — read the chart again.") +
              ` <span class="attempts">(attempt ${attempts} of ${maxA})</span>`;
          }
        }
      });
    });
  };

  const noun = pick.idNoun || "point";
  const draw = async () => {
    if (!rconsole || !rconsole.ready) {
      fb.className = "qfeedback no"; fb.innerHTML = "R is still starting — give it a moment, then press Draw.";
      return;
    }
    if (studentMode && !(await hasStudentPlot())) {   // enforce "make the plot yourself": build + assign `p`
      fb.className = "qfeedback no";
      fb.innerHTML = `Build your chart in the console and assign it to <code>p</code> (e.g. <code>p &lt;- ggplot(...) + geom_col()</code>), run it, then draw the clickable chart.`;
      return;
    }
    btn.disabled = true; const label = btn.textContent; btn.textContent = "drawing…";
    try {
      await ensureGgiraph(rconsole.webR);
      const svg = studentMode
        ? await renderStudentPickSvg(rconsole.webR, pick)   // render the STUDENT'S own plot, tagged
        : await renderPickSvg(rconsole.webR, pick);         // legacy: render the authored plot
      holder.innerHTML = svg;
      const svgEl = holder.querySelector("svg");
      if (svgEl) {   // make it responsive within the pane (keep the viewBox, drop fixed px size)
        svgEl.removeAttribute("width"); svgEl.removeAttribute("height");
        svgEl.style.maxWidth = "100%"; svgEl.style.height = "auto";
      }
      wireClicks();
      btn.textContent = "Redraw";
    } catch (e) {
      // Student mode has two distinct failure modes: their code errored vs. their plot can't be tagged.
      const msg = !studentMode
        ? "The chart didn't render — check your code and try again."
        : /not a ggplot/.test(String(e && (e.message || e)))
          ? `Assign your finished plot to <code>p</code> and run it, then draw.`
          : `That plot can’t be made clickable — use a standard ggplot with one mark per ${noun} (points or bars), then draw again.`;
      fb.className = "qfeedback no"; fb.innerHTML = msg;
      btn.textContent = label;
    } finally {
      btn.disabled = false;
    }
  };
  btn.addEventListener("click", draw);
  // NO auto-draw (either mode): the student presses Draw. In student mode they must first build the plot
  // in the console and assign it to `p`.
  // Restore end-state if attempts were exhausted earlier this session.
  if (pick.liveGrade) {
    done = false;
    fb.className = "qfeedback no";
    fb.innerHTML = "Write your code in the console, save your plot as <code>p</code> and run it, then click “Draw the clickable chart” and click your answer on it.";
  } else if (done && attempts >= maxA) {
    fb.className = "qfeedback out"; fb.innerHTML = fbk.reveal || pick.hint || "Out of attempts.";
  } else if (attempts > 0) {
    fb.className = "qfeedback no"; fb.innerHTML = `<span class="attempts">(${attempts} of ${maxA} attempts used)</span>`;
  } else if (studentMode) {
    fb.className = "qfeedback no"; fb.innerHTML = "Build your graph in the console using ggplot and assign it to an object <code>p</code>. Then click “Draw the clickable chart” to render the clickable version of your graph and click on the geometric object that represents the answer to the question.";
  } else {
    fb.className = "qfeedback no"; fb.innerHTML = "Press “Draw the chart”, then click your answer on it.";
  }
  return card;
}

// LIVE "object" task (live server kind "object"): no plot to click. The student writes the code
// themselves and the answer is the R object it makes (`task.objectName`). Check runs the server-sent
// `checkCode` in their WebR, which returns a sign-proof fingerprint of that object (or a NO* sentinel,
// caught here so a missing object costs no cooldown), and the server compares it with the key.
function buildObjectCard(task, onSolved) {
  const card = document.createElement("div"); card.className = "qcard";
  card.innerHTML = `<div class="qprompt">${task.prompt}</div>
     <div class="qfeedback no"></div>
     <button class="qsubmit"></button>`;
  const fb = card.querySelector(".qfeedback"), btn = card.querySelector(".qsubmit");
  const name = escHtml(task.objectName || "your object");
  btn.textContent = task.checkLabel || "Check my answer";
  fb.innerHTML = `Write your code in the console, save the result as <code>${name}</code>, run it, then press “${escHtml(btn.textContent)}”.`;
  const SENTINEL = {
    NOOBJ: `There's no <code>${name}</code> yet. Save your result with <code>${name} &lt;- ...</code> and run it.`,
    NOTDF: `<code>${name}</code> isn't a table. It should be the output of the analysis.`,
    NODIM: `<code>${name}</code> has no <code>Dim_1</code> and <code>Dim_2</code> columns. Did the analysis run?`,
  };
  let done = false;
  btn.addEventListener("click", async () => {
    if (done) return;
    if (!rconsole || !rconsole.ready) {
      fb.className = "qfeedback no"; fb.textContent = "R is still starting. Give it a moment, then check again.";
      return;
    }
    btn.disabled = true; const label = btn.textContent; btn.textContent = "checking…";
    try {
      let fpr;
      try { fpr = await rconsole.webR.evalRString(task.checkCode); }
      catch (e) { fpr = "NOOBJ"; }
      if (SENTINEL[fpr]) { fb.className = "qfeedback no"; fb.innerHTML = SENTINEL[fpr]; return; }
      const r = await task.liveGrade(fpr);
      if (r.correct) {
        done = true; btn.style.display = "none";
        fb.className = "qfeedback ok"; fb.textContent = r.feedback || "That's it.";
        setTimeout(() => onSolved(r), 1600);
      } else if (r.error) {
        done = true; btn.style.display = "none";
        fb.className = "qfeedback out"; fb.textContent = r.error;
      } else {
        fb.className = "qfeedback no";
        fb.textContent = (r.feedback || "Not quite. Check your code.") +
          (r.cooldown_s ? " Try again in " + r.cooldown_s + " s." : "");
      }
    } finally { btn.disabled = false; btn.textContent = label; }
  });
  return card;
}

// LIVE multiple choice (pool kind "mcq", e.g. basic_math/bathhouse): no console, just the dealt options in
// the server's shuffled order. The keyed answer never reaches the browser; liveGrade sends the option id.
// THE WORKED ANSWER (SOLO ONLY, 2026-11-06): in a one-player practice game a right answer carries the task's
// `solution`, and `task.canReveal` adds a "Show me" button, shown after one wrong try, that fetches it (`task.reveal()`). Either way the card
// shows it and STAYS OPEN until the player closes it (a "Done" button), instead of closing itself. The class
// server never sends a solution and canReveal is false there, so a class card behaves exactly as before.
function showWorkedAnswer(card, code) {
  if (!code || card.querySelector(".qsolution")) return;
  const box = document.createElement("div"); box.className = "qsolution";
  box.style.cssText = "margin:10px 0 4px;text-align:left";
  const h = document.createElement("div"); h.textContent = "A worked answer:";
  h.style.cssText = "font-weight:600;margin-bottom:4px";
  const pre = document.createElement("pre");
  pre.style.cssText = "margin:0;padding:8px 10px;border-radius:8px;background:rgba(0,0,0,.35);white-space:pre-wrap;" +
    "font:13px/1.4 ui-monospace,Menlo,Consolas,monospace;max-height:40vh;overflow:auto";
  pre.textContent = code;
  box.appendChild(h); box.appendChild(pre);
  const ci = document.querySelector("#modal #code-input");     // an R task: the console sits beside the card
  if (ci) {
    const put = document.createElement("button"); put.type = "button"; put.className = "qsubmit qsolput";
    put.textContent = "Put it in the console"; put.style.marginTop = "6px";
    put.addEventListener("click", () => { ci.value = code; ci.dispatchEvent(new Event("input")); ci.focus(); });
    box.appendChild(put);
  }
  card.querySelector(".qfeedback").after(box);
}
function buildLiveMcqCard(task, onSolved) {
  const card = document.createElement("div"); card.className = "qcard";
  const grp = "lq" + Math.round(performance.now());
  // a prompt with a line break (the bathhouse library's passage, then its question, 2026-11-16) keeps its lines
  const lines = /\n/.test(task.prompt) ? ' style="white-space:pre-line;text-align:left"' : "";
  card.innerHTML = `<div class="qprompt"${lines}>${task.prompt}</div><div class="qopts"></div>
     <div class="qfeedback"></div><button class="qsubmit" disabled>Check my answer</button>`;
  const opts = card.querySelector(".qopts"), fb = card.querySelector(".qfeedback"), btn = card.querySelector(".qsubmit");
  let sel = null, done = false;
  let show = null;
  if (task.canReveal) {                       // solo only: the worked answer, offered after ONE wrong try (Lucas, 2026-11-06)
    show = document.createElement("button"); show.type = "button"; show.className = "qsubmit qshowme";
    show.textContent = "Show me"; show.style.marginLeft = "8px"; show.style.display = "none";
    show.addEventListener("click", async () => {
      show.disabled = true;
      const code = await task.reveal().catch(() => null);
      if (code) { showWorkedAnswer(card, code); show.style.display = "none"; }
      else { show.disabled = false; fb.className = "qfeedback no"; fb.textContent = "No worked answer for this one."; }
    });
    btn.after(show);
  }
  const doneBtn = r => {                      // the card stays open with a worked answer showing: close by hand
    const b = document.createElement("button"); b.type = "button"; b.className = "qsubmit qdone"; b.textContent = "Done";
    b.addEventListener("click", () => { onSolved(r); closeModal(); });   // Done always closes (the right answer itself no longer does)
    (card.querySelector(".qsolution") || fb).after(b);
  };
  (task.options || []).forEach(o => {
    const l = document.createElement("label"); l.className = "qopt";
    l.innerHTML = `<input type="radio" name="${grp}"><span></span>`;
    l.querySelector("span").textContent = o.text;
    l.querySelector("input").addEventListener("change", () => { sel = o.id; if (!done) btn.disabled = false; });
    opts.appendChild(l);
  });
  btn.addEventListener("click", async () => {
    if (done || sel === null) return;
    btn.disabled = true; const label = btn.textContent; btn.textContent = "checking…";
    try {
      const r = await task.liveGrade(sel);
      if (r.correct) {
        done = true; btn.style.display = "none"; opts.style.pointerEvents = "none";
        fb.className = "qfeedback ok"; fb.textContent = r.feedback || "That's it.";
        if (show) show.style.display = "none";
        if (r.solution || card.querySelector(".qsolution")) { showWorkedAnswer(card, r.solution); doneBtn(r); }
        else setTimeout(() => onSolved(r), 1600);
      } else if (r.error) {
        done = true; btn.style.display = "none"; opts.style.pointerEvents = "none";
        if (show) show.style.display = "none";
        fb.className = "qfeedback out"; fb.textContent = r.error;
      } else {
        if (show && !card.querySelector(".qsolution")) show.style.display = "";   // one wrong try unlocks Show me
        fb.className = "qfeedback no";
        fb.textContent = (r.feedback || "Not quite. Try again.") +
          (r.cooldown_s ? " Try again in " + r.cooldown_s + " s." : "");
      }
    } finally { btn.textContent = label; if (!done) btn.disabled = false; }
  });
  return card;
}

// LIVE matching (pool kind "match"; bathhouse level 3, Lucas 2026-11-11): the deal carries two shuffled columns
// (`left` numbers, `right` their words) under opaque ids, never the pairing. Tap one item, then one in the other
// column, to pair them; a pair shares a colour AND a letter badge (colour-blind safe); tapping a paired item undoes
// that pair. Check opens at four pairs and sends "lid=rid,..."; a wrong check keeps the pairs so they can be fixed.
const MATCH_LETTERS = ["A", "B", "C", "D"];
const MATCH_COLOURS = ["#e69f00", "#56b4e9", "#cc79a7", "#f0e442"];   // Okabe-Ito: apart for every colour vision
// The card's pairing state, pure (tests/live_match_card.test.mjs): st = {pairs: [{l, r, letter}], pick: {side, id}|null}.
function matchTap(st, side, id) {
  const pairs = st.pairs.slice();
  const at = pairs.findIndex(p => (side === "l" ? p.l : p.r) === id);
  if (at >= 0) { pairs.splice(at, 1); return { pairs, pick: null }; }               // undo that pair
  if (!st.pick) return { pairs, pick: { side, id } };
  if (st.pick.side === side) return { pairs, pick: st.pick.id === id ? null : { side, id } };   // change of mind
  const used = new Set(pairs.map(p => p.letter));
  const letter = MATCH_LETTERS.find(x => !used.has(x)) || "";
  const l = side === "l" ? id : st.pick.id, r = side === "r" ? id : st.pick.id;
  pairs.push({ l, r, letter });
  return { pairs, pick: null };
}
function buildLiveMatchCard(d, onSolved) {
  const card = document.createElement("div"); card.className = "qcard matchcard";
  card.innerHTML = `<div class="qprompt"></div><div class="matchhelp">Tap a number, then the words that say it.
     Tap a pair again to undo it.</div><div class="matchgrid"><div class="matchcol"></div><div class="matchcol"></div></div>
     <div class="qfeedback"></div><button class="qsubmit" disabled>Check my matches</button>`;
  card.querySelector(".qprompt").textContent = d.question || "";
  const [colL, colR] = card.querySelectorAll(".matchcol");
  const fb = card.querySelector(".qfeedback"), btn = card.querySelector(".qsubmit");
  const need = Math.min((d.left || []).length, (d.right || []).length);
  let st = { pairs: [], pick: null }, done = false;
  const els = { l: new Map(), r: new Map() };
  const paint = () => {
    for (const side of ["l", "r"]) for (const [id, el] of els[side]) {
      const p = st.pairs.find(x => (side === "l" ? x.l : x.r) === id);
      const k = p ? MATCH_LETTERS.indexOf(p.letter) : -1;
      el.classList.toggle("paired", !!p);
      el.classList.toggle("picked", !!(st.pick && st.pick.side === side && st.pick.id === id));
      el.setAttribute("aria-pressed", p || el.classList.contains("picked") ? "true" : "false");
      el.style.background = p ? MATCH_COLOURS[k] : "";
      el.style.color = p ? "#1b1b1b" : "";
      el.querySelector(".mbadge").textContent = p ? p.letter : "";
    }
    if (!done) btn.disabled = st.pairs.length < need || !need;
  };
  for (const [side, col, list] of [["l", colL, d.left || []], ["r", colR, d.right || []]]) {
    for (const it of list) {
      const b = document.createElement("button"); b.type = "button"; b.className = "mitem " + (side === "l" ? "mnum" : "mword");
      b.innerHTML = `<span class="mbadge" aria-hidden="true"></span><span class="mtext"></span>`;
      b.querySelector(".mtext").textContent = it.text;
      b.addEventListener("click", () => {
        if (done) return;
        st = matchTap(st, side, it.id);
        paint();
      });
      els[side].set(it.id, b);
      col.appendChild(b);
    }
  }
  paint();
  btn.addEventListener("click", async () => {
    if (done || st.pairs.length < need) return;
    btn.disabled = true; const label = btn.textContent; btn.textContent = "checking…";
    try {
      const r = await d.liveGrade(st.pairs.map(p => p.l + "=" + p.r).join(","));
      if (r.correct) {
        done = true; btn.style.display = "none"; card.classList.add("matchdone");
        fb.className = "qfeedback ok"; fb.textContent = r.feedback || "That's it.";
        setTimeout(() => onSolved(r), 1600);
      } else if (r.error) {
        done = true; btn.style.display = "none";
        fb.className = "qfeedback out"; fb.textContent = r.error;
      } else {                                  // the pairs stay put: fix the wrong ones and check again
        fb.className = "qfeedback no";
        fb.textContent = (r.feedback || "Not quite. Try again.") +
          (r.cooldown_s ? " Try again in " + r.cooldown_s + " s." : "");
      }
    } finally { btn.textContent = label; if (!done) paint(); }
  });
  return card;
}

// LIVE MAKING CHANGE (pool kind "change"; bathhouse's sweet stall, Lucas 2026-11-13). The deal carries the price, the
// coin paid and the coins on offer, never the change. The child taps coins (1, 5, 10) into a tray, which shows them
// and their running total; a tray coin tapped goes back. Check sends the tray as "1,1,5"; the server says whether it
// adds up to paid - price. A wrong check keeps the tray so it can be fixed.
const CHANGE_MAX_COINS = 30;        // live_server.MAX_CHANGE_COINS
function buildLiveChangeCard(d, onSolved) {
  const card = document.createElement("div"); card.className = "qcard chgcard";
  card.innerHTML = `<div class="qprompt"></div>
     <div class="chgbill"><div>It costs<b class="chgprice"></b></div><div>Paid with<b class="chgpaid"></b></div></div>
     <div class="chgcoins"></div><div class="chgtray" aria-label="Your change"></div>
     <div class="chgsum">Change in the tray: <b class="chgtotal">0</b></div>
     <div class="qfeedback"></div>
     <div class="chgbtns"><button type="button" class="chgclear">Clear</button><button class="qsubmit" disabled>Check</button></div>`;
  card.querySelector(".qprompt").textContent = d.question || "";
  card.querySelector(".chgprice").textContent = d.price;
  card.querySelector(".chgpaid").textContent = d.paid;
  const tray = card.querySelector(".chgtray"), totalEl = card.querySelector(".chgtotal");
  const fb = card.querySelector(".qfeedback"), btn = card.querySelector(".qsubmit"), clear = card.querySelector(".chgclear");
  let coins = [], done = false;
  const adders = [];
  const paint = () => {
    tray.replaceChildren();
    coins.forEach((c, i) => {
      const b = document.createElement("button"); b.type = "button"; b.className = "chgcoin"; b.textContent = c;
      b.setAttribute("aria-label", "Take back a " + c);
      b.addEventListener("click", () => { if (done) return; coins.splice(i, 1); paint(); });
      tray.appendChild(b);
    });
    totalEl.textContent = coins.reduce((a, c) => a + c, 0);
    for (const a of adders) a.disabled = done || coins.length >= CHANGE_MAX_COINS;
    clear.disabled = done || !coins.length;
    if (!done) btn.disabled = !coins.length;
  };
  for (const c of d.coins || []) {
    const b = document.createElement("button"); b.type = "button"; b.className = "chgcoin"; b.textContent = c;
    b.setAttribute("aria-label", "Add a " + c);
    b.addEventListener("click", () => { if (done || coins.length >= CHANGE_MAX_COINS) return; coins.push(c); paint(); });
    adders.push(b);
    card.querySelector(".chgcoins").appendChild(b);
  }
  clear.addEventListener("click", () => { if (done) return; coins = []; paint(); });
  paint();
  btn.addEventListener("click", async () => {
    if (done || !coins.length) return;
    btn.disabled = true; const label = btn.textContent; btn.textContent = "checking…";
    try {
      const r = await d.liveGrade(coins.join(","));
      if (r.correct) {
        done = true; btn.style.display = "none"; clear.style.display = "none";
        fb.className = "qfeedback ok"; fb.textContent = r.feedback || "That's the right change.";
        setTimeout(() => onSolved(r), 1800);
      } else if (r.error) {
        done = true; btn.style.display = "none"; clear.style.display = "none";
        fb.className = "qfeedback out"; fb.textContent = r.error;
      } else {                                  // the tray stays: fix it and check again
        const said = r.feedback || "";
        fb.className = "qfeedback no";
        fb.textContent = (/^(not quite|hold on)/i.test(said) ? said : ("Not quite." + (said ? " " + said : ""))) +
          (r.cooldown_s ? " Try again in " + r.cooldown_s + " s." : "");
      }
    } finally { btn.textContent = label; paint(); }
  });
  return card;
}

// LIVE KEYPAD (pool kind "code"; bathhouse's lantern chest, Lucas 2026-11-13). The deal says how many digits, never the
// code; the server checks every try (unlimited, with the usual cooldown after a wrong one).
function buildLiveCodeCard(d, onSolved) {
  const n = Math.max(1, Math.min(4, d.digits | 0 || 2));
  const card = document.createElement("div"); card.className = "qcard codecard";
  card.innerHTML = `<div class="qprompt"></div><div class="codeboxes"></div><div class="codepad"></div>
     <div class="qfeedback"></div><button class="qsubmit" disabled>Check</button>`;
  card.querySelector(".qprompt").textContent = d.question || "";
  const boxes = card.querySelector(".codeboxes"), fb = card.querySelector(".qfeedback"), btn = card.querySelector(".qsubmit");
  const cells = Array.from({ length: n }, () => boxes.appendChild(document.createElement("span")));
  let typed = "", done = false;
  const paint = () => {
    cells.forEach((c, i) => { c.textContent = typed[i] || ""; });
    if (!done) btn.disabled = !typed;
  };
  ["1", "2", "3", "4", "5", "6", "7", "8", "9", "⌫", "0"].forEach(k => {
    const b = document.createElement("button"); b.type = "button"; b.textContent = k;
    if (k === "⌫") b.setAttribute("aria-label", "Rub out");
    b.addEventListener("click", () => {
      if (done) return;
      typed = k === "⌫" ? typed.slice(0, -1) : (typed + k).slice(0, n);
      paint();
    });
    card.querySelector(".codepad").appendChild(b);
  });
  paint();
  btn.addEventListener("click", async () => {
    if (done || !typed) return;
    btn.disabled = true; const label = btn.textContent; btn.textContent = "checking…";
    try {
      const r = await d.liveGrade(typed);
      if (r.correct) {
        done = true; btn.style.display = "none"; card.classList.add("codedone");
        fb.className = "qfeedback ok"; fb.textContent = r.feedback || "It opens!";
        setTimeout(() => onSolved(r), 2200);
      } else if (r.error) {
        done = true; btn.style.display = "none";
        fb.className = "qfeedback out"; fb.textContent = r.error;
      } else {
        fb.className = "qfeedback no";
        fb.textContent = (r.feedback || "Not quite. Try again.") + (r.cooldown_s ? " Try again in " + r.cooldown_s + " s." : "");
      }
    } finally { btn.textContent = label; paint(); }
  });
  return card;
}

// LIVE sewing (pool kinds "stitch" and "ribbon"; bathhouse's cottage sewing table, 2026-10-26). Hands-on, still
// server-checked: the deal carries the pattern (rows, per_row, grid) or the ribbon (length, cut, tape), never the
// answer. STITCH: tap the cloth to sew (tap again to unpick), then key the total on the pad; sends
// "<stitches per grid row>|<total>". RIBBON: move the scissors along the tape (tap/drag, or the arrows) and snip;
// sends the mark. Wrong answers get the server's feedback and cooldown, as for mcq.
function buildSewingCard(d, onSolved) {
  const NS = "http://www.w3.org/2000/svg";
  const mk = (tag, attrs, parent) => {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  };
  const card = document.createElement("div"); card.className = "qcard sewcard";
  card.innerHTML = `<div class="qprompt"></div><div class="sewboard"></div><div class="sewctl"></div>
     <div class="qfeedback"></div><button class="qsubmit" disabled></button>`;
  card.querySelector(".qprompt").textContent = d.question || "";
  const board = card.querySelector(".sewboard"), ctl = card.querySelector(".sewctl");
  const fb = card.querySelector(".qfeedback"), btn = card.querySelector(".qsubmit");
  let done = false, choice = () => null;

  if (d.kind === "stitch") {
    const [R, C] = d.grid, cw = 90, rh = 80, pad = 30, side = 90;
    const svg = mk("svg", { viewBox: `0 0 ${C * cw + pad * 2 + side} ${R * rh + pad * 2}`, class: "sewsvg" }, board);
    mk("rect", { x: 4, y: 4, width: C * cw + pad * 2 - 8, height: R * rh + pad * 2 - 8, rx: 16, fill: "#efe2c6" }, svg);
    const sewn = Array.from({ length: R }, () => Array(C).fill(false));
    const rowLab = [];
    const total = () => sewn.flat().filter(Boolean).length;
    for (let r = 0; r < R; r++) {
      rowLab.push(mk("text", { x: C * cw + pad * 2 + 12, y: pad + r * rh + rh / 2 + 10, class: "sewrow" }, svg));
      for (let c = 0; c < C; c++) {
        const x = pad + c * cw, y = pad + r * rh;
        const g = mk("g", { class: "sewcell", "data-r": r, "data-c": c }, svg);
        mk("rect", { x, y, width: cw, height: rh, fill: "transparent" }, g);   // the whole cell is the hit target
        mk("circle", { cx: x + cw / 2, cy: y + rh / 2, r: 5, fill: "#c9b48d" }, g);
        const st = mk("path", { d: `M ${x + 18} ${y + 16} L ${x + cw - 18} ${y + rh - 16} M ${x + 18} ${y + rh - 16} L ${x + cw - 18} ${y + 16}`,
                                stroke: "#c0392b", "stroke-width": 9, "stroke-linecap": "round", visibility: "hidden" }, g);
        g.addEventListener("click", () => {
          if (done) return;
          sewn[r][c] = !sewn[r][c];
          st.setAttribute("visibility", sewn[r][c] ? "visible" : "hidden");
          const n = sewn[r].filter(Boolean).length;
          rowLab[r].textContent = n ? "= " + n : "";   // per row only: the total is the child's to work out
          refresh();
        });
      }
    }
    const askRow = document.createElement("div"); askRow.className = "sewask";
    askRow.innerHTML = `<span>How many stitches in all?</span><span class="sewnum"></span>`;
    ctl.appendChild(askRow);
    const num = askRow.querySelector(".sewnum");
    let typed = "";
    const padEl = document.createElement("div"); padEl.className = "sewpad";
    ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "⌫"].forEach(k => {
      const b = document.createElement("button"); b.type = "button"; b.textContent = k;
      b.addEventListener("click", () => {
        if (done) return;
        typed = k === "⌫" ? typed.slice(0, -1) : (typed + k).replace(/^0+(?=\d)/, "").slice(0, 2);
        num.textContent = typed; refresh();
      });
      padEl.appendChild(b);
    });
    ctl.appendChild(padEl);
    const refresh = () => { if (!done) btn.disabled = !(typed && total()); };
    btn.textContent = "Check my sewing";
    choice = () => sewn.map(row => row.filter(Boolean).length).join(",") + "|" + typed;
  } else {   // ribbon
    const T = d.tape, L = d.length, unit = 50, x0 = 40, y = 90;
    const svg = mk("svg", { viewBox: `0 0 ${T * unit + x0 * 2} 196`, class: "sewsvg ribbon" }, board);
    mk("rect", { x: x0 - 12, y: y + 40, width: T * unit + 24, height: 54, rx: 5, fill: "#e8c84a" }, svg);
    for (let i = 0; i <= T; i++) {
      mk("line", { x1: x0 + i * unit, y1: y + 40, x2: x0 + i * unit, y2: y + 62, stroke: "#4a2f22", "stroke-width": 3 }, svg);
      mk("text", { x: x0 + i * unit, y: y + 88, "text-anchor": "middle", class: "sewtick" }, svg).textContent = i;
    }
    const keep = mk("rect", { x: x0, y: y - 6, width: L * unit, height: 38, rx: 4, fill: "#3f7fbf" }, svg);
    const off = mk("rect", { x: x0, y: y - 6, width: 0, height: 38, rx: 4, fill: "#3f7fbf", class: "sewoff" }, svg);
    const arcs = mk("g", {}, svg);
    const sc = mk("text", { y: y - 22, "text-anchor": "middle", class: "sewsc" }, svg); sc.textContent = "✂️";
    const cutLine = mk("line", { y1: y - 16, y2: y + 40, stroke: "#fff", "stroke-width": 3, "stroke-dasharray": "5 5" }, svg);
    let at = L;
    const line = document.createElement("div"); line.className = "sewline"; ctl.appendChild(line);
    const place = (m) => {
      at = Math.max(0, Math.min(T, m));
      const x = x0 + at * unit;
      sc.setAttribute("x", x); cutLine.setAttribute("x1", x); cutLine.setAttribute("x2", x);
      arcs.replaceChildren();
      for (let k = 1; at < L && k <= L - at; k++) {   // the count back from the end, one hop per mark
        const a = L - k;
        mk("path", { d: `M ${x0 + (a + 1) * unit - 4} ${y - 8} q ${-unit / 2} -26 ${-unit + 8} 0`, stroke: "#ffd88c",
                     "stroke-width": 3, fill: "none" }, arcs);
      }
      line.textContent = at === L ? "The scissors are at the end of the ribbon (" + L + ")."
        : at < L ? "Scissors at " + at + ": that's " + (L - at) + " back from the end."
                 : "Scissors at " + at + ": past the end of the ribbon.";
    };
    const fromEvent = (ev) => {
      const p = svg.createSVGPoint(); p.x = ev.clientX; p.y = ev.clientY;
      const q = p.matrixTransform(svg.getScreenCTM().inverse());
      return Math.round((q.x - x0) / unit);
    };
    let dragging = false;
    svg.addEventListener("pointerdown", ev => { if (done) return; dragging = true; svg.setPointerCapture(ev.pointerId); place(fromEvent(ev)); });
    svg.addEventListener("pointermove", ev => { if (dragging && !done) place(fromEvent(ev)); });
    svg.addEventListener("pointerup", () => { dragging = false; });
    const steps = document.createElement("div"); steps.className = "sewsteps";
    steps.innerHTML = `<button type="button" class="sewback">◀ back 1</button><button type="button" class="sewfwd">forward 1 ▶</button>`;
    steps.querySelector(".sewback").addEventListener("click", () => { if (!done) place(at - 1); });
    steps.querySelector(".sewfwd").addEventListener("click", () => { if (!done) place(at + 1); });
    ctl.appendChild(steps);
    place(L);
    btn.textContent = "✂️ Snip here"; btn.disabled = false;
    choice = () => String(at);
    card._snipped = () => {      // the cut-off piece lifts away once the server says it's right
      keep.setAttribute("width", at * unit);
      off.setAttribute("x", x0 + at * unit); off.setAttribute("width", (L - at) * unit);
      requestAnimationFrame(() => { off.style.transform = "translate(30px, -48px) rotate(-6deg)"; off.style.opacity = ".75"; });
    };
  }

  btn.addEventListener("click", async () => {
    const c = choice();
    if (done || c === null) return;
    btn.disabled = true; const label = btn.textContent; btn.textContent = "checking…";
    try {
      const r = await d.liveGrade(c);
      if (r.correct) {
        done = true; btn.style.display = "none"; card.classList.add("sewdone");
        if (card._snipped) card._snipped();
        fb.className = "qfeedback ok"; fb.textContent = r.feedback || "That's it.";
        setTimeout(() => onSolved(r), 2200);
      } else if (r.error) {
        done = true; btn.style.display = "none";
        fb.className = "qfeedback out"; fb.textContent = r.error;
      } else {
        fb.className = "qfeedback no";
        fb.textContent = (r.feedback || "Not quite. Try again.") +
          (r.cooldown_s ? " Try again in " + r.cooldown_s + " s." : "");
      }
    } finally { btn.textContent = label; if (!done) btn.disabled = false; }
  });
  return card;
}

// ---- LIVE stations and the delivery point (scenario.live; shared/live_session.js) ----
// A `station` ({type:"station", tier:1|2|3, track?, label}) asks the live server to DEAL a task of its tier
// (and its track, when it names one) and
// opens it in the normal pick-the-point modal (template in the console, the student's own plot, click
// the answer). The answer never reaches the browser: each click is checked by the server. A station is
// never a gate and never graded (no codec slot); solving fills what the player CARRIES, and only the
// `deliver` hotspot ({type:"deliver", label}) adds it to the class total. Neither touches solvedGates.
async function openStation(h) {
  if (!liveMode()) return toast("This station deals a task during the live class session.");
  if (!LIVE.isJoined()) return toast("Join the session first.");
  const r = await LIVE.deal(h.tier, h.track).catch(() => null);   // h.track: optional ("ord"); absent = default track
  if (!r) return toast("Can't reach the class session. Check your connection.");
  if (!r.ok) return toast(r.j.error || "No task right now.");
  const d = r.j;
  const liveGrade = async (choice) => {
        // ORIENTED pick (a PC's sign is arbitrary): say which mirror image this student's plot is, by
        // running the server-sent probe on their own object, and send it with the click. A probe that
        // can't tell (no object yet) is answered here, at no cooldown.
        if (d.orient_code) {
          let o;
          try { o = await rconsole.webR.evalRString(d.orient_code); } catch (e) { o = "NOOBJ"; }
          if (o !== "+" && o !== "-")
            return { feedback: d.orient_help || ("Save your analysis as " + (d.object_name || "the object the task names") +
                     " and run it (your plot is checked against it), then click again.") };
          choice = choice + "|" + o;
        }
        const a = await LIVE.answer(d.deal_id, choice).catch(() => null);
        if (!a) return { error: "Can't reach the class session. Close this and try the station again." };
        if (!a.ok) return { error: a.j.error || "That task has expired. Close this and try the station again." };
        // A station's right answer may change the WORLD (`onRight`, the {set,to}/{inc} grammar of onSolve): bathhouse's
        // reading table sets `reading_done`, which reveals the boarding pass on the table as a pickup clue. A station
        // never hands an item over itself: items are always picked up (Lucas, 2026-11-19; validate_assets
        // item_wiring). Applied on the first right answer only, then the room re-renders so the pickup appears.
        const rightKey = gateKey(room.key, "onRight:" + (h.id || h.label || ""));
        if (a.j.correct && h.onRight && !pickedClues.has(rightKey)) {
          pickedClues.add(rightKey);
          applyEffects(Array.isArray(h.onRight) ? h.onRight : [h.onRight]);
          rerenderCurrentRoom();
        }
        if (a.j.correct && a.j.direct) {    // the lantern chest: straight into the class total, never carried
          const st = LIVE.state(), unit = (st && st.unit) || ["load", "loads"];   // the pool's words, else ours
          a.j.feedback = a.j.feedback || (a.j.direct + " " + (a.j.direct === 1 ? unit[0] : unit[1]) +
            " went straight into " + ((st && st.deliver_to) || "the total") + ".");
        } else if (a.j.correct && a.j.carrying) {
          LIVE.noteCarrying(a.j.carrying, a.j.item);
          const st = LIVE.state();
          // A task may fill a SECOND item (bathhouse: a bath token), with its own unit, cap and destination.
          const it = a.j.item && st && st.items && st.items[a.j.item];
          const unit = (it ? it.unit : st && st.unit) || ["gourd", "gourds"];
          // this player's own cap: a checked-out backpack raises it (st.me.caps, keyed "" for the main unit)
          const myCaps = (st && st.me && st.me.caps) || {};
          const cap = myCaps[a.j.item || ""] || (it ? it.carry_max : st && st.carry_max);
          // The pool's right_feedback (if any) says WHY it is right; the carry line is always ours.
          const dest = (it ? it.deliver_to : st && st.deliver_to) || "the drop-off", them = a.j.carrying === 1 ? "it" : "them";
          // A pool with carry_max (bathhouse: 5) lets loads stack: until the arms are full, say both options.
          const room = cap && a.j.carry_full === false;
          a.j.feedback = (a.j.feedback ? a.j.feedback + " " : "Filled! ") +
            "You're carrying " + a.j.carrying + " " + (a.j.carrying === 1 ? unit[0] : unit[1]) +
            (room ? " (you can hold " + cap + "). Solve another, or take " + them + " to " + dest + "."
                  : ". Take " + them + " to " + dest + ".");
        }
        return a.j;
  };
  // SOLO ONLY: a "Show me" button for the worked answer (LIVE.canReveal is false in a class session)
  const canReveal = LIVE.canReveal(d.deal_id);
  // A right answer leaves the card open so the student can read the feedback; the close button (x) shuts it
  // (Lucas, 2026-11-17). The server has already counted the solve, and each card locks itself once solved.
  const keepOpen = () => {};
  const reveal = async () => { const s = await LIVE.solution(d.deal_id); return s.ok ? s.j.solution : null; };
  if (d.kind === "mcq" && !d.starter_code) {     // no R at all: the dealt options, checked by the server
    if (viewer) resumeYaw = viewer.getYaw();
    const card = buildLiveMcqCard({ prompt: escHtml(d.question || ""), options: d.options, liveGrade, canReveal, reveal },
                                  keepOpen);
    return openModal(d.title || h.label, card);
  }
  if (d.kind === "stitch" || d.kind === "ribbon") {   // the sewing table: drawn widgets, checked by the server
    if (viewer) resumeYaw = viewer.getYaw();
    return openModal(d.title || h.label, buildSewingCard({ ...d, liveGrade }, keepOpen));
  }
  if (d.kind === "match") {                           // tap-to-pair columns, checked by the server
    if (viewer) resumeYaw = viewer.getYaw();
    return openModal(d.title || h.label, buildLiveMatchCard({ ...d, liveGrade }, keepOpen));
  }
  if (d.kind === "change" || d.kind === "code") {     // the coin tray / the keypad, checked by the server
    if (viewer) resumeYaw = viewer.getYaw();
    const build = d.kind === "change" ? buildLiveChangeCard : buildLiveCodeCard;
    return openModal(d.title || h.label, build({ ...d, liveGrade }, keepOpen));
  }
  const isObject = d.kind === "object";
  const task = {
    id: h.id, label: d.title || h.label, starterCode: d.starter_code || "",
    pick: { prompt: escHtml(d.question || ""), idColumn: d.idColumn, idNoun: h.idNoun, liveGrade },
    object: { prompt: escHtml(d.question || ""), objectName: d.object_name, checkCode: d.check_code,
              checkLabel: d.check_label, liveGrade },
  };
  if (viewer) resumeYaw = viewer.getYaw();
  $("#code-input").value = task.starterCode;
  $("#webr-output").innerHTML = "";
  // a fresh task starts with no p and no leftover object from an earlier task (the object a task names:
  // its answer, or what an oriented pick's probe reads), so neither can be answered from stale work
  const stale = ["p"];
  if (/^[A-Za-z][A-Za-z0-9._]*$/.test(d.object_name || "") && d.object_name !== "p") stale.push(d.object_name);
  if (rconsole && rconsole.ready) for (const nm of stale)
    rconsole.webR.evalRVoid(`suppressWarnings(if (exists("${nm}")) rm(${nm}))`).catch(() => {});
  const grid = document.createElement("div"); grid.className = "qa";
  const left = document.createElement("div"), right = document.createElement("div");
  left.appendChild($("#console-block"));
  // An R task answered by multiple choice (voyage, harbour since 2026-10-26: no clicking on the plot): the
  // console on the left, the dealt options on the right; an oriented one sends its probe via liveGrade.
  right.appendChild(d.kind === "mcq"
    ? buildLiveMcqCard({ prompt: escHtml(d.question || ""), options: d.options, liveGrade, canReveal, reveal }, keepOpen)
    : isObject ? buildObjectCard(task.object, keepOpen)
    : buildPickCard(task.pick, keepOpen, "live:" + d.deal_id, task));
  grid.appendChild(left); grid.appendChild(right);
  openModal(task.label, grid, null, null, "wide");
}
// THE RESTAURANT (bathhouse's city, Lucas 2026-10-28): a `menu` hotspot ({type:"menu", tier, label}) lists the
// pool's `menu` dishes; ordering one deals a task from that dish's track at the hotspot's tier, through the same
// station card. A right answer adds the menu's `seconds` to the class clock and sells the dish out for everyone.
function openMenu(h) {
  if (!liveMode()) return toast("The restaurant serves during the live class session.");
  if (!LIVE.isJoined()) return toast("Join the session first.");
  const st = LIVE.state(), menu = st && st.menu;
  // A hotspot's own `dishes` (track list) picks its dishes from the pool's menu (bathhouse 2026-11-02: the restaurant
  // and the kitchen each serve four of their own); with none it lists them all.
  const own = Array.isArray(h.dishes) && h.dishes.length ? menu && Array.isArray(menu.dishes)
    ? menu.dishes.filter(x => h.dishes.includes(x.track)) : [] : (menu && menu.dishes) || [];
  if (!menu || !own.length) return toast("The kitchen is closed.");
  const served = new Set((st && st.served) || []);
  const mins = menu.seconds % 60 === 0 ? menu.seconds / 60 : null;
  const gain = mins ? (mins + " extra minute" + (mins === 1 ? "" : "s")) : (menu.seconds + " extra seconds");
  const d = document.createElement("div");
  const p = document.createElement("p");
  const left = own.filter(x => !served.has(x.track)).length;
  p.textContent = left
    ? "Pick a dish and solve its sum. Each dish you finish puts " + gain + " on the clock, until the kitchen runs out."
    : "The kitchen has run out of food. Every dish has been eaten!";
  d.appendChild(p);
  const row = document.createElement("div");
  row.style.cssText = "display:flex;flex-direction:column;gap:8px;margin:10px 0";
  for (const dish of own) {
    const b = document.createElement("button");
    b.className = "qsubmit"; b.dataset.track = dish.track;
    const out = served.has(dish.track);
    b.textContent = dish.label + (out ? " (sold out)" : "");
    b.disabled = out;
    b.onclick = () => { closeModal(); openStation({ tier: h.tier || 1, track: dish.track, label: dish.label }); };
    row.appendChild(b);
  }
  d.appendChild(row);
  openModal(h.label || "The menu", d, null, h);
}
// THE DAY'S END (bathhouse, Lucas 2026-10-28): a room with `outro` {holdMs, fadeMs, textMs} is the last scene.
// The player looks at it for holdMs, it fades slowly to black over fadeMs (the music with it), the
// scenario's escapeDone title shows on the black for textMs, and the game returns to the start screen (a
// reload: the landing). Test play stops on the black with the escape card instead of reloading the harness.
let _outroTimer = null;
function runOutro(o) {
  clearTimeout(_outroTimer);
  const hold = +o.holdMs || 4000, fade = +o.fadeMs || 6000, text = +o.textMs || 3500;
  const veil = document.createElement("div");
  veil.className = "outro-veil";
  veil.style.cssText = `position:fixed;inset:0;background:#000;z-index:10000;opacity:0;pointer-events:all;` +
    `transition:opacity ${fade}ms ease-in-out;display:flex;align-items:center;justify-content:center`;
  const line = document.createElement("div");
  line.className = "outro-line";
  line.style.cssText = "color:#ffe6b0;font:600 30px system-ui;opacity:0;transition:opacity 1200ms ease-in-out;text-align:center";
  line.textContent = (SCENARIO.escapeDone && SCENARIO.escapeDone.title) || "";
  veil.appendChild(line);
  _outroTimer = setTimeout(() => {
    document.body.appendChild(veil);
    requestAnimationFrame(() => requestAnimationFrame(() => { veil.style.opacity = "1"; }));
    const m = (typeof music !== "undefined" && music) || null, v0 = m ? m.volume : 0, t0 = performance.now();
    const ramp = () => {                       // the music fades out with the picture
      if (!m) return;
      const k = Math.min(1, (performance.now() - t0) / fade);
      try { m.volume = v0 * (1 - k); } catch (e) {}
      if (k < 1) requestAnimationFrame(ramp); else { musicOn = false; try { m.pause(); } catch (e) {} }   // off first, so nothing resumes it
    };
    ramp();
    _outroTimer = setTimeout(() => {
      stopRoomSfx();
      escapeFinished = true;
      line.style.opacity = "1";
      _outroTimer = setTimeout(() => {
        if (isTestPlay()) { veil.remove(); return showEscapeDone(); }
        location.reload();                     // back to the start screen
      }, text);
    }, fade + 100);
  }, hold);
}
// THE BACKPACK (bathhouse's checkpoint room, 2026-10-26): a `backpack` hotspot is a wall of little tiles, one
// per backpack. Signing one checks out a backpack, which raises what this player can carry (the pool's
// `backpack` caps, held by the server or the solo session). With `askName` (bathhouse, Lucas 2026-10-27) the
// player TYPES a name for the tile; it is kept in this browser's localStorage ONLY and is never sent anywhere
// (the server gets the same bare checkout call). Without it the tile carries the anonymous callsign.
const tileNameKey = () => "tileName:" + ((SCENARIO && SCENARIO.chapter) || "") + "/" + ((SCENARIO && SCENARIO.scenario) || "");
function tileName() { try { return localStorage.getItem(tileNameKey()) || ""; } catch (e) { return ""; } }
function openBackpack(h) {
  if (!liveMode()) return toast("Backpacks are checked out during the live class session.");
  if (!LIVE.isJoined()) return toast("Join the session first.");
  const st = LIVE.state(), me = st && st.me;
  const caps = (me && me.caps) || {};
  const d = document.createElement("div");
  const p = document.createElement("p");
  const intro = h.body || "A wall of little tiles, one for each backpack. A red tile still has its backpack waiting; " +
    "a white one has been turned to the wall by whoever took it.";
  p.textContent = intro;
  d.appendChild(p);
  let nameIn = null;
  if (h.askName && !(me && me.backpack)) {
    nameIn = document.createElement("input");
    nameIn.id = "tileName"; nameIn.maxLength = 24; nameIn.autocomplete = "off"; nameIn.placeholder = "Your name";
    nameIn.value = tileName();
    nameIn.style.cssText = "font:600 18px system-ui;padding:8px 10px;border-radius:8px;margin:4px 0 10px;width:min(100%,260px);" +
      "border:2px solid rgba(255,216,140,.55);background:rgba(0,0,0,.35);color:#ffd88c";
    const lab = document.createElement("p"); lab.textContent = "Write your name on a tile:";
    d.appendChild(lab); d.appendChild(nameIn);
  }
  const btn = document.createElement("button"); btn.className = "qsubmit";
  const done = (c) => {
    const unit = (st && st.unit) || ["load", "loads"];
    const bits = [c[""] ? c[""] + " " + unit[1] : ""].concat(Object.entries((st && st.items) || {})
      .map(([k, v]) => c[k] ? c[k] + " " + (v.unit || [k, k])[1] : "")).filter(Boolean);
    btn.disabled = true;
    btn.textContent = "✓ Backpack on";
    const q = document.createElement("p");
    const who = (h.askName && tileName()) || (me && me.callsign) || "your name";
    q.textContent = "Your tile is turned to the wall with " + who +
      " on the back. Your backpack holds up to " + bits.join(" and ") + ".";
    d.appendChild(q);
  };
  if (me && me.backpack) done(caps);
  else {
    btn.textContent = "Sign a tile and take a backpack";
    btn.onclick = async () => {
      if (nameIn) {                           // the typed name stays on this device: localStorage only
        const nm = nameIn.value.trim();
        if (!nm) { nameIn.focus(); return toast("Write your name on the tile first."); }
        try { localStorage.setItem(tileNameKey(), nm); } catch (e) {}
        nameIn.disabled = true;
      }
      btn.disabled = true;
      const r = await LIVE.backpack().catch(() => null);
      if (!r || !r.ok) { btn.disabled = false; return toast((r && r.j && r.j.error) || "Can't reach the class session."); }
      done(r.j.caps || {});
      toast("You've got a backpack!");
    };
  }
  d.appendChild(btn);
  openModal(h.label || "The tile wall", d, null, h);
}
function markFilled(ids) {
  let changed = false;
  for (const id of ids) {
    const k = "liveFilled_" + id;
    if (!gameState[k]) { gameState[k] = true; changed = true; }
  }
  if (changed) rerenderCurrentRoom();
}
async function deliverLoad(h) {
  if (!liveMode()) return toast("Loads are delivered here during the live class session.");
  if (!LIVE.isJoined()) return toast("Join the session first.");
  const r = await LIVE.deliver(h.sink).catch(() => null);
  if (!r) return toast("Can't reach the class session. Check your connection.");
  if (!r.ok) {
    const st0 = LIVE.state();
    return toast(r.j.error || (st0 && st0.deliver_to ? "Nothing to take to " + st0.deliver_to + "." : "Nothing to load."));
  }
  if (h.sink) {        // a SINK (bathhouse: a small bath), filled once with its cost in a second item
    const st = LIVE.state();
    markFilled(r.j.filled_all || []);
    // side quest points (2026-11-13): what this sink scored, and the running count against the threshold
    const sk = st && (st.sinks || []).find(x => x.id === h.sink);
    const pts = sk && sk.points && st.max_side_points > 0
      ? "+" + sk.points + " side quest point" + (sk.points === 1 ? "" : "s") + " (" + r.j.side_points + " / " + r.j.win_points + "). " : "";
    return toast("You filled " + (h.label || "it").replace(/\s*\(.*\)$/, "").toLowerCase() + "! " + pts +
      (r.j.phase === "won" ? "" : (st && st.total < st.goal) ? "Now keep cleaning the big tub."
        : pts && r.j.side_points < r.j.win_points ? "Find more side quests!" : ""));
  }
  const st = LIVE.state(), unit = (st && st.unit) || ["gourd", "gourds"];
  // In class the total is everyone's; a solo player's is their own, so it reads against the pool's goal label.
  const tally = LIVE.isSolo()
    ? "Now " + r.j.total + (st && st.goal ? " of " + st.goal : "") + (st && st.goal_label ? " " + st.goal_label : "") + "."
    : "The class has " + r.j.total + (st && st.goal ? " of " + st.goal : "") + ".";
  toast(((st && st.deliver_verb) || "Loaded") + " " + r.j.delivered + " " + (r.j.delivered === 1 ? unit[0] : unit[1]) + ". " + tally);
}

// ---- combination lock (two-phase escape — the no-instructions synthesis gate) ----
// A `lock` hotspot opens a keypad modal with NO printed prompt: the player must BRING the code,
// synthesised from the earlier rooms' answers (see notes/two_phase_escape_design_notes.md). It
// matches a FIXED, derivable `answer` (compared case/whitespace-insensitively via normalizeCode),
// is NOT recorded in the codec (escape-phase rooms are excluded there), and on success solves the
// room like any puzzle. Schema:
//   { type:"lock", box, label?, answer, length?, maxAttempts?, feedback?:{correct,wrong,out}, eyepiece?, retry? }
// (eyepiece/retry and the lockout across reopenings: shared/lock_console.js)
const normalizeCode = s => (s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
function openLock(h) {
  if (viewer) resumeYaw = viewer.getYaw();   // restore facing after the door swaps in on solve
  openModal(h.label || "Keypad", buildLockCard(h, solveKeepingOpen(h)), devSolveThunk(h), h);
}
function buildLockCard(h, onSolved) {
  if (h.mode === "stones") return buildStoneLockCard(h, onSolved);
  if (h.mode === "state") return buildStateLockCard(h, onSolved);
  if (h.mode === "date") return buildDateLockCard(h, onSolved);
  const target = normalizeCode(h.answer || "");
  const len = h.length || (h.answer ? h.answer.length : 4);
  const maxA = h.maxAttempts || 0;               // 0 = unlimited (this is the ungraded escape puzzle)
  const fbk = h.feedback || {};
  const pid = gateKey(room.key, h.id);           // per-room attempt-count key (ids repeat across rooms)
  let attempts = attemptCounts.get(pid) || 0;
  const card = document.createElement("div"); card.className = "qcard";
  /*
   * Optional `reference` block, rendered ABOVE the input (added 2026-09-28 for canyon's escape).
   *
   * Locks show NO prompt by design — the absence of instructions IS the puzzle — and that stays the
   * default. This is not a prompt: it is the WORLD's own legend, the numerals a player can see carved
   * on the thing they are standing in front of. Canyon's panel is three rows of numbers in the art,
   * two lit and one dark, and the dark one is what you fill in. Before this, those numerals lived
   * only on a clue that was hidden the moment the hall flooded — so the room took the key away at the
   * exact moment it handed you the lock (found by Lucas in playtest).
   *
   * Schema: reference: { caption?, rows: [ { label, cells, blank? } ] }. `blank: true` dims a row —
   * it is the one being asked for. Nothing here says what to DO; it only shows what is written.
   */
  const refHtml = (() => {
    const ref = h.reference;
    if (!ref || !Array.isArray(ref.rows) || !ref.rows.length) return "";
    const rows = ref.rows.map(r =>
      `<div style="display:flex;gap:14px;justify-content:center;align-items:baseline;` +
      `opacity:${r.blank ? ".62" : "1"}">` +
      `<span style="min-width:3.2em;text-align:right;color:#c9a869">${escHtml(r.label)}</span>` +
      `<span style="letter-spacing:6px;color:#ffd88c">${escHtml(r.cells)}</span></div>`
    ).join("");
    return `<div style="font:600 15px/1.7 ui-monospace,Menlo,Consolas,monospace;margin:2px 0 14px;` +
           `padding:10px 8px;border-radius:8px;background:rgba(0,0,0,.28);` +
           `border:1px solid rgba(255,216,140,.18)">` +
           (ref.caption ? `<div style="font:400 12px/1.5 system-ui,sans-serif;text-align:center;` +
                          `color:#b9a988;margin-bottom:8px">${escHtml(ref.caption)}</div>` : "") +
           rows + `</div>`;
  })();
  /*
   * Optional `face` (2026-11-20, glasshouses time lock): the lock drawn as a picture, its
   * `reference` rows engraved on a plate and the code shown on wheels painted in the image.
   * Schema: face: { image, plate:[x0,y0,x1,y1], wheels:[[x0,y0,x1,y1], …], plateFont? } — fractions of the
   * image; plateFont = the plate text size in % of the face width (default 3.5), for wordy plates.
   * The real input stays `#lockInput` (one field, so every keypad test still drives it), laid
   * transparent over the wheel window; the wheels mirror its characters one per wheel.
   */
  const face = h.face && h.face.image && Array.isArray(h.face.wheels) && h.face.wheels.length ? h.face : null;
  if (face) {
    const pct = b => `left:${b[0] * 100}%;top:${b[1] * 100}%;width:${(b[2] - b[0]) * 100}%;height:${(b[3] - b[1]) * 100}%`;
    const ws = face.wheels;
    const win = [Math.min(...ws.map(b => b[0])), Math.min(...ws.map(b => b[1])),
                 Math.max(...ws.map(b => b[2])), Math.max(...ws.map(b => b[3]))];
    const rows = (h.reference && Array.isArray(h.reference.rows)) ? h.reference.rows : [];
    const plate = face.plate && rows.length
      ? `<div class="lockface-plate" style="position:absolute;${pct(face.plate)};display:flex;flex-direction:column;` +
        `justify-content:center;padding:2.2cqw 3.2cqw;box-sizing:border-box;text-align:center;` +
        `font:600 ${Number(face.plateFont) > 0 ? Number(face.plateFont) : 3.5}cqw/1.32 Georgia,'Times New Roman',serif;color:#3b2a10;` +
        `text-shadow:0 1px 0 rgba(255,236,190,.55),0 -1px 0 rgba(40,25,5,.35)">` +
        rows.map(r => `<div>${escHtml(r.label)}</div>`).join("") + `</div>`
      : "";
    const wheels = ws.map((b, i) =>
      `<div class="lockface-wheel" data-i="${i}" style="position:absolute;${pct(b)};display:flex;align-items:center;` +
      `justify-content:center;font:700 11cqw/1 Georgia,'Times New Roman',serif;color:#2a1c08;` +
      `text-shadow:0 1px 0 rgba(255,255,255,.45);border-radius:1.2cqw;transition:box-shadow .15s"></div>`).join("");
    card.innerHTML =
      `<div class="lockface" style="position:relative;container-type:inline-size;width:min(440px,100%);margin:0 auto 12px">` +
      `<img src="${escHtml(face.image)}" alt="${escHtml(h.label || "Lock")}" draggable="false" ` +
      `style="display:block;width:100%;height:auto;border-radius:10px;border:1px solid rgba(201,163,90,.45)">` +
      plate + wheels +
      `<input id="lockInput" maxlength="${len}" autocomplete="off" spellcheck="false" inputmode="${/^\d+$/.test(target) ? "numeric" : "text"}" ` +
      `aria-label="${escHtml(h.label || "Lock")}" style="position:absolute;${pct(win)};opacity:0;cursor:pointer;` +
      `border:0;padding:0;margin:0;font-size:16px;background:transparent">` +
      `</div>
     <div class="qfeedback"></div>
     <button class="qsubmit">Enter</button>`;
    const inp = card.querySelector("#lockInput"), wEls = [...card.querySelectorAll(".lockface-wheel")];
    const paint = () => {
      const v = (inp.value || "").toUpperCase(), act = document.activeElement === inp && !inp.disabled;
      wEls.forEach((el, i) => {
        el.textContent = v[i] || "";
        el.style.boxShadow = act && i === Math.min(v.length, wEls.length - 1) ? "inset 0 0 0 2px rgba(255,170,60,.85)" : "none";
      });
    };
    ["input", "focus", "blur", "keyup"].forEach(ev => inp.addEventListener(ev, paint));
    card.querySelector(".lockface").addEventListener("click", () => inp.focus());
  } else
  // Deliberately NO prompt text — the absence of instructions IS the puzzle (Myst/Riven ethos).
  card.innerHTML =
    refHtml +
    `<div style="text-align:center;margin:6px 0 12px">
       <input id="lockInput" maxlength="${len}" autocomplete="off" spellcheck="false"
         placeholder="${"·".repeat(len)}"
         style="font:700 26px/1.4 ui-monospace,Menlo,Consolas,monospace;letter-spacing:10px;text-align:center;text-transform:uppercase;width:100%;max-width:240px;padding:10px 12px;border-radius:8px;border:1px solid rgba(255,216,140,.4);background:rgba(0,0,0,.35);color:#ffd88c">
     </div>
     <div class="qfeedback"></div>
     <button class="qsubmit">Enter</button>`;
  const input = card.querySelector("#lockInput"), fb = card.querySelector(".qfeedback"), sub = card.querySelector(".qsubmit");
  // `stateBodies: [{when, body}]` (lair's gate panel, dark or lit): the first entry whose `when` holds is shown above
  // the keypad, chosen as lockedBodies are (shared/cond.js). Absent: the lock shows no text, as always.
  const stateBody = Array.isArray(h.stateBodies) ? lockedMessage({ lockedBodies: h.stateBodies }, { solved: solvedRooms, state: gameState }, null) : null;
  if (stateBody) card.insertAdjacentHTML("afterbegin", `<p class="lockstatebody">${stateBody}</p>`);
  tpAuthorPanel(card, [
    { note: "The lock shows no prompt to the player — the absence of instructions IS the puzzle. "
          + "The answer itself is not editable here; it is derived from the world and pinned by tests." },
    { label: "On the correct code", get: () => (h.feedback && h.feedback.correct) || "",
      set: v => { h.feedback = h.feedback || {}; h.feedback.correct = v; return tpSaveRoom(room); } },
    { label: "On a wrong code", get: () => (h.feedback && h.feedback.wrong) || "",
      set: v => { h.feedback = h.feedback || {}; h.feedback.wrong = v; return tpSaveRoom(room); } },
    { label: "Out of attempts", get: () => (h.feedback && h.feedback.out) || "",
      set: v => { h.feedback = h.feedback || {}; h.feedback.out = v; return tpSaveRoom(room); } },
    { label: "Shown while the gate is still shut (lockedBody)", get: () => h.lockedBody || "",
      set: v => { h.lockedBody = v; return tpSaveRoom(room); } },
  ]);
  // `eyepiece.stateKey` (shared/lock_console.js): each miss writes its count into the world state and the retry
  // writes 0, so a mapview keyed on it shows the next image when opened. If this room carries state art (panorama
  // variants), re-render at once so it follows, as a dial throw or a bell-pull does.
  const writeMissState = n => {
    const v = LOCKC.nextStateValue(h, n);
    if (v == null) return;
    gameState[LOCKC.stateKeyOf(h)] = v;
    if ((room.hotspots || []).some(h2 => h2 && Array.isArray(h2.variants) && h2.variants.length)) rerenderCurrentRoom();
  };
  // Out of attempts (shared/lock_console.js): the failure (or the "out" line), keypad disabled, and — if the
  // lock offers one — a retry that resets only THIS lock's attempts. A reload would wipe the graded run.
  const showOut = res => {
    fb.className = "qfeedback out";
    fb.innerHTML = (res.image ? LOCKC.resultHtml(res) : res.text ? `<div>${res.text}</div>` : "") +   // a picture view: image above its text
      (res.failure ? (res.failure.title ? `<div style="font-weight:700;margin-top:${res.text || res.image ? 8 : 0}px">${res.failure.title}</div>` : "") +
                     (res.failure.body ? `<div>${res.failure.body}</div>` : "") : "");
    sub.disabled = true; input.disabled = true;
    const label = LOCKC.retryLabel(h);
    if (!label || card.querySelector(".lockretry")) return;
    const again = document.createElement("button");
    again.className = "ghost lockretry"; again.style.marginTop = "10px"; again.textContent = label;
    again.onclick = () => {
      attempts = 0; attemptCounts.set(pid, 0);
      writeMissState(0);
      fb.className = "qfeedback"; fb.innerHTML = "";
      sub.disabled = false; input.disabled = false; input.value = "";
      input.dispatchEvent(new Event("input"));
      again.remove();
      try { input.focus(); } catch (e) {}
    };
    sub.insertAdjacentElement("afterend", again);
  };
  const tryCode = () => {
    if (input.disabled) return;
    const val = normalizeCode(input.value);
    if (!val) { input.focus(); return; }
    attempts++; attemptCounts.set(pid, attempts);
    if (val === target) {
      fb.className = "qfeedback ok"; fb.innerHTML = LOCKC.solvedHtml(h) + (fbk.correct || "The lock releases.");   // `eyepiece.solved`: "" when absent
      sub.disabled = true; input.disabled = true;
      setTimeout(() => onSolved({ answer: 1, attempts }), 900);
      return;
    }
    const res = LOCKC.wrongResult(h, val, attempts);
    writeMissState(attempts);
    if (res.kind === "out") showOut(res);
    else { fb.className = "qfeedback no"; fb.innerHTML = LOCKC.resultHtml(res); input.select(); }   // text views: exactly res.text
  };
  // Reopened after the attempts ran out: stay locked out (before 2026-11-21 a reopen silently re-armed it).
  if (LOCKC.isLockedOut(h, attempts) && !solvedGates.has(pid)) showOut(LOCKC.lockedOutResult(h));
  sub.addEventListener("click", tryCode);
  input.addEventListener("keydown", e => { if (e.key === "Enter") tryCode(); });
  setTimeout(() => { try { input.focus(); } catch (e) {} }, 60);
  return card;
}

// Stone keypad (lock `mode:"stones"`): a display of N slots + four keys — standing "|", fallen "_",
// clear "X", and a spiral to submit. Answer is a raw "|"/"_" string (NOT normalizeCode'd, so the
// stone alphabet survives). Reports { answer:1 } on match, exactly like the text lock.
function buildStoneLockCard(h, onSolved) {
  const target = (h.answer || "").replace(/[^|_]/g, "");
  const len = h.length || target.length || 3;
  const maxA = h.maxAttempts || 0;                // 0 = unlimited (ungraded escape puzzle)
  const fbk = h.feedback || {};
  const pid = gateKey(room.key, h.id);
  let attempts = attemptCounts.get(pid) || 0;
  let entry = "";
  const card = document.createElement("div"); card.className = "qcard stonelock";
  const STAND = '<span class="stone stand" aria-hidden="true"></span>';
  const FALL = '<span class="stone fall" aria-hidden="true"></span>';
  const SPIRAL = '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M13.5 15 a2 2 0 1 1 -2 -2 a4 4 0 1 1 4 4 a6 6 0 1 1 -6 -6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';
  card.innerHTML =
    `<div class="slots"></div>
     <div class="qfeedback"></div>
     <div class="keys">
       <button class="key kstand" title="standing stone" aria-label="standing stone">${STAND}</button>
       <button class="key kfall" title="fallen stone" aria-label="fallen stone">${FALL}</button>
       <button class="key kclear" title="clear" aria-label="clear">✕</button>
       <button class="key ksubmit" title="submit" aria-label="submit">${SPIRAL}</button>
     </div>`;
  const slots = card.querySelector(".slots"), fb = card.querySelector(".qfeedback");
  const clearFb = () => { fb.className = "qfeedback"; fb.innerHTML = ""; };
  const render = () => {
    slots.innerHTML = "";
    for (let i = 0; i < len; i++) {
      const s = document.createElement("span"); s.className = "slot";
      if (entry[i] === "|") s.classList.add("s-stand");
      else if (entry[i] === "_") s.classList.add("s-fall");
      slots.appendChild(s);
    }
  };
  const append = ch => { if (entry.length < len) { entry += ch; clearFb(); render(); } };
  const submit = () => {
    if (!entry) return;
    attempts++; attemptCounts.set(pid, attempts);
    if (entry === target) {
      fb.className = "qfeedback ok"; fb.innerHTML = fbk.correct || "The stones settle, and the portal opens.";
      card.querySelectorAll("button").forEach(b => b.disabled = true);
      setTimeout(() => onSolved({ answer: 1, attempts }), 900);
    } else if (maxA && attempts >= maxA) {
      fb.className = "qfeedback out"; fb.innerHTML = fbk.out || "The stones go cold.";
      card.querySelectorAll("button").forEach(b => b.disabled = true);
    } else {
      fb.className = "qfeedback no"; fb.innerHTML = fbk.wrong || "Nothing stirs. The stones are wrong, or out of order.";
    }
  };
  card.querySelector(".kstand").onclick = () => append("|");
  card.querySelector(".kfall").onclick = () => append("_");
  card.querySelector(".kclear").onclick = () => { entry = ""; clearFb(); render(); };
  card.querySelector(".ksubmit").onclick = submit;
  render();
  return card;
}

// State lock (lock `mode:"state"`, bell-pull #16): no keypad and nothing to type. Opening it shows its `lamps`
// lit or dark from gameState (engine-drawn, so it needs no art) and checks them against `answer`, the
// comma list of lamp names that must be lit with every other lamp dark (shared/bell_pull.js). A match
// reports { answer:1 } exactly like the text lock; a miss just shows the row, so the player goes and
// re-pulls. Schema: { mode:"state", answer, lamps:[{name, key, label?, colour?, shape?}], feedback?:{correct,wrong} }.
function buildStateLockCard(h, onSolved) {
  const fbk = h.feedback || {};
  const pid = gateKey(room.key, h.id);
  const attempts = (attemptCounts.get(pid) || 0) + 1;   // each look at the lamps is one try
  attemptCounts.set(pid, attempts);
  const card = document.createElement("div"); card.className = "qcard statelock";
  card.innerHTML = BELL.lampRowHtml(h, gameState) + `<div class="qfeedback"></div>`;
  const fb = card.querySelector(".qfeedback");
  const problems = BELL.lockProblems(h);
  if (problems.length) console.warn("pano-player: state lock '" + h.id + "' is mis-authored:", problems);
  if (BELL.statePatternHolds(h, gameState)) {
    fb.className = "qfeedback ok"; fb.innerHTML = fbk.correct || "Everything stands in balance. The lock releases.";
    setTimeout(() => onSolved({ answer: 1, attempts }), 900);
  } else {
    fb.className = "qfeedback no"; fb.innerHTML = fbk.wrong || "Nothing happens.";
  }
  tpAuthorPanel(card, [
    { note: "Nothing to type: this lock opens when the lamps named in its answer are the lit ones. "
          + "The answer and lamps are not editable here." },
    { label: "When the pattern is right", get: () => (h.feedback && h.feedback.correct) || "",
      set: v => { h.feedback = h.feedback || {}; h.feedback.correct = v; return tpSaveRoom(room); } },
    { label: "When it is not", get: () => (h.feedback && h.feedback.wrong) || "",
      set: v => { h.feedback = h.feedback || {}; h.feedback.wrong = v; return tpSaveRoom(room); } },
  ]);
  return card;
}

// Date lock (lock `mode:"date"`, dunes' departure board): two slide-levers, a day and a month, and a handle to post
// the date. No prompt and nothing to type. Opens when the date set is in `accept` (shared/date_board.js, which also
// fails a mis-authored list CLOSED); reports { answer:1 } like the text lock. The day lever's range follows the
// month (no 31 November). Schema: { mode:"date", accept:[[day,month],...], year?, start?:[day,month],
//                                   submitLabel?, feedback?:{correct,wrong} }.
function buildDateLockCard(h, onSolved) {
  const fbk = h.feedback || {};
  const pid = gateKey(room.key, h.id);
  let attempts = attemptCounts.get(pid) || 0;
  const problems = DATEB.lockProblems(h);
  if (problems.length) console.warn("pano-player: date lock '" + h.id + "' is mis-authored:", problems);
  let { day, month } = DATEB.startDate(h);
  const card = document.createElement("div"); card.className = "qcard datelock";
  const lever = (cls, max, val) =>
    `<input type="range" class="${cls}" min="1" max="${max}" step="1" value="${val}" ` +
    `style="width:100%;accent-color:#9a9a92;height:30px;cursor:grab">`;
  card.innerHTML =
    `<div style="padding:14px 14px 6px;border-radius:8px;background:linear-gradient(#6f6e68,#5b5a55);` +
    `border:1px solid rgba(0,0,0,.45);box-shadow:inset 0 1px 0 rgba(255,255,255,.12)">` +
    `<div class="dateread" style="text-align:center;font:700 26px/1.4 Georgia,serif;letter-spacing:2px;` +
    `color:#f1ead8;text-shadow:0 1px 0 #000;margin-bottom:10px"></div>` +
    `<div style="display:grid;grid-template-columns:4.5em 1fr;gap:6px 10px;align-items:center;color:#e3dccb;` +
    `font:600 13px/1.2 system-ui,sans-serif">` +
    `<span>Day</span>${lever("dlday", DATEB.daysIn(month, h.year), day)}` +
    `<span>Month</span>${lever("dlmonth", 12, month)}</div></div>` +
    `<div class="qfeedback"></div><button class="qsubmit">${escHtml(h.submitLabel || "Post the date")}</button>`;
  const dEl = card.querySelector(".dlday"), mEl = card.querySelector(".dlmonth");
  const read = card.querySelector(".dateread"), fb = card.querySelector(".qfeedback"), sub = card.querySelector(".qsubmit");
  const render = () => { read.textContent = DATEB.dateLabel(day, month); };
  const clearFb = () => { fb.className = "qfeedback"; fb.innerHTML = ""; };
  mEl.addEventListener("input", () => {
    month = +mEl.value; dEl.max = DATEB.daysIn(month, h.year);
    day = DATEB.clampDay(day, month, h.year); dEl.value = day; clearFb(); render();
  });
  dEl.addEventListener("input", () => { day = DATEB.clampDay(+dEl.value, month, h.year); clearFb(); render(); });
  sub.addEventListener("click", () => {
    attempts++; attemptCounts.set(pid, attempts);
    if (DATEB.accepts(h, day, month)) {
      fb.className = "qfeedback ok"; fb.innerHTML = fbk.correct || "The board takes the date.";
      sub.disabled = dEl.disabled = mEl.disabled = true;
      postedDates.set(h.id, { day, month, year: h.year });
      setTimeout(() => onSolved({ answer: 1, attempts }), 900);
    } else {
      fb.className = "qfeedback no"; fb.innerHTML = fbk.wrong || "Nothing happens.";
    }
  });
  tpAuthorPanel(card, [
    { note: "Nothing to type: two levers set a day and a month. The accepted dates are not editable here; "
          + "they are pinned by the scenario's tests." },
    { label: "When the date is right", get: () => (h.feedback && h.feedback.correct) || "",
      set: v => { h.feedback = h.feedback || {}; h.feedback.correct = v; return tpSaveRoom(room); } },
    { label: "When it is not", get: () => (h.feedback && h.feedback.wrong) || "",
      set: v => { h.feedback = h.feedback || {}; h.feedback.wrong = v; return tpSaveRoom(room); } },
  ]);
  render();
  return card;
}

// ---- grid-select (matrix selector, mechanic #15) — the data-free grouping escape ----------------
// A `grid` hotspot renders a matrix: one ROW per item (`items:[{key,label}]`) × one COLUMN per bucket
// (`buckets:[{key,label}]`). The player assigns each item to exactly one bucket (click a cell; one
// selection per row; buckets may be shared). On submit, every item's chosen bucket must equal
// `answer` (an object `{itemKey: bucketKey}`). Ungraded — never in the codec (like `lock`); solving it
// solves the room, and ends the escape only if the grid carries `endsEscape` (solveRoom). Recognition, not computation: the player
// brings the grouping they inferred in-world (e.g. tree heights), no printed method. Schema:
//   { type:"grid", box, label?, prompt?, items:[{key,label,labelHtml?}], buckets:[{key,label,labelHtml?}], answer:{}, maxAttempts?, lockout?:{after,seconds}, feedback?:{correct,wrong,out,locked} }
// `lockout` (anova/cellars' passage doors, Lucas 2026-11-17): every `after` wrong tries lock the submit button for
// `seconds`, with a countdown; the lock is kept per gate, so closing and reopening the panel does not clear it.
// `partition:true` makes the buckets unlabelled groups: any relabelling of the keyed grouping (e.g. its mirror)
// is accepted (shared/grid_check.js; anova/cellars' passage door).
// `labelHtml` (optional, authored markup — same trust as `prompt`) replaces the visible header, e.g. an inline
// SVG pictogram or <s>S1</s> for a closed gate; the plain `label` is still required and becomes the cell's
// aria-label, so screen readers keep words. First consumer: flat_clustering/waterfalls' reckoning frame.
function openGrid(h) {
  if (viewer) resumeYaw = viewer.getYaw();   // restore facing after the door swaps in on solve
  openModal(h.label || "Panel", buildGridCard(h, solveKeepingOpen(h)), devSolveThunk(h), h);
}
function buildGridCard(h, onSolved) {
  if (h.layout === "lowerTriangle") return buildTriangleCard(h, onSolved);
  const items = h.items || [], buckets = h.buckets || [], answer = h.answer || {};
  const maxA = h.maxAttempts || 0;                 // 0 = unlimited (ungraded escape)
  const fbk = h.feedback || {};
  const pid = gateKey(room.key, h.id);
  let attempts = attemptCounts.get(pid) || 0;
  const sel = {};                                  // itemKey -> bucketKey
  const card = document.createElement("div"); card.className = "qcard gridcard";
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  card.innerHTML =
    (h.prompt ? `<div class="qprompt">${h.prompt}</div>` : "") +
    `<table class="gridsel"><thead><tr><th></th>` +
      buckets.map(b => `<th>${b.labelHtml || esc(b.label)}</th>`).join("") + `</tr></thead><tbody>` +
      items.map(it => `<tr><th class="rowlab">${it.labelHtml || esc(it.label)}</th>` +
        buckets.map(b => `<td><button class="cell" data-item="${esc(it.key)}" data-bucket="${esc(b.key)}" aria-label="${esc(it.label)}: ${esc(b.label)}"></button></td>`).join("") +
        `</tr>`).join("") +
    // `submitLabel` / `feedback.incomplete` default to the trees vault's wording (the first consumer);
    // canyon's floodgate panel is the second and says its own thing.
    `</tbody></table><div class="qfeedback"></div><button class="qsubmit">${esc(h.submitLabel || "Set the cache")}</button>`;
  const fb = card.querySelector(".qfeedback"), sub = card.querySelector(".qsubmit");
  const LO = h.lockout && h.lockout.after ? { after: +h.lockout.after, ms: 1000 * (+h.lockout.seconds || 60) } : null;
  const lockState = () => { if (!gridLocks.has(pid)) gridLocks.set(pid, { wrong: 0, until: 0 }); return gridLocks.get(pid); };
  let lockTimer = null;
  const runLock = () => {
    const left = Math.ceil((lockState().until - Date.now()) / 1000);
    if (lockTimer && !card.isConnected) { clearInterval(lockTimer); lockTimer = null; return; }   // panel closed
    if (left <= 0) { sub.disabled = false; fb.className = "qfeedback"; fb.innerHTML = ""; clearInterval(lockTimer); lockTimer = null; return; }
    sub.disabled = true;
    fb.className = "qfeedback out";
    fb.innerHTML = (fbk.locked || "The panel locks.") + ` Try again in ${left} s.`;
  };
  const startLock = () => { runLock(); if (!lockTimer) lockTimer = setInterval(runLock, 500); };
  if (LO && lockState().until > Date.now()) startLock();
  // Test play: the prompt and both axes' headers edit in place; the button text and every feedback line
  // (seen only one at a time in play) sit in the authoring panel. Keys and the answer map are NOT
  // editable here, so an edit can never re-key the grid. A `labelHtml` header is authored markup and
  // stays read-only.
  const tpSave = () => tpSaveRoom(room);
  tpEditable(card.querySelector(".qprompt"), () => h.prompt || "", v => { h.prompt = v; return tpSave(); });
  card.querySelectorAll("thead th").forEach((th, i) => {
    const b = buckets[i - 1];
    if (b && !b.labelHtml) tpEditable(th, () => b.label || "", v => { b.label = v; return tpSave(); });
  });
  card.querySelectorAll("th.rowlab").forEach((th, i) => {
    const it = items[i];
    if (it && !it.labelHtml) tpEditable(th, () => it.label || "", v => { it.label = v; return tpSave(); });
  });
  const fbRow = (label, k) => ({ label, get: () => (h.feedback && h.feedback[k]) || "",
    set: v => { h.feedback = h.feedback || {}; h.feedback[k] = v; return tpSave(); } });
  tpAuthorPanel(card, [
    { label: "Submit button", get: () => h.submitLabel || "", set: v => { h.submitLabel = v; return tpSave(); } },
    fbRow("On the correct answer", "correct"),
    fbRow("On a wrong answer", "wrong"),
    fbRow("When a row is left empty", "incomplete"),
    fbRow("Out of attempts (only if maxAttempts is set)", "out"),
  ]);
  card.querySelectorAll(".cell").forEach(btn => btn.addEventListener("click", () => {
    const it = btn.dataset.item;
    sel[it] = btn.dataset.bucket;
    card.querySelectorAll(".cell").forEach(c => { if (c.dataset.item === it) c.classList.remove("on"); });
    btn.classList.add("on");
    fb.className = "qfeedback"; fb.innerHTML = "";
  }));
  const submit = () => {
    if (LO && lockState().until > Date.now()) return;
    if (items.some(it => !sel[it.key])) { fb.className = "qfeedback no"; fb.innerHTML = fbk.incomplete || "Place every kind first."; return; }
    attempts++; attemptCounts.set(pid, attempts);
    if (gridMatches(items, sel, answer, !!h.partition)) {
      fb.className = "qfeedback ok"; fb.innerHTML = fbk.correct || "The cache-frame settles into place.";
      card.querySelectorAll("button").forEach(b => b.disabled = true);
      setTimeout(() => onSolved({ answer: 1, attempts }), 900);
    } else if (maxA && attempts >= maxA) {
      fb.className = "qfeedback out"; fb.innerHTML = fbk.out || "The frame goes dark.";
      card.querySelectorAll("button").forEach(b => b.disabled = true);
    } else {
      fb.className = "qfeedback no"; fb.innerHTML = fbk.wrong || "That doesn't sit right — look again at how the kinds stand.";
      if (LO) {
        const L = lockState(); L.wrong++;
        if (L.wrong % LO.after === 0) { L.until = Date.now() + LO.ms; startLock(); }
      }
    }
  };
  sub.addEventListener("click", submit);
  return card;
}

// The correlation panel: a `grid` with layout:"lowerTriangle" (see corr_panel.js for the why). One cell per
// pair of `axes`, laid out as the lower triangle of the matrix; clicking a cell cycles it through `buckets`
// (drawn as a flat / rising / falling line), every cell starting on the first. Same check, same feedback
// keys and same attempt counting as the plain grid, so nothing downstream can tell the difference.
function buildTriangleCard(h, onSolved) {
  const axes = h.axes || [], buckets = h.buckets || [], answer = h.answer || {};
  const items = (h.items && h.items.length) ? h.items : CP.triangleItems(axes);
  const maxA = h.maxAttempts || 0;
  const fbk = h.feedback || {};
  const pid = gateKey(room.key, h.id);
  let attempts = attemptCounts.get(pid) || 0;
  const sel = CP.initialSelection(items, buckets);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const bLabel = k => ((buckets.find(b => b.key === k) || {}).label || k);
  const face = k => CP.glyphSvg(k) || `<span class="trilab">${esc(bLabel(k))}</span>`;
  const byRC = {};
  items.forEach(it => { byRC[`${it.row},${it.col}`] = it; });
  let rows = "";
  for (let i = 1; i < axes.length; i++) {
    rows += `<tr><th class="rowlab">${esc(axes[i].label)}</th>`;
    for (let j = 0; j < axes.length - 1; j++) {
      const it = byRC[`${i},${j}`];
      rows += it
        ? `<td><button class="tricell" data-item="${esc(it.key)}" aria-label="${esc(it.label)}: ${esc(bLabel(sel[it.key]))}">${face(sel[it.key])}</button></td>`
        : `<td class="triblank"></td>`;
    }
    rows += `</tr>`;
  }
  const card = document.createElement("div"); card.className = "qcard gridcard tricard";
  card.innerHTML =
    (h.prompt ? `<div class="qprompt">${h.prompt}</div>` : "") +
    `<table class="gridsel tri"><thead><tr><th></th>` +
      axes.slice(0, -1).map(a => `<th>${esc(a.label)}</th>`).join("") + `</tr></thead><tbody>${rows}</tbody></table>` +
    `<div class="trilegend">` + buckets.filter(b => !b.startOnly).map(b => `<span>${face(b.key)} ${esc(b.label)}</span>`).join("") + `</div>` +
    `<div class="qfeedback"></div><button class="qsubmit">${esc(h.submitLabel || "Set the panel")}</button>`;
  const fb = card.querySelector(".qfeedback"), sub = card.querySelector(".qsubmit");
  card.querySelectorAll(".tricell").forEach(btn => btn.addEventListener("click", () => {
    const k = btn.dataset.item;
    sel[k] = CP.cycleBucket(buckets, sel[k]);
    btn.innerHTML = face(sel[k]);
    btn.dataset.state = sel[k];
    btn.setAttribute("aria-label", (items.find(it => it.key === k) || {}).label + ": " + bLabel(sel[k]));
    fb.className = "qfeedback"; fb.innerHTML = "";
  }));
  card.querySelectorAll(".tricell").forEach(btn => { btn.dataset.state = sel[btn.dataset.item]; });
  sub.addEventListener("click", () => {
    if (CP.isIncomplete(items, sel, buckets)) {   // a "?" left on the board: not an attempt
      fb.className = "qfeedback no"; fb.innerHTML = fbk.incomplete || "Set every cell first.";
      return;
    }
    attempts++; attemptCounts.set(pid, attempts);
    if (CP.isSolved(items, sel, answer)) {
      fb.className = "qfeedback ok"; fb.innerHTML = fbk.correct || "The panel settles.";
      card.querySelectorAll("button").forEach(b => b.disabled = true);
      setTimeout(() => onSolved({ answer: 1, attempts }), 900);
    } else if (maxA && attempts >= maxA) {
      fb.className = "qfeedback out"; fb.innerHTML = fbk.out || "The panel goes dark.";
      card.querySelectorAll("button").forEach(b => b.disabled = true);
    } else {
      fb.className = "qfeedback no"; fb.innerHTML = fbk.wrong || "The panel will not settle.";
    }
  });
  return card;
}

// ---- Deduction ledger (#9) — the CLASSIFICATION escape ---------------------------------------------
// Root: Return of the Obra Dinn's crew book. Rows are entities, each with a <select> naming the group
// you assign it to. THE SOUL IS THE CONFIRMATION RULE: the ledger never confirms a single row. It
// confirms a whole GROUP, and only when the set of rows currently assigned to that group EXACTLY equals
// its true membership — right members AND no false positives. So you cannot fish cell by cell for a
// green tick; you reason until a whole cluster hangs together, which is how confidence in a clustering
// actually works. Groups are DERIVED from the answers (the group for verdict V = every row whose
// `answer` is V), so there is no separate group config to drift out of sync.
//
// Authoring: { id, type:"ledger", label, box, prompt, options:[…], rows:[{id,label,answer}],
//              feedback:{correct, progress, wrong, partial}, maxAttempts?, allOrNothing? }
//
// `allOrNothing:true` turns OFF per-group locking: nothing confirms until the whole ledger is right, and
// the feedback says nothing about which rows landed. Use it whenever the rows each hold a DIFFERENT
// answer, because then every group has one member and the group rule degenerates into per-row
// confirmation — a player just probes one dropdown at a time. `networks/beacons` is that shape (four
// fire slots, four different watchtowers) with unlimited attempts, where the leak is fatal. Multi-member
// groups (temple's shrine families) should NOT set it: there the progressive lock is the whole point.
// `options` may be plain strings or {key,label}. A blank "—" is always offered so a row can be left
// unassigned (Obra Dinn does this) — unassigned rows simply never satisfy a group.
//
// Progress SURVIVES closing the modal (locked groups live in `ledgerLocks`, keyed by gate), so stepping
// out to the console and back does not wipe the deductions you had already confirmed.
const ledgerLocks = new Map();          // gateKey -> Set(locked verdict keys)

function openLedger(h) {
  if (viewer) resumeYaw = viewer.getYaw();
  const lcard = buildLedgerCard(h, solveKeepingOpen(h),
                                { pid: gateKey(room.key, h.id), attemptCounts, locks: ledgerLocks });
  const save = () => tpSaveRoom(room);
  const fb = k => ({ label: { correct: "On the correct ledger", wrong: "On a wrong ledger",
                              progress: "On partial progress", partial: "On a partly-right ledger", out: "Out of attempts" }[k],
                     get: () => (h.feedback && h.feedback[k]) || "",
                     set: v => { h.feedback = h.feedback || {}; h.feedback[k] = v; return save(); } });
  tpAuthorPanel(lcard, [
    { note: "Row answers and the option list are not editable here — they are pinned by the scenario's tests." },
    { label: "Prompt", get: () => h.prompt || "", set: v => { h.prompt = v; return save(); } },
    ...["correct", "wrong", "progress", "partial", "out"].filter(k => h.feedback && k in h.feedback).map(fb),
    { label: "Shown while the ledger is still locked (lockedBody)", get: () => h.lockedBody || "",
      set: v => { h.lockedBody = v; return save(); } },
  ]);
  openModal(h.label || "Ledger", lcard, devSolveThunk(h), null, "wide");
}

// ---- Elevation map — the draggable transcription surface -------------------------------------------
// Canyon's inventory map, generalised. The map shows a branching plan with a node per junction and the
// heights left BLANK; as the player reads a benchmark out in the world they drag that node up the
// elevation axis to its reading. Because the axis is properly SCALED, doing this IS plotting the
// dendrogram by hand — and the optional draggable waterline then lets them read a cut straight off it,
// which is the escape's real question.
//
// It is a TOOL, not a gate: it never calls solveRoom, and it is deliberately absent from the gate lists.
// What it does is write to `gameState`, so ordinary `condOK` gates can depend on it — e.g. the canyon
// escape panel opens on {gte:["heights_placed", 7]}.
//
// Authoring: { id, type:"elevmap", label, key, prompt,
//              axis:{min, max, step?, unit?, label?},
//              nodes:[{id, label, x (0..1), answer, tol?, requires?}],
//              waterline?:{enabled:true, start?, label?}, countKey?, feedback?:{placed} }
// `node.requires` is a gameState key that must be truthy before that node can be dragged (set it from
// the benchmark clue's `onPickup`); omit it and the node is always draggable. `answer`+`tol` are only
// used to tell the player when a node is sitting where their reading says — the map grades nothing.
function openElevmap(h) {
  if (viewer) resumeYaw = viewer.getYaw();
  openModal(h.label || "The map", buildElevmapCard(h, { gameState }), null, null, "wide");
}

// A GATE (puzzle/lock hotspot `h`) was solved. Mark the gate. If it's the room's PRIMARY gate, advance
// the room: record the codec result (graded gates only — locks never), add to solvedRooms + run onSolve
// once. Non-primary gates (e.g. an escape lock beside a graded puzzle) just open their own `requires`
// door. Re-render with the open image once the primary gate is solved; keep facing where you were.
function solveRoom(result, h, qIndex) {
  // Which doors were ALREADY open, so the toast below can tell whether this solve opened anything.
  const openBefore = openDoorIds(room);
  const justSolved = !!(h && h.id && !solvedGates.has(gateKey(room.key, h.id)));   // first solve of THIS gate
  const newRung = qIndex != null && PQ.usesQueue(SCENARIO) && !queueSolved.has(qIndex);   // for advanceOnSolve below
  if (h && h.id) solvedGates.add(gateKey(room.key, h.id));
  // DYNAMIC QUEUE: record against the ladder rung, not the room. Do this BEFORE the completion
  // check below, which asks the queue whether the objective is finished.
  if (qIndex != null && PQ.usesQueue(SCENARIO) && !queueSolved.has(qIndex)) {
    queueSolved.add(qIndex);
    queueResults.set(qIndex, result || { answer: 1, attempts: 1 });
    // Expose ladder progress as world state, so ordinary gates can wait for the WHOLE ladder:
    // {gte:["queue_solved", N]}. {solved: roomKey} cannot express this — a room holding one queue slot
    // counts as solved after its FIRST rung, which would open clouds' Eye three readings early.
    gameState.queue_solved = queueSolved.size;
  }
  // Optional solve / door-open sting: per-puzzle `solveSfx`, falling back to room then scenario level.
  const ss = (h && h.solveSfx) || room.solveSfx || SCENARIO.solveSfx;
  if (ss) playOneShot(typeof ss === "string" ? ss : ss.src, (typeof ss === "object") ? ss.volume : undefined);
  // Auto-log the confirmed fact for a solved PUZZLE (its feedback.correct, reused as the note). Runs
  // once per gate: a re-entered solved gate short-circuits in onHotspot and never re-enters here.
  if (h && h.type === "puzzle") logToNotebook(room.title, puzzleNoteText(h), "", false, puzzleSolveCode(h));
  const prim = primaryGate(room);
  const isPrimary = !!(h && prim && h.id === prim.id);
  const graded = !!(h && h.type === "puzzle");        // locks are never graded / never in the codec
  // A puzzle-queue rung is captured under its OWN key: several rungs can be solved in one room (clouds: fly a
  // lap by hand and a console serves the next rung where the last was solved), and a per-room key kept only the
  // first, so the PDF silently lost graded work (tests/e2e/clouds_submission_rungs.spec.js).
  if (newRung && graded) captureSubmissionWork(room, h, "q:" + qIndex);
  if (isPrimary) {
    const firstSolve = !(room.key && solvedRooms.has(room.key));   // guard: never re-record on re-entry
    if (room.key) {
      if (firstSolve && graded) { roomResults.set(room.key, result || { answer: 1, attempts: 1 }); if (!newRung) captureSubmissionWork(room, h); }
      solvedRooms.add(room.key);                      // room completion for the graph evaluator
    }
    if (firstSolve) applyEffects(room.onSolve);        // world-state effects once (don't double-inc)
    solved = true;
  }
  // PER-GATE world-state effects (2026-09-29). `room.onSolve` fires only for the PRIMARY gate, so a
  // SECONDARY gate — heist's keypad locks, which sit beside the graded puzzle and open the door with it
  // — could change nothing about the world. That made a whole class of state art unreachable: a variant
  // `when` can test {solved: roomKey} (the primary) and {eq:[key,value]} (a dial), and a lock could feed
  // neither, so "the door is open" was inexpressible as a world state and door-open art had to fall back
  // to the per-door `openImage` compositor, which cannot animate. A gate now carries the SAME `onSolve`
  // grammar clues already have on `onPickup` and doors on `onPass` ({set,to} / {inc,by}).
  // Guarded on firstGateSolve so a re-entered gate cannot double-increment a counter; `solvedGates` was
  // already written above, so `justSolved` is captured before that.
  if (justSolved && h && h.onSolve) applyEffects(Array.isArray(h.onSolve) ? h.onSolve : [h.onSolve]);
  if (justSolved && h && h.gives) announceItems(INVY.grantItems(INV, h.gives, gameState));   // e.g. the drawer gives the store key
  updateMotif();                                       // story-motif HUD (e.g. the lesion spreads)
  updateEnvironment();                                 // progressive heel lists further; sickness dim deepens/clears
  const openState = portalUnlocked(room);   // see startRoom: follow the forward door's actual open state (handles a door gated on a secondary lock)
  const img = basePanorama(room, openState);
  buildViewer(img, resumeYaw);                         // stay facing where you were, not snap to front
  applyFx();                                           // a state-gated effect may have just turned on
  // An escape gate flagged `endsEscape` (e.g. a boss-room valve keypad) ends the ungraded escape when
  // solved — the in-room analogue of an endsEscape DOOR (handleDoor). Terminal: show the escape finish.
  // `deferCard: true` on such a lock: the escape counts as finished NOW, but the card waits for the room
  // `finale` (armFinale); the solve carries on as an ordinary lock (its `requires` door opens). `solvedToast`
  // replaces the generic door toast. When the lock's OWN room carries the `finale` (observatory's dome), arm it here:
  // armFinale otherwise runs only on room entry, so the player would have to leave and come back. armFinale cancels
  // any earlier countdown first, so it never double-fires; the guard only lets a finale already armed for this room
  // keep its remaining time. The popup still pauses it.
  if (h && h.endsEscape && !h.deferCard) { closeModal(); return showEscapeDone(); }   // hand-off: a kept-open puzzle closes
  if (h && h.endsEscape) {
    markEscapeFinished();
    if (room && room.finale && !(_finale && _finale.key === room.key)) armFinale(room);
    if (h.solvedToast) { toast(h.solvedToast); return; }
  }
  // If solving THIS analysis puzzle completes the whole analysis objective, end it here — the trigger is
  // "all analysis puzzles solved", not reaching a particular door/room. Let the scene settle, then show
  // the finish (mint code, then Close). Solving an escape puzzle, or a non-final analysis one,
  // falls through to the normal door prompt.
  if (graded && phaseOf(room) === "analysis" && analysisComplete()) {
    closeModal();                                     // hand-off: a kept-open puzzle closes for the finish card
    toast("Analysis complete.");
    setTimeout(finishAnalysis, 650);
    return;
  }
  // AUTO-ADVANCE (2026-10-16, clouds; PQ.advanceDoor): a slot with `advanceOnSolve` carries the player through
  // its room's forward door once a new rung is recorded. Placed AFTER the analysis-finish return, so the last
  // rung's submission/done card always wins. It goes through handleDoor, the same path as a click, so door
  // gates, onPass and any `door.transit` clip all apply. The guard skips it if the player has already left,
  // opened another modal, or started a ride/transit in the pause.
  const adv = newRung ? PQ.advanceDoor(h, room) : null;
  if (adv && isShown(adv) && doorIsOpen(adv, room)) {
    const from = room.key;
    closeModal();                                     // hand-off: the guard below skips the door while a popup is open
    toast(h.advanceToast || "The current carries you on.");
    setTimeout(() => {
      if (room.key === from && !$("#modal").classList.contains("open") && !riding && !transiting) handleDoor(adv);
    }, h.advanceDelayMs != null ? h.advanceDelayMs : 1100);
    return;
  }
  if (SCENARIO.stonePortals && isPrimary && !portalUnlocked(room))
    toast("The portal wakes — stars kindle beyond the arch.");
  // Only announce a door when this solve actually OPENED one (2026-09-19, Lucas, canyon playtest). In an open
  // maze every passage is already walkable, so after a junction puzzle "The door is open. Look for the way
  // through." pointed at nothing new. A linear room still gets it, because its forward door was shut until now.
  else if ([...openDoorIds(room)].some(id => !openBefore.has(id)))
    toast(isPrimary ? "The door is open. Look for the way through." : "The lock releases — a way opens.");
}
// Ids of the doors in room `r` that are showing and walkable right now.
function openDoorIds(r) {
  return new Set((r.hotspots || []).filter(d => d.type === "door" && isShown(d) && doorIsOpen(d, r)).map(d => d.id));
}

function goThrough() {
  // next = the first not-yet-solved room IN THE CURRENT PHASE whose unlock condition now passes.
  // Staying within-phase is what creates the objective boundary: when the ANALYSIS phase runs out
  // of rooms (the boss is solved) we mint the graded Canvas code; when the ESCAPE phase runs out we
  // show the ungraded escape finish. Routing through condOK() keeps it robust to gated graphs later.
  const cur = phaseOf(room);
  const nextIdx = SCENARIO.rooms.findIndex(r =>
    isBuilt(r) && phaseOf(r) === cur && !solvedRooms.has(r.key) && condOK(r.unlockedWhen));
  if (nextIdx >= 0) { const from = room && room.key; return showInterstitial(SCENARIO.rooms[nextIdx], () => startRoom(nextIdx, undefined, from)); }
  if (cur === "escape") return showEscapeDone();
  // Analysis fallback: only finish if the objective is genuinely complete (all analysis puzzles solved).
  // The auto-trigger in solveRoom normally fires this first; guarding on analysisComplete() here stops a
  // door reached with a still-locked analysis room left over from minting an incomplete code.
  if (analysisComplete()) return finishAnalysis();
  return toast("There's still analysis to finish first.");
}

// ---- objective finishes (two-phase, 2026-07-17) ----
// End of the ANALYSIS objective: mint the graded per-student submission code (the "Canvas code")
// over the ANALYSIS rooms only, show it, and — if the scenario has an escape phase — offer to step
// outside into the (ungraded) escape objective. Recast of the former single showDone().
function finishAnalysis() {
  if (analysisFinished) return;                     // once only — auto-complete + door path both call this
  analysisFinished = true;
  if (analysisFinishedTime == null) analysisFinishedTime = Date.now();   // stamp analysis-phase end (once)
  if (!(SCENARIO.hud && SCENARIO.hud.healAt === "escape")) healMotif();   // the cure is named → lesion heals
  // Deliberately does NOT navigate or stop the room ambience: the window just presents the code and
  // CLOSES back to the room. The player walks on themselves (e.g. through the door to the escape phase),
  // so the code window is independent of room structure — it can fire from any room, in any order.
  // The code is NOT minted here: it's keyed on the student's x500, which is now collected on the
  // submission-prep screen (mintCode runs in buildSubmission after x500 is confirmed).
  // No escape phase → the graded work IS the end: go straight to the submission-prep screen.
  // No escape phase → the graded work IS the end: show the persistent chip FIRST (so closing the
  // submission screen leaves a way back into it), then go straight there.
  if (!hasEscapePhase() && !hasPendingEscape()) { showSubmitChip(); openSubmitPrep(); return; }
  // Escape phase exists → show the analysis finish card, offering to skip the (ungraded) escape.
  // `done.byRole[<role>]` overrides title/body per player (heist: each finish names the token the PARTNER
  // needs, which must never reach the other player). In test-play an edit writes to whichever is shown.
  const roleDone = (SCENARIO.done && SCENARIO.done.byRole && SCENARIO.done.byRole[gameState.role]) || null;
  const doneField = (f) => (roleDone && roleDone[f]) || (SCENARIO.done && SCENARIO.done[f]) || "";
  const setDone = (f, v) => {
    if (roleDone) roleDone[f] = v; else SCENARIO.done = { ...(SCENARIO.done || {}), [f]: v };
    return tpPersist("/api/scenario-patch", { fields: { done: SCENARIO.done } });
  };
  $("#doneTitle").textContent = doneField("title") ||
    ((SCENARIO.title || "Scenario") + " — analysis complete");
  $("#doneBody").textContent = doneField("body") ||
    "Analysis complete — copy your submission code for Canvas, then close this and carry on.";
  tpEditable($("#doneTitle"), () => doneField("title"), v => setDone("title", v));
  tpEditable($("#doneBody"), () => doneField("body"), v => setDone("body", v));
  $("#codeWrap").style.display = "none";                      // the code now lives on the submission-prep screen
  $("#continueOut").style.display = "none";
  $("#doneDebrief").style.display = "none";                   // "how this world worked" now lives on the submission screen
  $("#doneClose").onclick = () => $("#done").classList.remove("open");   // X → back to the room to do the escape
  // Analysis-finish card is just the finish message + the ✕. The route to submission is NOT on this card —
  // it's a persistent bottom-of-screen chip (#skipChip, like the music/notebook chips), revealed here so
  // the player can try the escape and bail to submission from the room if stuck, and never hidden again so
  // the submission screen is always re-enterable. No play-again. (2026-07-28, chip made permanent 2026-09-09)
  $("#doneToSubmit").style.display = "none";
  $("#replay").style.display = "none";
  showSubmitChip();
  $("#done").classList.add("open");
}

// End of the ESCAPE objective (ungraded) — terminal. No code here; it was already minted at the end
// of the analysis phase. Content from scenario.escapeDone {title, body}.
// The bookkeeping half of the escape finish, with no card: a `deferCard` lock (solveRoom) counts the escape as done
// here and leaves the card to the room `finale` (armFinale), so a student who never walks on loses nothing.
function markEscapeFinished() {
  escapeFinished = true;                            // the escape is solved → debrief no longer needs a spoiler guard
  if (escapeFinishedTime == null) escapeFinishedTime = Date.now();   // stamp escape-phase end (once)
  if (!liveMode()) showSubmitChip();                // stays visible; label drops the now-moot "skip" half (live: nothing to submit)
}
function showEscapeDone() {
  markEscapeFinished();
  cancelFinale();                                   // the card is up: a pending room finale has nothing left to do
  stopRoomSfx();                                   // silence the escape-room ambience on the finish card
  const e = SCENARIO.escapeDone || {};
  $("#doneTitle").textContent = e.title || "You escaped!";
  $("#doneBody").textContent = e.body || "You made it out. Nicely done.";
  tpEditable($("#doneTitle"), () => (SCENARIO.escapeDone && SCENARIO.escapeDone.title) || "", v => { SCENARIO.escapeDone = { ...(SCENARIO.escapeDone || {}), title: v }; return tpPersist("/api/scenario-patch", { fields: { escapeDone: SCENARIO.escapeDone } }); });
  tpEditable($("#doneBody"), () => (SCENARIO.escapeDone && SCENARIO.escapeDone.body) || "", v => { SCENARIO.escapeDone = { ...(SCENARIO.escapeDone || {}), body: v }; return tpPersist("/api/scenario-patch", { fields: { escapeDone: SCENARIO.escapeDone } }); });
  $("#codeWrap").style.display = "none";
  $("#continueOut").style.display = "none";
  $("#doneDebrief").style.display = "none";                   // "how this world worked" stays on the in-room chip
  $("#doneClose").onclick = () => $("#done").classList.remove("open");
  const toSub = $("#doneToSubmit");
  toSub.className = "";                           // default button style (the analysis card uses the chip style)
  toSub.style.display = liveMode() ? "none" : "";   // a live class has nothing to submit (bathhouse escape, 2026-10-26)
  toSub.textContent = "Prepare submission →";
  toSub.onclick = openSubmitPrep;
  $("#replay").style.display = "none";           // no play-again on the escape finish card (2026-07-28, Lucas)
  $("#done").classList.add("open");
}

// ---- submission preparation screen (2026-07-26) ----
// A landing-style screen (ambient particles) with the student's minted code, every graded puzzle's code +
// the figure it generated, and a one-click PDF of all figures + code. Reached from BOTH finishes (skip the
// escape, or after solving it). Code + figure are captured per graded room at solve time (submissionWork).
function captureSubmissionWork(r, h, key = r.key) {
  const ci = $("#code-input");
  const code = ci ? (ci.value || "").trim() : "";
  const out = $("#webr-output");
  const plots = out ? out.querySelectorAll("canvas.webr-plot") : [];
  const src = plots[plots.length - 1];
  // Store the figure RAW here — the x500 stamp/watermark is applied later, on the submission screen,
  // once the student enters their x500 (see stampAllFigures). Figures aren't shown until then.
  let figureRaw = null;
  if (src) { try { figureRaw = src.toDataURL("image/png"); } catch (e) { figureRaw = null; } }
  // A queue rung's prompt lives on the ladder item (`puzzleQueue[i].pick|check|question.prompt`), not on the
  // console hotspot that served it, so look there too or the rung's block reaches the PDF with no question.
  const qi = /^q:(\d+)$/.test(key) ? +key.slice(2) : null;
  const item = qi != null ? (SCENARIO.puzzleQueue || [])[qi] : null;
  const itemPrompt = item ? ((item.question && item.question.prompt) || (item.check && item.check.prompt) ||
                             (item.pick && item.pick.prompt) || item.prompt || "") : "";
  const question = (h && h.question && h.question.prompt) || (h && h.prompt) || itemPrompt || "";   // carry the question forward
  submissionWork.set(key, { roomKey: r.key, title: r.title || r.key, code, figure: null, figureRaw, question });
}
// ---- per-phase timing (human-facing only; NOT in the codec/decoder) ----
// Format a duration in ms as "12m 34s" (or "1h 05m 39s" past an hour); "—" for a missing/invalid span.
function fmtDuration(ms) {
  if (ms == null || !isFinite(ms) || ms < 0) return "—";
  const total = Math.round(ms / 1000);
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
  const pad = n => String(n).padStart(2, "0");
  return h > 0 ? `${h}h ${pad(m)}m ${pad(s)}s` : `${m}m ${pad(s)}s`;
}
// Compute the three spans from the stamped timestamps. Analysis = analysisFinished − start. Escape =
// escapeFinished − analysisFinished, but is null when the escape was SKIPPED (escapeFinishedTime never
// set — the #skipChip path jumps to submission without showEscapeDone). Total runs to the escape finish
// if it happened, else to now (submission time) so a skipped run still reads sensibly.
function computeTimings() {
  const escaped = escapeFinishedTime != null;
  const analysisMs = (startTime != null && analysisFinishedTime != null) ? analysisFinishedTime - startTime : null;
  const escapeMs = (escaped && analysisFinishedTime != null) ? escapeFinishedTime - analysisFinishedTime : null;
  const endTime = escaped ? escapeFinishedTime : Date.now();   // skipped escape → count total to submission time
  const totalMs = (startTime != null) ? endTime - startTime : null;
  return { escaped, analysisMs, escapeMs, totalMs };
}
// The three display strings — escape reads "not completed (escape skipped)" when the escape wasn't done.
function timingLines() {
  const t = computeTimings();
  return {
    analysis: fmtDuration(t.analysisMs),
    escape: t.escaped ? fmtDuration(t.escapeMs) : "not completed (escape skipped)",
    total: fmtDuration(t.totalMs),
  };
}
// The captured work in display order: room-keyed entries in scenario room order, then queue rungs in ladder
// order. Each item is [key, work, room]. Shared by the submission screen and the PDF so they cannot disagree.
function workEntries() {
  const rooms = SCENARIO.rooms || [];
  const out = rooms.filter(r => isBuilt(r) && phaseOf(r) === "analysis" && submissionWork.has(r.key))
    .map(r => [r.key, submissionWork.get(r.key), r]);
  [...submissionWork.keys()].filter(k => /^q:\d+$/.test(k)).sort((a, b) => +a.slice(2) - +b.slice(2)).forEach(k => {
    const w = submissionWork.get(k);
    out.push([k, w, rooms.find(r => r.key === w.roomKey) || { key: w.roomKey }]);
  });
  return out;
}
function renderSubmitWork() {
  const host = $("#subWork"); if (!host) return;
  host.innerHTML = "";
  const entries = workEntries();
  if (!entries.length) { host.innerHTML = `<div class="swnone">No puzzle code captured yet.</div>`; return; }
  const intro = document.createElement("div"); intro.className = "swintro";
  intro.textContent = "The R console from each puzzle in this scenario is shown below, pre-filled with the code you ran. You can refine that code, styling the plot, adding labels and colors, and more. Press Run to update the figure. At the end, use the download button to download a PDF of your work and submit it on Canvas.";
  host.appendChild(intro);
  // Per-phase timing summary (also printed in the PDF). Human-facing only; the graded code is unaffected.
  const tl = timingLines();
  const timing = document.createElement("div"); timing.className = "swtiming";
  timing.style.cssText = "margin:10px 0 4px;font:13px system-ui;opacity:.85;line-height:1.6";
  timing.innerHTML =
    `<span style="font-weight:600">Your times —</span> ` +
    `Analysis: ${escHtml(tl.analysis)} · Escape: ${escHtml(tl.escape)} · Total: ${escHtml(tl.total)}`;
  host.appendChild(timing);
  entries.forEach(([key, w, r]) => {
    const div = document.createElement("div"); div.className = "swroom";
    const h = document.createElement("h3"); h.textContent = w.title || r.title || r.key; div.appendChild(h);
    if (w.question) {                                        // remind the student what they were asked
      const q = document.createElement("div"); q.className = "swq";
      q.innerHTML = `<span class="swqlbl">The question:</span> ${w.question}`;   // author content, trusted → HTML allowed
      div.appendChild(q);
    }
    const ta = document.createElement("textarea"); ta.className = "swcode"; ta.spellcheck = false; ta.value = w.code || ""; div.appendChild(ta);
    const rowEl = document.createElement("div"); rowEl.className = "swbtnrow";
    const runBtn = document.createElement("button"); runBtn.className = "swrun"; runBtn.textContent = "▶ Run & update figure";
    const stat = document.createElement("span"); stat.className = "swstat";
    rowEl.appendChild(runBtn); rowEl.appendChild(stat); div.appendChild(rowEl);
    const figWrap = document.createElement("div"); figWrap.className = "swfig";
    // RAW until the x500 is confirmed and the stamp goes on — the work is shown from the moment the card
    // opens, so an unstamped capture must still render (else it reads as "No figure yet", which is false).
    const fig = w.figure || w.figureRaw;
    figWrap.innerHTML = fig ? `<img src="${fig}" alt="figure">` : `<div class="swnone">No figure yet — edit the code and Run.</div>`;
    div.appendChild(figWrap);
    runBtn.onclick = () => runSubmitBlock(key, ta, figWrap, stat, runBtn);
    host.appendChild(div);
  });
}
// Re-run a submission block's (edited) code through the shared WebR console and refresh its figure. The
// updated code + figure replace the captured ones, so the PDF picks up the nicer plot. Reuses the single
// in-game WebR instance (same packages/datasets/session), so the pre-filled code just runs.
async function runSubmitBlock(roomKey, ta, figWrap, stat, runBtn) {
  const w = submissionWork.get(roomKey) || {};
  w.code = ta.value; submissionWork.set(roomKey, w);        // persist the edit even before running
  bootConsole();                                            // ensure WebR is up (idempotent)
  if (!rconsole || !rconsole.ready) { stat.textContent = "R is still booting — try again in a moment."; return; }
  runBtn.disabled = true; stat.textContent = "running…";
  try {
    // run(), NOT runFrom(): this regenerates the figure that goes into the student's GRADED PDF, so a
    // stray selection must never shrink it to a partial plot. Always re-run the whole block.
    await rconsole.run(ta.value);
    const outPane = $("#webr-output");
    /*
     * SHOW THE ERROR. The shared console renders into #webr-output, which on THIS screen lives inside
     * the hidden #console-holder — so an R error here was completely invisible. A student who submitted
     * with a syntax error was told "ran — but no figure was drawn", which points them at the plot when
     * the problem is that their code never ran at all. Worst-affected surface in the app for a syntax
     * error, and the one where it costs the most: this block is what goes into the graded PDF.
     *
     * The error is lifted out WITH the hint box the console attached to it, so the plain-English
     * explanation follows it here exactly as it does in a room and in the book.
     *
     * The previously captured figure is kept underneath rather than wiped: the failed run produced
     * nothing to replace it with, and blanking it would read as "your earlier work is gone too".
     */
    const errNode = outPane.querySelector(".webr-out.err");
    if (errNode) {
      figWrap.innerHTML = "";
      const box = document.createElement("div");
      box.className = "swerr";
      box.appendChild(errNode.cloneNode(true));
      const maybeHint = errNode.nextElementSibling;
      if (maybeHint && maybeHint.classList.contains("webr-hintbox")) box.appendChild(maybeHint.cloneNode(true));
      figWrap.appendChild(box);
      const kept = w.figure || w.figureRaw;
      if (kept) {
        const img = document.createElement("img"); img.src = kept; img.alt = "figure";
        figWrap.appendChild(img);
      }
      stat.textContent = "that code didn't run — see below";
      return;
    }
    const plots = outPane.querySelectorAll("canvas.webr-plot");
    const src = plots[plots.length - 1];
    if (src) {
      w.figureRaw = src.toDataURL("image/png");                 // keep raw as the re-stampable source of truth
      // Only stamp once the x500 is actually known — a student may refine a block BEFORE confirming, and
      // stamping then would burn the "anon" fallback into what they see. stampAllFigures re-derives every
      // figure from `figureRaw` on confirm, so nothing is lost by waiting.
      w.figure = window.__x500 ? stampedFigureDataURL(src) : null;
      submissionWork.set(roomKey, w);
      figWrap.innerHTML = `<img src="${w.figure || w.figureRaw}" alt="figure">`; stat.textContent = "figure updated ✓";
    } else stat.textContent = "ran — but no figure was drawn";
  } catch (e) { stat.textContent = "error: " + (e && e.message ? e.message : e); }
  finally { runBtn.disabled = false; setTimeout(() => { if (/updated|no figure/.test(stat.textContent)) stat.textContent = ""; }, 3500); }
}
/*
 * The ONE persistent route to the submission screen (2026-09-09, Lucas). Shown the moment the analysis is
 * finished and NEVER hidden again, because closing the submission screen used to be a one-way door: the
 * escape-finish card's "Prepare submission →" closed itself on the way through, `#subClose` only hides the
 * screen, and `showEscapeDone` hid this chip ("nothing left to skip") — so a student who escaped, opened
 * their submission and closed it was left in the room with no way back to the PDF, which is the only route
 * to submitting. Reload was the sole recovery, and it restarts the scenario and discards every figure.
 * Worse in a scenario with NO escape phase, where `finishAnalysis` goes straight to the submission screen
 * and the chip had never been shown at all.
 *
 * The label carries the skip affordance only while there IS an escape left to skip — telling a student who
 * has already escaped that they can skip the escape is just noise. (The id stays `#skipChip`: it is what
 * `e2e/alaska_full.spec.js` uses to reach the submission screen, and the rename buys nothing.)
 */
function showSubmitChip() {
  const chip = $("#skipChip");
  if (!chip) return;
  const canSkip = !escapeFinished && (hasEscapePhase() || hasPendingEscape());
  chip.textContent = canSkip ? "Prepare submission / skip the ungraded escape phase →" : "Prepare submission →";
  chip.title = canSkip
    ? "Open your submission now, skipping the ungraded escape — you can come back as often as you like"
    : "Open your submission — you can come back to it as often as you like";
  chip.style.display = "";
}

/*
 * ESCAPE HINTS (Lucas, 2026-11-08). A persistent "💡 Hint" chip, stacked above the submission chip, shown
 * only during the escape phase while an escape remains, and only when the scenario authors `escapeHints`.
 * Tiers unlock by time since the escape phase began (= analysisFinishedTime: the moment the analysis
 * finishes with an escape left). Before tier 1 the chip counts down gently; tapping opens a card listing
 * the open tiers in order. The pure logic and validation live in escape_hints.js.
 * The clock is IN MEMORY, like solvedRooms and the notebook: progress does not survive a reload, so
 * neither does the clock (a reload restarts the scenario). Nothing is recorded in the codec, and each
 * browser runs its own clock — two-player scenarios included.
 */
function escapeClockStart() {
  if (!analysisFinished || escapeFinished || analysisFinishedTime == null) return null;
  if (!(hasEscapePhase() || hasPendingEscape())) return null;
  return analysisFinishedTime;
}
function currentHintState() {
  const t0 = escapeClockStart();
  if (t0 == null || !SCENARIO || SCENARIO.escapeHints == null) return null;
  const st = HINTS.hintState(SCENARIO.escapeHints, (Date.now() - t0) / 1000);
  return st.total ? st : null;
}
let hintsWarned = false;
function updateHintChip() {
  const chip = $("#hintChip");
  if (!chip || !SCENARIO) return;
  if (SCENARIO.escapeHints != null && !hintsWarned) {
    const v = HINTS.validateEscapeHints(SCENARIO.escapeHints);
    if (!v.ok) { console.warn("pano-player: escapeHints ignored:", v.errors.join("; ")); }
    hintsWarned = true;
  }
  const st = currentHintState();
  if (!st) { chip.style.display = "none"; return; }
  chip.textContent = st.tiers.length
    ? `💡 Hint${st.total > 1 ? ` (${st.tiers.length} of ${st.total})` : ""}`
    : `💡 Hint ${HINTS.countdownLabel(st.nextInSec)}`;
  chip.style.display = "";
}
function openHints() {
  const st = currentHintState();
  if (!st) return;
  const d = document.createElement("div");
  d.className = "hintcard";
  if (!st.tiers.length) {
    const p = document.createElement("p");
    p.textContent = `Keep exploring. Your first hint arrives ${HINTS.countdownLabel(st.nextInSec)}.`;
    d.appendChild(p);
  }
  st.tiers.forEach(h => {
    const p = document.createElement("p");
    const b = document.createElement("b");
    b.textContent = `Hint ${h.tier}. `;
    p.appendChild(b);
    p.appendChild(document.createTextNode(h.text));   // plain text, never innerHTML
    d.appendChild(p);
  });
  if (st.tiers.length && st.nextInSec != null) {
    const p = document.createElement("p");
    p.style.opacity = ".65";
    p.textContent = `Another hint opens ${HINTS.countdownLabel(st.nextInSec)}.`;
    d.appendChild(p);
  }
  openModal("💡 Hints", d);
}

function openSubmitPrep() {
  $("#done").classList.remove("open");
  bootConsole();                                            // warm up WebR so the refine-consoles are ready
  // x500 is collected HERE, inline at the TOP of the submission window — not on the landing screen and not
  // as a separate gate screen shown before the window (2026-08-05, Lucas). The x500 field and the
  // submission body live in ONE card: the field is always visible, and the code + figures + PDF fill in
  // below it once the x500 is confirmed (until then a placeholder sits there, and the PDF button is hidden).
  const confirmed = !!window.__x500;
  $("#subId").style.display = "";
  $("#subBody").style.display = "";
  setPdfEnabled(confirmed);
  if (confirmed) buildSubmission();
  else {
    // Show the captured work IMMEDIATELY (2026-08-28, Lucas). It used to sit behind a placeholder line
    // until the x500 was confirmed, which left the card holding nothing but the x500 field — so a screen
    // that IS the submission screen read as a separate x500 gate shown before it, and the 2026-08-05
    // unification looked like it had been reverted. Only the download button waits on the x500 now.
    renderSubmitWork();
    setTimeout(() => $("#subX500").focus(), 30);
  }
  const host = $("#submitPrep .subintro");
  const old = host.querySelector(".particles"); if (old) old.remove();
  const amb = SCENARIO.ambient || "fireflies";
  if (amb !== "none") spawnParticles(host, amb, particleCount(amb, true));
  $("#subTabDebrief").style.display = SCENARIO.debrief ? "" : "none";   // "how this world worked" tab only if authored
  switchSubTab("prep");                                                 // always open on the prepare-submission tab
  $("#submitPrep").classList.add("open");
}
// Switch the submission card between its two tabs: prepare-submission and the "how this world worked"
// debrief. The debrief renders inline here (into #debriefBody), so it can't open behind the modal (#6).
function switchSubTab(which) {
  const dbg = which === "debrief";
  $("#subPanePrep").style.display = dbg ? "none" : "";
  $("#subPaneDebrief").style.display = dbg ? "" : "none";
  $("#subTabPrep").classList.toggle("on", !dbg);
  $("#subTabDebrief").classList.toggle("on", dbg);
  if (dbg) renderDebrief();                                             // (re)render the gallery into #debriefBody
}
// Confirm the entered x500, then reveal + build the submission payload (code + stamped figures).
function confirmX500() {
  const id = $("#subX500").value.trim();
  if (!/\S/.test(id)) { $("#subX500").focus(); return; }
  window.__x500 = id;
  // the x500 field stays visible at the top of the window (it's part of the submission card now); the work
  // below it is already on screen, so confirming only stamps it and un-dims the download.
  $("#subBody").style.display = "";
  setPdfEnabled(true);
  buildSubmission();
}
// The PDF button is present from the moment the card opens but DIMMED until the x500 is confirmed — the
// figures and code are visible throughout, so the card reads as the submission screen it is, while the
// one thing that genuinely needs the x500 (a PDF stamped with it) stays plainly out of reach until then.
function setPdfEnabled(on) {
  const b = $("#subPdf"); if (!b) return;
  b.style.display = "";
  b.disabled = !on;
  b.style.opacity = on ? "" : ".45";
  b.style.cursor = on ? "" : "not-allowed";
  b.title = on ? "" : "Enter your x500 above to enable the download";
}
// Fill the submission payload once the x500 is known: mint the (x500-keyed) code, personalise every
// figure captured during play with the x500 stamp + watermark, then render the refine blocks.
async function buildSubmission() {
  mintCode("analysis");                                     // keyed on the confirmed x500 — goes into the PDF ONLY.
  // The submission code is NOT shown on screen and has no copy button (2026-07-28): it's baked into the
  // downloaded PDF the student submits (see exportSubmissionPdf), so they never handle it directly.
  $("#subTabDebrief").style.display = SCENARIO.debrief ? "" : "none";
  await stampAllFigures();                                  // apply the x500 stamp to figures captured during play
  renderSubmitWork();
}
// Build a PDF of the student's figures + code with jsPDF (loaded from a CDN in play.html/test_play.html).
function exportSubmissionPdf() {
  const J = window.jspdf && window.jspdf.jsPDF;
  if (!J) { toast("PDF library didn't load — check your connection and reload."); return; }
  const who = window.__x500 || "anon";
  const doc = new J({ unit: "pt", format: "a4" });
  const M = 40, W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
  let y = M;
  const ensure = h => { if (y + h > H - M) { doc.addPage(); y = M; } };
  doc.setFont("helvetica", "bold"); doc.setFontSize(16);
  doc.text(`${SCENARIO.title || SCENARIO.scenario || "Scenario"} — submission`, M, y); y += 22;
  doc.setFont("helvetica", "normal"); doc.setFontSize(11);
  doc.text(`x500: ${who}`, M, y); y += 16;
  if (mintedCode) {
    doc.text("Submission code (Canvas):", M, y); y += 14;
    doc.setFont("courier", "normal");
    doc.splitTextToSize(mintedCode, W - 2 * M).forEach(ln => { ensure(12); doc.text(ln, M, y); y += 12; });
    doc.setFont("helvetica", "normal"); y += 8;
  }
  // Per-phase timing (human-facing only — NOT in the submission code, so grading is unaffected).
  const tl = timingLines();
  doc.setFontSize(11);
  ensure(14); doc.text(`Analysis time: ${tl.analysis}`, M, y); y += 14;
  ensure(14); doc.text(`Escape time: ${tl.escape}`, M, y); y += 14;
  ensure(14); doc.text(`Total: ${tl.total}`, M, y); y += 16;
  workEntries().forEach(([key, w, r]) => {
    ensure(26); doc.setFont("helvetica", "bold"); doc.setFontSize(13); doc.text(w.title || r.key, M, y); y += 18;
    if (w.question) {
      doc.setFont("helvetica", "italic"); doc.setFontSize(10);
      doc.splitTextToSize("Q: " + w.question.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(), W - 2 * M)
        .forEach(ln => { ensure(12); doc.text(ln, M, y); y += 12; });
      y += 4; doc.setFont("helvetica", "normal");
    }
    if (w.code) {
      doc.setFont("courier", "normal"); doc.setFontSize(9);
      doc.splitTextToSize(w.code, W - 2 * M).forEach(ln => { ensure(11); doc.text(ln, M, y); y += 11; });
      y += 6; doc.setFont("helvetica", "normal");
    }
    if (w.figure) {
      try {
        const props = doc.getImageProperties(w.figure);
        const iw = W - 2 * M, ih = iw * props.height / props.width;
        ensure(ih + 6); doc.addImage(w.figure, "PNG", M, y, iw, ih); y += ih + 10;
      } catch (e) {}
    }
    y += 6;
  });
  doc.save(`${SCENARIO.scenario || "submission"}_${who}.pdf`);
}

// ---- exit debrief (2026-07-22): a standalone, opt-in "how this world worked" screen ----
// Scenario-agnostic engine feature. Each scenario supplies its own text via scenario.debrief
// { title, body } where body is a plain string OR a list of sections ({ heading, body }, or plain
// strings) for a point-by-point walkthrough — why the lanterns / bells / paddies / map-picks mean what
// they mean. Gated on analysisComplete() (the graded boss), NOT on the OPTIONAL escape, so every
// student who finishes the graded work reaches it (Lucas: "I want all my students to learn"). Surfaced
// as a persistent in-room chip that appears once analysis is complete, plus a button on the escape-done
// card. Opened from the chip while the escape is still unsolved, it warns first (it gives the escape
// away). Static and in-room — no server, no LLM (that's the deliberately out-of-band interview).
const hasEscapePhase = () => (SCENARIO.rooms || []).some(r => isBuilt(r) && phaseOf(r) === "escape");
// In-room escape (2026-07-28): a boss/analysis room can carry the escape as a `lock` gate flagged
// `endsEscape` instead of a separate phase:"escape" room. An UNSOLVED such lock is a *pending* escape, so
// the analysis finish must not jump straight to submission while one remains, and the exit debrief keeps
// its spoiler guard. Composes with the phase model — either shape defers the jump and reaches showEscapeDone.
// (The lock should carry `availableWhen` so it can't be keyed before it's meant to — same as an escape
// DOOR being gated by `requires`; onHotspot enforces that. See handleDoor's endsEscape door path.)
const hasPendingEscape = () => (SCENARIO.rooms || []).some(r => isBuilt(r) &&
  (r.hotspots || []).some(h => h.endsEscape && (
    // a gate (lock / grid) is pending until it is SOLVED…
    (h.type !== "dial" && !solvedGates.has(gateKey(r.key, h.id))) ||
    // …a terminal DIAL is pending until it has actually been TURNED (its world-state key is still unset).
    (h.type === "dial" && gameState[h.key || h.id] == null))));

// Reveal the in-room "reveal how this world worked" chip. Called once the analysis objective finishes.
// No-op unless the scenario carries debrief text — the feature is opt-in per scenario.
function revealDebriefChip() {
  if (!SCENARIO.debrief) return;
  $("#debriefChip").style.display = "";
}

// Open the standalone debrief screen. `guardEscape` (the in-room chip path) shows a one-line spoiler
// confirm first when an escape phase exists and hasn't been finished yet, so opening it mid-escape
// can't give the escape away by accident. The escape-done button passes guardEscape=false.
function openDebrief(guardEscape) {
  if (!SCENARIO.debrief) return;
  if (guardEscape && (hasEscapePhase() || hasPendingEscape()) && !escapeFinished) { renderDebriefSpoilerGuard(); return; }
  renderDebrief();
}

function renderDebrief() {
  const d = SCENARIO.debrief || {};
  $("#debriefTitle").textContent = d.title || "How this world worked";
  // Content (the room-by-room gallery) is built by shared/debrief.js — the player only owns the flow
  // (when the reveal is offered, the chip, the spoiler guard, open/close). Pass the room helpers it needs.
  if (window.EscapeDebrief) {
    // escapeOpen: the escape brief can carry the escape's answer, so debrief.js holds it behind a click
    // until the escape is solved (or there is none). Re-evaluated on every tab switch, so it opens after.
    const escapeOpen = !escapeFinished && (hasEscapePhase() || hasPendingEscape());
    window.EscapeDebrief.renderGallery($("#debriefBody"), SCENARIO, { isBuilt, phaseOf, escapeOpen });
  } else {
    // Module missing (shouldn't happen — it's loaded before the player) — never leave the screen blank.
    const body = $("#debriefBody"); body.innerHTML = "";
    const p = document.createElement("p");
    p.textContent = (typeof d.body === "string") ? d.body : "";
    body.appendChild(p);
  }
  // Renders inline into the submission card's debrief tab now — no separate #debrief modal to open.
}

// One-line spoiler interstitial shown when the debrief is opened from the in-room chip while the escape
// is still unsolved. "Reveal anyway" replaces this content in-place with the debrief; the card's Close
// button (always present) backs out. Keeps the opt-in promise: it never auto-opens or spoils.
function renderDebriefSpoilerGuard() {
  $("#debriefTitle").textContent = "Heads up — spoiler";
  const body = $("#debriefBody");
  body.innerHTML = "";
  const p = document.createElement("p");
  p.textContent = "This pulls back the curtain on how the escape works, and may give away its solution. " +
    "If you're still trying to escape, come back to it once you're out — or once you've decided to stop.";
  body.appendChild(p);
  const go = document.createElement("button");
  go.className = "ghost"; go.style.marginTop = "6px"; go.textContent = "Reveal anyway";
  go.onclick = renderDebrief;
  body.appendChild(go);
  $("#debrief").classList.add("open");
}

// Mint the submission code over the BUILT rooms of ONE phase (analysis = the graded set; escape
// rooms are deliberately excluded — mirror this exclusion in decoder/validate_keys.py so the
// decoder key stays in lockstep). One step per room in scenario order: solved rooms carry
// {answer, attempts}; any unsolved room encodes the attempts=0 "skipped" sentinel. Graded offline
// by decoder/decode_codes.R.
function mintCode(phase) {
  mintedCode = null;
  if (!window.EscapeCodec || SCENARIO.id == null) return;
  // One step per BUILT, graded room of this phase, in room order. `roomResults.has` excludes ungraded
  // rooms (e.g. a pre-awakened orientation room with only a lock, no graded puzzle) so they take no
  // codec slot — keeping the code in lockstep with the decoder key (which lists graded rooms only).
  // DYNAMIC QUEUE: emit one step per LADDER RUNG in queue order. Room order is meaningless here —
  // the room that served rung k differs between students — so a room-keyed code could not be
  // graded. Queue order is identical for everyone, which is what keeps the decoder key valid.
  const steps = (PQ.usesQueue(SCENARIO) && phase === "analysis")
    ? PQ.queueSteps(SCENARIO.puzzleQueue, queueResults)
    : SCENARIO.rooms.filter(r => isBuilt(r) && phaseOf(r) === phase && roomResults.has(r.key)).map(r => {
        const res = roomResults.get(r.key);
        return { answer: res.answer, attempts: res.attempts };
      });
  try {
    mintedCode = window.EscapeCodec.encode({
      version: 2, scenarioId: SCENARIO.id, steps,   // v2 = two-byte header, ids 1..255 (see codec.js)
      secret: SECRET, studentId: window.__x500 || "anon",
    });
  } catch (e) { console.error("codec encode failed", e); }
  // The code is shown on the submission-prep screen (not the finish card). Also drop it into the field
  // notebook so it's retrievable in-room (mintCode runs once — finishAnalysis is idempotent).
  if (mintedCode) logToNotebook("Submission code (for Canvas)",
    `<span style="font:700 16px/1.45 ui-monospace,Menlo,Consolas,monospace;letter-spacing:1.5px;color:#ffd88c;user-select:all">${mintedCode}</span>` +
    `<div style="opacity:.7;font-size:12px;margin-top:4px">Paste this into Canvas — also on your submission-prep screen.</div>`);
}

let toastT = null;
function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("show"), 2600);
}

// ---- WebR (boot once) ----
// Invisible, machine-detectable watermark. LSB-encodes `payload` into the RED channel of every
// pixel, row-major, as a repeating frame: MAGIC("ESRW") + length(1 byte) + UTF-8 payload, bits
// MSB-first. Changes each red value by at most 1/255 → invisible; PNG is lossless so the bits
// survive a download. Recover with decoder/decode_watermark.py. Repeating the frame adds a little
// crop-resilience. Anti-cheat posture is obfuscation, not security (see AGENTS.md).
function embedWatermark(ctx, w, h, payload) {
  const MAGIC = [0x45, 0x53, 0x52, 0x57];                       // "ESRW"
  const bytes = Array.from(new TextEncoder().encode(payload)).slice(0, 255);
  const frame = [...MAGIC, bytes.length, ...bytes];
  const bits = [];
  for (const b of frame) for (let i = 7; i >= 0; i--) bits.push((b >> i) & 1);
  const img = ctx.getImageData(0, 0, w, h), d = img.data;
  for (let p = 0, bi = 0; p < d.length; p += 4, bi++) d[p] = (d[p] & 0xFE) | bits[bi % bits.length];
  ctx.putImageData(img, 0, 0);
}

// Download the most recent WebR figure as a PNG: a visible x500 corner stamp + an invisible
// LSB watermark carrying `x500|scenario|epoch`. Client-only (canvas → data URL), GitHub-Pages safe.
// Stamp a WebR figure canvas with a visible x500 corner + an invisible LSB watermark (carrying
// `x500|scenario|epoch`); return a PNG data URL. Client-only, GitHub-Pages safe. Used when capturing
// each room's figure for the submission PDF (downloads happen only on the submission-prep screen now).
// `src` is a source drawable — a canvas (at solve/refine time) OR a decoded <img> (when re-stamping a
// stored raw figure); naturalWidth/Height covers the <img> case, width/height the canvas case.
function stampedFigureDataURL(src) {
  const who = window.__x500 || "anon";
  const c = document.createElement("canvas");
  c.width = src.naturalWidth || src.width; c.height = src.naturalHeight || src.height;
  const ctx = c.getContext("2d");
  ctx.drawImage(src, 0, 0);
  // visible corner stamp — just the x500
  const fs = Math.max(12, Math.round(c.width / 58));
  ctx.font = `${fs}px system-ui, sans-serif`;
  const bw = ctx.measureText(who).width + 18, bh = fs + 12;
  ctx.fillStyle = "rgba(6,17,26,.66)";
  ctx.fillRect(c.width - bw, c.height - bh, bw, bh);
  ctx.fillStyle = "rgba(255,216,140,.95)";
  ctx.textBaseline = "middle";
  ctx.fillText(who, c.width - bw + 9, c.height - bh / 2 + 1);
  // invisible machine-detectable watermark (drawn LAST so it covers the whole final image)
  embedWatermark(ctx, c.width, c.height, `${who}|${SCENARIO.scenario || ""}|${Date.now()}`);
  return c.toDataURL("image/png");
}
// Decode a raw figure dataURL into an <img>, then return it stamped with the current x500. Async
// (image decode is async). Figures are captured raw during play (x500 unknown then) and stamped here
// once the student enters their x500 on the submission screen. Falls back to the raw image on failure.
function stampDataURL(raw) {
  return new Promise(resolve => {
    if (!raw) { resolve(raw); return; }
    const img = new Image();
    img.onload = () => { try { resolve(stampedFigureDataURL(img)); } catch (e) { resolve(raw); } };
    img.onerror = () => resolve(raw);
    img.src = raw;
  });
}
// Stamp every captured figure's raw image with the confirmed x500 → `figure` (used by the on-screen
// refine blocks and the PDF). Always derives from `figureRaw`, so it never double-stamps.
async function stampAllFigures() {
  for (const [k, w] of submissionWork) {
    if (w && w.figureRaw) { w.figure = await stampDataURL(w.figureRaw); submissionWork.set(k, w); }
  }
}

function bootConsole() {
  if (rconsole) return;
  rconsole = new WebRConsole(
    { packages: SCENARIO.packages, datasets: SCENARIO.datasets, setup: SCENARIO.setup },
    { status: $("#webr-status"), output: $("#webr-output") }
  );
  const runBtn = $("#run-btn");
  rconsole.init().then(() => { runBtn.disabled = false; })
    .catch(e => { $("#webr-status").textContent = "R failed to start: " + (e.message || e); });
  // runFrom, not run: executes the student's highlighted selection if there is one, else the whole
  // editor. Matches the sandbox and the book cells (all three go through the shared console).
  runBtn.addEventListener("click", () => rconsole.runFrom($("#code-input")));
  // Plot size + shape, alongside Run. It goes in the console BLOCK, which is relocated into whichever
  // puzzle modal is open rather than rebuilt (see unmountConsole), so one strip serves every puzzle and
  // survives every open/close. The console owns the control itself — see shared/AGENTS.md.
  runBtn.parentNode.appendChild(rconsole.plotControls());
  // "reset session", same row and for the same reason: the console block is relocated into whichever
  // puzzle modal is open, so one control serves every puzzle. It is for the student who has just
  // overwritten a boot-loaded dataset (`d <- d %>% filter(...)`) and now has nothing for the next
  // puzzle — a page reload would cost them a 20-40s WebR boot MID-ROOM. Two-step confirm lives in the
  // console; this is placement only.
  runBtn.parentNode.appendChild(rconsole.resetControl());
  // Ctrl/⌘+Enter in the editor runs it, like the standalone WebR sandbox. #code-input is the single
  // persistent console textarea (moved into whichever puzzle modal is open), so this one listener
  // covers every puzzle modal that carries a console (MCQ, check, and pick).
  $("#code-input").addEventListener("keydown", e => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      if (!runBtn.disabled) runBtn.click();
    }
  });
}

// ---- load the scenario (single source of truth) and go ----
// scenario.json sits beside play.html; fetch() resolves it relative to the page.
// no-store so an authored text edit shows on a plain reload — the browser was serving a cached
// scenario.json (CSS/JS are ?v=-busted, but this fetch wasn't), which looked like stale text.
fetch("scenario.json", { cache: "no-store" })
  .then(r => { if (!r.ok) throw new Error("scenario.json " + r.status); return r.json(); })
  .then(init)
  .catch(err => {
    document.body.innerHTML = '<p style="color:#ff9b9b;font:15px system-ui;padding:24px">' +
      "pano-player: could not load scenario.json — " + (err.message || err) + "</p>";
  });
