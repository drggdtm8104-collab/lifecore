const fs = require("fs");
const path = require("path");
const vm = require("vm");

let fail = 0;
function ok(name, cond){
  if(cond){ console.log("PASS", name); } else { console.log("FAIL", name); fail++; }
}

// ============================================================
// v3.282: 「通知バナーを直接タップしたのに、sw.js側のtrace()記録が
// 1件も残らない」という新しい再現報告。trace()は「occIdがfalsyなら
// 何もしない」設計だったため、何らかの理由でevent.notification.data
// （occId/date）自体がOS側で失われていた場合、着地もログも両方
// 無言で失敗してしまう——という、これまで想定していなかった失敗
// パターンだと分かった。
//
// サーバーは常に通知のtagを`${task.id}:${task.time}`形式で設定して
// いる（プッシュサービス側の重複排信対策として元々存在する値）ため、
// data.occIdが無くてもtagからidだけは復元できるはず。復元したIDを
// occId代わりに使い、着地処理・trace記録の両方を続行できるように
// した。
// ============================================================

const rawSw = fs.readFileSync(path.join(__dirname, "..", "sw.js"), "utf8");

function buildSwSandbox(){
  const listeners = {};
  const openWindowCalls = [];
  const fetchCalls = [];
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
    fetch: async (url, opts) => {
      fetchCalls.push({ url, body: opts && opts.body ? JSON.parse(opts.body) : null });
      return { clone(){ return this; } };
    },
    URL, setTimeout, clearTimeout, console, Date,
  };
  vm.createContext(sandbox);
  vm.runInContext(rawSw, sandbox, { filename: "sw.js(test)" });
  return { self: self_, listeners, openWindowCalls, fetchCalls };
}

function fireNotificationClick(env, notificationData, tag){
  let waitUntilPromise = Promise.resolve();
  const event = {
    notification: { close(){}, data: notificationData, tag },
    waitUntil(p){ waitUntilPromise = p; },
  };
  (env.listeners["notificationclick"] || []).forEach(fn => fn(event));
  return waitUntilPromise;
}

(async () => {
  // -------- 1. data.occIdが無くても、tagからidを復元してopenWindowする --------
  const env1 = buildSwSandbox();
  env1.self.clients._list = [];
  await fireNotificationClick(env1, { occId: null, date: null }, "0c6f6031:07:30");
  ok("1. data.occIdが無くてもtagからidを復元してopenWindowする", env1.openWindowCalls.length === 1);
  ok("1. 復元したidがURLのocc=に使われる(時刻側のコロンに惑わされず最初のコロンまでで切る)",
    /occ=0c6f6031(&|$)/.test(env1.openWindowCalls[0] || ""));
  ok("1. dateは復元できないのでURLに&d=が付かない", !/[?&]d=/.test(env1.openWindowCalls[0] || ""));
  ok("1. 復元できた場合もtrace()記録が送られる(clickイベント)", env1.fetchCalls.some(c => c.body && c.body.evt === "click" && c.body.occId === "0c6f6031"));
  ok("1. clickイベントにtagから復元した旨のフラグが付く", env1.fetchCalls.some(c => c.body && c.body.evt === "click" && c.body.recoveredFromTag === true));

  // -------- 2. data.occIdが普通にある場合は、これまで通りそのまま使う --------
  const env2 = buildSwSandbox();
  env2.self.clients._list = [];
  await fireNotificationClick(env2, { occId: "aaaaaaaa", date: "2026-01-01" }, "aaaaaaaa:07:30");
  ok("2. data.occIdがあればそれをそのまま使う(tagでの復元を試みない)", /occ=aaaaaaaa(&|$)/.test(env2.openWindowCalls[0] || ""));
  ok("2. この場合はrecoveredFromTagがfalse", env2.fetchCalls.some(c => c.body && c.body.evt === "click" && c.body.recoveredFromTag === false));

  // -------- 3. data.occIdもtagも無い（完全にデータが失われた）場合 --------
  const env3 = buildSwSandbox();
  env3.self.clients._list = [];
  await fireNotificationClick(env3, { occId: null, date: null }, undefined);
  ok("3. 復元手段が無ければ、これまで通りクエリ無しのURLを開く", env3.openWindowCalls.length === 1 && !/[?]/.test(env3.openWindowCalls[0] || ""));
  ok("3. それでも『notificationclickは発火した』という事実だけは記録される(occId無しでも送られる専用trace)",
    env3.fetchCalls.some(c => c.body && c.body.evt === "notificationclick-no-occid"));

  console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILURES`);
  process.exit(fail ? 1 : 0);
})();
