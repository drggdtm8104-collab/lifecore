const fs = require("fs");
const path = require("path");

const src = fs.readFileSync(path.join(__dirname, "app.js"), "utf8");
const swSrc = fs.readFileSync(path.join(__dirname, "..", "sw.js"), "utf8");

let fail = 0;
function ok(name, cond){
  if(cond){ console.log("PASS", name); } else { console.log("FAIL", name); fail++; }
}

// ============================================================
// v3.268: 「通知から飛んでそのページに、行ける時と行けない時がある」
// というバグ報告への対応。v3.267の実装には、再現性のある2つの原因が
// あった:
//
// (A) index.html側: 通知タップでアプリが新規に起動した直後
//     （?occ=クエリ付き）、scrollToOcc()は起動時のローカルキャッシュ
//     だけを見て実行される。iOSはアプリを完全に閉じるとlocalStorageを
//     消す（既存のv3.88コメント参照）ため、その対象occurrenceがまだ
//     手元に無く、カードが見つからずスクロールできないことがあった。
//     クラウドからの同期（initDB→adoptFromDB）が完了した後、改めて
//     scrollToOcc()をやり直す必要がある。
//
// (B) sw.js側: アプリが既に開いている（と見える）タブに対しては
//     postMessageだけに頼っていたが、そのタブがOS側で実際には
//     終了していて、focus()で復帰する際に中身が再読み込みされる
//     ケースでは、再読み込み後のページにまだmessageリスナーが無く
//     postMessageが黙って失われる。navigate()を使えば、タブが生きて
//     いても死んでいても遷移先URL自体にoccId/dateが乗るので、
//     index.html起動時のクエリ処理で同じようにジャンプできる。
// ============================================================

// -------- (A) adoptFromDB側: 同期完了後にハイライト対象が残っていれば
//              scrollToOccをやり直す --------
ok("(A) adoptFromDBのrender成功後、_highlightOccIdが残っていればscrollToOccをやり直す",
  /adopt render OK`\); \}[\s\S]{0,700}if\(state\._highlightOccId\)\{[\s\S]{0,100}scrollToOcc\(state\._highlightOccId\)/.test(src));

// -------- (B) sw.js側: 既存クライアントへはnavigate()を試み、
//              postMessageはバックアップとして毎回送る（v3.275で、
//              navigated済みクライアントへのpostMessage送信も
//              「念のための保険」として残すよう変更——詳細はv3275の
//              専用テスト参照） --------
ok("(B) sw.js: notificationclickでnavigate()を優先して試みる",
  /if \(!navigatedOk\.get\(c\) && "navigate" in c\)[\s\S]{0,100}await c\.navigate\(url\)/.test(swSrc));
ok("(B) sw.js: postMessageはnavigate()の成否に関わらずバックアップとして送る",
  /if \("postMessage" in c\) \{[\s\S]{0,80}c\.postMessage\(\{ type: "go-to-occ", occId, date \}\);/.test(swSrc));
ok("(B) sw.js: フォールバック用のpostMessage経路自体はv3.267から維持されている",
  /postMessage\(\{\s*type:\s*"go-to-occ"/.test(swSrc));

console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILURES`);
process.exit(fail ? 1 : 0);
