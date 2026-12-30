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
const FABHD = elStore.fabHd;

// ============================================================
// v3.257: 「ひと段落を独立したひとつのボタンとして、スケジュールの
// メモの隣に置く」との指摘で、従来＋メニューの3項目目だった「ひと段落」
// を単体ボタン(#fabHd)に切り出した。ちょこっとメモ(#fabNote)と同じく
// スケジュール（today）タブ限定表示。
// ============================================================

T.state.tab = "today";
T.render();
ok("スケジュールタブでは#fabHdが表示される（hidden=false）", FABHD.hidden === false);

for(const tab of ["tasks", "notes", "templates", "history"]){
  T.state.tab = tab;
  T.render();
  ok(`${tab}タブでは#fabHdは隠れる（ちょこっとメモと同じ扱い）`, FABHD.hidden === true);
}

T.state.tab = "today";
T.render();
ok("スケジュールタブに戻ると再び#fabHdが表示される", FABHD.hidden === false);

// -------- CSS: ＋ボタンのすぐ隣、同じ58px間隔 --------
// v3.263: 「一番上に行くボタンは一番左側に移動して」で.fab-topが一番左の
// right:188pxへ動き、それまでその位置だったひと段落は1枠右のright:130pxに詰めた。
// v3.283: 「ひと段落とメモの位置を入れ替える」との指摘で、ひと段落は
// ＋の隣(right:72px)、ちょこっとメモがその隣(right:130px)に入れ替わった。
const cssSrc = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const fabHdRule = cssSrc.match(/\.fab-hd\{([^}]*)\}/);
ok(".fab-hd CSS rule exists", !!fabHdRule);
ok(".fab-hd sits one slot left of ＋ (right:72px = 14px + 58px pitch)", !!fabHdRule && /right:72px/.test(fabHdRule[1]));
ok(".fab-hd sits on the same row as the other FAB buttons (bottom:64px系)", !!fabHdRule && /bottom:calc\(64px/.test(fabHdRule[1]));
ok(".fab-hd shares the same stacking layer as the rest of the FAB family (z-index:45)", !!fabHdRule && /z-index:45/.test(fabHdRule[1]));
ok(".fab-hd is filled like .fab/.fab-note (primary background, on-primary icon)", !!fabHdRule && /background:var\(--primary\);color:var\(--on-primary\)/.test(fabHdRule[1]));

// -------- HTML: wired to open-hitodanraku directly, no menu detour --------
ok("#fabHd is a real <button> with aria-label='ひと段落' and data-act='open-hitodanraku'", /<button class="fab-hd" id="fabHd" hidden aria-label="ひと段落" data-act="open-hitodanraku">/.test(cssSrc));

console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILURES`);
process.exit(fail ? 1 : 0);
