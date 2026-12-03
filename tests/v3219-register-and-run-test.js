const fs = require("fs");
const vm = require("vm");
const path = require("path");

const src = fs.readFileSync(path.join(__dirname, "app.js"), "utf8");
const htmlSrc = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");

let fail = 0;
function ok(name, cond){
  if(cond){ console.log("PASS", name); } else { console.log("FAIL", name); fail++; }
}

function mkEl(id){
  const el = {
    id, _html: "", value: "",
    classList: { add(){}, remove(){}, toggle(){}, contains(){return false;} },
    style: {}, dataset: {}, children: [],
    addEventListener(){}, querySelector(){ return mkEl(); }, querySelectorAll(){ return []; },
    closest(){ return null; }, appendChild(){}, remove(){}, focus(){},
    get innerHTML(){ return this._html; }, set innerHTML(v){ this._html = v; },
    getAttribute(){ return null; }, setAttribute(){},
  };
  return el;
}

const documentListeners = {};
const elStore = { main: mkEl("main"), fab: mkEl(), fabMenu: mkEl() };
const fakeDocument = {
  addEventListener(ev, fn){ (documentListeners[ev] = documentListeners[ev]||[]).push(fn); },
  getElementById(id){ if(!elStore[id]) elStore[id] = mkEl(id); return elStore[id]; },
  querySelector(){ return mkEl(); }, querySelectorAll(){ return []; },
  createElement(){ return mkEl(); }, body: mkEl(), documentElement: mkEl(),
};

let fetchCalls = [];
const sandbox = {
  document: fakeDocument, window: {}, console,
  localStorage: (function(){
    let store = {};
    return { getItem(k){ return store[k]===undefined?null:store[k]; }, setItem(k,v){ store[k]=String(v); }, removeItem(k){ delete store[k]; } };
  })(),
  navigator: { onLine: true, serviceWorker: undefined },
  fetch: async (url, opts) => { fetchCalls.push({ url, opts }); return { ok:false }; },
  setTimeout, clearTimeout, setInterval, clearInterval,
  requestAnimationFrame: (fn)=>setTimeout(fn,0),
  history: { replaceState(){} },
  location: { hash:"", search:"", href:"http://localhost/" },
  alert: ()=>{}, confirm: ()=>true,
  Notification: undefined, visualViewport: undefined,
  performance: { now:()=>Date.now() },
  crypto: require("crypto").webcrypto || { randomUUID(){ return require("crypto").randomUUID(); }, getRandomValues(arr){ return require("crypto").randomFillSync(arr); } },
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
vm.runInContext(`globalThis.__t = { get db(){ return db; }, set db(v){ db=v; }, get state(){ return state; }, sheetTask, sheetAddOcc, todayStr };`, sandbox);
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

// v3.219: 「タスクの登録と追加／追加を飛ばして直接実行、の2つはあるが、
// 登録と実行を直接終えるルートがない」との指示。登録シートの「保存して
// 追加」を「登録して続行」に改称し、その先（sheetAddOcc）に進んだ画面に
// 「追加する」「完了にする」の2ボタンを並べて、新規タスクをその場で
// 完了として記録できるようにした。「保存」→「登録」（編集時は「更新」）
// への改称、タブバーのピル型アクティブ表示も同じバージョンでまとめて対応。

T.db.tasks = [];
T.db.occurrences = [];
T.state.date = today;

// --- 1. 新規タスク登録シート: ボタン文言が「登録」「登録して続行」 ---
T.sheetTask(null);
{
  const html = sandbox.document.getElementById("sheet").innerHTML;
  ok("新規登録シートの見出しは「タスクを登録」", html.includes("タスクを登録"));
  ok("主ボタンは「登録」(save-task)", /data-act="save-task"[^>]*>登録</.test(html));
  ok("副ボタンは「登録して続行」(save-task-add-today)", /data-act="save-task-add-today"[^>]*>登録して続行</.test(html));
}

// --- 1b. 既存タスク編集シート: 主ボタンは「更新」、副ボタンは変わらず「登録して続行」 ---
T.db.tasks.push({ id:"tEdit", name:"既存タスク", kind:"single", freq:null, estMin:null, category:"その他", note:"", due:null, duePrec:"day", prio:"low", startDate:null, startPrec:"day", rtype:null, done:false, weight:5, createdAt:today });
T.sheetTask("tEdit");
{
  const html = sandbox.document.getElementById("sheet").innerHTML;
  ok("編集シートの見出しは「タスクを編集」", html.includes("タスクを編集"));
  ok("主ボタンは「更新」(save-task)", /data-act="save-task" data-id="tEdit">更新</.test(html));
  ok("副ボタンは編集時も「登録して続行」", /data-act="save-task-add-today" data-id="tEdit">登録して続行</.test(html));
}

// --- 2. 「ToDoリストに追加」候補一覧からのsheetAddOcc（withComplete省略）は
//        従来通り：メモ欄なし、ボタンは「タスクを追加」の1つだけ ---
T.sheetAddOcc("tEdit");
{
  const html = sandbox.document.getElementById("sheet").innerHTML;
  ok("withComplete省略時はメモ欄(aoNote)が無い", !html.includes('id="aoNote"'));
  ok("withComplete省略時は「完了にする」ボタンが無い", !html.includes("完了にする"));
  ok("withComplete省略時のボタンは「タスクを追加」", html.includes(">タスクを追加<"));
}

// --- 3. 登録して続行（withComplete=true）: メモ欄＋「追加する」「完了にする」の2ボタン ---
T.sheetAddOcc("tEdit", true);
{
  const html = sandbox.document.getElementById("sheet").innerHTML;
  ok("withComplete時はメモ欄(aoNote)がある", html.includes('id="aoNote"'));
  ok("withComplete時は「追加する」ボタンがある", /data-act="add-today" data-id="tEdit">追加する</.test(html));
  ok("withComplete時は「完了にする」ボタンがある", /data-act="add-today-done" data-id="tEdit">完了にする</.test(html));
}

// --- 4. 「完了にする」(add-today-done): その場で完了ずみのoccurrenceが1件作られる ---
sandbox.document.getElementById("aoStart").value = "09:00";
sandbox.document.getElementById("aoEnd").value = "09:20";
sandbox.document.getElementById("aoNote").value = "予定外にやった分";
dispatchClick("add-today-done", { id: "tEdit" });
{
  const occs = T.db.occurrences.filter(o=>o.taskId==="tEdit");
  ok("occurrenceが1件作られる", occs.length === 1);
  const o = occs[0];
  ok("日付は今日", o.date === today);
  ok("statusは done", o.status === "done");
  ok("adhoc は true（予定外の実行として記録される）", o.adhoc === true);
  ok("plannedStart は入力した開始時刻", o.plannedStart === "09:00");
  ok("actualMin は開始〜終了から計算される(20分)", o.actualMin === 20);
  ok("メモが保存される", o.note === "予定外にやった分");
  ok("doneAt が設定される", !!o.doneAt);
  const tEdit = T.db.tasks.find(x=>x.id==="tEdit");
  ok("完了型タスクなので t.done が true になる", tEdit.done === true);
  const call = fetchCalls.find(c => c.url.endsWith("/task-event"));
  ok("MyQuestへのtask.completedイベントも送られる", !!call && JSON.parse(call.opts.body).type === "task.completed");
}

// --- 5. 「追加する」(add-today): 入力したメモがそのままoccurrenceのnoteになる
//        （旧: carryNoteのみだったが、aoNote欄がある画面では入力を優先する） ---
fetchCalls = [];
T.db.tasks.push({ id:"tNew", name:"新規タスク2", kind:"repeat", freq:{type:"daily"}, estMin:5, category:"健康", note:"", due:null, duePrec:"day", prio:"low", startDate:null, startPrec:"day", rtype:"routine", done:false, weight:10, createdAt:today });
T.sheetAddOcc("tNew", true);
sandbox.document.getElementById("aoStart").value = "";
sandbox.document.getElementById("aoEnd").value = "";
sandbox.document.getElementById("aoNote").value = "これからやる分のメモ";
dispatchClick("add-today", { id: "tNew" });
{
  const occs = T.db.occurrences.filter(o=>o.taskId==="tNew");
  ok("occurrenceが1件作られる（追加のみ）", occs.length === 1);
  const o = occs[0];
  ok("statusは planned", o.status === "planned");
  ok("plannedStart は空欄なら null", o.plannedStart === null);
  ok("入力したメモが優先してnoteに入る", o.note === "これからやる分のメモ");
  ok("MyQuestへのイベントは送られない（まだ完了していないため）", !fetchCalls.some(c=>c.url.endsWith("/task-event")));
}

// --- 6. タブバー: 選択中タブの背後にピル型の背景（文字色だけでなく面で強調） ---
{
  ok(".tab.active::before でピル型の背景を敷いている", htmlSrc.includes(".tab.active::before"));
  ok("ピルの背景色はcolor-mixで--primaryを薄く使っている",
    /\.tab\.active::before\{[^}]*background:color-mix\(in srgb, var\(--primary\) \d+%, transparent\)/.test(htmlSrc));
  ok("文字色の変化(.tab.active{color:var(--primary)})も従来通り残っている", htmlSrc.includes(".tab.active{color:var(--primary)}"));
}

console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILURES`);
process.exit(fail ? 1 : 0);
