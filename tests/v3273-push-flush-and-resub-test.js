const fs = require("fs");
const path = require("path");
const vm = require("vm");

let fail = 0;
function ok(name, cond){
  if(cond){ console.log("PASS", name); } else { console.log("FAIL", name); fail++; }
}

// ============================================================
// v3.273: 通知パイプラインの監査で見つかっていた、未対応のまま残って
// いた2件を修正する。
//
// ①デジェスト未送信: schedulePushTasksSync()の3秒デバウンスが、
//   アプリのバックグラウンド化/終了を待たず送り切るflushNow()の対象に
//   含まれていなかった。タスクの時刻を編集した直後（3秒以内）に
//   アプリを閉じると、サーバー側のtoday-digestが古いまま取り残され、
//   間違った時刻・既に消したタスクで通知が組まれ続けることがあった。
// ②購読失効の放置: ブラウザが裏でpush購読を無効化・ローテーションする
//   ことがあるが、sw.jsにpushsubscriptionchangeハンドラが無く、
//   画面上は「オン」のまま通知だけが静かに止まり、気づく手段が
//   無かった。
// ============================================================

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

// -------- ①: flushNow()が、保留中のデジェスト同期を即座に送り切る --------
{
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
    performance: { now:()=>Date.now() },
    crypto: require("crypto").webcrypto,
    URLSearchParams,
    CSS: { escape(s){ return String(s); } },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.addEventListener = function(){};
  sandbox.removeEventListener = function(){};
  sandbox.matchMedia = function(){ return { matches:false, addEventListener(){}, removeEventListener(){}, addListener(){}, removeListener(){} }; };

  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: "app.js" });

  // v3.276: 起動時のrefreshPushState()が（pushSyncEnabledがまだfalseの
  // ため）/subscription-statusへ確認を1回投げる副作用があるので、
  // このテスト自体のシナリオを計測する前に一旦クリアしておく。
  fetchCalls.length = 0;

  // 通知オン状態にして、デジェスト同期を1件スケジュールする
  // （実際のデバウンス中=3秒経過前のタイミングを再現）
  vm.runInContext(`pushSubState = "on"; pushSyncEnabled = true; schedulePushTasksSync();`, sandbox);
  ok("スケジュール直後はまだfetchされていない（3秒デバウンス中）", fetchCalls.length === 0);

  // バックグラウンド化（visibilitychange→hidden）を発火させる
  sandbox.document.visibilityState = "hidden";
  (documentListeners["visibilitychange"]||[]).forEach(fn => fn());

  ok("バックグラウンド化で保留中のデジェスト同期が即座に送られる", fetchCalls.some(c => c.url.includes("/today-digest")));
  const digestTimerAfter = vm.runInContext(`pushDigestTimer`, sandbox);
  ok("送った後はタイマーがクリアされている", digestTimerAfter === null);
}

// -------- ②: sw.jsにpushsubscriptionchangeハンドラがあり、再購読してサーバーへ送る --------
(async () => {
  const rawSw = fs.readFileSync(path.join(__dirname, "..", "sw.js"), "utf8");
  const listeners = {};
  const subscribeCalls = [];
  const fetchCalls = [];
  const fakeSubscription = { toJSON(){ return { endpoint: "https://example.test/new-endpoint" }; } };
  const self_ = {
    addEventListener(type, fn){ (listeners[type] = listeners[type] || []).push(fn); },
    skipWaiting(){},
    registration: {
      showNotification(){ return Promise.resolve(); },
      pushManager: {
        subscribe(opts){ subscribeCalls.push(opts); return Promise.resolve(fakeSubscription); },
      },
    },
    clients: { matchAll(){ return Promise.resolve([]); }, openWindow(){ return Promise.resolve(); } },
    location: { origin: "https://example.test" },
  };
  const sandbox = {
    self: self_,
    caches: { open: async () => ({ addAll: async () => {}, put: async () => {}, match: async () => undefined }), keys: async () => [] },
    fetch: async (url, opts) => { fetchCalls.push({ url, opts }); return { ok:true, clone(){ return this; } }; },
    atob: (s) => Buffer.from(s, "base64").toString("binary"),
    URL, setTimeout, clearTimeout, console,
  };
  vm.createContext(sandbox);
  vm.runInContext(rawSw, sandbox, { filename: "sw.js" });

  ok("sw.jsにpushsubscriptionchangeハンドラが登録されている", (listeners["pushsubscriptionchange"]||[]).length === 1);

  const fn = listeners["pushsubscriptionchange"][0];
  let waited;
  fn({ waitUntil(p){ waited = p; } });
  await waited;

  ok("再購読のためpushManager.subscribe()を呼ぶ", subscribeCalls.length === 1);
  ok("再購読したapplicationServerKeyを渡している", !!(subscribeCalls[0] && subscribeCalls[0].applicationServerKey));
  ok("新しい購読情報をサーバーの/subscribeへ送る", fetchCalls.some(c => c.url.includes("/subscribe")));

  console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILURES`);
  process.exit(fail ? 1 : 0);
})();
