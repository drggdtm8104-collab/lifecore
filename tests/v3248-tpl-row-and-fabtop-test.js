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
    id, _html: "", value: "", hidden: false,
    classList: { add(){}, remove(){}, toggle(){}, contains(){return false;} },
    style: {}, dataset: {}, children: [],
    addEventListener(ev, fn){ (listeners[ev] = listeners[ev]||[]).push(fn); },
    querySelector(){ return mkEl(); },
    querySelectorAll(){ return []; },
    closest(){ return null; },
    appendChild(){}, focus(){}, remove(){}, checked:false,
    get innerHTML(){ return this._html; },
    set innerHTML(v){ this._html = v; },
    getAttribute(){ return null; }, setAttribute(){},
    __listeners: listeners,
  };
  return el;
}

const documentListeners = {};
const elStore = { main: mkEl("main"), fab: mkEl(), fabMenu: mkEl(), fabTop: mkEl(), fabNote: mkEl() };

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
vm.runInContext(`globalThis.__t = { get db(){ return db; }, set db(v){ db=v; }, get state(){ return state; }, todayStr, renderTemplates, render };`, sandbox);
const T = sandbox.__t;
const today = T.todayStr();

// v3.248: 「複製、削除、保存ボタンは1行に収まるように」「編集画面じゃなくても
// 複製できるように」「テンプレを開いても一番上への移動はできるように」の3点。

T.db.tasks = [];
T.db.templates = [
  { id:"tpl1", name:"平日", plans:[], tasks:[] },
  { id:"tpl2", name:"休日", plans:[], tasks:[] },
];
T.db.occurrences = [];
T.db.dayMeta = {};
T.db.settings = {};
T.state.settingsTplId = "tpl1";
T.state._tplDraft = null;

// -------- 1・3. タイムライン表示中（編集画面ではない）でも複製・削除が出る --------
T.state.tplView = "timeline";
T.renderTemplates();
{
  const html = elStore.main._html;
  ok("タイムライン表示でも複製ボタンが出る", /data-act="tpl-dup"/.test(html));
  ok("タイムライン表示でも削除ボタンが出る（テンプレが2つ以上）", /data-act="tpl-del"/.test(html));
  ok("タイムライン表示では保存ボタンは出ない（下書きが無いので無意味）", !/data-act="tpl-save"/.test(html));
  // 複製・削除・タイムライン/編集トグルは同じ1行（flexコンテナ）に収まっている(v3.265)
  const rowMatch = html.match(/<div style="display:flex;align-items:center[\s\S]{0,600}/);
  ok("複製・削除ボタンが1つのflex行の中にある", !!rowMatch && rowMatch[0].includes("tpl-dup") && rowMatch[0].includes("tpl-del"));
  ok("タイムライン/編集トグルも同じ行に合流している(v3.265)", !!rowMatch && rowMatch[0].includes("tpl-view"));
}

// -------- 1. 編集画面では複製・削除・保存が同じ1行に収まる --------
T.state.tplView = "edit";
T.renderTemplates();
{
  const html = elStore.main._html;
  const rowMatch = html.match(/<div style="display:flex;align-items:center[\s\S]{0,600}/);
  ok("編集画面では複製・削除・保存の3つが同じ行にある",
    !!rowMatch && rowMatch[0].includes("tpl-dup") && rowMatch[0].includes("tpl-del") && rowMatch[0].includes("tpl-save"));
  ok("保存ボタンはmargin-left:autoで右端に寄る", /data-act="tpl-save"/.test(html) && html.includes('style="margin-left:auto" data-act="tpl-save"'));
}

// テンプレが1つしかない時は削除ボタンは出ない（既存仕様を維持）
T.db.templates = [{ id:"tpl1", name:"平日", plans:[], tasks:[] }];
T.renderTemplates();
ok("テンプレが1つだけの時は削除ボタンが出ない（既存仕様）", !/data-act="tpl-del"/.test(elStore.main._html));

// -------- 2. テンプレート画面でも「ページの先頭へ」(FABTOP)が出る --------
T.db.templates = [{ id:"tpl1", name:"平日", plans:[], tasks:[] }];
T.state.tab = "templates";
T.render();
ok("テンプレート画面でFABTOPが表示される", elStore.fabTop.hidden === false);
ok("テンプレート画面では＋のFAB自体は出ない（テンプレ編集とは無関係なため）", elStore.fab.hidden === true);

T.state.tab = "today";
T.render();
ok("今日の画面でも引き続きFABTOPが表示される", elStore.fabTop.hidden === false);

console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILURES`);
process.exit(fail ? 1 : 0);
