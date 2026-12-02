/* Film the "How to use this" walkthrough.
 *
 *   node tools/film-guide.mjs <framesDir> <fps> <seconds>
 *
 * Starts on the site so the help link is seen where it actually lives, follows it into the
 * guide, turns a few pages, then opens the full list of steps.
 */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import path from "node:path";
import net from "node:net";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = process.argv[2] || "/tmp/sp-guide";
const FPS = Number(process.argv[3] || 30);
const SECS = Number(process.argv[4] || 7);
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const SCALE = Number(process.env.SP_SCALE || 2);
const W = 1280, H = 800;

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });

const PORT = await freePort(), CDP_PORT = await freePort();
const profile = path.join("/tmp", `sp-guide-${process.pid}`);
const server = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "--directory", ROOT], { stdio: "ignore" });
const chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`,
  "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--force-color-profile=srgb",
  "--hide-scrollbars", "about:blank"], { stdio: "ignore" });
const shutdown = () => { try { server.kill(); } catch {} try { chrome.kill(); } catch {} try { fs.rmSync(profile, { recursive: true, force: true }); } catch {} };
process.on("exit", shutdown);

async function connect() {
  let targets;
  for (let i = 0; i < 60; i++) {
    try { targets = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json(); if (targets.some(t => t.type === "page")) break; } catch {}
    await sleep(250);
  }
  const page = targets.find(t => t.type === "page");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener("open", r, { once: true }));
  let id = 0; const waiting = new Map();
  ws.addEventListener("message", e => { const m = JSON.parse(e.data); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } });
  return (method, params = {}) => new Promise(res => { const n = ++id; waiting.set(n, res); ws.send(JSON.stringify({ id: n, method, params })); });
}
const send = await connect();
await send("Page.enable"); await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: SCALE, mobile: false });

const run = async (expr) => {
  const r = await send("Runtime.evaluate", { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
  if (r.result && r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails.exception || r.result.exceptionDetails));
  return r.result && r.result.result ? r.result.result.value : undefined;
};


const PW = "example books passphrase";
const BOOKS = { settings: { name: "The Scot Shop", type: "Nonprofit-supporting shop",
    goal: "the end-of-year check to the Sports Club", reserve: 40000, horizon: 90, caution: 60,
    big: 1500, dupDays: 3, categories: ["Inventory","Supplies","Payroll","Income taxes","Sales taxes",
    "End-of-year distribution: Sports Club","End-of-year distribution: management"],
    nextYearInv: 28000, mgmtPct: 20 },
  cash: [{ date: "2026-10-26", balance: 71450 }],
  sales: [{week:"2026-09-27",net:4180},{week:"2026-10-04",net:3150},{week:"2026-10-11",net:2240},
          {week:"2026-10-18",net:3870},{week:"2026-10-25",net:2960}],
  recurring: [{id:1,uid:"r1",name:"Payroll",cat:"Payroll",amount:5200,due:"2026-11-15",freq:"monthly",notes:""}],
  ledger: [{id:1,uid:"l1",date:"2026-10-02",vendor:"Nike",desc:"fall team order",cat:"Inventory",amount:4200,status:"paid",due:"",note:"",ok:true}],
  mgmt: [{id:1,uid:"m1",name:"Store manager",share:60}], nextId:2, nextRecId:2, nextMgmtId:2, deleted:{} };

const gotoURL = async (url, ready) => {
  await send("Page.navigate", { url });
  for (let i = 0; i < 100; i++) { await sleep(120); if (await run(`return ${ready};`).catch(() => false)) return; }
  throw new Error("did not load: " + url);
};

// --- open the site and unlock it, so the help link is shown in its real home ---
await gotoURL(`http://localhost:${PORT}/index.html`, "document.readyState==='complete' && !!window.SPSync");
await run("localStorage.clear(); return true;");
await gotoURL(`http://localhost:${PORT}/index.html`, "document.readyState==='complete' && !!window.SPSync");
await run(`const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(${JSON.stringify(PW)}, salt);
  const v = await sealVault(key, salt, ${JSON.stringify(BOOKS)});
  v.savedAt = new Date().toISOString();
  localStorage.setItem('silentPartner.vault', JSON.stringify(v)); return true;`);
await gotoURL(`http://localhost:${PORT}/index.html`, "document.readyState==='complete' && !!window.SPSync");
await run(`document.getElementById('unlockPw').value=${JSON.stringify(PW)};
  document.getElementById('unlockForm').dispatchEvent(new Event('submit',{cancelable:true,bubbles:true})); return true;`);
for (let i = 0; i < 80; i++) { await sleep(100); if (await run("return !document.body.classList.contains('locked');")) break; }

const clamp = (x,a,b) => Math.max(a, Math.min(b,x));
const seg = (t,t0,t1) => clamp((t-t0)/(t1-t0),0,1);

let onGuide = false;
const CLICKS = [
  [1.05, async () => {
      await gotoURL(`http://localhost:${PORT}/guide.html`, "document.readyState==='complete' && !!document.querySelector('.slide.on')");
      await run("localStorage.removeItem('silentPartner.guidePage'); return true;");
      onGuide = true;
  }],
  [2.70, async () => { await run("document.getElementById('nextBtn').click(); return true;"); }],
  [4.10, async () => { await run("document.getElementById('nextBtn').click(); return true;"); }],
  [5.30, async () => { await run("document.getElementById('contentsBtn').click(); return true;"); }],
];

// before the jump, draw the eye to the help link in the top bar
async function highlight(t) {
  const k = seg(t, 0.15, 0.95);
  const pulse = 0.55 + 0.45 * Math.sin(t * 7.5);
  await run(`const a = document.getElementById('helpLink'); if (!a) return true;
    a.style.transition='none';
    a.style.boxShadow='0 0 0 ${(3*k).toFixed(2)}px rgba(255,255,255,${(0.25+0.45*k*pulse).toFixed(3)})';
    a.style.borderRadius='8px';
    a.style.transform='scale(${(1+0.06*k).toFixed(3)})';
    return true;`);
}

const TOTAL = Math.round(FPS * SECS);
let next = 0;
console.log(`Filming ${TOTAL} frames at ${FPS} fps (${SECS}s, ${SCALE}x) into ${OUT}`);
for (let i = 0; i < TOTAL; i++) {
  const t = i / FPS;
  while (next < CLICKS.length && CLICKS[next][0] <= t) { await CLICKS[next][1](); next++; }
  if (!onGuide) await highlight(t);
  await run(`await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); return true;`);
  const res = await send("Page.captureScreenshot", { format: "png", fromSurface: true });
  if (!res.result || !res.result.data) throw new Error(`frame ${i}: no image`);
  fs.writeFileSync(path.join(OUT, String(i).padStart(5,"0") + ".png"), Buffer.from(res.result.data,"base64"));
  if (i % (FPS*2) === 0) console.log(`  ${t.toFixed(1)}s`);
}
console.log(`Done: ${TOTAL} frames`);
process.exit(0);
