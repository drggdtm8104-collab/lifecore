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
    appendChild(){}, remove(){}, focus(){}, select(){}, click(){},
    get innerHTML(){ return this._html; },
    set innerHTML(v){ this._html = v; },
    getAttribute(){ return null; }, setAttribute(){},
    __listeners: listeners,
  };
  return el;
}

const documentListeners = {};
const elStore = {};
let hdCandRows = [];   // configurable rows returned by querySelectorAll("#hdList .hd-cand")

const fakeDocument = {
  addEventListener(ev, fn){ (documentListeners[ev] = documentListeners[ev]||[]).push(fn); },
  getElementById(id){ if(!elStore[id]) elStore[id] = mkEl(id); return elStore[id]; },
  querySelector(){ return mkEl(); },
  querySelectorAll(sel){ return sel === "#hdList .hd-cand" ? hdCandRows : []; },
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
  navigator: { onLine: true },
  fetch: async ()=>({ ok: true, status: 200, json: async()=>({ok:true}) }),
  setTimeout, clearTimeout, setInterval, clearInterval,
  requestAnimationFrame: (fn)=>setTimeout(fn,0),
  history: { replaceState(){} },
  location: { hash:"", search:"", href:"http://localhost/" },
  alert: ()=>{}, confirm: ()=>true,
  isSecureContext: true,
  visualViewport: undefined,
  performance: { now:()=>Date.now() },
  crypto: require("crypto").webcrypto || {
    randomUUID(){ return require("crypto").randomUUID(); },
    getRandomValues(arr){ return require("crypto").randomFillSync(arr); },
  },
  atob: (s) => Buffer.from(s, "base64").toString("binary"),
  Blob: function(parts, opts){ this.parts = parts; this.type = opts && opts.type; },
  URL: { createObjectURL(){ return "blob:fake"; }, revokeObjectURL(){} },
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
vm.runInContext(`globalThis.__t = {
  get db(){ return db; }, set db(v){ db=v; },
  get state(){ return state; }, render,
  todayStr,
};`, sandbox);
const T = sandbox.__t;
const TODAY = T.todayStr();

function dispatchClick(dataAct, extra){
  const t = mkEl();
  t.dataset = Object.assign({ act: dataAct }, extra||{});
  t.closest = function(sel){ if(sel === "[data-act]") return t; return null; };
  const handlers = documentListeners["click"] || [];
  const evt = { target: t, preventDefault(){}, stopPropagation(){} };
  handlers.forEach(fn=>fn(evt));
}

const sheetEl = elStore.sheet || (elStore.sheet = mkEl("sheet"));

// -------- v3.257: 「ひと段落」はFABメニューから独立した単体ボタン(.fab-hd)
// に切り出した。メニュー側にはもう出ない（代わりにキャンセル行が増える）。
T.state.tab = "today";
sandbox.openFab();
const fabHtml = elStore.fabMenu ? elStore.fabMenu.innerHTML : "";
ok("FAB menu no longer includes 'ひと段落' (moved to its own button)", !fabHtml.includes("ひと段落"));
ok("FAB menu still includes the two remaining items plus a cancel row", fabHtml.includes("ToDoリストに追加") && fabHtml.includes("予定を追加") && fabHtml.includes("キャンセル") && fabHtml.includes('data-act="fab-toggle"'));
const indexHtml = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
ok("the standalone #fabHd button is wired to open-hitodanraku directly", /<button class="fab-hd" id="fabHd"[^>]*data-act="open-hitodanraku"/.test(indexHtml));

// -------- open-hitodanraku でシートが開く --------
dispatchClick("open-hitodanraku");
ok("open-hitodanraku opens the time-entry sheet with a time input", sheetEl.innerHTML.includes('id="hdTime"'));
// v3.221: 「今日の調子」強度セレクタが出る
ok("the time-entry sheet includes the intensity selector with all 3 choices", sheetEl.innerHTML.includes('id="hdIntensity"') && sheetEl.innerHTML.includes("多め") && sheetEl.innerHTML.includes("普段どおり") && sheetEl.innerHTML.includes("少なめ"));

// -------- キャンセルしても dayMeta に変更が入らない（案A: 生成した時だけ保存） --------
T.db.dayMeta = {};
dispatchClick("close-sheet");
ok("closing the initial sheet without generating leaves dayMeta untouched", !T.db.dayMeta[TODAY] || T.db.dayMeta[TODAY].hitodanrakuAt === undefined);

// -------- hd-generate で dayMeta に時刻が保存され、プレビューが開く --------
T.db.tasks = [
  { id:"skillA", name:"スキルA", kind:"repeat", rtype:"skill", freq:{type:"daily"}, estMin:20, createdAt:"1" },
];
T.db.occurrences = [];
elStore.hdTime = mkEl("hdTime");
elStore.hdTime.value = "20:00";
dispatchClick("hd-generate");
ok("hd-generate records the entered time into dayMeta for today", T.db.dayMeta[TODAY] && T.db.dayMeta[TODAY].hitodanrakuAt === "20:00");
ok("hd-generate opens the preview sheet listing the candidate", sheetEl.innerHTML.includes("スキルA") && sheetEl.innerHTML.includes('id="hdList"'));
// 注: 説明文（sheet-sub）自体に「注力中」という語が出るため、ここでは
// 個別タスクのバッジ（ti-focusクラス）の有無で判定する。
ok("a non-focus candidate shows no 注力中 badge in the preview", !sheetEl.innerHTML.includes("ti-focus"));

// -------- 空き時間なし・候補なしの案内分岐 --------
T.db.dayMeta = {};
elStore.hdTime.value = "24:59";   // barely any time left before 25:00 bedtime, and no candidates fit
dispatchClick("hd-generate");
ok("hd-generate shows a no-time/no-candidates message when nothing fits, with no confirm button", !sheetEl.innerHTML.includes('data-act="hd-confirm"'));

// -------- v3.254: 候補・空きともにあるが、ギャップが候補の目安時間より短い場合、
// 「対象タスクが無い」でも「すでに達した」でもなく、ギャップ不足だと正しく言い分けられる --------
T.db.dayMeta = {};
T.db.tasks = [
  { id:"tooLong", name:"長すぎるタスク", kind:"repeat", rtype:"skill", freq:{type:"daily"}, estMin:1000, createdAt:"1" },
];
T.db.occurrences = [];
elStore.hdTime.value = "20:00";
dispatchClick("hd-generate");
ok("ギャップ不足のときは「空き時間の長さが…足りません」と表示し、対象タスク無し等の文言は出ない",
  sheetEl.innerHTML.includes("空き時間の長さが") && !sheetEl.innerHTML.includes("対象タスクが無い") && !sheetEl.innerHTML.includes("すでに今日のこなせる量"));

// -------- v3.254: 傾向データ不足（capApplied:false）のときは「いつもこなせている量」の
// 文言をプレビューの説明文に出さない --------
T.db.dayMeta = {};
T.db.tasks = [
  { id:"skillB", name:"スキルB", kind:"repeat", rtype:"skill", freq:{type:"daily"}, estMin:20, createdAt:"1" },
];
T.db.occurrences = [];
elStore.hdTime.value = "20:00";
dispatchClick("hd-generate");
ok("傾向データ不足のときはプレビューの説明文に「いつもこなせている量」が出ない", !sheetEl.innerHTML.includes("いつもこなせている量"));

// 以降のテストが前提にしているskillAタスクを復元しておく
T.db.tasks = [
  { id:"skillA", name:"スキルA", kind:"repeat", rtype:"skill", freq:{type:"daily"}, estMin:20, createdAt:"1" },
];

// -------- hd-confirm でチェック済みの行だけ occurrence が作られる --------
T.db.occurrences = [];
hdCandRows = [
  { dataset:{taskid:"skillA", start:"20:00", min:"20"}, querySelector(sel){ return sel==='[data-f="sel"]' ? {checked:true} : mkEl(); } },
];
dispatchClick("hd-confirm");
ok("hd-confirm creates exactly one occurrence for the checked candidate", T.db.occurrences.length===1 && T.db.occurrences[0].taskId==="skillA" && T.db.occurrences[0].plannedStart==="20:00" && T.db.occurrences[0].plannedMin===20);
ok("the created occurrence uses the standard shape (planned, not done)", T.db.occurrences[0].status==="planned" && T.db.occurrences[0].actualMin===null);

// -------- 未チェックの行は確定対象から外れる --------
T.db.occurrences = [];
hdCandRows = [
  { dataset:{taskid:"skillA", start:"20:00", min:"20"}, querySelector(sel){ return sel==='[data-f="sel"]' ? {checked:false} : mkEl(); } },
];
dispatchClick("hd-confirm");
ok("unchecking a candidate excludes it from confirmation", T.db.occurrences.length===0);

// ============================================================
// v3.123: 予定（sheetMarker）に「自由時間として扱う」チェックボックスを追加
// ============================================================
T.db.occurrences = [];

// -------- 新規作成: チェックボックスが表示され、デフォルトは未チェック --------
sandbox.sheetMarker(null);
ok("sheetMarker(null) shows the freeBlock checkbox, unchecked by default", sheetEl.innerHTML.includes('id="mkFree"') && !sheetEl.innerHTML.includes('id="mkFree" checked'));

// -------- 新規作成でチェックを入れて保存すると freeBlock:true が保存される --------
elStore.mkName = mkEl("mkName"); elStore.mkName.value = "自由時間";
elStore.mkStart = mkEl("mkStart"); elStore.mkStart.value = "18:00";
elStore.mkEnd = mkEl("mkEnd"); elStore.mkEnd.value = "";
elStore.mkMin = mkEl("mkMin"); elStore.mkMin.value = "120";
elStore.mkNote = mkEl("mkNote"); elStore.mkNote.value = "";
elStore.mkFree = mkEl("mkFree"); elStore.mkFree.checked = true;
dispatchClick("save-marker");
ok("saving a new marker with the checkbox checked stores freeBlock:true", T.db.occurrences.length===1 && T.db.occurrences[0].freeBlock===true);

// -------- 編集時: 既存が freeBlock:true ならチェック済みで表示される --------
const markerId = T.db.occurrences[0].id;
sandbox.sheetMarker(markerId);
ok("editing an existing freeBlock marker shows the checkbox pre-checked", sheetEl.innerHTML.includes('id="mkFree" checked'));

// -------- 保存時にチェックを外すと freeBlock:false に更新される --------
elStore.mkFree.checked = false;
dispatchClick("save-marker", { id: markerId });
ok("unchecking and re-saving updates freeBlock to false", T.db.occurrences[0].freeBlock===false);

// ============================================================
// v3.221: 注力中のタスクは提案一覧に「注力中」バッジが出る
// （既存シーケンスの後ろに置き、db.tasks/db.occurrencesの差し替えが
//   それより前のアサーションに影響しないようにする）
// ============================================================
T.db.tasks = [
  { id:"skillFocus", name:"注力スキル", kind:"repeat", rtype:"skill", freq:{type:"daily"}, estMin:15, createdAt:"1", focus:true },
];
T.db.occurrences = [];
T.db.dayMeta = {};
elStore.hdTime.value = "20:00";
dispatchClick("hd-generate");
ok("a focus:true candidate shows the 注力中 badge in the preview", sheetEl.innerHTML.includes("注力スキル") && sheetEl.innerHTML.includes("ti-focus"));

console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILURES`);
process.exit(fail ? 1 : 0);
