const fs = require("fs");
const path = require("path");
const vm = require("vm");

let fail = 0;
function ok(name, cond){
  if(cond){ console.log("PASS", name); } else { console.log("FAIL", name); fail++; }
}

// ============================================================
// v3.270: 「アプリの開いてるページ、立ち上げてない、どれくらい時間
// 経ってる、など条件に応じて細かく調べて対策して」との指示。
//
// これまで（v3.267〜v3.269）は、「開いているタブに見えるもの」へ
// navigate()/postMessageを送った"つもり"で、実際にそのタブが反応した
// かどうかは一切確認していなかった。OSがバックグラウンドのタブを
// 凍結・終了させるタイミングは経過時間や端末の空きメモリ次第で、
// SW側からは「あと何分でタブが死ぬか」を知りようがない。
// そこで、結果で判定する方式に変えた: navigate()/postMessageを送った
// 後、そのタブ自身からの確認(ACK、index.html側がwindow着地後に送信)を
// 一定時間だけ待ち、来なければ「そのタブはあてにならなかった」とみなし
// 新しいウィンドウを開いて確実にジャンプさせる。
//
// sw.jsはService Worker専用グローバル（self.clients等）に依存するため、
// vmサンドボックスにそれらを模したモックを与えて実際に
// notificationclickハンドラを動かし、下記の条件分岐を確認する:
//   1. アプリが全く開いていない → 確認待ちをせず即openWindow
//   2. 開いているタブがあるが、ACKを返さない（＝死んでいた） → 一定時間
//      待った末にopenWindowで確実にジャンプさせる
//   3. 開いているタブがACKを返す（＝生きていた） → openWindowは呼ばれない
//   4. 開いているタブが複数ある → 全部にnavigate/postMessageを試す
//      （focus()は先頭の1つだけ）
// ============================================================

const rawSw = fs.readFileSync(path.join(__dirname, "..", "sw.js"), "utf8");
// テストだけ高速化するため、ACK待ちのタイムアウト(3000ms)を短縮した
// コピーを実行する（本番のsw.js自体はこの置き換えの影響を受けない）。
// v3.274: confirmLanding()（新規に開いたウィンドウへのpostMessage再試行）
// も実時間の待ち（最大3秒間隔×4回、各ACK待ち1200ms）を使うため、
// このテストでもあわせて短縮する。
// v3.277: 既存タブ向けのACK待ちが3000ms→1500ms、confirmLanding()側の
// 遅延/ACK待ちも短縮された（notificationclick全体の最悪ケースの
// 合計時間を詰めるため）。本番の値が変わったので置き換え対象も合わせる。
const testSw = rawSw
  .replace("waitForAck(occId, 1500)", "waitForAck(occId, 40)")
  .replace("[0, 600, 1500]", "[0, 5, 10]")
  .replace("waitForAck(occId, 700)", "waitForAck(occId, 20)");
if(testSw === rawSw){
  console.log("FAIL セットアップ: waitForAck(occId, 1500)の書き換えに失敗した（sw.jsの形が変わっていないか確認）");
  process.exit(1);
}

function buildSwSandbox(){
  const listeners = {};
  const openWindowCalls = [];
  const clientsObj = {
    _list: [],
    matchAll(){ return Promise.resolve(clientsObj._list); },
    openWindow(url){ openWindowCalls.push(url); return Promise.resolve({ url }); },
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
  return { self: self_, listeners, openWindowCalls };
}

function mkClient({ navigateResult = "ok", withNavigate = true, withPostMessage = true } = {}){
  const calls = { focus: 0, navigate: [], postMessage: [] };
  const c = { __calls: calls };
  c.focus = async () => { calls.focus++; };
  if(withNavigate){
    c.navigate = async (url) => {
      calls.navigate.push(url);
      if(navigateResult === "throw") throw new Error("navigate failed");
      if(navigateResult === "null") return null;
      return { url };
    };
  }
  if(withPostMessage){
    c.postMessage = (msg) => { calls.postMessage.push(msg); };
  }
  return c;
}

function fireNotificationClick(env, occId, date){
  let waitUntilPromise = Promise.resolve();
  const event = {
    notification: { close(){}, data: { occId, date } },
    waitUntil(p){ waitUntilPromise = p; },
  };
  (env.listeners["notificationclick"] || []).forEach(fn => fn(event));
  return waitUntilPromise;
}

function sendAck(env, occId){
  (env.listeners["message"] || []).forEach(fn => fn({ data: { type: "go-to-occ-ack", occId } }));
}

// -------- 1. アプリが全く開いていない → 確認待ちをせず即openWindow --------
(async () => {
  const env = buildSwSandbox();
  env.self.clients._list = [];
  await fireNotificationClick(env, "occA", "2026-01-01");
  ok("1. 開いているタブが無ければ即openWindowする", env.openWindowCalls.length === 1);
  ok("1. openWindowのURLにocc/dateが載っている", /occ=occA/.test(env.openWindowCalls[0]) && /d=2026-01-01/.test(env.openWindowCalls[0]));

  // -------- 2. 開いているタブがあるがACKを返さない（死んでいた）→ 待った末にopenWindow --------
  const env2 = buildSwSandbox();
  const deadClient = mkClient({ navigateResult: "null" });   // v3.269が直した「nullなのに成功扱い」の状況を再現
  env2.self.clients._list = [deadClient];
  await fireNotificationClick(env2, "occB", "2026-01-02");
  // v3.275: ACKが来ない間は間隔を空けて複数回postMessageを再試行するように
  // なったので、1回だけとは限らない——最低1回は送られていることを確認する。
  ok("2. navigate()がnullでもpostMessageへフォールバックしている", deadClient.__calls.postMessage.length >= 1);
  ok("2. ACKが来ないタブには、タイムアウト後にopenWindowで確実にジャンプさせる", env2.openWindowCalls.length === 1);

  // -------- 3. 開いているタブがACKを返す（生きていた）→ openWindowは呼ばれない --------
  const env3 = buildSwSandbox();
  const aliveClient = mkClient({ navigateResult: "ok" });
  env3.self.clients._list = [aliveClient];
  const p3 = fireNotificationClick(env3, "occC", "2026-01-03");
  // 実際のindex.html側は、ジャンプを適用した直後にACKを送り返す。
  // （sw.js側がpendingAcksへ登録し終えるのを確実に待つため、1ティック遅らせて送る）
  setTimeout(() => sendAck(env3, "occC"), 5);
  await p3;
  // v3.275: postMessageはnavigate()の成否に関わらず毎回バックアップとして
  // 送るようになった（navigate()だけを信用せず結果で確認する方針を、
  // postMessage側にも一貫させた）。ここでの本質的な確認は、ACKが届いた
  // 後は際限なく再試行し続けず、新しいウィンドウも開かないこと。
  ok("3. ACKが届いたタブには新しいウィンドウを開かない（二重に開かない）", env3.openWindowCalls.length === 0);

  // -------- 4. 開いているタブが複数ある → 全部に試すが、focus()は先頭だけ --------
  const env4 = buildSwSandbox();
  const c1 = mkClient({ navigateResult: "null" });
  const c2 = mkClient({ navigateResult: "null" });
  env4.self.clients._list = [c1, c2];
  const p4 = fireNotificationClick(env4, "occD", "2026-01-04");
  setTimeout(() => sendAck(env4, "occD"), 5);   // どちらか一方からでもACKが来れば十分
  await p4;
  ok("4. 複数タブがあれば全部にnavigate/postMessageを試す（1つ目）", c1.__calls.postMessage.length >= 1);
  ok("4. 複数タブがあれば全部にnavigate/postMessageを試す（2つ目）", c2.__calls.postMessage.length >= 1);
  ok("4. focus()は先頭の1つだけに呼ぶ", c1.__calls.focus === 1 && c2.__calls.focus === 0);
  ok("4. いずれかからACKが来れば新しいウィンドウは開かない", env4.openWindowCalls.length === 0);

  console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILURES`);
  process.exit(fail ? 1 : 0);
})();
