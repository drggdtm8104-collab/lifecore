const fs = require("fs");
const vm = require("vm");
const path = require("path");

const src = fs.readFileSync(path.join(__dirname, "app.js"), "utf8");

let fail = 0;
function ok(name, cond){
  if(cond){ console.log("PASS", name); } else { console.log("FAIL", name); fail++; }
}

function mkEl(id){
  const listeners = {};
  const classes = new Set();
  const el = {
    id, _html: "", value: "",
    classList: {
      add(c){ classes.add(c); },
      remove(c){ classes.delete(c); },
      toggle(c, force){
        const on = force===undefined ? !classes.has(c) : !!force;
        if(on) classes.add(c); else classes.delete(c);
        return on;
      },
      contains(c){ return classes.has(c); },
    },
    style: {}, dataset: {}, children: [],
    addEventListener(ev, fn){ (listeners[ev] = listeners[ev]||[]).push(fn); },
    querySelector(){ return mkEl(); },
    querySelectorAll(){ return []; },
    closest(){ return null; },
    appendChild(){}, remove(){}, focus(){}, select(){}, click(){},
    get innerHTML(){ return this._html; },
    set innerHTML(v){ this._html = v; },
    getAttribute(){ return null; }, setAttribute(){},
    __listeners: listeners,
  };
  return el;
}

const documentListeners = {};
const elStore = {};

const fakeDocument = {
  addEventListener(ev, fn){ (documentListeners[ev] = documentListeners[ev]||[]).push(fn); },
  getElementById(id){ if(!elStore[id]) elStore[id] = mkEl(id); return elStore[id]; },
  querySelector(){ return mkEl(); },
  querySelectorAll(){ return []; },
  createElement(){ return mkEl(); },
  body: mkEl(), documentElement: mkEl(),
};

const sandbox = {
  document: fakeDocument, window: {}, console,
  localStorage: (function(){
    let store = {};
    return {
      getItem(k){ return store[k]===undefined?null:store[k]; },
      setItem(k,v){ store[k]=String(v); },
      removeItem(k){ delete store[k]; },
    };
  })(),
  navigator: { onLine: true },
  fetch: async ()=>({ ok: true, status: 200, json: async()=>({ok:true}) }),
  setTimeout, clearTimeout, setInterval, clearInterval,
  requestAnimationFrame: (fn)=>setTimeout(fn,0),
  history: { replaceState(){} },
  location: { hash:"", search:"", href:"http://localhost/" },
  alert: ()=>{}, confirm: ()=>true,
  isSecureContext: true,
  visualViewport: undefined,
  performance: { now:()=>Date.now() },
  crypto: require("crypto").webcrypto || {
    randomUUID(){ return require("crypto").randomUUID(); },
    getRandomValues(arr){ return require("crypto").randomFillSync(arr); },
  },
  atob: (s) => Buffer.from(s, "base64").toString("binary"),
  Blob: function(parts, opts){ this.parts = parts; this.type = opts && opts.type; },
  URL: { createObjectURL(){ return "blob:fake"; }, revokeObjectURL(){} },
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
sandbox.addEventListener = function(){};
sandbox.removeEventListener = function(){};
sandbox.matchMedia = function(){ return { matches:false, addEventListener(){}, removeEventListener(){}, addListener(){}, removeListener(){} }; };

vm.createContext(sandbox);
try{
  vm.runInContext(src, sandbox, { filename: "app.js" });
}catch(e){
  console.log("SCRIPT THREW ON LOAD:", e.message);
  process.exit(1);
}
vm.runInContext(`globalThis.__t = {
  get db(){ return db; }, set db(v){ db=v; },
  get state(){ return state; }, render,
};`, sandbox);
const T = sandbox.__t;
const APP = elStore.app;

// ============================================================
// v3.255: 「色々な場所に散らばっているより、押しやすい場所にまとまっている
// 方がいい」との指摘で、スケジュールタブ限定のお試しとして、縦に離れていた
// 「ページの先頭へ」(.fab-top)を、＋(.fab)・ちょこっとメモ(.fab-note)と
// 同じ段へ下ろして横一列に並べる。APPに.fab-row-flatクラスを付け外しする
// だけで、CSS側で位置を切り替える。他タブでは従来の縦積みのまま。
// v3.256: 「上ボタンが一番右」との指摘で、横一列の中の並び順を変更。
// 右から ページの先頭へ(14px) → ＋(72px) → ちょこっとメモ(130px)。
// ＋のメニュー(.fab-menu)も＋と同じrightへ追従させている。
// v3.263: 「一番上に行くボタンは一番左側に移動して」との指摘で再度並び替え。
// 右から ＋(14px) → ちょこっとメモ(72px) → ひと段落(130px) → ページの先頭へ(188px)。
// ============================================================

T.state.tab = "today";
T.render();
ok("スケジュールタブではAPPに.fab-row-flatが付く", APP.classList.contains("fab-row-flat"));

T.state.tab = "tasks";
T.render();
ok("タスクタブでは.fab-row-flatが付かない（縦積みのまま）", !APP.classList.contains("fab-row-flat"));

T.state.tab = "notes";
T.render();
ok("メモタブでは.fab-row-flatが付かない", !APP.classList.contains("fab-row-flat"));

T.state.tab = "templates";
T.render();
ok("テンプレート画面では.fab-row-flatが付かない", !APP.classList.contains("fab-row-flat"));

T.state.tab = "history";
T.render();
ok("履歴タブでは.fab-row-flatが付かない", !APP.classList.contains("fab-row-flat"));

T.state.tab = "today";
T.render();
ok("スケジュールタブに戻ると再び.fab-row-flatが付く", APP.classList.contains("fab-row-flat"));

// -------- CSSの並び（v3.283: 右から＋・ひと段落・ちょこっとメモ・ページ先頭への順
//          ——「ひと段落とメモの位置を入れ替える」との指摘でv3.263時点から
//          .fab-note/.fab-hdのrightを入れ替えた）を検証 --------
const cssSrc = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const flatTopRule = cssSrc.match(/\.app\.fab-row-flat \.fab-top\{([^}]*)\}/);
const flatFabRule = cssSrc.match(/\.app\.fab-row-flat \.fab\{([^}]*)\}/);
const flatMenuRule = cssSrc.match(/\.app\.fab-row-flat \.fab-menu\{([^}]*)\}/);
const flatNoteRule = cssSrc.match(/\.app\.fab-row-flat \.fab-note\{([^}]*)\}/);
const fabHdRule = cssSrc.match(/\.fab-hd\{([^}]*)\}/);
ok(".fab-row-flat時、.fab-topは＋と同じ段（bottom:64px系）に下りる",
  !!flatTopRule && /bottom:calc\(64px/.test(flatTopRule[1]));
ok(".fab-row-flat時、.fab-topが一番左（right:188px）に来る",
  !!flatTopRule && /right:188px/.test(flatTopRule[1]));
ok(".fab-row-flat時、＋が一番右（right:14px）に来る",
  !!flatFabRule && /right:14px/.test(flatFabRule[1]));
ok(".fab-row-flat時、＋のメニューも一緒にright:14pxへずれる（＋の真上から外れないように）",
  !!flatMenuRule && /right:14px/.test(flatMenuRule[1]));
ok("ひと段落(.fab-hd)はその隣（right:72px）に来る",
  !!fabHdRule && /right:72px/.test(fabHdRule[1]));
ok(".fab-row-flat時、.fab-noteはその隣（right:130px、ページ先頭への1つ右）に来る",
  !!flatNoteRule && /right:130px/.test(flatNoteRule[1]));

// -------- 素朴な正規表現で本体CSSを拾っている既存テスト（v3226-qnote-test.js）が
// このオーバーライドを誤って本体だと誤認しないよう、本体ブロックより後ろに
// 置かれていることを確認する --------
const baseFabNoteIdx = cssSrc.indexOf(".fab-note{");
const overrideFabNoteIdx = cssSrc.indexOf(".app.fab-row-flat .fab-note{");
ok(".fab-row-flatのオーバーライドは.fab-note本体の宣言より後ろに書かれている",
  baseFabNoteIdx >= 0 && overrideFabNoteIdx > baseFabNoteIdx);

console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILURES`);
process.exit(fail ? 1 : 0);
