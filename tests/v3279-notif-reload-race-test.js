const fs = require("fs");
const path = require("path");

const src = fs.readFileSync(path.join(__dirname, "app.js"), "utf8");

let fail = 0;
function ok(name, cond){
  if(cond){ console.log("PASS", name); } else { console.log("FAIL", name); fail++; }
}

// ============================================================
// v3.279: 通知タップでタブが復帰した直後、ブラウザのService Worker更新
// 確認(controllerchange)が「go-to-occ」メッセージの着地処理と競合し、
// sw.js側はACKを受け取って成功と判断するのに、その直後のlocation.reload()
// が着地状態（ハイライト・画面）ごと消してしまうレースを塞ぐ。
// 「シートが開いている間はreloadを保留する」既存の仕組み(pendingSwReload)
// を、「通知ハイライト表示中(state._highlightOccId)」にも拡張した。
// ============================================================

ok("controllerchangeは、シートが開いているか通知ハイライト中ならreloadを保留する",
  /if\(SW\.classList\.contains\("open"\) \|\| state\._highlightOccId\)\{[\s\S]{0,300}pendingSwReload = true;\s*\n\s*return;\s*\n\s*\}/.test(src));

ok("保留した理由(sheetOpen/highlightOccId)をdbgへ記録する",
  /dbg\(`\[pwa\] controllerchange — deferring reload \(sheetOpen=\$\{SW\.classList\.contains\("open"\)\} highlightOccId=\$\{state\._highlightOccId\|\|"\(none\)"\}\)`\);/.test(src));

ok("保留せず即reloadする分岐は、シート非表示かつハイライト無しの時だけ到達する",
  /pendingSwReload = true;\s*\n\s*return;\s*\n\s*\}\s*\n\s*dbg\("\[pwa\] new service worker took control/.test(src));

ok("毎分tickでの再試行も、通知ハイライト表示中はreloadしない",
  /if\(pendingSwReload && !SW\.classList\.contains\("open"\) && !state\._highlightOccId\)\{/.test(src));

console.log(fail === 0 ? "ALL PASS" : `${fail} FAILED`);
process.exit(fail === 0 ? 0 : 1);
