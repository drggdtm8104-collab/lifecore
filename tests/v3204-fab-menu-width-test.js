const fs = require("fs");
const html = fs.readFileSync("C:\\Users\\hirom\\Claude\\LifeCore\\app\\index.html", "utf8");

let fail = 0;
function ok(name, cond){
  if(cond){ console.log("PASS", name); } else { console.log("FAIL", name); fail++; }
}

// v3.204: スケジュールタブの＋ボタン（openFab）で出る「ToDoリストに追加」
// 「予定を追加」「ひと段落」の3つのボタンは、文言の長さがそれぞれ違うため
// 幅がバラバラだった（align-items:flex-endで右端は揃うが左端が揃わない）。
// 一番長い「ToDoリストに追加」の実測幅(130.2px)+余白で幅を固定し、
// 全ボタンの横幅を揃えた。
// v3.222: 各ボタンにアイコンが付いたため、中央寄せの単一テキストから
// アイコン＋文言を左詰めで並べるflexレイアウトに変更——幅はアイコン分
// 広げた150pxに。横幅を揃える目的自体は変わらないので、幅固定と
// 省略(ellipsis)のテストはそのまま、中央寄せのテストだけflexレイアウトの
// 確認に置き換える。
// v3.257: 「ToDoリストに追加の上に隙間がある、スクロールで画面が揺れる」
// という指摘を、この＋メニュー自体の不具合と誤認し、個別チップを1枚の
// 不透明カードに作り替えていた。v3.258で、実際の対象は「ToDoリストに
// 追加」を開いた先のシート（sheetTodayPick、別のテストで検証）だったと
// 判明したため、この＋メニュー自体の見た目はv3.204〜v3.256時点の、個別の
// 固定幅チップに戻した。「ひと段落」を独立ボタン(.fab-hd)に切り出した点
// （項目が2つになったこと）はこの誤認とは無関係の、正しく指示された
// 変更なのでそのまま。
const rule = html.match(/\.fab-menu button\{([^}]*)\}/);
ok(".fab-menu button rule exists", !!rule);
const body = rule ? rule[1] : "";

ok(".fab-menu button has a fixed width (not sized to its own text)", /width:\s*1\d\dpx/.test(body));
ok(".fab-menu button lays out icon + label in a row (flex)", /display:\s*flex/.test(body) && /align-items:\s*center/.test(body));
ok(".fab-menu button truncates safely if a future label is longer (ellipsis)", /text-overflow:ellipsis/.test(body) && /white-space:nowrap/.test(body) && /overflow:hidden/.test(body));

// v3.257: now only 2 items remain (ひと段落 moved to its own button); the
// menu itself is back to individual floating chips (no card background, no
// cancel row added here — that request was really about a different sheet).
ok("openFab() renders the two remaining menu items, not 'ひと段落' (moved out)", (() => {
  const m = html.match(/function openFab\(\)\{([\s\S]*?)\n\}/);
  if(!m) return false;
  const src = m[1];
  return /ToDoリストに追加/.test(src) && /予定を追加/.test(src) && !/<span>ひと段落<\/span>/.test(src);
})());
ok(".fab-menu is back to individual floating chips (no card background), since the real gap/shake report was about a different screen", (() => {
  const menuRule = html.match(/\.fab-menu\{([^}]*)\}/);
  if(!menuRule) return false;
  return !/background:/.test(menuRule[1]) && /gap:8px/.test(menuRule[1]);
})());
ok("openFab() no longer adds a 'fab-menu-cancel' row (that fix belongs to sheetTodayPick, not here)", (() => {
  const m = html.match(/function openFab\(\)\{([\s\S]*?)\n\}/);
  if(!m) return false;
  return !/fab-menu-cancel/.test(m[1]);
})());

// v3.222/v3.257: the two remaining items still each have their own distinct icon
ok("openFab() wires each remaining item to its own icon constant", (() => {
  const m = html.match(/function openFab\(\)\{([\s\S]*?)\n\}/);
  if(!m) return false;
  const src = m[1];
  return /FAB_TASK_ICON/.test(src) && /FAB_PLAN_ICON/.test(src);
})());
ok("the two icon constants are each a distinct <svg>", (() => {
  return /const FAB_TASK_ICON = `<svg/.test(html)
    && /const FAB_PLAN_ICON = `<svg/.test(html);
})());
// v3.257: 「ひと段落」の独立ボタンはFAB_HD_ICON定数ではなく、他のFAB
// （.fab/.fab-top/.fab-note）と同じく静的HTMLにインラインでsvgを持つ。
// JS側から参照されなくなった定数は削除済みで、以後は再利用しない。
ok("FAB_HD_ICON constant was retired (its only use moved to a static inline <svg>)", !/const FAB_HD_ICON\s*=/.test(html));
ok("the standalone ひと段落 button (#fabHd) has its own inline <svg>, like the other static FAB buttons", /<button class="fab-hd" id="fabHd"[^>]*>\s*<svg/.test(html));

console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILURES`);
process.exit(fail ? 1 : 0);
