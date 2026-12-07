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
  setTimeout(){ return 0; },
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
// v3.229: v3.228 only recolored the textarea itself, but the panel's own
// background (--ground) still showed around it as padding — that leftover
// margin of a different color was the "frame" that kept not going away.
// Fixed at the right layer this time: the whole panel is the tint, edge to
// edge, with the textarea made transparent and padding-free around it.
ok("qnote-panel background itself is the 予定 band tint (not just the textarea)", !!qnoteRule && qnoteRule[1].includes("color-mix(in srgb,var(--partial) 14%,transparent)"));
ok("qnote-panel has no padding gap around its edges", !!qnoteRule && /padding:0;/.test(qnoteRule[1]));
const qnoteTextareaRule = html.match(/\.qnote-panel textarea\{([^}]*)\}/);
ok("qnote textarea CSS rule exists", !!qnoteTextareaRule);
ok("qnote textarea has no border", !!qnoteTextareaRule && /border:\s*none/.test(qnoteTextareaRule[1]));
ok("qnote textarea is transparent (panel's own tinted background shows through)", !!qnoteTextareaRule && /background:\s*transparent/.test(qnoteTextareaRule[1]));

// --- opening the panel loads today's saved note, if any ---
// (mkEl() defaults `hidden` to false; the real markup starts with the
// `hidden` attribute set, so mirror that starting point here)
getEl("qnotePanel").hidden = true;
T.db.dayMeta[today] = { quickNote: "前回のメモ" };
dispatchClick("toggle-qnote");
ok("toggle-qnote unhides the qnote panel", getEl("qnotePanel").hidden === false);
ok("toggle-qnote loads the saved quickNote for the viewed date", getEl("qnoteArea").value === "前回のメモ");
ok("toggle-qnote sets bottom from the tab bar's measured offsetHeight (58 in this sandbox)", getEl("qnotePanel").style.bottom === "58px");
// v3.227: auto-focusing on open made mobile browsers pop the keyboard
// immediately, visibly shifting the whole screen — removed on request.
ok("toggle-qnote does NOT auto-focus the textarea (would pop the mobile keyboard)", !getEl("qnoteArea").focusCalled);

// --- typing updates db immediately (debounced save happens separately) ---
dispatchInput("qnoteArea", "買い物に行く");
ok("typing into qnoteArea updates db.dayMeta[date].quickNote immediately", T.db.dayMeta[today].quickNote === "買い物に行く");

// --- closing hides the panel again ---
dispatchClick("close-qnote");
ok("close-qnote hides the panel", getEl("qnotePanel").hidden === true);

// --- re-opening a day with no saved note starts blank, not leftover text ---
getEl("qnoteArea").value = "stale";
delete T.db.dayMeta[today];
dispatchClick("toggle-qnote");
ok("opening again with no saved note for the date starts with an empty textarea", getEl("qnoteArea").value === "");

// --- tapping the toggle button again (instead of 閉じる) also closes it ---
dispatchClick("toggle-qnote");
ok("tapping toggle-qnote while open closes it", getEl("qnotePanel").hidden === true);

// --- a quick note is per viewed date, not a single global field ---
dispatchClick("toggle-qnote");
dispatchInput("qnoteArea", "今日ぶん");
dispatchClick("close-qnote");
ok("note for today was saved under today's date key", T.db.dayMeta[today].quickNote === "今日ぶん");
const otherDay = "2026-01-05";
ok("no note bled into an unrelated date", !T.db.dayMeta[otherDay]);

console.log(fail ? `\n${fail} FAILED` : "\nALL PASS");
process.exit(fail ? 1 : 0);
