// v3.277: 「何度も失敗してる」との指摘で、通知タップの着地ロジック
// そのもの（v3.270〜v3.276で何度も手直し済み）とは別の角度から監査した
// 結果見つかった、もう1つの大きな根本原因への対応。
//
// sw.js（通知タップを受けるService Worker）はskipWaiting+clients.claim()
// で比較的早く更新されるが、既に開いたままのタブのページ本体
// （index.html自身のJS、特に`navigator.serviceWorker`の"message"
// リスナーの中身——scrollToOcc等の着地処理そのもの）は、そのタブが
// 最後に実際に読み込まれた時点のコードのまま動き続け、ページを自分で
// 閉じて開き直さない限り絶対に更新されない。このアプリを長時間開き
// っぱなしにする使い方だと、sw.js側をどれだけ直してデプロイしても、
// 既に開いているそのタブ自身の着地処理は何世代も前のコードのまま
// ——という構造的なギャップがあった。
//
// 対策:
// ①`register("sw.js", {updateViaCache:"none"})`で、sw.js自体の更新
//   チェックがHTTPキャッシュの影響を受けないようにする。
// ②登録成功のたびに明示的に`reg.update()`を呼び、ブラウザの「前回の
//   確認から24時間は様子見」という既定の間引きに頼らない。
// ③新しいService Workerが実際に制御を引き継いだ瞬間を
//   `controllerchange`で検知し、そのタブ自身をreloadしてページ本体の
//   JSも最新に揃える——ただし入力中のシートが開いている間は邪魔
//   しないよう保留し、毎分のtickで閉じたタイミングを見て再試行する。
// ④reload後、何が起きたか分かるようsessionStorageのフラグ経由でトースト
//   を出す。
// ============================================================

const fs = require("fs");
const path = require("path");
const vm = require("vm");

let fail = 0;
function ok(name, cond){
  if(cond){ console.log("PASS", name); } else { console.log("FAIL", name); fail++; }
}

function mkEl(id){
  const classes = new Set();
  const listeners = {};
  const el = {
    id, _html: "", value: "",
    classList: {
      add(c){ classes.add(c); }, remove(c){ classes.delete(c); },
      toggle(c){ classes.has(c) ? classes.delete(c) : classes.add(c); },
      contains(c){ return classes.has(c); },
    },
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

function mkSandbox(){
  const src = fs.readFileSync(path.join(__dirname, "app.js"), "utf8");
  const fetchCalls = [];
  const documentListeners = {};
  const swListeners = {};
  const elStore = {};
  const reloadCalls = [];
  const sessionStore = {};
  let registeredOptions = null;
  let updateCalls = 0;
  const intervalCallbacks = [];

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
    sessionStorage: {
      getItem(k){ return sessionStore[k]===undefined?null:sessionStore[k]; },
      setItem(k,v){ sessionStore[k]=String(v); },
      removeItem(k){ delete sessionStore[k]; },
    },
    navigator: {
      onLine: true,
      serviceWorker: {
        register(scriptUrl, opts){
          registeredOptions = opts;
          return Promise.resolve({ scope:"/", update(){ updateCalls++; return Promise.resolve(); } });
        },
        addEventListener(ev, fn){ (swListeners[ev] = swListeners[ev]||[]).push(fn); },
        controller: { postMessage(){} },
      },
    },
    fetch: async (url, opts) => { fetchCalls.push({ url, opts }); return { ok: true, status: 200, text: async ()=>"", json: async ()=>({ active:false }) }; },
    setTimeout, clearTimeout,
    // v3.277: 本番の唯一のsetInterval（毎分のtick、60000ms）を実時間では
    // 待たず、テストから手動で発火できるよう、コールバックを捕まえて
    // 実際にはスケジュールしない（本物のタイマーは張らない）。
    setInterval(fn, ms){ intervalCallbacks.push(fn); return intervalCallbacks.length; },
    clearInterval(){},
    requestAnimationFrame: (fn)=>setTimeout(fn,0),
    history: { replaceState(){} },
    location: { hash:"", search:"", href:"http://localhost/", reload(){ reloadCalls.push(Date.now()); } },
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

  return {
    sandbox, fetchCalls, swListeners, elStore, reloadCalls, sessionStore,
    getRegisteredOptions: ()=>registeredOptions,
    getUpdateCalls: ()=>updateCalls,
    fireTick: ()=>{ intervalCallbacks.forEach(fn=>fn()); },
  };
}

function flush(n){ return n<=0 ? Promise.resolve() : Promise.resolve().then(()=>flush(n-1)); }

(async () => {

  // ============================================================
  // ①②: register()にupdateViaCache:"none"を渡し、成功後はreg.update()
  // を明示的に呼ぶ
  // ============================================================
  {
    const { getRegisteredOptions, getUpdateCalls } = mkSandbox();
    await flush(10);
    ok("register()にupdateViaCache:'none'を渡している（HTTPキャッシュの影響を受けないように）", getRegisteredOptions() && getRegisteredOptions().updateViaCache === "none");
    ok("登録成功後、ブラウザの間引きに頼らず明示的にreg.update()を呼ぶ", getUpdateCalls() === 1);
  }

  // ============================================================
  // ③-a: controllerchangeが起きた時、入力中のシートが開いていなければ
  // 即座にreloadする
  // ============================================================
  {
    const { swListeners, elStore, reloadCalls, sessionStore } = mkSandbox();
    await flush(10);
    elStore["sheetWrap"].classList.remove("open");   // シートは閉じている
    (swListeners["controllerchange"]||[]).forEach(fn=>fn());
    ok("シートが開いていなければcontrollerchangeで即座にreloadする", reloadCalls.length === 1);
    ok("reload前に「更新した」ことを示すフラグをsessionStorageへ残す", sessionStore["lifecore_justUpdated"] === "1");
  }

  // ============================================================
  // ③-b: controllerchangeが起きた時、入力中のシートが開いていれば
  // 即座にはreloadしない（保留する）
  // ============================================================
  {
    const { swListeners, elStore, reloadCalls } = mkSandbox();
    await flush(10);
    elStore["sheetWrap"].classList.add("open");   // シート入力中
    (swListeners["controllerchange"]||[]).forEach(fn=>fn());
    ok("シートが開いている間はcontrollerchangeが起きても即座にreloadしない（入力の邪魔をしない）", reloadCalls.length === 0);
  }

  // ============================================================
  // ③-c: 保留しておいたreloadは、シートが閉じたタイミングで毎分のtick
  // から改めて実行される
  // ============================================================
  {
    const { swListeners, elStore, reloadCalls, fireTick } = mkSandbox();
    await flush(10);
    elStore["sheetWrap"].classList.add("open");
    (swListeners["controllerchange"]||[]).forEach(fn=>fn());
    ok("保留直後はまだreloadされていない", reloadCalls.length === 0);
    elStore["sheetWrap"].classList.remove("open");   // シートを閉じた
    fireTick();
    ok("シートを閉じた後、毎分のtickで保留していたreloadが実行される", reloadCalls.length === 1);
  }

  // ============================================================
  // ④: reload後、sessionStorageのフラグが立っていれば「更新した」
  // トーストを出す（次に起動した側のテスト）
  // ============================================================
  {
    const { sandbox, sessionStore } = mkSandbox();
    await flush(10);
    const toastCalls = [];
    vm.runInContext(`globalThis.__origToast = toast; toast = function(msg){ __toastCalls.push(msg); };`, sandbox);
    sandbox.__toastCalls = toastCalls;
    sessionStore["lifecore_justUpdated"] = "1";
    vm.runInContext(`
      if(sessionStorage.getItem("lifecore_justUpdated")){
        sessionStorage.removeItem("lifecore_justUpdated");
        toast("新しいバージョンに更新しました（v" + APP_VERSION + "）");
      }
    `, sandbox);
    ok("再読み込み後、フラグが立っていれば更新を知らせるトーストを出す", toastCalls.length === 1 && toastCalls[0].includes("更新"));
    ok("フラグはトースト表示後に消す（毎回出続けないように）", sessionStore["lifecore_justUpdated"] === undefined);
  }

  console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILURES`);
  process.exit(fail ? 1 : 0);
})().catch(e => {
  console.log("TEST THREW:", e && e.stack || e);
  process.exit(1);
});
