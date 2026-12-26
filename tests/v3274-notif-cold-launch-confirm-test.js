const fs = require("fs");
const path = require("path");
const vm = require("vm");

let fail = 0;
function ok(name, cond){
  if(cond){ console.log("PASS", name); } else { console.log("FAIL", name); fail++; }
}

// ============================================================
// v3.274: 「ToDoリストのタスクに飛ばず、タイムテーブルにしか飛ばない」
// との報告。いろんなパターンを検証した結果、再現していたのは一貫して
// 「アプリが全く開いていない状態（通知タップでの新規起動＝cold launch）」
// だった。これは、通知タップで新規にウィンドウを開く際、URLの
// ?occ=...クエリに起動後のページ側のJSが頼り切りだったため——一部の
// ブラウザ/OS環境では、clients.openWindow(url)に渡したURLのクエリ
// 文字列が、新規起動時には保持されずstart_url（クエリ無し）で開かれて
// しまうことがあり、そうなると起動時のnotifOccId分岐が一切発火せず、
// 既定状態（today タブ・timeline表示）のまま、というのが今回の
// シナリオに一致する。
//
// 対策: 新規に開いたウィンドウに対しても、既存タブの時と同じ
// postMessage+ACK方式で明示的にoccId/dateを伝えるようにした
// (`confirmLanding()`)。新規ページは読み込みに時間がかかりメッセージ
// リスナーの準備が遅れることがあるため、間隔を空けて複数回試す。
// openWindow()がクライアント参照を返せなかった場合に備え、
// matchAll()で新しく現れたクライアントを探すフォールバックも入れる。
// ============================================================

const rawSw = fs.readFileSync(path.join(__dirname, "..", "sw.js"), "utf8");
// テストだけ高速化する（本番のsw.js自体は変更しない）
// v3.277: notificationclick全体の最悪ケースの合計時間を詰めるため、
// 本番の遅延/ACK待ちの値が変わった。置き換え対象も合わせる。
let testSw = rawSw
  .replace("[0, 600, 1500]", "[0, 5, 10]")
  .replace("waitForAck(occId, 700)", "waitForAck(occId, 15)")
  .replace("waitForAck(occId, 1500)", "waitForAck(occId, 30)");
if(!testSw.includes("[0, 5, 10]") || !testSw.includes("waitForAck(occId, 15)") || !testSw.includes("waitForAck(occId, 30)")){
  console.log("FAIL セットアップ: 置き換えに失敗した（sw.jsの形が変わっていないか確認）");
  process.exit(1);
}

function buildSwSandbox({ openWindowReturns = "client", clientMessagable = true, appearAfterOpen = false } = {}){
  const listeners = {};
  const openWindowCalls = [];
  let newClient = null;
  const clientsObj = {
    _list: [],
    matchAll(){ return Promise.resolve(clientsObj._list.slice()); },
    openWindow(url){
      openWindowCalls.push(url);
      if(openWindowReturns === "throw") return Promise.reject(new Error("openWindow failed"));
      newClient = mkWindowClient({ messagable: clientMessagable });
      if(appearAfterOpen){
        // 少し遅れてmatchAllに現れる（実機でページがcontrolledになるまでの遅延を模す）
        setTimeout(() => { clientsObj._list.push(newClient); }, 8);
      } else {
        clientsObj._list.push(newClient);
      }
      if(openWindowReturns === "null") return Promise.resolve(null);
      return Promise.resolve(newClient);
    },
  };
  const self_ = {
    addEventListener(type, fn){ (listeners[type] = listeners[type] || []).push(fn); },
    skipWaiting(){},
    registration: { showNotification(){ return Promise.resolve(); } },
    clients: clientsObj,
    location: { origin: "https://example.test" },
  };
  const sandbox = {
    self: self_,
    caches: { open: async () => ({ addAll: async () => {}, put: async () => {}, match: async () => undefined }), keys: async () => [] },
    fetch: async () => ({ clone(){ return this; } }),
    URL, setTimeout, clearTimeout, console,
  };
  vm.createContext(sandbox);
  vm.runInContext(testSw, sandbox, { filename: "sw.js(test)" });
  return { self: self_, listeners, openWindowCalls, getNewClient: () => newClient };
}

function mkWindowClient({ messagable = true } = {}){
  const calls = { postMessage: [] };
  const c = { id: "new-client-" + Math.random(), __calls: calls };
  if(messagable){
    c.postMessage = (msg) => { calls.postMessage.push(msg); };
  }
  return c;
}

function fireNotificationClick(self_, listeners, data){
  const handlers = listeners["notificationclick"] || [];
  let waited;
  handlers.forEach(fn => fn({
    notification: { close(){}, data },
    waitUntil(p){ waited = p; },
  }));
  return waited;
}

function sendAck(self_, occId){
  const handlers = self_.__messageListeners || [];
  // messageリスナーはself.addEventListener("message", ...)で登録されている
}

(async () => {

  // -------- 1. 新規起動（cold launch）：openWindowがclientを返し、即ACKが来る --------
  {
    const { self: self_, listeners, openWindowCalls, getNewClient } = buildSwSandbox({ openWindowReturns: "client" });
    const waited = fireNotificationClick(self_, listeners, { occId: "occA", date: "2026-01-01" });
    // 新しく開いたクライアントが、postMessageを受け取った直後にACKを送り返す、を模す
    await new Promise(r => setTimeout(r, 1));
    const msgHandlers = listeners["message"] || [];
    const client = getNewClient();
    if(client.__calls.postMessage.length > 0){
      msgHandlers.forEach(fn => fn({ data: { type:"go-to-occ-ack", occId:"occA" } }));
    }
    await waited;
    ok("新規起動: openWindowを呼ぶ", openWindowCalls.length === 1 && openWindowCalls[0].includes("occ=occA"));
    ok("新規起動: 開いたクライアントへpostMessageでoccId/dateを送る", client.__calls.postMessage.some(m => m.type==="go-to-occ" && m.occId==="occA" && m.date==="2026-01-01"));
  }

  // -------- 2. 新規起動：openWindowがclientを返さない（null）→ matchAllで見つけて送る --------
  {
    const { self: self_, listeners, openWindowCalls, getNewClient } = buildSwSandbox({ openWindowReturns: "null", appearAfterOpen: true });
    const waited = fireNotificationClick(self_, listeners, { occId: "occB", date: null });
    await waited;
    const client = getNewClient();
    ok("openWindowがnullでも新規起動扱いになる", openWindowCalls.length === 1);
    ok("matchAllで後から現れたクライアントを見つけてpostMessageする", client && client.__calls.postMessage.some(m => m.type==="go-to-occ" && m.occId==="occB"));
  }

  // -------- 3. 新規起動：最初のpostMessageにはACKが来ず、再試行で初めて届く --------
  {
    const { self: self_, listeners, getNewClient } = buildSwSandbox({ openWindowReturns: "client" });
    const waited = fireNotificationClick(self_, listeners, { occId: "occC", date: "2026-01-02" });
    // 1回目の送信はACKを返さず無視し、2回目以降が来たらACKを送る、を模す
    const msgHandlers = listeners["message"] || [];
    let sentCount = 0;
    const checkAndAck = () => {
      const client = getNewClient();
      if(client && client.__calls.postMessage.length > sentCount){
        sentCount = client.__calls.postMessage.length;
        if(sentCount >= 2){
          msgHandlers.forEach(fn => fn({ data: { type:"go-to-occ-ack", occId:"occC" } }));
          return;
        }
      }
      setTimeout(checkAndAck, 3);
    };
    setTimeout(checkAndAck, 3);
    await waited;
    const client = getNewClient();
    ok("1回失敗しても複数回postMessageを再試行する", client && client.__calls.postMessage.length >= 2);
  }

  // -------- 4. 通常のプッシュ通知（occIdが無い）ではconfirmLandingは何もしない --------
  {
    const { self: self_, listeners, openWindowCalls, getNewClient } = buildSwSandbox({ openWindowReturns: "client" });
    const waited = fireNotificationClick(self_, listeners, { occId: null, date: null });
    await waited;
    const client = getNewClient();
    ok("occIdが無い通常通知はopenWindowだけ呼ぶ", openWindowCalls.length === 1);
    ok("occIdが無い通常通知ではpostMessageを送らない", client.__calls.postMessage.length === 0);
  }

  console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILURES`);
  process.exit(fail ? 1 : 0);
})();
