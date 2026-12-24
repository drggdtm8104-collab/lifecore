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

ok("notificationclickはnavigate()の戻り値がtruthyな場合だけ成功扱いする（例外の有無だけで判定していない）",
  /let navigated = false;[\s\S]{0,60}if \("navigate" in c\)[\s\S]{0,80}navigated = !!\(await c\.navigate\(url\)\);/.test(swSrc));

// 戻り値を見ない旧実装（例外さえ出なければnavigated=trueにしてしまう書き方）には
// 戻っていないことも確認しておく。
ok("navigate()成功の判定に、例外の有無だけに頼る書き方（await c.navigate(url); navigated = true;）が残っていない",
  !/await c\.navigate\(url\); navigated = true;/.test(swSrc));

ok("navigate()が成功しなかった(nullを含む)場合は、従来通りpostMessageにフォールバックする",
  /if \(!navigated && "postMessage" in c\) c\.postMessage\(\{ type: "go-to-occ", occId, date \}\)/.test(swSrc));

console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILURES`);
process.exit(fail ? 1 : 0);
