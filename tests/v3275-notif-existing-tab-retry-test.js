const fs = require("fs");
const path = require("path");
const vm = require("vm");

let fail = 0;
function ok(name, cond){
  if(cond){ console.log("PASS", name); } else { console.log("FAIL", name); fail++; }
}

// ============================================================
// v3.275: 「裏でメモのページを開いていたが、飛んだ先も開いていたところ
// そのまま」との再現報告。v3.270〜v3.274までは、既に開いているタブに
// 対してfocus()を呼んだ直後に一度だけnavigate()/postMessageを試す
// 作りだった。そのタブがOS側で凍結されていて、ちょうどfocus()直後の
// タイミングではまだ完全に復帰しきっていない場合、その一度きりの
// 試行が取りこぼされると、3秒のACK待ちの間ずっと何も送られないまま
// タイムアウトしてしまう。
//
// 新規起動時の確認（confirmLanding、v3.274）と同じく、既存タブに対しても
// 間隔を空けて複数回試すようにした。navigate()は一度truthyが取れた
// クライアントには二重に遷移させない（無駄な再読み込みを避ける）が、
// postMessageは navigate() の成否に関わらず毎回バックアップとして送る
// （navigate()の戻り値だけを信用せず、最終的にはACKという結果で
// 判定する方針を一貫させる）。
// ============================================================

const rawSw = fs.readFileSync(path.join(__dirname, "..", "sw.js"), "utf8");
// テストだけ高速化する（本番のsw.js自体は変更しない）
// v3.277: notificationclick全体の最悪ケースの合計時間を詰めるため、
// 本番の遅延/ACK待ちの値が変わった。置き換え対象も合わせる。
const testSw = rawSw
  .replace("waitForAck(occId, 1500)", "waitForAck(occId, 60)")
  .replace("[0, 250, 750]", "[0, 15, 30]")
  .replace("[0, 600, 1500]", "[0, 5, 10]")
  .replace("waitForAck(occId, 700)", "waitForAck(occId, 15)");
if(!testSw.includes("[0, 15, 30]") || !testSw.includes("waitForAck(occId, 60)")){
  console.log("FAIL セットアップ: 置き換えに失敗した（sw.jsの形が変わっていないか確認）");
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

function mkClient({ navigateResult = "ok", firstAttemptsFail = 0 } = {}){
  const calls = { focus: 0, navigate: [], postMessage: [] };
  const c = { __calls: calls };
  c.focus = async () => { calls.focus++; };
  let navigateAttempts = 0;
  c.navigate = async (url) => {
    navigateAttempts++;
    calls.navigate.push(url);
    // 最初のfirstAttemptsFail回は「タブがまだ凍結から覚めきっていない」を
    // 模して、navigate()自体が何も起きず失敗する（nullを返す）。
    if(navigateAttempts <= firstAttemptsFail) return null;
    if(navigateResult === "null") return null;
    return { url };
  };
  c.postMessage = (msg) => { calls.postMessage.push(msg); };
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

(async () => {

  // -------- 1. 最初の試行では凍結から覚めず失敗、2回目の再試行で初めて
  //              navigate()が成功する → 新しいウィンドウは開かれない --------
  {
    const env = buildSwSandbox();
    const client = mkClient({ navigateResult: "ok", firstAttemptsFail: 1 });
    env.self.clients._list = [client];
    const p = fireNotificationClick(env, "occX", "2026-01-10");
    // 実機では、2回目以降の試行がページに実際に届いた時点でACKが返る。
    // ここではnavigate()が2回目で成功したタイミングでACKを模す。
    const waitForSecondTry = async () => {
      while(client.__calls.navigate.length < 2) await new Promise(r=>setTimeout(r,1));
      sendAck(env, "occX");
    };
    waitForSecondTry();
    await p;
    ok("1回目の試行が失敗しても、間隔を空けて複数回navigate()を再試行する", client.__calls.navigate.length >= 2);
    ok("再試行で成功すれば、新しいウィンドウは開かれない", env.openWindowCalls.length === 0);
  }

  // -------- 2. navigate()がずっとnullでも、postMessageは毎回バックアップ
  //              として送られ続ける --------
  {
    const env = buildSwSandbox();
    const client = mkClient({ navigateResult: "null" });
    env.self.clients._list = [client];
    await fireNotificationClick(env, "occY", "2026-01-11");
    ok("navigate()がずっと失敗する間、postMessageは複数回再試行される", client.__calls.postMessage.length >= 2);
    ok("最終的にACKが来なければ、新しいウィンドウを開いて確実にジャンプさせる", env.openWindowCalls.length === 1);
  }

  // -------- 3. navigate()が最初から成功しても、postMessageはバックアップ
  //              として送られる（navigate()の成否だけを信用しない） --------
  {
    const env = buildSwSandbox();
    const client = mkClient({ navigateResult: "ok" });
    env.self.clients._list = [client];
    const p = fireNotificationClick(env, "occZ", "2026-01-12");
    setTimeout(() => sendAck(env, "occZ"), 1);
    await p;
    ok("navigate()が成功済みのクライアントには、2回目以降navigate()を呼び直さない", client.__calls.navigate.length === 1);
    ok("ACKが届けば新しいウィンドウは開かれない", env.openWindowCalls.length === 0);
  }

  console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILURES`);
  process.exit(fail ? 1 : 0);
})();
