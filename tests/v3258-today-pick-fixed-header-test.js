const fs = require("fs");
const vm = require("vm");
const path = require("path");

const src = fs.readFileSync(path.join(__dirname, "app.js"), "utf8");

let fail = 0;
function ok(name, cond){
  if(cond){ console.log("PASS", name); } else { console.log("FAIL", name); fail++; }
}

function mkEl(id){
  const listeners = {};
  const el = {
    id, _html: "", value: "",
    classList: { add(){}, remove(){}, toggle(){}, contains(){return false;} },
    style: {}, dataset: {}, children: [],
    addEventListener(ev, fn){ (listeners[ev] = listeners[ev]||[]).push(fn); },
    querySelector(){ return mkEl(); },
    querySelectorAll(){ return []; },
    closest(){ return null; },
    appendChild(){}, focus(){}, remove(){},
    get innerHTML(){ return this._html; },
    set innerHTML(v){ this._html = v; },
    getAttribute(){ return null; }, setAttribute(){},
    __listeners: listeners,
  };
  return el;
}

const documentListeners = {};
const elStore = { main: mkEl(), fab: mkEl(), fabMenu: mkEl() };

const fakeDocument = {
  addEventListener(ev, fn){ (documentListeners[ev] = documentListeners[ev]||[]).push(fn); },
  getElementById(id){ if(!elStore[id]) elStore[id] = mkEl(id); return elStore[id]; },
  querySelector(){ return mkEl(); },
  querySelectorAll(){ return []; },
  createElement(){ return mkEl(); },
  body: mkEl(), documentElement: mkEl(),
};

const sandbox = {
  document: fakeDocument, window: {}, console,
  localStorage: (function(){
    let store = {};
    return {
      getItem(k){ return store[k]===undefined?null:store[k]; },
      setItem(k,v){ store[k]=String(v); },
      removeItem(k){ delete store[k]; },
    };
  })(),
  navigator: { onLine: true, serviceWorker: undefined },
  fetch: async ()=>({ ok:false }),
  setTimeout, clearTimeout, setInterval, clearInterval,
  requestAnimationFrame: (fn)=>setTimeout(fn,0),
  history: { replaceState(){} },
  location: { hash:"", search:"", href:"http://localhost/" },
  alert: ()=>{}, confirm: ()=>true,
  Notification: undefined, visualViewport: undefined,
  performance: { now:()=>Date.now() },
  crypto: require("crypto").webcrypto || {
    randomUUID(){ return require("crypto").randomUUID(); },
    getRandomValues(arr){ return require("crypto").randomFillSync(arr); },
  },
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
sandbox.addEventListener = function(){};
sandbox.removeEventListener = function(){};
sandbox.matchMedia = function(){ return { matches:false, addEventListener(){}, removeEventListener(){}, addListener(){}, removeListener(){} }; };

vm.createContext(sandbox);
try{
  vm.runInContext(src, sandbox, { filename: "app.js" });
}catch(e){
  console.log("SCRIPT THREW ON LOAD:", e.message);
  process.exit(1);
}
vm.runInContext(`globalThis.__t = { get db(){ return db; }, set db(v){ db=v; }, get state(){ return state; }, sheetTodayPick, todayStr };`, sandbox);
const T = sandbox.__t;
const today = T.todayStr();
const sheetEl = elStore.sheet || (elStore.sheet = mkEl("sheet"));

T.db.tasks = [{ id:"t1", name:"候補タスク", kind:"single", freq:null, estMin:null, category:"その他", note:"", due:null, duePrec:"day", prio:"low", startDate:null, startPrec:"day", rtype:null, done:false, createdAt:today }];
T.db.occurrences = [];
T.state.date = today;
T.state.pickView = "single";

// ============================================================
// v3.258: 「ToDoリストに追加」を開いた先のシート(sheetTodayPick)限定の
// 指摘——「見出しの上に隙間があり、スクロールすると下の一覧が透けて
// 見える。スクロールで画面が少し揺れる」「下の方にも固定画面で
// キャンセルボタンを付けて」。v3.257では誤って＋メニュー側を直していた
// ため（別テストでv3.258時点に元へ戻したことを検証）、改めてこちらの
// シート自体をposition:sticky頼みの.sheet-sticky-block/-headから、
// 見出し・一覧・フッターの3段構成(.sheet-fixed系)に作り替えた。
// ============================================================

T.sheetTodayPick();
ok("sheetTodayPick()'s title still reads ToDoリストに追加", sheetEl.innerHTML.includes("<h2>ToDoリストに追加</h2>"));
ok("the header/filters are wrapped in the non-scrolling .sheet-fixed-head (not position:sticky anymore)", sheetEl.innerHTML.includes('class="sheet-fixed"') && sheetEl.innerHTML.includes('class="sheet-fixed-head"'));
ok("the old sticky wrapper classes are gone from this sheet", !sheetEl.innerHTML.includes("sheet-sticky-block") && !sheetEl.innerHTML.includes("sheet-sticky-head"));
ok("the candidate list sits in the one scrollable region (.sheet-fixed-body)", sheetEl.innerHTML.includes('class="sheet-fixed-body"') && sheetEl.innerHTML.includes("候補タスク"));
ok("a キャンセル button still sits in the title row at the top", /<div class="sheet-fixed-title-row">\s*<h2>ToDoリストに追加<\/h2>\s*<button class="btn tiny ghost" data-act="close-sheet">キャンセル<\/button>\s*<\/div>/.test(sheetEl.innerHTML));
ok("a second, fixed キャンセル button sits in a non-scrolling footer at the bottom", /<div class="sheet-fixed-foot">\s*<button class="btn ghost" data-act="close-sheet">キャンセル<\/button>\s*<\/div>/.test(sheetEl.innerHTML));
ok("the 完了型/継続型 view-toggle tabs are still inside the fixed head", sheetEl.innerHTML.includes('data-act="pick-view"'));

// -------- CSS: the scroll-trap structure itself --------
const cssSrc = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
ok(".sheet switches to a non-scrolling flex column when it holds a .sheet-fixed child (:has)", /\.sheet:has\(> \.sheet-fixed\)\{[^}]*display:flex[^}]*flex-direction:column[^}]*overflow:hidden/.test(cssSrc));
ok(".sheet-fixed itself is the flex column (head/body/foot) that fills the available height", /\.sheet-fixed\{[^}]*display:flex[^}]*flex-direction:column[^}]*flex:1[^}]*min-height:0/.test(cssSrc));
ok(".sheet-fixed-head does not scroll (flex:none)", /\.sheet-fixed-head\{\s*flex:none;\s*\}/.test(cssSrc));
ok(".sheet-fixed-body is the ONLY scrollable region (flex:1, min-height:0, overflow-y:auto)", /\.sheet-fixed-body\{[^}]*flex:1[^}]*min-height:0[^}]*overflow-y:auto/.test(cssSrc));
ok(".sheet-fixed-foot does not scroll either (flex:none)", /\.sheet-fixed-foot\{\s*flex:none;/.test(cssSrc));
ok("no position:sticky is used anywhere in the new .sheet-fixed rules (structurally can't glitch like sticky did)", (() => {
  const block = cssSrc.match(/\.sheet:has\(> \.sheet-fixed\)[\s\S]*?\.sheet-fixed-foot \.btn\{[^}]*\}/);
  return !!block && !/position:sticky/.test(block[0]);
})());

// -------- scope guard: other sheets built on the old sticky pattern are untouched --------
ok("「タスクを配置」(sheetAssignTask-equivalent candidate sheet) still uses the old .sheet-sticky-block — out of scope for this fix", /<h2>タスクを配置<\/h2>/.test(cssSrc) && /class="sheet-sticky-block">\s*<div class="sheet-sticky-head">\s*<h2>タスクを配置<\/h2>/.test(cssSrc));

console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILURES`);
process.exit(fail ? 1 : 0);
