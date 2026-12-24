const fs = require("fs");
const vm = require("vm");
const path = require("path");

const src = fs.readFileSync(path.join(__dirname, "app.js"), "utf8");
// CSS lives only in index.html — app.js (extracted from the inline <script>
// only) never contains it, so the one CSS-based assertion below reads this.
const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");

let fail = 0;
function ok(name, cond){
  if(cond){ console.log("PASS", name); } else { console.log("FAIL", name); fail++; }
}

function mkEl(id){
  let html = "";
  const el = {
    id, value:"", textContent:"", hidden:false,
    dataset:{}, style:{}, children:[],
    classList:{ add(){}, remove(){}, toggle(){}, contains(){return false;} },
    addEventListener(){}, appendChild(){}, querySelectorAll(){return [];},
    closest(){return null;}, focus(){ this.focusCalled = true; }, click(){},
    setAttribute(){}, removeAttribute(){}, getAttribute(){return null;},
    get innerHTML(){ return html; }, set innerHTML(v){ html = v; },
    offsetHeight: id === "tabbar" ? 58 : 0,
  };
  el.querySelector = () => mkEl("");
  return el;
}

const elStore = { main: mkEl("main") };
function getEl(id){
  if(!elStore[id]) elStore[id] = mkEl(id);
  return elStore[id];
}

const clickListeners = [];
const inputListeners = [];
const sandbox = {
  console,
  crypto: require("crypto").webcrypto,
  window: {},
  localStorage: {
    _d: {},
    getItem(k){ return this._d[k] ?? null; },
    setItem(k,v){ this._d[k]=String(v); },
    removeItem(k){ delete this._d[k]; },
  },
  document: {
    getElementById: getEl,
    querySelector(){ return mkEl(""); },
    querySelectorAll(){ return []; },
    addEventListener(evt, fn){
      if(evt==="click") clickListeners.push(fn);
      else if(evt==="input") inputListeners.push(fn);
    },
    createElement(){ return mkEl(""); },
    body: mkEl("body"),
    documentElement: mkEl("html"),
  },
  navigator: { userAgent: "node", onLine: true, serviceWorker: undefined },
  location: { hash: "", href: "" },
  setInterval(){ return 0; },
  clearInterval(){},
  // v3.238: closeQNote() now delays hiding the panel by setTimeout to let
  // its closing animation play — fire callbacks synchronously here so
  // dispatchClick("toggle-qnote") still closes the panel immediately in
  // this sandbox (same pattern used in v3208/v3209/v3210's test sandboxes).
  setTimeout(fn){ fn(); return 0; },
  clearTimeout(){},
  requestAnimationFrame(fn){ return 0; },
  matchMedia(){ return { matches:false, addEventListener(){}, addListener(){} }; },
  fetch: undefined,
  alert(){},
  confirm(){ return true; },
  addEventListener(){},
  removeEventListener(){},
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;

vm.createContext(sandbox);
try{
  vm.runInContext(src, sandbox, { filename: "app.js" });
}catch(e){
  console.log("SCRIPT THREW ON LOAD:", e.message);
  process.exit(1);
}
vm.runInContext(`globalThis.__t = { get db(){ return db; }, set db(v){ db=v; }, get state(){ return state; }, todayStr };`, sandbox);
const T = sandbox.__t;

function dispatchClick(dataAct, extra){
  const t = mkEl();
  t.dataset = Object.assign({ act: dataAct }, extra||{});
  t.closest = function(sel){ if(sel === "[data-act]") return t; return null; };
  const evt = { target: t, preventDefault(){}, stopPropagation(){} };
  clickListeners.forEach(fn=>fn(evt));
}
function dispatchInput(id, value){
  const t = getEl(id);
  t.value = value;
  inputListeners.forEach(fn=>fn({ target: t }));
}

T.db = { settings:{}, templates:[], tasks:[], occurrences:[], dayMeta:{}, notes:[], remarks:[], meta:{} };

const today = T.todayStr();
T.state.tab = "today";
T.state.date = today;

// app.js references `dispatch` only as the internal click-router name; the
// real entry point is the document "click" listener registered at load —
// confirm it exists before relying on dispatchClick().
ok("a click listener was registered at load (dispatch wiring present)", clickListeners.length > 0);

// --- fabNote visibility is schedule-tab only (checked via source, since this
//     sandbox doesn't run the real render() against live DOM refs cheaply) ---
ok("source gates fabNote to the today tab", src.includes('FABNOTE.hidden = state.tab!=="today"'));
ok("source closes the qnote panel when leaving the today tab", src.includes('if(state.tab!=="today" && !QNOTE.hidden) closeQNote();'));
const qnoteRule = html.match(/\.qnote-panel\{([^}]*)\}/);
ok("qnote-panel CSS rule exists", !!qnoteRule);
ok("no auto-focus call left on the qnote textarea", !src.includes("QNOTE_AREA.focus()"));
// v3.228: a hardcoded bottom offset left a visible gap above the tab bar on
// real devices — the panel now measures the tab bar's actual rendered height
// on each open and sets its own `bottom` to match exactly, no gap possible.
ok("source measures the tab bar's real height on open (no hardcoded gap)", src.includes('QNOTE.style.bottom = tb.offsetHeight + "px"'));
ok("qnote-panel has no padding gap around its edges", !!qnoteRule && /padding:0;/.test(qnoteRule[1]));
const qnoteTextareaRule = html.match(/\.qnote-panel textarea\{([^}]*)\}/);
ok("qnote textarea CSS rule exists", !!qnoteTextareaRule);
ok("qnote textarea has no border", !!qnoteTextareaRule && /border:\s*none/.test(qnoteTextareaRule[1]));
ok("qnote textarea is transparent (panel's own tinted background shows through)", !!qnoteTextareaRule && /background:\s*transparent/.test(qnoteTextareaRule[1]));
// v3.231: "don't let the background show through" — color-mix(...,transparent)
// was only ~14% opaque, so whatever was behind the panel showed through
// clearly. Mixing with var(--ground) instead keeps the same tint but makes
// it fully opaque.
// v3.240: "see if there's a more legible color" — swapped the warning-amber
// --partial tint for the brand --primary tint (same mix ratio).
// v3.241: picked "wash" from the candidates offered — use the pre-tuned
// --wash token directly (already used by chip.solid) instead of mixing
// --primary ourselves; it's opaque by definition, no --ground mix needed.
// v3.242: "make it --surface-2" — a neutral surface tone with no tint,
// instead of a wash tinted toward --primary.
ok("qnote-panel background is opaque (uses --surface-2, not transparent)", !!qnoteRule && qnoteRule[1].includes("background:var(--surface-2);") && !qnoteRule[1].includes(",transparent)"));
// v3.231: "lower the top edge by about 10%" — height trimmed from 50vh to 45vh
// (and min/max-height by the same ratio).
// v3.259: "increase the length that rises from the bottom by 10%" — raised
// back up from 45vh to 49.5vh (and min/max-height by the same ratio).
ok("qnote-panel height was increased by about 10% (45vh -> 49.5vh)", !!qnoteRule && /height:49\.5vh/.test(qnoteRule[1]));
// v3.260: "increase the vertical size further, make it 270px" — the relative
// height/max-height are unchanged; only the min-height floor (what actually
// governs on the user's real device) was raised from 257px to the exact
// requested value.
// v3.261: "expand further, 300px" — same approach, min-height raised again
// from 270px to 300px.
// v3.262: "change to 350px" — same approach, min-height raised again
// from 300px to 350px.
// v3.264: "increase the length that rises up by 100px" — same approach,
// min-height raised again from 350px to 450px.
// v3.271: "make the height the schedule-tab memo rises to 150px taller" —
// same approach, min-height raised again from 450px to 600px.
// v3.272: "change it to 500px" — adjusted back down from 600px to 500px.
ok("qnote-panel min-height set to the requested 500px", !!qnoteRule && qnoteRule[1].includes("min-height:500px"));
ok("qnote-panel height/max-height left at their v3.259 relative values", !!qnoteRule && qnoteRule[1].includes("height:49.5vh") && qnoteRule[1].includes("max-height:57.2vh"));
// v3.233: "leave a slight gap on both sides" — panel no longer spans edge
// to edge; it's inset by 8px on each side while staying centered.
ok("qnote-panel leaves a small side margin (no longer edge-to-edge)", !!qnoteRule && qnoteRule[1].includes("width:calc(100% - 16px)") && qnoteRule[1].includes("max-width:464px"));
// v3.233: "the tab bar scrolls along with it when typing" — mobile browsers
// can scroll the whole fixed layout to bring a focused input into view when
// the keyboard opens. Snap scroll back to 0 once the keyboard animation
// settles, so the tab bar doesn't visibly drift.
// v3.235: "tab bar comes along stuck to it when dragging the memo" — the
// v3.233 focusin->scrollTo(0,0) JS hack is gone (it didn't fix dragging and
// made things worse). Replaced with a CSS-only fix: html lacked
// overflow:hidden (only body had it), so iOS's rubber-band bounce on html
// could visually drag fixed elements (the tab bar) along with it when
// dragging inside the qnote textarea. Locking down html too, plus
// overscroll-behavior:none, stops the bounce at the root.
ok("no more focusin->scrollTo hack left over from v3.233 (removed, didn't fix dragging)", !src.includes('addEventListener("focusin"'));
const htmlRule = html.match(/html\{([^}]*)\}/);
ok("html{} CSS rule exists", !!htmlRule);
ok("html is locked down (overflow:hidden) same as body, not just body alone", !!htmlRule && /overflow:hidden/.test(htmlRule[1]));
ok("html disables overscroll bounce (overscroll-behavior:none)", !!htmlRule && /overscroll-behavior:none/.test(htmlRule[1]));
const qnoteTextareaRule2 = html.match(/\.qnote-panel textarea\{([^}]*)\}/);
ok("qnote textarea contains its own overscroll instead of chaining to the page", !!qnoteTextareaRule2 && /overscroll-behavior:contain/.test(qnoteTextareaRule2[1]));

// v3.238: "closing should move the same way as opening" — closing used to
// just snap to hidden instantly (same as every other sheet/popout in this
// app). This panel alone now plays qnoteRise's reverse (qnoteFall) before
// actually hiding.
const qnoteClosingRule = html.match(/\.qnote-panel\.closing\{([^}]*)\}/);
ok("qnote-panel.closing CSS rule exists", !!qnoteClosingRule);
ok("closing plays qnoteFall and holds its end position (animation-fill-mode forwards)", !!qnoteClosingRule && /animation:qnoteFall .24s[^;]*forwards/.test(qnoteClosingRule[1]));
ok("closeQNote() adds the closing class before hiding", src.includes('QNOTE.classList.add("closing")'));
ok("closeQNote() defers hiding by the same duration as the animation (240ms = .24s)", /setTimeout\(\(\)=>\{\s*QNOTE\.hidden = true;\s*QNOTE\.classList\.remove\("closing"\);\s*\}, 240\)/.test(src));
// v3.239: "use the tab bar's position as the boundary — enter/exit from
// there" — v3.238's transform-based slide moved the panel by its own full
// height, which (since the panel is far taller than the tab bar) meant it
// visually covered the tab bar for most of the animation before finally
// clearing it. Replaced with a clip-path reveal anchored to the panel's own
// bottom edge (which always sits exactly at the tab bar boundary, via the
// measured `bottom` offset) — the visible area grows/shrinks from that
// fixed bottom edge upward, so the panel never overlaps the tab bar and
// always appears to grow out of / collapse into that boundary line.
ok("qnoteRise reveals upward from a zero-height sliver flush with the panel's own bottom edge (the tab bar boundary)", html.includes("@keyframes qnoteRise{from{clip-path:inset(100% 0 0 0)}to{clip-path:inset(0 0 0 0)}}"));
ok("qnoteFall is qnoteRise in reverse (collapses back down to that same boundary)", html.includes("@keyframes qnoteFall{from{clip-path:inset(0 0 0 0)}to{clip-path:inset(100% 0 0 0)}}"));

// v3.231: fab-note's own look/placement — inverted to match .fab (filled
// primary, no border) and raised above the panel's z-index so the same
// button stays reachable to close the panel while it's open, mirroring how
// the main + button toggles its own menu.
const fabNoteRule = html.match(/\.fab-note\{([^}]*)\}/);
ok("fab-note CSS rule exists", !!fabNoteRule);
ok("fab-note is now filled like .fab (primary background, on-primary icon, no border)", !!fabNoteRule && fabNoteRule[1].includes("background:var(--primary);color:var(--on-primary)") && !fabNoteRule[1].includes("border:"));
const fabNoteZ = fabNoteRule && Number((fabNoteRule[1].match(/z-index:(\d+)/) || [])[1]);
const qnoteZ = qnoteRule && Number((qnoteRule[1].match(/z-index:(\d+)/) || [])[1]);
ok("fab-note sits above the qnote panel in stacking order (stays tappable while open)", Number.isFinite(fabNoteZ) && Number.isFinite(qnoteZ) && fabNoteZ > qnoteZ);
// v3.234: "fix the layer order: from the bottom, timeline, memo panel, FAB
// buttons (all of them)" — v3.231 only raised .fab-note above the panel;
// .fab/.fab-menu/.fab-top were still below it (30/30/29 vs the panel's 40).
// All FAB-family buttons must now sit above the panel, not just fab-note.
const fabRule = html.match(/\.fab\{([^}]*)\}/);
const fabMenuRule = html.match(/\.fab-menu\{([^}]*)\}/);
const fabTopRule = html.match(/\.fab-top\{([^}]*)\}/);
const z = r => r && Number((r[1].match(/z-index:(\d+)/) || [])[1]);
ok("every FAB-family button (.fab/.fab-menu/.fab-top/.fab-note) sits above the qnote panel", [fabRule,fabMenuRule,fabTopRule,fabNoteRule].every(r => Number.isFinite(z(r)) && z(r) > qnoteZ));
// v3.232: that z-index comparison only matters if both elements share the
// same stacking context. .app (position:fixed) creates its own stacking
// context, so a z-index set on a descendant (.fab-note) could never win
// against a LATER SIBLING of .app (the old location of #qnotePanel) no
// matter how high it was set — the comparison never crosses contexts.
// #qnotePanel must live inside #app, alongside #fabNote, for v41>v40 to work.
ok("#qnotePanel is nested inside #app (same stacking context as #fabNote, not a later sibling of it)", /id="fabMenu" hidden><\/div>\s*(?:<!--[\s\S]*?-->\s*)?<div class="qnote-panel" id="qnotePanel"[\s\S]*?<div id="toast" hidden><\/div>\s*<\/div>\s*<div class="sheet-wrap"/.test(html));

// v3.231: "don't put reload inside the manual's box" — it now gets its own
// separate .set-block right after the manual card, not nested inside it.
const manualBlockMatch = html.match(/<div class="set-block">\s*<h3>使い方（マニュアル）<\/h3>[\s\S]*?<\/div>`;/);
ok("manual card no longer contains the reload button", !!manualBlockMatch && !manualBlockMatch[0].includes('data-act="reload-app"'));
ok("reload button has its own separate set-block", /<div class="set-block">\s*<button type="button" class="btn primary"[^>]*data-act="reload-app">/.test(html));

// --- opening the panel loads the saved note, if any ---
// (mkEl() defaults `hidden` to false; the real markup starts with the
// `hidden` attribute set, so mirror that starting point here)
getEl("qnotePanel").hidden = true;
// v3.237: "make it date-independent, same as other memos" — moved from
// db.dayMeta[date].quickNote (one per viewed date) to the single
// settings().quickNote field, the same pattern devMemo already uses.
T.db.settings.quickNote = "前回のメモ";
dispatchClick("toggle-qnote");
ok("toggle-qnote unhides the qnote panel", getEl("qnotePanel").hidden === false);
ok("toggle-qnote loads the saved quickNote from settings (not per date)", getEl("qnoteArea").value === "前回のメモ");
ok("toggle-qnote sets bottom from the tab bar's measured offsetHeight (58 in this sandbox)", getEl("qnotePanel").style.bottom === "58px");
// v3.227: auto-focusing on open made mobile browsers pop the keyboard
// immediately, visibly shifting the whole screen — removed on request.
ok("toggle-qnote does NOT auto-focus the textarea (would pop the mobile keyboard)", !getEl("qnoteArea").focusCalled);

// --- typing updates db immediately (debounced save happens separately) ---
dispatchInput("qnoteArea", "買い物に行く");
ok("typing into qnoteArea updates settings().quickNote immediately", T.db.settings.quickNote === "買い物に行く");

// --- closing hides the panel again ---
// v3.236: the panel's own 閉じる button was removed on request (the fab
// toggle button already opens/closes it, so a second close button was
// redundant) — closing is now only reachable via the toggle button.
dispatchClick("toggle-qnote");
ok("tapping toggle-qnote while open closes the panel again", getEl("qnotePanel").hidden === true);

// --- re-opening with no saved note starts blank, not leftover text ---
getEl("qnoteArea").value = "stale";
delete T.db.settings.quickNote;
dispatchClick("toggle-qnote");
ok("opening again with no saved note starts with an empty textarea", getEl("qnoteArea").value === "");

// --- the note is the same regardless of which date is being viewed ---
dispatchInput("qnoteArea", "どの日でも同じ内容");
dispatchClick("toggle-qnote"); // close
T.state.date = "2026-01-05";
dispatchClick("toggle-qnote"); // reopen while viewing a different date
ok("reopening while viewing a different date still loads the same note", getEl("qnoteArea").value === "どの日でも同じ内容");
T.state.date = today;
dispatchClick("toggle-qnote"); // close again, leave the sandbox tidy

// --- navigating between days no longer force-closes the panel, since its
//     content doesn't depend on the viewed date anymore ---
ok("source no longer closes the qnote panel on day-step", !/state\.date = nx;[^;]*closeQNote/.test(src));
ok("source no longer closes the qnote panel on edit-day", !/state\.date = v;[^;]*closeQNote/.test(src));

console.log(fail ? `\n${fail} FAILED` : "\nALL PASS");
process.exit(fail ? 1 : 0);
