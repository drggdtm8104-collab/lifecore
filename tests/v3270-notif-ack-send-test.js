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

function buildSandbox(searchStr, controller){
  const documentListeners = {};
  const elStore = { main: mkEl("main"), fab: mkEl(), fabMenu: mkEl(), sheet: mkEl("sheet") };
  const fakeDocument = {
    addEventListener(ev, fn){ (documentListeners[ev] = documentListeners[ev]||[]).push(fn); },
    getElementById(id){ if(!elStore[id]) elStore[id] = mkEl(id); return elStore[id]; },
    querySelector(sel){ return mkEl(); },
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
        controller,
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
  vm.runInContext(`globalThis.__t = { get state(){ return state; } };`, sandbox);
  return { sandbox, swListeners };
}

// ============================================================
// v3.270: sw.jsの通知タップ処理(notificationclick)は、既に開いている
// タブへnavigate()/postMessageを送った後、「実際にジャンプを適用
// できたか」をACK(確認メッセージ)で待つように変わった。これを受けて
// index.html側の2つの着地経路——(1)アプリ新規起動時のURLクエリ、
// (2)アプリ起動中のpostMessage受信——どちらも、ジャンプを適用した
// 直後にこのACKをsw.jsへ送り返すことを確認する。
// ============================================================

// -------- 1. 起動時：URLクエリ経由でジャンプした直後にACKを送る --------
{
  const controllerCalls = [];
  const controller = { postMessage(msg){ controllerCalls.push(msg); } };
  buildSandbox("?occ=abc123&d=2026-01-05", controller);
  ok("起動時のURLクエリ経由のジャンプ直後にACKを送る", controllerCalls.length === 1);
  ok("ACKの内容にoccIdが載っている", controllerCalls[0] && controllerCalls[0].type === "go-to-occ-ack" && controllerCalls[0].occId === "abc123");
}

// -------- 2. 起動時：controllerがまだ無い場合はエラーにならず、ACKも送らない --------
{
  const controllerCalls = [];
  // controllerをundefinedのままにする（まだこのSWに制御されていない状態を模す）
  buildSandbox("?occ=abc123", undefined);
  ok("controllerが無くても例外にならず起動できる", true);   // buildSandbox自体が例外を投げなければOK
}

// -------- 3. アプリが既に開いている状態：postMessage経由のジャンプ直後にACKを送る --------
{
  const controllerCalls = [];
  const controller = { postMessage(msg){ controllerCalls.push(msg); } };
  const { swListeners } = buildSandbox("", controller);
  const handlers = swListeners["message"] || [];
  handlers.forEach(fn => fn({ data: { type:"go-to-occ", occId:"xyz789", date:"2026-02-01" } }));
  ok("postMessage経由のジャンプ直後にもACKを送る", controllerCalls.length === 1);
  ok("ACKの内容にoccIdが載っている(postMessage経由)", controllerCalls[0] && controllerCalls[0].type === "go-to-occ-ack" && controllerCalls[0].occId === "xyz789");
}

// -------- 4. 通常起動（クエリ無し）ではACKは送られない --------
{
  const controllerCalls = [];
  const controller = { postMessage(msg){ controllerCalls.push(msg); } };
  buildSandbox("", controller);
  ok("通常起動ではACKを送らない", controllerCalls.length === 0);
}

console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILURES`);
process.exit(fail ? 1 : 0);
