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
    _html: "", value: "", checked: true,
    classList: { add(){}, remove(){}, toggle(){}, contains(){return false;} },
    style: {}, dataset: {}, children: [],
    addEventListener(ev, fn){ (listeners[ev] = listeners[ev]||[]).push(fn); },
    querySelector(sel){
      if(sel === '[data-f="sel"]') return this._checkboxEl || (this._checkboxEl = mkCheckbox(this));
      return mkEl();
    },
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
function mkCheckbox(parent){
  const cb = mkEl();
  cb.checked = true;
  return cb;
}

const documentListeners = {};
const elStore = {};

const fakeDocument = {
  addEventListener(ev, fn){ (documentListeners[ev] = documentListeners[ev]||[]).push(fn); },
  getElementById(id){ if(!elStore[id]) elStore[id] = mkEl(); return elStore[id]; },
  querySelector(){ return mkEl(); },
  querySelectorAll(sel){
    if(sel === "#hdList .hd-cand") return fakeDocument.__hdCandRows || [];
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
  freeGapsFrom, skillBacklog, planHitodanraku, keyToTime, timeKey, addDays,
  HD_BEDTIME_KEY, HD_DEFAULT_MIN,
};`, sandbox);
const T = sandbox.__t;

function dispatchClick(dataAct, dataV, dataId){
  const t = mkEl();
  t.dataset = { act: dataAct, v: dataV, id: dataId };
  t.closest = function(sel){ if(sel === "[data-act]") return t; return null; };
  const handlers = documentListeners["click"] || [];
  const evt = { target: t, preventDefault(){}, stopPropagation(){} };
  handlers.forEach(fn=>fn(evt));
}

const today = T.timeKey ? (function(){
  // use the app's own todayStr via a tiny detour: schedule day string is exposed indirectly.
  // simplest: read today's date the same way todaysTimedTasks etc. do, via a direct call.
  return null;
})() : null;

vm.runInContext(`globalThis.__today = todayStr();`, sandbox);
const TODAY = sandbox.__today;

// ============================================================
// freeGapsFrom()
// ============================================================
T.db.occurrences = [];
T.db.tasks = [];

// Test 1: no occurrences at all -> whole range is one gap
let gaps = T.freeGapsFrom(TODAY, 1000, 1100);
ok("no occupied time -> the whole range is a single gap", gaps.length===1 && gaps[0].start===1000 && gaps[0].end===1100);

// Test 2: one band splits into two gaps
T.db.occurrences = [
  { id:"b1", date:TODAY, plannedStart:"18:00", plannedMin:30, status:"planned" },   // 1080-1110
];
gaps = T.freeGapsFrom(TODAY, 1000, 1200);
ok("a single occupied band splits the range into two gaps", gaps.length===2 && gaps[0].end===1080 && gaps[1].start===1110);

// Test 3: adjacent/overlapping bands get merged
T.db.occurrences = [
  { id:"b1", date:TODAY, plannedStart:"18:00", plannedMin:30, status:"planned" },   // 1080-1110
  { id:"b2", date:TODAY, plannedStart:"18:20", plannedMin:20, status:"planned" },   // 1100-1120, overlaps b1
];
gaps = T.freeGapsFrom(TODAY, 1000, 1200);
ok("overlapping bands are merged into one occupied span", gaps.length===2 && gaps[0].end===1080 && gaps[1].start===1120);

// Test 4: deferred occurrences are not treated as occupied
T.db.occurrences = [
  { id:"b1", date:TODAY, plannedStart:"18:00", plannedMin:30, status:"deferred" },
];
gaps = T.freeGapsFrom(TODAY, 1000, 1200);
ok("a deferred occurrence does not occupy time", gaps.length===1 && gaps[0].start===1000 && gaps[0].end===1200);

// Test 5: fromKey >= untilKey -> empty
ok("fromKey at/after untilKey returns no gaps", T.freeGapsFrom(TODAY, 1200, 1200).length===0);

// Test 6: a plan block marked freeBlock:true does not occupy time (v3.123 fix —
// e.g. a template's "自由時間" placeholder block should not block ひと段落's proposals)
T.db.occurrences = [
  { id:"b1", date:TODAY, plan:true, plannedStart:"18:00", plannedMin:120, status:"plan", freeBlock:true },
];
gaps = T.freeGapsFrom(TODAY, 1000, 1200);
ok("a freeBlock:true plan occurrence does not occupy time", gaps.length===1 && gaps[0].start===1000 && gaps[0].end===1200);

// Test 7: a freeBlock alongside a real (non-free) block only excludes the free one
T.db.occurrences = [
  { id:"b1", date:TODAY, plan:true, plannedStart:"18:00", plannedMin:30, status:"plan", freeBlock:true },   // 1080-1110, ignored
  { id:"b2", date:TODAY, plannedStart:"19:00", plannedMin:30, status:"planned" },                             // 1140-1170, real
];
gaps = T.freeGapsFrom(TODAY, 1000, 1200);
ok("a freeBlock plan is excluded while a real occupied block still splits the range", gaps.length===2 && gaps[0].end===1140 && gaps[1].start===1170);

// ============================================================
// skillBacklog()
// ============================================================
// v3.201: 頻度の仕様変更（毎日/週n回 → 毎日/不定期）でperWeek（週の目標回数）が
// 無くなった。不定期にも数値目標は無いため、skillBacklogはdailyと同じ
// 「直近7日の実施日数」基準に統一されている——両方で同じ結果になることを確認。
T.db.occurrences = [];
const irregularTask = { id:"ir1", kind:"repeat", rtype:"skill", freq:{type:"irregular"}, estMin:20 };
ok("irregular task with no completions in the last 7 days has backlog 7", T.skillBacklog(irregularTask, TODAY) === 7);

T.db.occurrences = [1,2,3,4,5,6,7].map(i => ({ id:"ir"+i, taskId:"ir1", date: T.addDays(TODAY, -i), status:"done" }));
ok("irregular task done every day for the last 7 days has backlog 0", T.skillBacklog(irregularTask, TODAY) === 0);

const dailyTask = { id:"d1", kind:"repeat", rtype:"skill", freq:{type:"daily"}, estMin:15 };
T.db.occurrences = [];
ok("daily task with no completions in the last 7 days has backlog 7", T.skillBacklog(dailyTask, TODAY) === 7);

T.db.occurrences = [1,2,3,4,5,6,7].map(i => ({ id:"h"+i, taskId:"d1", date: T.addDays(TODAY, -i), status:"done" }));
ok("daily task done every day for the last 7 days has backlog 0", T.skillBacklog(dailyTask, TODAY) === 0);

// ============================================================
// planHitodanraku()
// ============================================================
T.db.tasks = [
  { id:"skillA", name:"スキルA", kind:"repeat", rtype:"skill", freq:{type:"daily"}, estMin:30, createdAt:"1" },
  { id:"skillB", name:"スキルB", kind:"repeat", rtype:"skill", freq:{type:"daily"}, estMin:20, createdAt:"2" },
  { id:"routineC", name:"ルーティンC", kind:"repeat", rtype:"routine", freq:{type:"daily"}, estMin:10, createdAt:"3" },
  { id:"skillNoEst", name:"見積なしスキル", kind:"repeat", rtype:"skill", freq:{type:"daily"}, createdAt:"4" },
];
// skillA has never been done -> backlog 7 (most urgent); skillB done recently -> lower backlog
T.db.occurrences = [
  { id:"h1", taskId:"skillB", date: T.addDays(TODAY,-1), status:"done" },
  { id:"h2", taskId:"skillB", date: T.addDays(TODAY,-2), status:"done" },
  { id:"h3", taskId:"skillB", date: T.addDays(TODAY,-3), status:"done" },
  { id:"h4", taskId:"skillB", date: T.addDays(TODAY,-4), status:"done" },
  { id:"h5", taskId:"skillB", date: T.addDays(TODAY,-5), status:"done" },
];

let result = T.planHitodanraku(TODAY, T.timeKey("19:00"));
ok("most-behind skill task (skillA) is placed first, at the start of the window", result.plan.length>=1 && result.plan[0].task.id==="skillA" && result.plan[0].start==="19:00");
ok("routine-type tasks are never proposed even if behind", !result.plan.some(p=>p.task.id==="routineC"));
ok("a skill task with no estMin falls back to HD_DEFAULT_MIN", (function(){
  const withNoEst = result.plan.find(p=>p.task.id==="skillNoEst");
  return !withNoEst || withNoEst.min === T.HD_DEFAULT_MIN;
})());

// candidate exclusion: a task with a still-pending (planned) occurrence today is excluded,
// but one that's already done today (with nothing pending) is NOT excluded.
// v3.221: start from a clean slate here — otherwise the 5-day skillB history above would
// make analyze()'s capacityCnt computable (>=4 tracked days) and the new capacity cap
// would interfere with what this section is actually testing (exclusion rules, not capacity).
T.db.occurrences = [];
T.db.occurrences.push({ id:"pend1", taskId:"skillA", date:TODAY, status:"planned" });
result = T.planHitodanraku(TODAY, T.timeKey("19:00"));
ok("a skill task with a pending (not-yet-done) occurrence today is excluded from candidates", !result.plan.some(p=>p.task.id==="skillA"));

T.db.occurrences = T.db.occurrences.filter(o=>o.id!=="pend1");
T.db.occurrences.push({ id:"done1", taskId:"skillA", date:TODAY, status:"done" });
result = T.planHitodanraku(TODAY, T.timeKey("19:00"));
ok("a skill task already done today (nothing pending) is still eligible for re-suggestion", result.plan.some(p=>p.task.id==="skillA"));
// v3.254: 過去の傾向データが4日未満（ここではdb.occurrencesが今日の分だけ）のときは
// capacityCnt=null→capApplied:false——プレビューが「いつもこなせている量を目安に」と
// 言い切らないための診断情報。
ok("傾向データが4日未満のときはcapApplied:falseになる", result.capApplied === false);

// tasks that don't fit anywhere are skipped, not force-placed
T.db.occurrences = [];
result = T.planHitodanraku(TODAY, T.timeKey("24:50"));   // only 10 min until 25:00
ok("a candidate that doesn't fit in the remaining window is skipped, not placed", !result.plan.some(p=>p.min > (25*60 - T.timeKey("24:50"))));

// past bedtime -> nothing
result = T.planHitodanraku(TODAY, T.HD_BEDTIME_KEY);
ok("calling at/after bedtime yields no gaps and no plan", result.gaps.length===0 && result.plan.length===0);

// ============================================================
// v3.221: 「注力中」優先・容量キャップ・estBias補正・強度選択
// ============================================================

// --- 注力中はbacklogより先に優先される ---
T.db.tasks = [
  { id:"noFocusHigh", name:"注力なし(backlog高)", kind:"repeat", rtype:"skill", freq:{type:"daily"}, estMin:10, createdAt:"1" },
  { id:"focusLow", name:"注力中(backlog低)", kind:"repeat", rtype:"skill", freq:{type:"daily"}, estMin:10, createdAt:"2", focus:true },
];
T.db.occurrences = [
  { id:"fb1", taskId:"focusLow", date: T.addDays(TODAY,-1), status:"done" },
  { id:"fb2", taskId:"focusLow", date: T.addDays(TODAY,-2), status:"done" },
  { id:"fb3", taskId:"focusLow", date: T.addDays(TODAY,-3), status:"done" },
];   // focusLowのbacklogは7-3=4、noFocusHighは7（backlog単独ならnoFocusHighが先のはず）
result = T.planHitodanraku(TODAY, T.timeKey("19:00"));
ok("focus:trueのタスクは、backlogがより高い非注力タスクより先に配置される", result.plan[0] && result.plan[0].task.id==="focusLow");

// --- 容量キャップ: capacityCntを超える件数は提案されない ---
T.db.tasks = [
  { id:"cap1", name:"容量候補1", kind:"repeat", rtype:"skill", freq:{type:"daily"}, estMin:10, createdAt:"1" },
  { id:"cap2", name:"容量候補2", kind:"repeat", rtype:"skill", freq:{type:"daily"}, estMin:10, createdAt:"2" },
  { id:"cap3", name:"容量候補3", kind:"repeat", rtype:"skill", freq:{type:"daily"}, estMin:10, createdAt:"3" },
];
// 無関係なfillerタスクで「1日1件こなす」という傾向を4日分作る（capacityCnt=1になる）。
// 候補3件はいずれも10分で、空き時間（19:00〜25:00=360分）には全部入る——
// 容量キャップが無ければ3件、あれば1件だけが提案されるはず。
T.db.occurrences = [1,2,3,4].map(i => ({ id:"filler"+i, taskId:"fillerTask", date: T.addDays(TODAY,-i), status:"done" }));
result = T.planHitodanraku(TODAY, T.timeKey("19:00"));
ok("capacityCnt=1の傾向データがあるとき、空きがあっても1件しか提案されない", result.plan.length === 1);
ok("capacityCntがある（4日分以上の傾向データ）ときはcapApplied:trueになる", result.capApplied === true);

// --- 強度選択（多め/普段どおり/少なめ）でキャップの倍率が変わる ---
// capacityCnt=3になるよう、4日分×1日3件のfillerを作る。候補は5件（全部余裕を持って入る数）。
T.db.tasks = [1,2,3,4,5].map(i => ({ id:"int"+i, name:"強度候補"+i, kind:"repeat", rtype:"skill", freq:{type:"daily"}, estMin:10, createdAt:String(i) }));
T.db.occurrences = [];
for(let d=1; d<=4; d++){
  for(let n=1; n<=3; n++){
    T.db.occurrences.push({ id:`f${d}_${n}`, taskId:"fillerTask", date: T.addDays(TODAY,-d), status:"done" });
  }
}
let r;
r = T.planHitodanraku(TODAY, T.timeKey("19:00"), "normal");
ok("強度「普段どおり」はcapacityCntそのまま（3件）", r.plan.length === 3);
r = T.planHitodanraku(TODAY, T.timeKey("19:00"), "more");
ok("強度「多め」はcapacityCntの1.3倍（4件）に増える", r.plan.length === 4);
r = T.planHitodanraku(TODAY, T.timeKey("19:00"), "less");
ok("強度「少なめ」はcapacityCntの0.7倍（2件）に減る", r.plan.length === 2);
r = T.planHitodanraku(TODAY, T.timeKey("19:00"));
ok("intensity省略時は「普段どおり」と同じ（3件）", r.plan.length === 3);

// --- estBiasによる所要時間補正 ---
// カテゴリ「X」の実績が「予定の1.5倍かかる」という傾向を4件作る（n>=4で採用される）。
// 同じ日付にまとめることで、この傾向データ自体がcapacityCnt計算を汚さないようにする
// （daysTracked=1<4のまま→capacityCntはnullを維持し、容量キャップとは無関係に検証できる）。
T.db.tasks = [
  { id:"skillX", name:"カテゴリXのスキル", kind:"repeat", rtype:"skill", freq:{type:"daily"}, estMin:20, category:"X", createdAt:"1" },
];
const biasDate = T.addDays(TODAY, -2);
T.db.occurrences = [1,2,3,4].map(i => ({
  id:"bias"+i, taskId:null, date: biasDate, status:"done",
  category:"X", plannedMin:20, actualMin:30,
}));
result = T.planHitodanraku(TODAY, T.timeKey("19:00"));
const biasedPlan = result.plan.find(p=>p.task.id==="skillX");
ok("estBiasの傾向（実際/予定=1.5倍）がestMinに反映され、配置される所要時間が補正される", !!biasedPlan && biasedPlan.min === 30);

// ============================================================
// v3.254: 提案0件の理由を言い分けるための診断フィールド
// （candCount / capReached）。プレビュー画面(sheetHitodanrakuPreview)が
// 「対象タスクが無い」「すでにこなせる量に達した」「空き時間が短すぎる」を
// 一律の文言で済ませ、当てはまらない理由まで見せていた問題の修正。
// ============================================================

// --- 対象タスクが1件も無い -> candCount:0 ---
T.db.tasks = [];
T.db.occurrences = [];
result = T.planHitodanraku(TODAY, T.timeKey("19:00"));
ok("スキル系タスクが1件も無いときcandCount:0・plan:[]になる", result.candCount === 0 && result.plan.length === 0);

// --- 候補はあるが、今日すでにこなせる量に達していて追加されない -> capReached:true ---
// cap1〜3（4日分のfillerでcapacityCnt=1）に加え、「今日すでに1件done」を作ることで
// cap = max(0, 1*1.0 - doneToday(1)) = 0 にする。
T.db.tasks = [
  { id:"cap1", name:"容量候補1", kind:"repeat", rtype:"skill", freq:{type:"daily"}, estMin:10, createdAt:"1" },
  { id:"cap2", name:"容量候補2", kind:"repeat", rtype:"skill", freq:{type:"daily"}, estMin:10, createdAt:"2" },
];
T.db.occurrences = [1,2,3,4].map(i => ({ id:"filler"+i, taskId:"fillerTask", date: T.addDays(TODAY,-i), status:"done" }));
T.db.occurrences.push({ id:"doneToday1", taskId:"somethingElse", date: TODAY, status:"done" });
result = T.planHitodanraku(TODAY, T.timeKey("19:00"));
ok("今日のこなせる量に既に達しているときcapReached:true・plan:[]になる（candCountは0ではない）", result.capReached === true && result.plan.length === 0 && result.candCount > 0);

// --- 候補・容量ともにあるが、空きギャップが候補の目安時間より短い -> gap不足で0件 ---
// candCount>0・capReached:false（傾向データ不足でcap=Infinity）なのにplanが空、
// という「gapが足りない」ケースをcandCount/capReachedの組み合わせで判別できることを確認。
T.db.tasks = [
  { id:"tooLong", name:"長すぎるタスク", kind:"repeat", rtype:"skill", freq:{type:"daily"}, estMin:1000, createdAt:"1" },
];
T.db.occurrences = [];
result = T.planHitodanraku(TODAY, T.timeKey("19:00"));   // 19:00〜25:00=360分 < 1000分
ok("空きギャップが候補の目安時間より短いとき、candCount>0・capReached:falseのままplan:[]になる", result.candCount > 0 && result.capReached === false && result.plan.length === 0);

console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILURES`);
process.exit(fail ? 1 : 0);
