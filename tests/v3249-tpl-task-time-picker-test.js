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
    querySelector(sel){
      const m = sel.match(/^\[data-f="(\w+)"\]$/);
      if(m && this.__fields && this.__fields[m[1]]) return this.__fields[m[1]];
      return mkEl();
    },
    querySelectorAll(){ return []; },
    closest(){ return null; },
    appendChild(){}, focus(){}, blur(){}, remove(){}, checked:false,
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
  querySelectorAll(sel){
    if(sel === "#tplTasks .tpl-task-line") return elStore.__taskLines || [];
    return [];
  },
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
vm.runInContext(`globalThis.__t = { get db(){ return db; }, set db(v){ db=v; }, get state(){ return state; }, todayStr, renderTemplates, readTplEditor };`, sandbox);
const T = sandbox.__t;
const today = T.todayStr();

function dispatchClick(dataAct, extra){
  const t = mkEl();
  t.dataset = Object.assign({ act: dataAct }, extra||{});
  t.closest = function(sel){ if(sel === "[data-act]") return t; return null; };
  const handlers = documentListeners["click"] || [];
  const evt = { target: t, preventDefault(){}, stopPropagation(){} };
  handlers.forEach(fn=>fn(evt));
}

// v3.249: 「時間未指定のタスクが変な時間に実施するように見えてる」との指摘。
// 配置ずみタスク行の「開始」欄が、ネイティブ<input type="time">から自前の
// 時刻ピッカー（timeRow、id="trTime"+行番号）に変わったので、readTplEditor()
// がそのidから正しく読み戻せること・クリアボタンで確実に空欄にできることを
// 検証する。

T.db.tasks = [
  { id:"t1", name:"タスクA", kind:"repeat", rtype:"routine", freq:{type:"daily"}, estMin:20, category:"その他", note:"", done:false, createdAt:today },
];
T.db.templates = [{ id:"tpl1", name:"テスト", plans:[], tasks:[{ taskId:"t1", time:null, mins:null }] }];
T.db.occurrences = [];
T.db.dayMeta = {};
T.db.settings = {};
T.state.settingsTplId = "tpl1";
T.state.tplView = "edit";
T.state._tplDraft = null;

T.renderTemplates();
ok("配置ずみタスク行のHTMLにid=\"trTime0\"の自前ピッカー欄が出る（timeRow()が実際に使われている）",
  /id="trTime0"/.test(elStore.main._html));

// -------- readTplEditor(): ネイティブ入力ではなくid="trTime0"から読む --------
// draft.tasksと同じ並びの#tplTasks .tpl-task-lineを1つ用意し、「分」欄だけ
// 持つ最小のモックで、readTplEditor()がtrTime0の値を見ていることを確認する。
// （このフェイクDOMはHTML文字列を実際には解析しないので、ブラウザが
// id="trTime0"の要素を作るのと同じ状態を、ここで明示的に用意する。）
const line = mkEl();
line.dataset = { i:"0", taskid:"t1" };
line.__fields = { mins: mkEl() };
line.__fields.mins.value = "20";
elStore.__taskLines = [line];
elStore.tplForm = mkEl();   // readTplEditor()はtplFormが無いと何もしないガードがある
elStore.trTime0 = mkEl("trTime0");

elStore.trTime0.value = "07:30";
T.readTplEditor();
ok("開始欄に時刻が入っていればdraft.tasksのtimeに反映される", T.state._tplDraft.tasks[0].time === "07:30");

elStore.trTime0.value = "";
T.readTplEditor();
ok("開始欄が空欄ならdraft.tasksのtimeはnull（\"00:00\"を補わない）", T.state._tplDraft.tasks[0].time === null);

// -------- クリアボタン（clear-time-field）で確実に空欄にできる --------
elStore.trTime0.value = "08:00";
dispatchClick("clear-time-field", { id:"trTime0" });
ok("クリアボタンを押すとtrTime0.valueが空になる", elStore.trTime0.value === "");
T.readTplEditor();
ok("クリア後にreadTplEditor()を呼ぶとtimeはnullになる", T.state._tplDraft.tasks[0].time === null);

console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILURES`);
process.exit(fail ? 1 : 0);
