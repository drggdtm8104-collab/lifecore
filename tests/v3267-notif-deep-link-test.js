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
    scrollIntoView(){},
    __listeners: listeners,
  };
  return el;
}

function buildSandbox(searchStr){
  const documentListeners = {};
  const elStore = { main: mkEl("main"), fab: mkEl(), fabMenu: mkEl(), sheet: mkEl("sheet") };
  const fakeDocument = {
    addEventListener(ev, fn){ (documentListeners[ev] = documentListeners[ev]||[]).push(fn); },
    getElementById(id){ if(!elStore[id]) elStore[id] = mkEl(id); return elStore[id]; },
    querySelector(sel){
      // v3.267テストで使う: #occ-<id> カードへのスクロール対象を見つけられる形にしておく
      return mkEl();
    },
    querySelectorAll(){ return []; },
    createElement(){ return mkEl(); },
    body: mkEl(), documentElement: mkEl(),
  };

  const swListeners = {};
  const fakeRegistration = { then(onOk){ onOk && onOk({ scope:"/" }); return { catch(){} }; }, catch(){} };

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
    navigator: {
      onLine: true,
      serviceWorker: {
        register(){ return fakeRegistration; },
        addEventListener(ev, fn){ (swListeners[ev] = swListeners[ev]||[]).push(fn); },
      },
    },
    fetch: async ()=>({ ok:false }),
    setTimeout, clearTimeout, setInterval, clearInterval,
    requestAnimationFrame: (fn)=>setTimeout(fn,0),
    history: { replaceState(){} },
    location: { hash:"", search: searchStr||"", href:"http://localhost/"+(searchStr||"") },
    alert: ()=>{}, confirm: ()=>true,
    Notification: undefined, visualViewport: undefined,
    performance: { now:()=>Date.now() },
    crypto: require("crypto").webcrypto || {
      randomUUID(){ return require("crypto").randomUUID(); },
      getRandomValues(arr){ return require("crypto").randomFillSync(arr); },
    },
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
  vm.runInContext(`globalThis.__t = { get db(){ return db; }, set db(v){ db=v; }, get state(){ return state; }, todayStr, addDays };`, sandbox);
  return { sandbox, swListeners };
}

// ============================================================
// v3.267: 「タイムテーブルの確認を押すと対象のToDoリストのタスクに飛ぶのと
// 同じ仕様で、タスクの通知からアプリに飛んだ時も対象のタスクに飛ぶように」。
// プッシュ通知(sw.js)がnotificationclickで"?occ=<id>&d=<date>"付きで
// index.htmlを開く（アプリ未起動時）か、既に開いているタブへ
// postMessage({type:"go-to-occ", occId, date})する（起動中）の2経路がある。
// ここではindex.html側の受け口（起動時のURLクエリ読み取り／
// serviceWorkerのmessageリスナー）が正しくstateを更新することを確認する。
// ============================================================

// -------- 1. 起動時：通知からURLクエリ付きで開かれた場合 --------
{
  const { sandbox } = buildSandbox("?occ=abc123&d=2026-01-05");
  const T = sandbox.__t;
  ok("起動時の?occ=で今日タブ(today)が開く", T.state.tab === "today");
  ok("起動時の?occ=でToDoリスト(list)側が開く", T.state.todayView === "list");
  ok("起動時の?occ=で対象occurrenceがハイライト対象になる", T.state._highlightOccId === "abc123");
  ok("起動時の?d=で日付がその通知の日付に合わせられる", T.state.date === "2026-01-05");
}

// -------- 2. 起動時：クエリが無い通常起動は従来通り影響を受けない --------
{
  const { sandbox } = buildSandbox("");
  const T = sandbox.__t;
  ok("クエリが無い通常起動ではハイライト対象は無い", T.state._highlightOccId === null);
  ok("クエリが無い通常起動ではtodayViewは既定のtimelineのまま", T.state.todayView === "timeline");
}

// -------- 3. アプリが既に開いている状態：SWからのpostMessageで同じ処理 --------
{
  const { sandbox, swListeners } = buildSandbox("");
  const T = sandbox.__t;
  const handlers = swListeners["message"] || [];
  ok("serviceWorkerのmessageリスナーが登録されている", handlers.length > 0);
  handlers.forEach(fn => fn({ data: { type:"go-to-occ", occId:"xyz789", date:"2026-02-01" } }));
  ok("postMessage経由でも今日タブ(today)に切り替わる", T.state.tab === "today");
  ok("postMessage経由でもToDoリスト(list)側が開く", T.state.todayView === "list");
  ok("postMessage経由でも対象occurrenceがハイライト対象になる", T.state._highlightOccId === "xyz789");
  ok("postMessage経由でも日付がその通知の日付に合わせられる", T.state.date === "2026-02-01");
}

// -------- 4. タイムテーブル側の既存の「確認」ジャンプと同じ着地点を使っている --------
ok("goto-task-in-listと同じ着地点(todayView=list / _highlightOccId)を使っている",
  /notifOccId\)\{[\s\S]{0,300}state\.todayView = "list";[\s\S]{0,100}state\._highlightOccId = notifOccId/.test(src));

// ============================================================
// sw.js / push-server/worker.js 側はこのvmハーネスでは実行できない
// （Service Worker専用グローバル・Cloudflare Workers環境のため）。
// ソースレベルで、通知のペイロードにoccId/dateが載り、タップ時に
// それを使って deep link / postMessage することを確認する。
// ============================================================
const swSrc = fs.readFileSync(path.join(__dirname, "..", "sw.js"), "utf8");
const workerSrc = fs.readFileSync(path.join(__dirname, "..", "..", "push-server", "worker.js"), "utf8");

ok("sw.js: pushイベントでoccId/dateを通知自体のdataに持たせている",
  /showNotification\(data\.title[\s\S]{0,650}data:\s*\{\s*occId:\s*data\.occId/.test(swSrc));
ok("sw.js: notificationclickでoccId付きのURLを組み立てている",
  /notificationclick[\s\S]{0,300}index\.html\?occ="\s*\+\s*encodeURIComponent\(occId\)/.test(swSrc));
ok("sw.js: 既に開いているタブへはpostMessage({type:\"go-to-occ\",...})で伝える",
  /postMessage\(\{\s*type:\s*"go-to-occ"/.test(swSrc));

ok("worker.js: 時刻が来たタスク通知にtask.id・scheduleDateを渡している",
  /await send\(env, `\$\{task\.name\} の時間です`, sentKeyForTask, task\.id, scheduleDate\)/.test(workerSrc));
ok("worker.js: sendToAllがoccId/dateを受け取りpayloadのdataに載せている",
  /async function sendToAll\(env, body, tag, occId, date\)/.test(workerSrc) &&
  /occId:\s*occId \|\| null,\s*date:\s*date \|\| null/.test(workerSrc));

console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILURES`);
process.exit(fail ? 1 : 0);
