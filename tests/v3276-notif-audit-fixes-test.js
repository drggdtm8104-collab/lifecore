// v3.276: 通知パイプラインの監査で見つかっていた、未対応のまま残って
// いた3件を修正する。
//
// ①日付またぎで開きっぱなし: state.date（今見ている日）はユーザーの
//   操作でしか進まないため、アプリを深夜0時をまたいで開いたままに
//   すると、テンプレ由来の時間指定タスクが「本当の今日」に一度も
//   作られず、通知が無言で丸ごと鳴らなくなることがあった。
// ②端末のタイムゾーンのずれ: todayStr()は端末ローカル時刻に依存する
//   が、サーバー（push-server/worker.js）は常にJST固定で「今日」を
//   計算するため、端末の時刻帯がJST以外（海外渡航など）だと通知が
//   無言で止まっていた。
// ③端末ごとのpushSubStateによる同期ゲート: 「通知はスマホでオン、
//   編集は別のPCで」という使い方だと、PC側はpushSubStateが"off"の
//   ままで、PCでの編集がサーバーのデジェストに一切反映されなかった。
//
// 端末のタイムゾーンをあえてJST以外（America/Los_Angeles）に固定し、
// かつ時計もFIXEDという1つの瞬間に固定することで、②の食い違いを
// 決定的に（実行環境の実時刻に依存せず）再現する。
process.env.TZ = "America/Los_Angeles";

const fs = require("fs");
const path = require("path");
const vm = require("vm");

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
    scrollIntoView(){},
    __listeners: listeners,
  };
  return el;
}

// 2026-12-26T01:00:00Z = JSTでは12/26 10:00（4時基準のロールバックは
// 起きない）、LA（UTC-8）では12/25 17:00（LAのローカル日付はまだ
// 12/25のまま）——同じ瞬間でもJSTとLAで「今日」の日付が1日ズレる状況を
// 固定して再現する。
const FIXED = Date.parse("2026-12-26T01:00:00.000Z");
const RealDate = Date;
class FakeDate extends RealDate {
  constructor(...args){
    if(args.length === 0) super(FIXED);
    else super(...args);
  }
  static now(){ return FIXED; }
}

function mkSandbox(){
  const src = fs.readFileSync(path.join(__dirname, "app.js"), "utf8");
  const fetchCalls = [];
  const documentListeners = {};
  const elStore = {};
  const sandbox = {
    document: {
      addEventListener(ev, fn){ (documentListeners[ev] = documentListeners[ev]||[]).push(fn); },
      visibilityState: "visible",
      getElementById(id){ if(!elStore[id]) elStore[id] = mkEl(id); return elStore[id]; },
      querySelector(){ return mkEl(); }, querySelectorAll(){ return []; },
      createElement(){ return mkEl(); },
      body: mkEl(), documentElement: mkEl(),
    },
    window: {}, console,
    localStorage: (function(){ let store = {}; return {
      getItem(k){ return store[k]===undefined?null:store[k]; },
      setItem(k,v){ store[k]=String(v); },
      removeItem(k){ delete store[k]; },
    }; })(),
    navigator: { onLine: true, serviceWorker: { register(){ return { then(ok){ ok&&ok({scope:"/"}); return {catch(){}}; }, catch(){} }; }, addEventListener(){} } },
    fetch: async (url, opts) => { fetchCalls.push({ url, opts }); return { ok: true, status: 200, text: async ()=>"", json: async ()=>({ active:false }) }; },
    setTimeout, clearTimeout, setInterval, clearInterval,
    requestAnimationFrame: (fn)=>setTimeout(fn,0),
    history: { replaceState(){} },
    location: { hash:"", search:"", href:"http://localhost/" },
    alert: ()=>{}, confirm: ()=>true,
    Notification: undefined, visualViewport: undefined,
    performance: { now:()=>FakeDate.now() },
    crypto: require("crypto").webcrypto,
    URLSearchParams,
    CSS: { escape(s){ return String(s); } },
    Date: FakeDate,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.addEventListener = function(){};
  sandbox.removeEventListener = function(){};
  sandbox.matchMedia = function(){ return { matches:false, addEventListener(){}, removeEventListener(){}, addListener(){}, removeListener(){} }; };

  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: "app.js" });

  // 起動時のrefreshPushState()が/subscription-statusへ確認を1回投げる
  // 副作用があるので、計測前に一旦クリアしておく（v3273の修正と同じ
  // 理由）。
  fetchCalls.length = 0;

  let renderCalls = 0;
  const templateCalls = [];
  vm.runInContext(`globalThis.__t = {
    get state(){ return state; }, set state(v){ Object.assign(state, v); },
    get db(){ return db; }, set db(v){ db=v; },
    get lastEnsuredDay(){ return lastEnsuredDay; }, set lastEnsuredDay(v){ lastEnsuredDay=v; },
    ensureRealTodayNotStale, todayStr, jstScheduleDateStr, todaysTimedTasks,
    get pushSubState(){ return pushSubState; }, set pushSubState(v){ pushSubState=v; },
    get pushSyncEnabled(){ return pushSyncEnabled; }, set pushSyncEnabled(v){ pushSyncEnabled=v; },
    schedulePushTasksSync,
    set render(v){ render=v; }, set ensureAutoTemplate(v){ ensureAutoTemplate=v; },
  };`, sandbox);
  const T = sandbox.__t;
  T.render = function(){ renderCalls++; };
  T.ensureAutoTemplate = function(d){ templateCalls.push(d); };

  return { T, fetchCalls, getRenderCalls: ()=>renderCalls, getTemplateCalls: ()=>templateCalls };
}

// ============================================================
// ②: jstScheduleDateStr()は端末のローカルTZに関係なく常にJST基準
// ============================================================
{
  const { T } = mkSandbox();
  const jstToday = "2026-12-26";     // FIXEDをJSTで見た日付
  const laToday = "2026-12-25";      // FIXEDをLA（端末ローカル）で見た日付

  ok("jstScheduleDateStr()は端末TZに関係なく常にJST基準の日付を返す", T.jstScheduleDateStr() === jstToday);
  ok("todayStr()は端末ローカルのTZに依存する（これがバグの原因だった）", T.todayStr() === laToday);
  ok("この瞬間、実際に両者が1日食い違っている（再現できている証拠）", T.jstScheduleDateStr() !== T.todayStr());
}

// ============================================================
// todaysTimedTasks()はtodayStr()ではなくjstScheduleDateStr()で
// フィルタするようになった（②の実際の修正箇所）
// ============================================================
{
  const { T } = mkSandbox();
  T.db.occurrences = [
    { id:"jst-today", date:"2026-12-26", status:"planned", plannedStart:"09:00", title:"JST基準の今日" },
    { id:"local-today", date:"2026-12-25", status:"planned", plannedStart:"09:00", title:"ローカルTZの今日" },
  ];
  const ids = T.todaysTimedTasks().map(t=>t.id);
  ok("todaysTimedTasks()はtodayStr()ではなくjstScheduleDateStr()基準の日付でタスクを拾う", ids.includes("jst-today"));
  ok("ローカルTZだけの「今日」は対象に含めない（サーバーとズレるため）", !ids.includes("local-today"));
}

// ============================================================
// doPushTasksSync()が送るdigestのdateもjstScheduleDateStr()基準
// ============================================================
{
  const { T, fetchCalls } = mkSandbox();
  T.db.occurrences = [
    { id:"jst-today", date:"2026-12-26", status:"planned", plannedStart:"09:00", title:"タスク" },
  ];
  T.pushSubState = "on";
  T.pushSyncEnabled = true;
  T.schedulePushTasksSync();
  new Promise(resolve => setTimeout(resolve, 3200)).then(() => {
    const digestCall = fetchCalls.find(c => c.url.endsWith("/today-digest"));
    ok("サーバーへ送るdigestのdateはjstScheduleDateStr()基準（JST 2026-12-26）", digestCall && JSON.parse(digestCall.opts.body).date === "2026-12-26");

    // ============================================================
    // ①: 「今日」をただ普通に見ていただけなら、日付またぎを検知して
    // 表示も裏側のテンプレ適用も両方進む
    // ============================================================
    {
      const { T, getRenderCalls, getTemplateCalls } = mkSandbox();
      T.state = { tab:"today", date:"2026-12-24" };
      T.lastEnsuredDay = "2026-12-24";   // 最後に確認した時点の「今日」（1日古い）
      T.ensureRealTodayNotStale();
      ok("①-a 表示していた日がlastEnsuredDayと一致（＝普通に今日を見ていた）なら、state.dateが新しい今日へ進む", T.state.date === T.todayStr());
      ok("①-a 画面も再描画される", getRenderCalls() === 1);
      ok("①-a 新しい今日ぶんのテンプレ適用も実行される", getTemplateCalls().includes(T.todayStr()));
      ok("①-a lastEnsuredDayが更新され、二重に適用されない", T.lastEnsuredDay === T.todayStr());
    }

    // ============================================================
    // ①-b: 意図して別の日（過去/未来）を見ている最中なら、表示は
    // 勝手に変えない——が、裏側のテンプレ適用（＝通知の土台）は進める
    // ============================================================
    {
      const { T, getRenderCalls, getTemplateCalls } = mkSandbox();
      T.state = { tab:"today", date:"2026-12-01" };   // 意図的に別の日を見ている
      T.lastEnsuredDay = "2026-12-24";
      T.ensureRealTodayNotStale();
      ok("①-b 意図して別の日を見ている場合、state.dateは変えない", T.state.date === "2026-12-01");
      ok("①-b 画面の再描画も起きない（見ている画面を邪魔しない）", getRenderCalls() === 0);
      ok("①-b それでも裏側のテンプレ適用は本当の今日ぶん実行される（通知が止まらないように）", getTemplateCalls().includes(T.todayStr()));
    }

    // ============================================================
    // ①-c: lastEnsuredDayが既に最新なら、何もしない（毎分の空振りで
    // 無駄にテンプレ適用・再描画をしない）
    // ============================================================
    {
      const { T, getRenderCalls, getTemplateCalls } = mkSandbox();
      T.state = { tab:"today", date: T.todayStr() };
      T.lastEnsuredDay = T.todayStr();
      T.ensureRealTodayNotStale();
      ok("①-c 既に最新なら何もしない（テンプレ適用も再描画も発生しない）", getRenderCalls() === 0 && getTemplateCalls().length === 0);
    }

    // ============================================================
    // ③: pushSubStateが"off"でも、サーバーに他端末の購読があれば
    // 同期を続ける（pushSyncEnabledで判定）
    // ============================================================
    {
      const { T, fetchCalls } = mkSandbox();
      T.db.occurrences = [{ id:"x", date:"2026-12-26", status:"planned", plannedStart:"09:00", title:"タスク" }];
      T.pushSubState = "off";
      T.pushSyncEnabled = false;
      T.schedulePushTasksSync();
      new Promise(resolve => setTimeout(resolve, 3200)).then(() => {
        ok("③-a pushSubStateが'off'かつpushSyncEnabledも'false'なら同期しない（この端末だけ・どこもオンでない場合）", !fetchCalls.some(c=>c.url.endsWith("/today-digest")));

        const { T:T2, fetchCalls:fc2 } = mkSandbox();
        T2.db.occurrences = [{ id:"x", date:"2026-12-26", status:"planned", plannedStart:"09:00", title:"タスク" }];
        T2.pushSubState = "off";       // この端末では通知オフのまま
        T2.pushSyncEnabled = true;     // だが他の端末で購読がアクティブ
        T2.schedulePushTasksSync();
        setTimeout(() => {
          ok("③-b この端末のpushSubStateが'off'でも、pushSyncEnabled(他端末の状態)が'true'なら同期する", fc2.some(c=>c.url.endsWith("/today-digest")));

          console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILURES`);
          process.exit(fail ? 1 : 0);
        }, 3200);
      });
    }
  }).catch(e => {
    console.log("TEST THREW:", e && e.stack || e);
    process.exit(1);
  });
}
