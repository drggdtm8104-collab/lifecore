const fs = require("fs");
const vm = require("vm");
const path = require("path");

const src = fs.readFileSync(path.join(__dirname, "app.js"), "utf8");

let fail = 0;
function ok(name, cond){
  if(cond){ console.log("PASS", name); } else { console.log("FAIL", name); fail++; }
}

function mkEl(){
  const listeners = {};
  const el = {
    _html: "", value: "",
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
const elStore = { main: mkEl(), sheet: mkEl() };

const fakeDocument = {
  addEventListener(ev, fn){ (documentListeners[ev] = documentListeners[ev]||[]).push(fn); },
  getElementById(id){ if(!elStore[id]) elStore[id] = mkEl(); return elStore[id]; },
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
vm.runInContext(`globalThis.__t = { mergeDb, splitToDocs, rebuildFromDocs, fingerprint };`, sandbox);
const T = sandbox.__t;

// v3.252: 「バグがないかチェックして」との指示で見つけた。db.weekdayTpl
// （v3.244〜、曜日ごとの自動配置の既定テンプレ）が、クラウド同期の
// 採用・バックアップの「マージして読み込む」が内部で使うmergeDb()、
// および splitToDocs()/rebuildFromDocs()（クラウドへの書き出し・
// 読み込み）のどれにも含まれておらず、同期やマージのたびに丸ごと
// 消えてしまっていた。

// -- mergeDb: 両方にキーがあれば相手（cloud）側優先、どちらかにしか
//    無いキーは両方残る（dayMetaと同じ考え方） --
{
  const local = { weekdayTpl: { 1:"local-mon", 6:"local-sat" } };
  const cloud = { weekdayTpl: { 1:"cloud-mon", 0:"cloud-sun" } };
  const merged = T.mergeDb(local, cloud);
  ok("両方にあるキー(月曜)はcloud側が優先される", merged.weekdayTpl[1] === "cloud-mon");
  ok("localだけにあるキー(土曜)は残る", merged.weekdayTpl[6] === "local-sat");
  ok("cloudだけにあるキー(日曜)も残る", merged.weekdayTpl[0] === "cloud-sun");
}

// -- splitToDocs / rebuildFromDocs: クラウドへの往復でweekdayTplが保持される --
{
  const d = {
    version:1, meta:{}, settings:{}, templates:[], tasks:[], notes:[], remarks:[],
    occurrences:[], dayMeta:{},
    weekdayTpl: { 1:"tpl-mon", 2:"tpl-tue" },
  };
  const { core, months } = T.splitToDocs(d);
  ok("splitToDocs: core側にweekdayTplが含まれる", JSON.stringify(core.weekdayTpl) === JSON.stringify(d.weekdayTpl));
  const rebuilt = T.rebuildFromDocs(core, Object.values(months));
  ok("rebuildFromDocs: 往復後もweekdayTplが復元される", JSON.stringify(rebuilt.weekdayTpl) === JSON.stringify(d.weekdayTpl));
}

// -- fingerprint: weekdayTplの違いが検出される（premergeの退避判定に使われる） --
{
  const a = { weekdayTpl: { 1:"tpl1" } };
  const b = { weekdayTpl: { 1:"tpl2" } };
  ok("fingerprint: weekdayTplが違えばハッシュも変わる", T.fingerprint(a) !== T.fingerprint(b));
}

console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILURES`);
process.exit(fail ? 1 : 0);
