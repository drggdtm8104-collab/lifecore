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
const elStore = { main: mkEl("main"), fab: mkEl(), fabMenu: mkEl() };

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
vm.runInContext(`globalThis.__t = { get db(){ return db; }, set db(v){ db=v; }, get state(){ return state; }, todayStr, addDays, parseDstr, applyTemplate, ensureAutoTemplate, clearTemplateForDay, renderTemplates };`, sandbox);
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

// v3.244: 「曜日ごとにテンプレを登録して、毎日自動でその曜日のテンプレが
// 配置される」機能。

T.db.tasks = [
  { id:"t1", name:"継続タスクA", kind:"repeat", rtype:"routine", freq:{type:"daily"}, estMin:20, category:"その他", note:"", done:false, createdAt:today },
];
T.db.templates = [
  { id:"tpl-home", name:"平日", plans:[{time:"09:00",label:"仕事",mins:480,category:"仕事"}], tasks:[{taskId:"t1",time:"07:00",mins:20}] },
  { id:"tpl-off", name:"休日", plans:[{time:"10:00",label:"ゆっくり",mins:null,category:""}], tasks:[] },
];
T.db.occurrences = [];
T.db.dayMeta = {};
T.db.settings = {};
T.db.weekdayTpl = {};

// -------- 1. 曜日の既定が無ければ何もしない --------
T.ensureAutoTemplate(today);
ok("曜日の既定が無い間は何も適用されない", !T.db.dayMeta[today] || !T.db.dayMeta[today].templateId);

// -------- 2. 曜日の既定を設定すると、その日を開いた時に自動適用される --------
const wdToday = T.parseDstr(today).getDay();
T.db.weekdayTpl[wdToday] = "tpl-home";
T.ensureAutoTemplate(today);
ok("曜日の既定テンプレが自動適用される", T.db.dayMeta[today] && T.db.dayMeta[today].templateId === "tpl-home");
ok("テンプレの予定もその日に入る", T.db.occurrences.some(o=>o.date===today && o.plan && o.title==="仕事"));
ok("テンプレのタスク配置もその日に入る", T.db.occurrences.some(o=>o.date===today && o.taskId==="t1"));

// -------- 3. 既に別のテンプレが手動で入っている日には上書きしない --------
T.db.dayMeta = {};
T.db.occurrences = [];
T.applyTemplate(tomorrow, "tpl-off");   // 手動で「休日」を選んだことにする
const wdTomorrow = T.parseDstr(tomorrow).getDay();
T.db.weekdayTpl[wdTomorrow] = "tpl-home";   // 曜日の既定は「平日」だが
T.ensureAutoTemplate(tomorrow);
ok("手動で選んだテンプレを曜日の既定で上書きしない", T.db.dayMeta[tomorrow].templateId === "tpl-off");

// -------- 4. 手動で「テンプレを外した」日には再適用しない --------
T.db.dayMeta = {};
T.db.occurrences = [];
T.applyTemplate(tomorrow, "tpl-home");
T.clearTemplateForDay(tomorrow);
ok("外した直後はtemplateIdが無い", !T.db.dayMeta[tomorrow].templateId);
T.ensureAutoTemplate(tomorrow);
ok("外した日には曜日の既定も再適用されない", !T.db.dayMeta[tomorrow].templateId);
ok("「外した」という印が残っている", T.db.dayMeta[tomorrow].noAutoTpl === true);

// -------- 5. 過去の日には適用しない --------
T.db.dayMeta = {};
T.db.occurrences = [];
const wdYesterday = T.parseDstr(yesterday).getDay();
T.db.weekdayTpl[wdYesterday] = "tpl-home";
T.ensureAutoTemplate(yesterday);
ok("過去の日には自動適用しない", !T.db.dayMeta[yesterday] || !T.db.dayMeta[yesterday].templateId);

// -------- 6. 設定画面のUI操作（wd-tpl-set）でdb.weekdayTplが更新される --------
T.db.weekdayTpl = {};
T.state.settingsTplId = "tpl-home";
dispatchClick("wd-tpl-set", { wd:"1", id:"tpl-off" });
ok("チップを押すとその曜日の既定がdb.weekdayTplに入る", T.db.weekdayTpl[1] === "tpl-off");
dispatchClick("wd-tpl-set", { wd:"1", id:"" });
ok("「なし」を押すとその曜日の既定が消える", T.db.weekdayTpl[1] === undefined);

T.renderTemplates();
ok("テンプレート画面に曜日ごとの自動配置の見出しが出る", elStore.main._html.includes("曜日ごとの自動配置"));
ok("曜日ラベル（日〜土）が出る", ["日","月","火","水","木","金","土"].every(w=>elStore.main._html.includes(w)));

// v3.245: 「月曜始まりにして」との指摘で、表示順だけ月〜日に変更
// （data-wd自体はJSのgetDay()基準＝日=0のまま、表示の並びだけ変える）。
{
  const html = elStore.main._html;
  const order = ["月","火","水","木","金","土","日"].map(w=>html.indexOf(`<span class="wd-tpl-label">${w}</span>`));
  ok("曜日の行は月曜始まりの順で並ぶ", order.every((pos,i)=> i===0 || order[i-1] < pos));
  ok("月曜の行のdata-wdはgetDay()基準の1のまま", html.includes(`<span class="wd-tpl-label">月</span>`) &&
    new RegExp(`月</span>[\\s\\S]*?data-wd="1"`).test(html));
  ok("日曜の行のdata-wdはgetDay()基準の0のまま", new RegExp(`日</span>[\\s\\S]*?data-wd="0"`).test(html));
}

// -------- 7. v3.246: 「曜日の数だけ全テンプレ名が並ぶのは冗長」との指摘で、
//            各行はボタン1つに圧縮し、タップで一覧シートを開く方式に変更 --------
{
  const html = elStore.main._html;
  ok("曜日1行あたりのテンプレ名チップの数は増えない（ボタン1つに圧縮）",
    !html.includes(`data-act="wd-tpl-set" data-wd="1"`));
  ok("各行はdata-act=\"wd-tpl-pick-open\"のボタン1つになっている",
    (html.match(/data-act="wd-tpl-pick-open"/g) || []).length === 7);
}

// v3.247: 「左端以外のスペースが余って無駄」との指摘で、値を右端に寄せる
// 見た目（.hn-edit、margin-left:auto、末尾に›）に変更。
{
  const html = elStore.main._html;
  ok("現在のテンプレ名が右寄せのリンク風ボタンで出る（.hn-edit）",
    /class="hn-edit" style="margin-left:auto" data-act="wd-tpl-pick-open"/.test(html));
  ok("値の末尾に›が付く（他の「編集 ›」と同じ見た目）", html.includes("›</button>"));
}

T.db.weekdayTpl = { 1: "tpl-off" };
dispatchClick("wd-tpl-pick-open", { wd:"1" });
{
  const sheetHtml = elStore.sheet._html;
  ok("一覧シートが開く（曜日名が見出しに出る）", sheetHtml.includes("月曜日の既定テンプレ"));
  ok("テンプレの一覧（なし＋登録ずみテンプレ）が並ぶ", sheetHtml.includes("平日") && sheetHtml.includes("休日") && sheetHtml.includes("なし"));
  ok("現在選ばれているものに印が付く", sheetHtml.includes("休日（現在）"));
}
dispatchClick("wd-tpl-set", { wd:"1", id:"tpl-home" });
ok("シート内の一覧をタップするとdb.weekdayTplが更新される", T.db.weekdayTpl[1] === "tpl-home");
ok("選ぶとシートが閉じる", elStore.sheet._html === "");

console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILURES`);
process.exit(fail ? 1 : 0);
