const fs = require("fs");
const path = require("path");

const swSrc = fs.readFileSync(path.join(__dirname, "..", "sw.js"), "utf8");

let fail = 0;
function ok(name, cond){
  if(cond){ console.log("PASS", name); } else { console.log("FAIL", name); fail++; }
}

// ============================================================
// v3.279: 「通知から着地したように見えるのにハイライトされない」との
// 報告で、index.html側のdbg()ログに着地処理関連のログが一切残って
// いなかった——ページが凍結/再生成されて反応できなかった以上、ページ側
// のログだけでは何が起きたか分からない。sw.js側（notificationclick/
// confirmLanding）が実際に何を試し、何が起きたかを、ページの生死に
// 関係なくpush-server(/notif-trace)へ記録するようにした。
// ============================================================

ok("trace()はPUSH_SERVER + /notif-traceへfire-and-forgetでPOSTする",
  /function trace\(occId, evt, extra\) \{[\s\S]{0,300}fetch\(PUSH_SERVER \+ "\/notif-trace"/.test(swSrc));

ok("notificationclick開始時にclickイベントを記録する",
  /const traces = \[\];[\s\S]{0,500}traces\.push\(trace\(occId, "click"/.test(swSrc));

ok("matchAll直後に、既存タブが見つかった数を記録する",
  /traces\.push\(trace\(occId, "matchAll", \{ totalClients: list\.length, focusableClients: focusable\.length \}\)\);/.test(swSrc));

ok("新規起動(フォーカス可能なタブが0件)分岐でも、openWindow結果をconfirmLanding経由で記録する",
  /if \(focusable\.length === 0\) \{[\s\S]{0,400}await confirmLanding\(client, occId, date, knownIds, traces\);/.test(swSrc));

ok("既存タブへのfocus直後を記録する",
  /await focusable\[0\]\.focus\(\);[\s\S]{0,1400}traces\.push\(trace\(occId, "focused", \{\}\)\);/.test(swSrc));

ok("navigate()の結果(成功/失敗)を毎ラウンド記録する",
  /traces\.push\(trace\(occId, "navigate-result", \{ delay, ok: !!navRes \}\)\);/.test(swSrc));

ok("postMessage送信の成否を毎ラウンド記録する",
  /c\.postMessage\(\{ type: "go-to-occ", occId, date \}\); traces\.push\(trace\(occId, "postMessage-sent", \{ delay \}\)\);/.test(swSrc));

ok("既存タブ側の最終的なACK結果を記録する",
  /const finalAcked = ackPromise \? await ackPromise : null;\s*\n\s*traces\.push\(trace\(occId, "existing-tab-ack-result", \{ acked: finalAcked \}\)\);/.test(swSrc));

ok("confirmLandingは、openWindow()で返ってきたclientが既知のタブの使い回しかどうかを記録する",
  /if \(traces\) traces\.push\(trace\(occId, "confirmLanding-start", \{ gotClient: !!client, clientIsKnown: !!\(client && knownIds && knownIds\.has\(client\.id\)\) \}\)\);/.test(swSrc));

ok("confirmLandingは各ラウンドのACK結果も記録する",
  /if \(traces\) traces\.push\(trace\(occId, "confirmLanding-round", \{ delay, acked: got \}\)\);/.test(swSrc));

ok("notificationclick全体の最後に、記録しきれていないtraceの送信完了を待つ",
  /await Promise\.allSettled\(traces\);\s*\n\s*\}\)\(\)\s*\n\s*\);\s*\n\s*\}\);/.test(swSrc));

console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILURES`);
process.exit(fail ? 1 : 0);
