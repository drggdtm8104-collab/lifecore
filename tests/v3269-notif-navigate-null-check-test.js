const fs = require("fs");
const path = require("path");

const swSrc = fs.readFileSync(path.join(__dirname, "..", "sw.js"), "utf8");

let fail = 0;
function ok(name, cond){
  if(cond){ console.log("PASS", name); } else { console.log("FAIL", name); fail++; }
}

// ============================================================
// v3.269: 「また通知でアプリに飛んでもダメだった。今回は履歴のページに
// 行った」との再現報告。v3.268のnotificationclickは、既に開いている
// タブへclient.navigate(url)を試し、例外が出なければ「成功」として
// 扱っていた。しかしnavigate()は、遷移できなかった場合に例外を投げず
// nullを返すだけのことがある（例: ページ側で確認が必要な状態だった等）。
// v3.268のコードはこの戻り値を見ずに navigated=true にしてしまうため、
// 実際には何の遷移もpostMessageも起きず、開いていたタブが元の画面
// （この報告では「履歴」タブ）のまま変わらない——という不具合だった。
// navigate()の戻り値が本物のWindowClient（truthy）であることまで
// 確認し、そうでなければpostMessageへフォールバックするよう直した。
// ============================================================

// v3.275: 判定の形は変わった（navigatedOk Mapで成功済みクライアントを
// 覚えておく形）が、「navigate()の戻り値そのものを見て判定する」という
// ここでのポイントは変わらず維持されている。
// v3.279: 戻り値を診断用トレースにも残すため、await式が独立した文に
// なったが、「navResがtruthyな時だけnavigatedOk.set」という判定自体は
// 変わっていない。
ok("notificationclickはnavigate()の戻り値がtruthyな場合だけ成功扱いする（例外の有無だけで判定していない）",
  /if \(!navigatedOk\.get\(c\) && "navigate" in c\)[\s\S]{0,120}navRes = await c\.navigate\(url\); if \(navRes\) navigatedOk\.set\(c, true\);/.test(swSrc));

// 戻り値を見ない旧実装（例外さえ出なければnavigated=trueにしてしまう書き方）には
// 戻っていないことも確認しておく。
ok("navigate()成功の判定に、例外の有無だけに頼る書き方（await c.navigate(url); navigated = true;）が残っていない",
  !/await c\.navigate\(url\); navigated = true;/.test(swSrc));

// v3.275: postMessageは「navigate()が失敗した場合だけ」ではなく、
// 毎回バックアップとして送るようになった（詳細はv3275の専用テスト参照）。
ok("navigate()の成否に関わらず、postMessageもバックアップとして送る",
  /if \("postMessage" in c\) \{[\s\S]{0,80}c\.postMessage\(\{ type: "go-to-occ", occId, date \}\);/.test(swSrc));

console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILURES`);
process.exit(fail ? 1 : 0);
