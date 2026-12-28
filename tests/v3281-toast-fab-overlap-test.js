const fs = require("fs");
const html = fs.readFileSync("C:\\Users\\hirom\\Claude\\LifeCore\\app\\index.html", "utf8");

let fail = 0;
function ok(name, cond){
  if(cond){ console.log("PASS", name); } else { console.log("FAIL", name); fail++; }
}

// v3.281: 「新しいバージョンがあります」などのトースト（#toast）が、右下に
// 常駐する＋ボタン（.fab、bottom:64px・高さ48px→上端112px）の下に重なり、
// 横幅の広いメッセージの右側が隠れて読めなくなっていた。
// トーストのbottomを、＋系ボタン群の上端(112px)より確実に上へ動かした。
const toastRule = html.match(/#toast\{([^}]*)\}/);
ok("#toast rule exists", !!toastRule);
const toastBody = toastRule ? toastRule[1] : "";

const fabRule = html.match(/\n  \.fab\{([^}]*)\}/);
ok(".fab rule exists", !!fabRule);
const fabBody = fabRule ? fabRule[1] : "";

const fabBottomM = fabBody.match(/bottom:calc\((\d+)px/);
const fabHeightM = fabBody.match(/height:(\d+)px/);
const toastBottomM = toastBody.match(/bottom:calc\((\d+)px/);

ok(".fab has a numeric bottom offset", !!fabBottomM);
ok(".fab has a numeric height", !!fabHeightM);
ok("#toast has a numeric bottom offset", !!toastBottomM);

if(fabBottomM && fabHeightM && toastBottomM){
  const fabTop = parseInt(fabBottomM[1], 10) + parseInt(fabHeightM[1], 10);
  const toastBottom = parseInt(toastBottomM[1], 10);
  ok(`#toast's bottom (${toastBottom}px) clears .fab's top edge (${fabTop}px), so they no longer overlap vertically`,
    toastBottom >= fabTop);
}

console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILURES`);
process.exit(fail ? 1 : 0);
