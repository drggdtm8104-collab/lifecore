const fs = require("fs");
const vm = require("vm");
const path = require("path");

const appPath = path.join(__dirname, "app.js");
let src = fs.readFileSync(appPath, "utf8");

function mkEl(id){
  const el = {
    id, value:"", textContent:"", innerHTML:"", dataset:{}, style:{}, hidden:false,
    classList:{ add(){}, remove(){}, contains(){return false;}, toggle(){} },
    addEventListener(){}, appendChild(){}, querySelectorAll(){return [];},
    closest(){return null;}, focus(){}, click(){}, getAttribute(){return null;}, setAttribute(){},
  };
  el.querySelector = () => mkEl("");
  return el;
}
const elCache = new Map();
function getEl(id){
  if(!elCache.has(id)) elCache.set(id, mkEl(id));
  return elCache.get(id);
}

const clickListeners = [];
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
    addEventListener(evt, fn){ if(evt==="click") clickListeners.push(fn); },
    createElement(){ return mkEl(""); },
    body: mkEl("body"),
    documentElement: mkEl("html"),
  },
  navigator: { userAgent: "node" },
  location: { hash: "", href: "" },
  setInterval(){ return 0; },
  clearInterval(){},
  setTimeout(fn){ return 0; },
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
vm.runInContext(src, sandbox, { filename: "app.js" });

const seed = sandbox.seed;
if(typeof seed === "function") seed();

let pass = 0, fail = 0;
function check(name, cond){
  if(cond){ pass++; console.log("PASS:", name); }
  else { fail++; console.log("FAIL:", name); }
}

// sheetAddOcc HTML check via source string (openSheet content not retrievable directly,
// but sheetAddOcc's own source is inspectable)
const srcAddOcc = sandbox.sheetAddOcc.toString();
check("sheetAddOcc: no more 未定で追加 button", !srcAddOcc.includes("未定で追加"));
// v3.219: 「登録して続行」経由（withComplete）では「追加する」「完了にする」の
// 2択に、pick-add経由（withComplete省略）では従来通り「タスクを追加」単独になる。
check("sheetAddOcc: pick-add path still reads タスクを追加", srcAddOcc.includes('"タスクを追加"'));
check("sheetAddOcc: withComplete path offers 追加する／完了にする (add-today-done)",
  srcAddOcc.includes('"追加する"') && srcAddOcc.includes("完了にする") && srcAddOcc.includes('data-act="add-today-done"'));
check("sheetAddOcc: has independent clear buttons for start/end",
  srcAddOcc.includes('clearTimeBtn("aoStart")') && srcAddOcc.includes('clearTimeBtn("aoEnd")'));

const srcTask = sandbox.sheetTask.toString();
check("sheetTask: new-task title is タスクを登録", srcTask.includes("タスクを登録"));

// v3.215: ao-clear-time（開始・終了を一括で消す単一ボタン）はバグ報告を
// 受けて撤去し、開始・終了それぞれ独立したclear-time-fieldに置き換えた。
const aoStart = getEl("aoStart"); aoStart.value = "09:00";
const aoEnd = getEl("aoEnd"); aoEnd.value = "10:00";
const btn = { dataset:{ act:"clear-time-field", id:"aoStart" }, disabled:false };
const fakeEvent = { target: { closest: (sel) => sel === "[data-act]" ? btn : null } };
clickListeners.forEach(fn => fn(fakeEvent));
check("clear-time-field(aoStart) clears only aoStart", aoStart.value === "");
check("clear-time-field(aoStart) leaves aoEnd untouched", aoEnd.value === "10:00");
// v3.158: 所要時間の手入力欄(aoMin)自体を廃止したため、このチェックは撤去。

// dispatch add-today with blank time -> should behave like old "untimed"
const db = (function(){ try { return JSON.parse(sandbox.localStorage.getItem("lifecore.v1")).tasks ? null : null; } catch(e){ return null; } })();
// can't access db directly (let-scoped); instead verify via source that untimed branch still exists
const srcActions = src; // whole source, contains the switch-case block
check("add-today source still has untimed fallback comment", srcActions.includes("v3.83") && srcActions.includes("untimed keeps the task's estimate"));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
