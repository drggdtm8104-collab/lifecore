// LifeCore Service Worker — オフラインでもアプリの画面自体を開けるようにする。
//
// 更新のたびに CACHE_VERSION を変える（例: "v3.108" のようにAPP_VERSIONと合わせる）。
// 変えないと、古いキャッシュがいつまでも使われ続けて新しい版が反映されない。
const CACHE_VERSION = "v3.283";
const CACHE_NAME = "lifecore-" + CACHE_VERSION;

// 同一オリジンの、アプリを開くために最低限必要なファイルだけを事前キャッシュする。
// Googleフォントは別オリジン（CORSの都合や、必ず取得できる保証がないため）で、
// 取れなければブラウザの代替フォントで表示される——オフライン時の許容できる劣化。
const APP_SHELL = [
  "./",
  "./index.html",
  "./manifest.json",
  "./icon-192.png",
  "./icon-512.png",
];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).catch(() => {})
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      // v3.108より前の名前が付いたキャッシュ（旧バージョン）を掃除する
      const names = await caches.keys();
      await Promise.all(
        names.filter((n) => n !== CACHE_NAME).map((n) => caches.delete(n))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  // ページの読み込み（ナビゲーション）は「オンラインなら常に最新」を優先し、
  // 取得できたときだけキャッシュを更新する（ネット優先・オフライン時のみキャッシュ）。
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req, { cache: "no-store" })
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put("./index.html", copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match("./index.html"))
    );
    return;
  }

  // それ以外の同一オリジンのGET（manifest・アイコンなど）はキャッシュ優先。
  const url = new URL(req.url);
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(req).then((cached) => cached || fetch(req))
    );
  }
});

// ---------- プッシュ通知（Phase 4: 時間指定タスクの時刻ごとに個別送信。
//            本文の組み立てはサーバー側（push-server/worker.js）が行う） ----------

// v3.273: ブラウザが裏側で購読（endpoint）を無効化・ローテーションすることが
// あり、その場合サーバー側の古い購読はいずれ404/410で削除され、通知が
// 画面上は「オン」のまま静かに止まる。これを検知して自動で再購読する
// （index.html側の値をここにも複製——sw.jsはモジュールではなくindex.htmlの
// スコープを共有できないため）。
const PUSH_SERVER = "https://lifecore-push.dr-ggdtm8104.workers.dev";
const PUSH_VAPID_PUBLIC_KEY = "BJFN-ycxRb1dbd3z6gnDFF2rOaS705vyPdzuH1hWQhRYOtu1eOms2N2UuGpPkYcP7XmFsAR4tnlpBGoEANB7xL4";
const PUSH_SHARED_TOKEN = "9MH4lFLkkoLT8iS3fyC9UKnKdmQpWlDH";

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - base64String.length % 4) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const arr = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
  return arr;
}

self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const sub = await self.registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(PUSH_VAPID_PUBLIC_KEY),
        });
        await fetch(PUSH_SERVER + "/subscribe", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-LifeCore-Token": PUSH_SHARED_TOKEN },
          body: JSON.stringify(sub.toJSON()),
        });
      } catch (e) {}
    })()
  );
});

self.addEventListener("push", (event) => {
  let data = { title: "LifeCore", body: "" };
  try { if (event.data) data = event.data.json(); } catch (e) {}
  event.waitUntil(
    self.registration.showNotification(data.title || "LifeCore", {
      body: data.body || "",
      icon: "./icon-192.png",
      badge: "./icon-192.png",
      // tag指定: プッシュサービス側の再送などで同じ通知が複数回届いても、
      // 端末側では重複して積み重ならず1件の更新として扱われる。
      tag: data.tag || undefined,
      // v3.267: タイムテーブルの「確認」から対象タスクへ飛ぶのと同じ仕組みを
      // 通知タップでも使えるよう、occurrence id・日付を通知自体に持たせておく
      // （notificationclickで読み出す。worker.js側が無ければnullを送ってくる）。
      data: { occId: data.occId || null, date: data.date || null },
    })
  );
});

// v3.270: 「開いているタブ」に見えるものが、実際にはOSに凍結/終了され
// 反応しないことがある（iOSはバックグラウンドのPWAを短時間で終了させる
// ことがあり、経過時間が長いほど起きやすい）。navigate()・postMessageの
// どちらも「送った」ことしか分からず「届いて実際にジャンプできたか」は
// 分からないため、何分バックグラウンドだったかを推測するのではなく、
// ジャンプを適用したページ自身からの確認(ACK、index.html側で送信)を
// 一定時間待ち、来なければ「そのタブは死んでいた」とみなして新しい
// ウィンドウを開く——という結果ベースの確実な方式にする。
const pendingAcks = new Map();
function waitForAck(occId, timeoutMs) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => { pendingAcks.delete(occId); resolve(false); }, timeoutMs);
    pendingAcks.set(occId, () => { clearTimeout(timer); resolve(true); });
  });
}
self.addEventListener("message", (event) => {
  const occId = event.data && event.data.type === "go-to-occ-ack" && event.data.occId;
  const resolve = occId && pendingAcks.get(occId);
  if (resolve) { resolve(); pendingAcks.delete(occId); }
});

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

// v3.279: 通知タップ時、ページ側のdbg()ログに何も残らないまま「飛んだ
// ように見えるがハイライトされない」という、これまでの3経路（起動時
// クエリ・postMessage・同期後再スクロール）のどれにも該当しない報告が
// あった。ページが凍結/再生成されて反応できない場合、ページ側の
// ログ自体が当てにならない——sw.js側がこの関数の各分岐で実際に何を
// 観測したか（既存タブが見つかったか、navigate/postMessageが送れたか、
// ACKが来たか、openWindow()が本当に新しいクライアントを返したか等）を、
// ページの生死に関係なくpush-server側へ送って記録する（見るのはこちら
// 側からGET /notif-traceで取得する想定。ユーザー側の操作は不要）。
// 本処理の速度に影響しないよう個々には待たず、notificationclick全体が
// 終わる直前にまとめて待つ。
function trace(occId, evt, extra) {
  if (!occId) return Promise.resolve();
  return fetch(PUSH_SERVER + "/notif-trace", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-LifeCore-Token": PUSH_SHARED_TOKEN },
    body: JSON.stringify(Object.assign({ occId, evt }, extra || {})),
  }).catch(() => {});
}

// v3.274: 「ToDoリストのタスクに飛ばず、タイムテーブルにしか飛ばない」との
// 報告。これはアプリが全く開いていない状態（通知タップでの新規起動）で
// 一貫して起きていた——つまりURLの?occ=...クエリ自体が、起動後のページに
// 渡っていなかった可能性が高い（一部のブラウザ/OSでは、通知からの新規
// 起動時にclients.openWindow(url)へ渡したURLのクエリ文字列が保持されず、
// アプリ登録時のstart_url（クエリ無し）で開かれてしまうことがある）。
// URL頼みをやめ、新しく開いたウィンドウに対しても、既存タブと同じ
// postMessage+ACK方式で明示的にoccId/dateを伝える。新規ページは読み込みに
// 時間がかかりメッセージリスナーの準備が遅れることがあるため、一度だけ
// でなく間隔を空けて複数回試し、ACKが来た時点でやめる。
// v3.277: 既存タブ向けのリトライ（下のnotificationclick内）が全滅した
// 場合、この関数がさらに後から呼ばれる形になるため、両方の待ち時間が
// 単純に足し算される。これまでの値（4回×最大1200ms＝合計で最悪
// 約9.8秒）だと、既存タブ側の待ち時間（最悪約3秒）と合わせて
// notificationclickの処理全体が最悪13秒近くに達しており、モバイル
// ブラウザがバックグラウンドのService Worker処理に課す時間制限
// （機種やブラウザ、省電力状態によって変わり明文化されていないことが
// 多いが、数秒〜十数秒程度とされることが多い）に引っかかって処理が
// 途中で打ち切られ、どちらの手段も試し切る前に無反応のまま終わって
// いた可能性がある——「通知から飛んでも反応しない」が繰り返し再現して
// いた、これまで見落としていた原因。ラウンド数・各ラウンドの待ち時間を
// 詰め、この関数単体の最悪ケースを約9.8秒→約2.4秒に短縮した。
async function confirmLanding(client, occId, date, knownIds, traces) {
  if (!occId) return;
  // v3.279: openWindow()から渡されたclientが、実は新しいウィンドウではなく
  // 既存のタブを使い回しただけ（単一インスタンス運用のPWAで起こりうる）
  // かどうかをここで記録しておく——「新しいウィンドウとして確実にやり直せた」
  // のか「結局同じ（反応しない）タブのままだった」のかを区別するため。
  if (traces) traces.push(trace(occId, "confirmLanding-start", { gotClient: !!client, clientIsKnown: !!(client && knownIds && knownIds.has(client.id)) }));
  for (const delay of [0, 600, 1500]) {
    if (delay) await sleep(delay);
    // openWindow()がclientを返せなかった（null/未対応）場合に備え、
    // その時点で新しく現れたクライアントをmatchAllから探す。
    let target = client;
    if (!target) {
      const list = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      target = list.find((c) => "postMessage" in c && !(knownIds && knownIds.has(c.id)));
    }
    if (!target) continue;
    const ackPromise = waitForAck(occId, 700);
    try { target.postMessage({ type: "go-to-occ", occId, date }); } catch (e) {}
    const got = await ackPromise;
    if (traces) traces.push(trace(occId, "confirmLanding-round", { delay, acked: got }));
    if (got) return;
  }
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  let occId = event.notification.data && event.notification.data.occId;
  const date = event.notification.data && event.notification.data.date;
  // v3.282: 「通知バナーを直接タップしたのに着地処理の痕跡（trace()を
  // 含む）が1件も残らない」という、これまでと違う再現報告。trace()は
  // 「occIdがfalsyなら何もせず戻る」設計（不要なノイズを送らないため）
  // だったため、occId自体がOS側で失われていた場合は着地もログも両方
  // 無言で失敗する——という新しい失敗パターンがあり得ると分かった。
  // tag（サーバーが必ず`${task.id}:${task.time}`形式で設定）が残って
  // いれば、そこからidだけでも復元できないか試す。timeは"HH:MM"で
  // コロンを含むが、idを生成するuid()はコロンを含まない8文字のため、
  // 最初のコロンより前がid。dateは復元できないが、タスク時刻通知は
  // 常に当日分なので無くても実害は無い（index.html側の起動時クエリ
  // 処理・scrollToOcc()はdate無しでも現在表示中の日付から探す）。
  if (!occId && event.notification.tag) {
    const i = event.notification.tag.indexOf(":");
    if (i > 0) occId = event.notification.tag.slice(0, i);
  }
  const url = occId
    ? "./index.html?occ=" + encodeURIComponent(occId) + (date ? "&d=" + encodeURIComponent(date) : "")
    : "./index.html";
  // v3.279: 「ページが飛んだように見えるのにハイライトされない」との
  // 報告で、ページ側のdbg()ログに着地処理関連のログが一切残っていなかった
  // ——ページが凍結/再生成されて反応できなかった以上、ページ側のログは
  // 当てにならない。sw.js側で実際に何を試したか（分岐・各手段の結果）を
  // push-server経由で記録し、ページの生死に関係なく後から確認できるように
  // する。個々のtrace()は待たず（本処理の速度に影響させない）、
  // notificationclick全体の最後にまとめて待つ。
  const traces = [];
  // v3.282: tagからも復元できなかった場合でも、notificationclick自体は
  // 確実に発火した事実だけは記録に残す（trace()は占有IDが無いと何もしない
  // ため、occId代わりの使い捨てIDを渡す）。次に同じ現象が起きた時、
  // 「通知データが（tagごと）丸ごと失われていた」のか「そもそも発火して
  // いない」のかを区別できるようにするため。
  if (!occId) {
    trace("no-occid-" + Date.now(), "notificationclick-no-occid", { hadData: !!event.notification.data, hadTag: !!event.notification.tag, tag: event.notification.tag || null });
  }
  traces.push(trace(occId, "click", { date: date || null, recoveredFromTag: !(event.notification.data && event.notification.data.occId) && !!occId }));
  event.waitUntil(
    (async () => {
      const list = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const focusable = list.filter((c) => "focus" in c);
      traces.push(trace(occId, "matchAll", { totalClients: list.length, focusableClients: focusable.length }));

      // アプリが全く立ち上がっていない（開いているタブが無い）場合は、
      // 確認待ちをする相手がそもそも存在しないので、新規に開くだけでよい。
      // ただしv3.274: 開いた直後のクライアントに対しても、URLクエリが
      // 失われていた場合に備えてpostMessageで確実に伝える。
      if (focusable.length === 0) {
        if (!self.clients.openWindow) { await Promise.allSettled(traces); return; }
        const knownIds = new Set(list.map((c) => c.id));
        let client;
        try { client = await self.clients.openWindow(url); } catch (e) { traces.push(trace(occId, "openWindow-error", { msg: e && e.message })); }
        await confirmLanding(client, occId, date, knownIds, traces);
        await Promise.allSettled(traces);
        return;
      }

      // ACKの受け口を、実際にジャンプを試みる前に先に用意しておく
      // （送信後だと、極端に速いACKを取りこぼす可能性があるため）。
      // v3.277: この後さらにconfirmLanding()のフォールバックへ進む
      // 可能性があり、その待ち時間がここに単純加算される——
      // notificationclick全体の最悪ケースが長くなりすぎてモバイル
      // ブラウザのバックグラウンド処理時間制限に引っかからないよう、
      // ここでの待ち時間も詰める（3000ms→1500ms）。
      const ackPromise = occId ? waitForAck(occId, 1500) : null;
      let acked = false;
      if (ackPromise) ackPromise.then((got) => { acked = got; });

      await focusable[0].focus();
      // v3.268: v3.267はpostMessageだけに頼っていたが、裏で止まっていた
      // タブが実はOS側で既に終了していて（focus()で復帰はするが中身は
      // 再読み込みされる）、その再読み込み後のページにはまだ
      // メッセージリスナーが無く、postMessageが黙って失われる
      // ケースがあった——「通知から飛んでそのページに、行ける時と
      // 行けない時がある」の原因。navigate()ならタブが生きていても
      // 死んでいても、遷移先URL自体にoccId/dateが乗っているので、
      // index.html側の起動時クエリ処理で同じようにジャンプできる。
      // v3.269: navigate()は失敗しても例外を投げず、遷移しなかった
      // ことをnullの戻り値だけで示す場合がある（例: ページ側で
      // 遷移前の確認が必要な状態だった等）。v3.268はこれを戻り値を
      // 見ずに「成功」扱いしてしまい、結果どちらの手段も効かず、
      // 開いていたタブがそのまま（別のタブを表示したまま）という
      // 不具合になっていた——「また通知でアプリに飛んでもダメだった。
      // 今回は履歴のページに行った」との再現報告の原因。戻り値が
      // 本物のWindowClientであることまで確認する。
      // v3.275: 「裏でメモのページを開いていたが、飛んだ先も開いていた
      // ところそのまま」との再現報告。focus()の直後に一度だけ
      // navigate()/postMessageを試す今までの作りだと、ちょうどその瞬間
      // タブがOS側でまだ完全に復帰しきっていない（凍結から覚めきって
      // いない）場合、一度の試行がそのまま取りこぼされて終わっていた。
      // 新規起動時と同様、ACKが来るまで間隔を空けて複数回試すように
      // した方が確実——navigate()は一度truthyが取れたクライアントには
      // 二重に遷移させない（無駄な再読み込みを避ける）が、postMessageは
      // 毎回バックアップとして送る。
      traces.push(trace(occId, "focused", {}));
      const navigatedOk = new Map();
      for (const delay of [0, 250, 750]) {
        if (acked) break;
        if (delay) await sleep(delay);
        if (acked) break;
        for (const c of focusable) {
          if (!occId) continue;
          if (!navigatedOk.get(c) && "navigate" in c) {
            let navRes;
            try { navRes = await c.navigate(url); if (navRes) navigatedOk.set(c, true); }
            catch (e) { traces.push(trace(occId, "navigate-error", { delay, msg: e && e.message })); }
            traces.push(trace(occId, "navigate-result", { delay, ok: !!navRes }));
          }
          if ("postMessage" in c) {
            try { c.postMessage({ type: "go-to-occ", occId, date }); traces.push(trace(occId, "postMessage-sent", { delay })); }
            catch (e) { traces.push(trace(occId, "postMessage-error", { delay, msg: e && e.message })); }
          }
        }
      }

      // v3.270: navigate()もpostMessageも「送った」だけで、相手のタブが
      // 実際にそれを受け取って画面を切り替えられたとは限らない（凍結/
      // 終了していたタブには何も届かない）。一定時間内にACKが来なければ、
      // そのタブはあてにならなかったとみなし、新しいウィンドウを開いて
      // 確実にジャンプさせる。
      const finalAcked = ackPromise ? await ackPromise : null;
      traces.push(trace(occId, "existing-tab-ack-result", { acked: finalAcked }));
      if (ackPromise && !finalAcked && self.clients.openWindow) {
        const knownIds = new Set(list.map((c) => c.id));
        let client;
        try { client = await self.clients.openWindow(url); } catch (e) { traces.push(trace(occId, "openWindow-error", { msg: e && e.message })); }
        await confirmLanding(client, occId, date, knownIds, traces);
      }
      await Promise.allSettled(traces);
    })()
  );
});
