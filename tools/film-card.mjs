/* Film tools/logo-card.html frame by frame.
 *
 *   node tools/film-card.mjs <framesDir> <fps> <seconds>
 *
 * The card draws itself from a time value, so each frame is asked for by name rather than
 * caught as it goes past. Nothing can drift.
 */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import path from "node:path";
import net from "node:net";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = process.argv[2] || "/tmp/sp-logo";
const FPS = Number(process.argv[3] || 30);
const SECS = Number(process.argv[4] || 3);
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const SCALE = Number(process.env.SP_SCALE || 2);
const W = 1280, H = 800;

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });

const PORT = await freePort(), CDP_PORT = await freePort();
const profile = path.join("/tmp", `sp-card-${process.pid}`);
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

await send("Page.navigate", { url: `http://localhost:${PORT}/tools/logo-card.html` });
for (let i = 0; i < 80; i++) {
  await sleep(150);
  if (await run("return document.readyState==='complete' && !!window.setTime && document.body.dataset.ready==='1';").catch(() => false)) break;
}

const TOTAL = Math.round(FPS * SECS);
console.log(`Filming ${TOTAL} frames at ${FPS} fps (${SECS}s, ${SCALE}x) into ${OUT}`);
for (let i = 0; i < TOTAL; i++) {
  const t = i / FPS;
  await run(`window.__t=${t}; window.setTime(${t});
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); return true;`);
  const res = await send("Page.captureScreenshot", { format: "png", fromSurface: true });
  if (!res.result || !res.result.data) throw new Error(`frame ${i}: no image`);
  fs.writeFileSync(path.join(OUT, String(i).padStart(5, "0") + ".png"), Buffer.from(res.result.data, "base64"));
}
console.log(`Done: ${TOTAL} frames`);
process.exit(0);
