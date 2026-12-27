const fs = require("fs");
const path = require("path");

const src = fs.readFileSync(path.join(__dirname, "app.js"), "utf8");

let fail = 0;
function ok(name, cond){
  if(cond){ console.log("PASS", name); } else { console.log("FAIL", name); fail++; }
}

// ============================================================
// v3.278: 通知からの着地が何度も原因を特定できないまま失敗を繰り返して
// いたため、ロジック自体は変えず、どの段階まで進んだか・対象カードが
// 実際にDOM上で見つかったかを設定→デバッグログに残すようにした。
// 次に失敗した時、どこで止まったかを推測ではなく記録から判断できる
// ようにするのが目的。
// ============================================================

ok("scrollToOcc()はカードが見つかったかをbooleanで返す",
  /function scrollToOcc\(occId\)\{[\s\S]{0,200}return true;[\s\S]{0,100}return false;/.test(src));

ok("起動時(URLクエリ)のoccId有無・dateをdbgへ記録する",
  /dbg\(`\[notif\] boot v\$\{APP_VERSION\} query occ=\$\{notifOccId\|\|"\(none\)"\}/.test(src));

ok("起動時のscrollToOcc結果(found/tab/todayView)をdbgへ記録する",
  /const found = scrollToOcc\(notifOccId\);\s*\n\s*dbg\(`\[notif\] boot scrollToOcc found=\$\{found\}/.test(src));

ok("既存タブへのpostMessage受信時、occIdの有無をdbgへ記録する",
  /dbg\(`\[notif\] sw message received type=\$\{e\.data && e\.data\.type\} occId=\$\{occId\|\|"\(none\)"\}`\);/.test(src));

ok("既存タブでのscrollToOcc結果をdbgへ記録する",
  /const found = scrollToOcc\(occId\);\s*\n\s*dbg\(`\[notif\] sw message scrollToOcc found=\$\{found\}/.test(src));

ok("クラウド同期後の再scrollToOcc結果もdbgへ記録する",
  /const found = scrollToOcc\(state\._highlightOccId\);\s*\n\s*dbg\(`\[notif\] post-sync re-scroll occId=\$\{state\._highlightOccId\} found=\$\{found\}/.test(src));

console.log(fail === 0 ? "ALL PASS" : `${fail} FAILED`);
process.exit(fail === 0 ? 0 : 1);
