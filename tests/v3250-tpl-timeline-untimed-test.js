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
    appendChild(){}, focus(){}, remove(){}, checked:false,
    get innerHTML(){ return this._html; },
    set innerHTML(v){ this._html = v; },
    getAttribute(){ return null; }, setAttribute(){},
    __listeners: listeners,
  };
  return el;
}

const documentListeners = {};
const elStore = { main: mkEl("main"), sheet: mkEl("sheet") };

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
vm.runInContext(`globalThis.__t = { get db(){ return db; }, set db(v){ db=v; }, get state(){ return state; }, todayStr, renderTemplates, sheetPickTemplate, sheetPickWeekdayTemplate };`, sandbox);
const T = sandbox.__t;
const today = T.todayStr();

// v3.250: 「テンプレートのタイムライン表示の時間指定がないタスク。時間の
// 概念がないのにタイムライン上に時間とタスク名出そうとしてバグってる
// んじゃないの？」との指摘。timeKey(null)はソート専用の番兵値(1e9)を
// 返す仕様で、それをそのままkeyToLabel()に渡すと"16666666:40"のような
// 文字列になっていた。

T.db.tasks = [
  { id:"t1", name:"時間未定タスク", kind:"repeat", rtype:"routine", freq:{type:"daily"}, estMin:15, category:"その他", note:"", done:false, createdAt:today },
];
T.db.templates = [{ id:"tpl1", name:"テスト", plans:[
  { time:"09:00", label:"仕事", mins:60, category:"仕事" },
], tasks:[
  { taskId:"t1", time:null, mins:15 },   // tpl-task-confirmはstart空欄でもestMinをminsに補う
] }];
T.db.occurrences = [];
T.db.dayMeta = {};
T.db.settings = {};
T.state.settingsTplId = "tpl1";
T.state.tplView = "timeline";
T.state._tplDraft = null;

T.renderTemplates();
{
  const html = elStore.main._html;
  ok("ガタついた巨大な数字(16666666:40)は出ない", !html.includes("16666666"));
  ok("時間未定タスクの行には「時間未定」と表示される", /<div class="tl-time">時間未定<\/div>[\s\S]*?時間未定タスク/.test(html));
  ok("見積もり時間(15分)はあれば出す", html.includes("15分"));
  ok("時間指定のある予定（09:00）は変わらず時刻で表示される", html.includes('<div class="tl-time">09:00</div>'));
  ok("時間未定の行は時間指定の行より後ろに並ぶ（番兵値によるソートは維持）",
    html.indexOf("09:00") < html.indexOf("時間未定タスク"));
}

// -------- 今日のテンプレート選択シート（sheetPickTemplate）のプレビューにも
//          同種の不具合（"null "の表示）があったので確認 --------
T.state.date = today;
T.db.dayMeta[today] = {};
T.sheetPickTemplate();
{
  const html = elStore.sheet._html;
  ok("テンプレ選択シートのプレビューに\"null\"という文字列が出ない", !html.includes("null "));
  ok("時間未定の項目は「時間未定」と表示される", html.includes("時間未定 時間未定タスク"));
}

// -------- 曜日ごとの既定テンプレ選択シート（sheetPickWeekdayTemplate）も同様 --------
T.sheetPickWeekdayTemplate(1);
{
  const html = elStore.sheet._html;
  ok("曜日の既定テンプレ選択シートのプレビューにも\"null\"は出ない", !html.includes("null "));
  ok("こちらも「時間未定」と表示される", html.includes("時間未定 時間未定タスク"));
}

console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILURES`);
process.exit(fail ? 1 : 0);
