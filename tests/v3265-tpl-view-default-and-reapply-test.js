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
const elStore = { main: mkEl("main"), fab: mkEl(), fabMenu: mkEl(), sheet: mkEl("sheet") };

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
vm.runInContext(`globalThis.__t = { get db(){ return db; }, set db(v){ db=v; }, get state(){ return state; }, todayStr, addDays, applyTemplate, reapplyTemplateToUsedDays };`, sandbox);
const T = sandbox.__t;
const today = T.todayStr();
const tomorrow = T.addDays(today, 1);
const yesterday = T.addDays(today, -1);

function dispatchClick(dataAct, extra){
  const t = mkEl();
  t.dataset = Object.assign({ act: dataAct }, extra||{});
  t.closest = function(sel){ if(sel === "[data-act]") return t; return null; };
  const handlers = documentListeners["click"] || [];
  const evt = { target: t, preventDefault(){}, stopPropagation(){} };
  handlers.forEach(fn=>fn(evt));
}

// ============================================================
// v3.265-1: 「テンプレートを開いた時はタイムライン側がデフォルトに
// なるように」。当初はタブバーのcase "tab"にリセットを入れたが、実際には
// テンプレ画面はrenderTabbar()の下タブ(today/tasks/history/notes)に
// 含まれておらず、"go-tpl-edit"（スケジュール画面の「テンプレを編集」
// アイコン）からしか入れない——つまりcase "tab"にv==="templates"が来る
// ことは無く、その修正は一度も実行されていなかった。本当の入口である
// go-tpl-editの方をtplView="timeline"に直すのが正しい修正。
// ============================================================
T.state.tplView = "edit";   // 直前に編集画面を開いていた状態を再現
T.db.dayMeta = T.db.dayMeta || {};
dispatchClick("go-tpl-edit");
ok("go-tpl-editで開くとタイムラインがデフォルトになる", T.state.tab==="templates" && T.state.tplView==="timeline");

// 編集画面に切り替えた後でも、改めてgo-tpl-editで開き直せば毎回タイムラインに戻る
T.state.tplView = "edit";
dispatchClick("go-tpl-edit");
ok("編集画面にしていても開き直すと毎回タイムラインになる", T.state.tplView==="timeline");

// テンプレ画面内の「編集」トグル（tpl-view）自体は従来どおり編集へ切り替えられる
dispatchClick("tpl-view", { v:"edit" });
ok("画面内の「編集」トグルは引き続き編集ビューへ切り替えられる", T.state.tplView==="edit");

// ============================================================
// v3.265-2: 「テンプレートに登録されている内容と自動でセットされる内容に
// 差異がある。予定の時間が1時間ずれていた。前の状態になっている気がする」
// ——ensureAutoTemplate()は一度templateIdが付いた日には二度と触らないため、
// today以外の日は一度テンプレが適用されると、その後テンプレ側を編集しても
// 反映されず最初に開いた時点の内容のまま凍結されていた。
// reapplyTemplateToUsedDays()がこのテンプレを使っている「今日以降」の
// 全ての日に同じ内容を配り直すことを確認する。
// ============================================================
T.db.tasks = [
  { id:"t1", name:"継続タスクA", kind:"repeat", rtype:"routine", freq:{type:"daily"}, estMin:20, category:"その他", note:"", done:false, createdAt:today },
];
T.db.templates = [
  { id:"tpl1", name:"平日", plans:[{time:"09:00",label:"仕事",mins:480,category:"仕事"}], tasks:[{taskId:"t1",time:"07:00",mins:20}] },
  { id:"tpl2", name:"休日", plans:[], tasks:[] },
];
T.db.occurrences = [];
T.db.dayMeta = {};
T.db.settings = {};
T.db.weekdayTpl = {};

// today・tomorrow は既にtpl1が適用ずみ（＝それぞれを一度開いたことがある状態を再現）
T.applyTemplate(today, "tpl1");
T.applyTemplate(tomorrow, "tpl1");
// yesterdayもtpl1が適用ずみだが過去の日
T.db.dayMeta[yesterday] = { templateId: "tpl1" };
T.db.occurrences.push({ id:"y1", taskId:"t1", date:yesterday, plannedStart:"07:00", plannedMin:20, actualMin:null, status:"planned", doneAt:null, adhoc:false, title:null, note:"", fromTpl:true });
// 別の日は別のテンプレ(tpl2)を使っている
const dayAfterTomorrow = T.addDays(today, 2);
T.db.dayMeta[dayAfterTomorrow] = { templateId: "tpl2" };

ok("前提: 1時間ずれる前のtoday/tomorrowはtpl1どおり07:00",
  T.db.occurrences.some(o=>o.date===today && o.taskId==="t1" && o.plannedStart==="07:00") &&
  T.db.occurrences.some(o=>o.date===tomorrow && o.taskId==="t1" && o.plannedStart==="07:00"));

// テンプレを編集（タスクの時刻を07:00→08:00に変更したことを再現）
T.db.templates.find(t=>t.id==="tpl1").tasks[0].time = "08:00";

const tpl1 = T.db.templates.find(t=>t.id==="tpl1");
const count = T.reapplyTemplateToUsedDays(tpl1);

ok("tpl1を使っている今日以降の日（today・tomorrow）の2日分が再適用される", count === 2);
ok("todayの実施時刻が編集後の08:00に更新される", T.db.occurrences.some(o=>o.date===today && o.taskId==="t1" && o.plannedStart==="08:00"));
ok("tomorrowの実施時刻も編集後の08:00に更新される", T.db.occurrences.some(o=>o.date===tomorrow && o.taskId==="t1" && o.plannedStart==="08:00"));
ok("過去の日(yesterday)は触らない（古い07:00のまま）", T.db.occurrences.some(o=>o.date===yesterday && o.taskId==="t1" && o.plannedStart==="07:00"));
ok("別テンプレ(tpl2)を使っている日は触らない", T.db.dayMeta[dayAfterTomorrow].templateId === "tpl2");

// テンプレが存在しない／未指定の場合は何もしない
ok("テンプレが無ければ0を返して何もしない", T.reapplyTemplateToUsedDays(null) === 0);

// 既に1件も使われていないテンプレなら対象0件
T.db.templates.push({ id:"tpl3", name:"未使用", plans:[], tasks:[] });
const unused = T.db.templates.find(t=>t.id==="tpl3");
ok("どの日にも使われていないテンプレなら0件", T.reapplyTemplateToUsedDays(unused) === 0);

// case "tpl-save" が今回の修正版（reapplyTemplateToUsedDays）を実際に
// 呼んでいることのコードレベルの確認（DOM経由のreadTplEditor()は
// テスト環境のモックDOMでは下書きを正しく再現できないため、ここでは
// 呼び出し箇所そのものを確認する）
ok("case \"tpl-save\"がreapplyTemplateToUsedDays(tpl)を呼んでいる",
  /case "tpl-save": \{[\s\S]{0,700}reapplyTemplateToUsedDays\(tpl\)/.test(src));

console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILURES`);
process.exit(fail ? 1 : 0);
