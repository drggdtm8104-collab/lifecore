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
// アイコン＋文言を左詰めで並べるflexレイアウトに変更。
// v3.257: 「上に隙間があり下のタイムテーブルが透けて見える」「スクロールで
// 揺れる」との指摘で、個別の浮いたチップをやめ、.fab-menu自体を1枚の
// 不透明なカードにした。幅を揃える手段も、固定px（文言が変わるたび
// 測り直しが要る）から、「widthを指定しない絶対配置要素はshrink-to-fitで
// 一番広い子要素に合わせる」性質＋align-items:stretch（flexの既定値）に
// 変更——文言が増減しても自動的に揃う。「ひと段落」は独立ボタンに
// 切り出され、代わりに常設のキャンセル行が増えた。
const menuRule = html.match(/\.fab-menu\{([^}]*)\}/);
ok(".fab-menu rule exists", !!menuRule);
const menuBody = menuRule ? menuRule[1] : "";
ok(".fab-menu is now one opaque card (background+radius+shadow), not transparent floating chips", /background:/.test(menuBody) && /border-radius:/.test(menuBody) && /box-shadow:/.test(menuBody));
ok(".fab-menu no longer sets a per-item gap (gaps were how the timetable showed through)", !/\bgap:/.test(menuBody));
ok(".fab-menu does not set its own width (relies on shrink-to-fit + stretch to size to its widest row)", !/\bwidth:/.test(menuBody));

const rule = html.match(/\.fab-menu button\{([^}]*)\}/);
ok(".fab-menu button rule exists", !!rule);
const body = rule ? rule[1] : "";

ok(".fab-menu button no longer hardcodes its own fixed width (sizing now comes from the card)", !/\bwidth:/.test(body));
ok(".fab-menu button lays out icon + label in a row (flex)", /display:\s*flex/.test(body) && /align-items:\s*center/.test(body));
ok(".fab-menu button truncates safely if a future label is longer (ellipsis)", /text-overflow:ellipsis/.test(body) && /white-space:nowrap/.test(body) && /overflow:hidden/.test(body));
ok("rows are separated by a hairline divider, not a gap (no transparent slit between them)", /\.fab-menu button \+ button\{[^}]*border-top:1px solid var\(--hairline\)/.test(html));

// v3.257: now only 2 action items + a cancel row (ひと段落 moved to its own button)
ok("openFab() renders the two remaining menu items, not 'ひと段落' (moved out)", (() => {
  const m = html.match(/function openFab\(\)\{([\s\S]*?)\n\}/);
  if(!m) return false;
  const src = m[1];
  return /ToDoリストに追加/.test(src) && /予定を追加/.test(src) && !/<span>ひと段落<\/span>/.test(src);
})());
ok("openFab() adds a cancel row wired to close the menu", (() => {
  const m = html.match(/function openFab\(\)\{([\s\S]*?)\n\}/);
  if(!m) return false;
  const src = m[1];
  return /fab-menu-cancel/.test(src) && /キャンセル/.test(src) && /data-act="fab-toggle"/.test(src);
})());
ok("the previously-dead 'fab-toggle' dispatch case now has a live caller", /case "fab-toggle": FABM\.hidden \? openFab\(\) : closeFab\(\); break;/.test(html));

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
