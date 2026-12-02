/* Break it on purpose: 50 real inputs through the real forms, in a real Chrome.
 *
 *   node tools/stress-test.mjs            # run everything
 *   node tools/stress-test.mjs --label before
 *
 * Every case is something a store manager could plausibly type. Each one has a single
 * pass/fail check written as "what a reasonable person would expect to happen". A FAIL
 * is therefore a real defect, not a trick.
 *
 * Writes tools/stress-results-<label>.json so the write-up can be built from the run
 * rather than from memory.
 */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import path from "node:path";
import net from "node:net";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const LABEL = (process.argv.includes("--label") ? process.argv[process.argv.indexOf("--label") + 1] : "run");

const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });
const PORT = await freePort();
const CDP_PORT = await freePort();
const BASE = `http://localhost:${PORT}`;
const profile = path.join("/tmp", `sp-stress-${process.pid}`);

const server = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "--directory", ROOT], { stdio: "ignore" });
const chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`,
  "--no-first-run", "--no-default-browser-check", "--disable-gpu", "about:blank"], { stdio: "ignore" });
const shutdown = () => { try { server.kill(); } catch {} try { chrome.kill(); } catch {} };
process.on("exit", shutdown);
process.on("SIGINT", () => { shutdown(); process.exit(130); });
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function connect() {
  let targets;
  for (let i = 0; i < 40; i++) {
    try { targets = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json(); if (targets.some(t => t.type === "page")) break; } catch {}
    await sleep(250);
  }
  const page = targets.find(t => t.type === "page");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener("open", r, { once: true }));
  let id = 0; const waiting = new Map(); const events = [];
  ws.addEventListener("message", e => {
    const m = JSON.parse(e.data);
    if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
    else if (m.method) events.push(m);
  });
  const send = (method, params = {}) => new Promise(res => { const n = ++id; waiting.set(n, res); ws.send(JSON.stringify({ id: n, method, params })); });
  return { send, events };
}
const cdp = await connect();
await cdp.send("Page.enable");
await cdp.send("Runtime.enable");
await cdp.send("Log.enable");

async function evaluate(expr) {
  const r = await cdp.send("Runtime.evaluate", { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
  if (r.result && r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 400));
  if (r.result && r.result.result && r.result.result.subtype === "error") throw new Error(r.result.result.description);
  return r.result && r.result.result ? r.result.result.value : undefined;
}
async function goto(url) {
  await cdp.send("Page.navigate", { url });
  for (let i = 0; i < 80; i++) { await sleep(150); const ok = await evaluate("return document.readyState === 'complete' && !!window.SPSync;").catch(() => false); if (ok) return; }
  throw new Error("page never finished loading");
}
const IGNORE = /favicon|api\.github\.com|401 \(/i;
let errSeen = 0;
const errors = () => cdp.events
  .filter(e => e.method === "Log.entryAdded" && e.params.entry.level === "error")
  .map(e => `${e.params.entry.text} [${e.params.entry.url || ""}]`)
  .concat(cdp.events.filter(e => e.method === "Runtime.exceptionThrown")
    .map(e => e.params.exceptionDetails.text + " " + (e.params.exceptionDetails.exception || {}).description))
  .filter(t => !IGNORE.test(t));
const newErrors = () => { const all = errors(); const fresh = all.slice(errSeen); errSeen = all.length; return fresh; };

// ---------------------------------------------------------------- bookkeeping
const results = [];
let pass = 0, fail = 0;
function rec(id, area, input, expected, ok, observed) {
  ok = !!ok;
  if (ok) pass++; else fail++;
  results.push({ id, area, input, expected, result: ok ? "PASS" : "FAIL", observed: String(observed ?? "").slice(0, 400) });
  console.log(`  ${ok ? "ok  " : "FAIL"} ${id}  ${input.slice(0, 72)}`);
  if (!ok) console.log(`        expected: ${expected}\n        observed: ${String(observed ?? "").slice(0, 300)}`);
}

// ---------------------------------------------------------------- fixtures
const PW = "a long passphrase for testing";
const makeVault = (stateExpr) => `
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(${JSON.stringify(PW)}, salt);
  const v = await sealVault(key, salt, ${stateExpr});
  v.savedAt = new Date().toISOString();
  localStorage.setItem('silentPartner.vault', JSON.stringify(v));
  return true;`;

async function unlock(pw = PW) {
  await evaluate(`document.getElementById('unlockPw').value = ${JSON.stringify(pw)};
    document.getElementById('unlockForm').requestSubmit();
    return true;`);
  for (let i = 0; i < 40; i++) { await sleep(150); if (await evaluate("return !document.body.classList.contains('locked');")) return true; }
  return false;
}

// A plausible Scot Shop at the start of December: one bank balance, four weeks of sales,
// one repeat bill. Nothing invented beyond what a real set of books would hold.
const BASE_STATE = `(() => { const s = freshState();
  s.settings.name = 'Scot Shop';
  s.settings.categories = SCOT_CATS.slice();
  s.settings.goal = 'the year-end check to the Sports Club';
  s.cash = [stamp({date:'2026-11-30', balance:18400})];
  s.sales = [{week:'2026-11-08',net:3100},{week:'2026-11-15',net:3400},{week:'2026-11-22',net:2900},{week:'2026-11-29',net:3200}].map(stamp);
  s.recurring = [fresh({id:1,name:'Credit card machine',cat:'Supplies',amount:95,due:'2026-12-15',freq:'monthly',notes:''})];
  s.nextRecId = 2;
  return s; })()`;

async function reset(stateExpr = BASE_STATE) {
  await evaluate("localStorage.clear(); return true;").catch(() => {});
  await goto(BASE + "/index.html");
  await evaluate(makeVault(stateExpr));
  await goto(BASE + "/index.html");
  if (!await unlock()) throw new Error("fixture would not unlock");
  await sleep(150);
}

// Fill a form the way a person does, then let the browser validate it the way a click would.
async function submitForm(formId, fields, tab, clearFirst) {
  const out = await evaluate(`
    ${tab ? `document.querySelector('[data-tab=${tab}]').click();` : ""}
    ${clearFirst ? `if (${JSON.stringify(formId)} === 'expenseForm') resetExpenseForm(); else document.getElementById(${JSON.stringify(formId)}).reset();` : ""}
    const F = ${JSON.stringify(fields)};
    for (const [k, v] of Object.entries(F)) {
      const el = document.getElementById(k);
      if (!el) continue;
      if (el.type === 'checkbox') { el.checked = !!v; el.dispatchEvent(new Event('change', {bubbles:true})); }
      else { el.value = v; el.dispatchEvent(new Event('input', {bubbles:true})); }
    }
    const form = document.getElementById(${JSON.stringify(formId)});
    const valid = form.checkValidity();
    const blocked = [...form.elements].filter(e => e.willValidate && !e.checkValidity()).map(e => e.id + ': ' + e.validationMessage);
    if (valid) form.requestSubmit();
    return { valid, blocked };`);
  await sleep(350);
  return out;
}
const toastText = () => evaluate("const t=document.getElementById('toast'); return t ? t.textContent : '';");
const text = sel => evaluate(`const e=document.querySelector(${JSON.stringify(sel)}); return e ? e.textContent.replace(/\\s+/g,' ').trim() : null;`);

const run = []; // filled below, executed in order

// ============================================================ A. Getting in
run.push(async () => {
  console.log("\nA. Getting in");
  await reset();
  rec("A1", "Getting in", 'Correct password "a long passphrase for testing" at the lock screen',
    "The books open", await evaluate("return !document.body.classList.contains('locked');"),
    "unlocked, business name shows: " + await text("#bizName"));

  await goto(BASE + "/index.html");
  await evaluate("document.getElementById('unlockPw').value='scotshop'; document.getElementById('unlockForm').requestSubmit(); return true;");
  await sleep(1200);
  const locked = await evaluate("return document.body.classList.contains('locked');");
  const err = await text("#unlockErr");
  rec("A2", "Getting in", 'Wrong password "scotshop"',
    "Stays locked and says the password is wrong", locked && err && err.length > 3, `locked=${locked}, message=${JSON.stringify(err)}`);

  await goto(BASE + "/index.html");
  await evaluate(`document.getElementById('unlockPw').value=${JSON.stringify(PW + " ")}; document.getElementById('unlockForm').requestSubmit(); return true;`);
  await sleep(1500);
  const openedWithSpace = await evaluate("return !document.body.classList.contains('locked');");
  rec("A3", "Getting in", 'Right password with a trailing space (what an iPad autocomplete adds): "a long passphrase for testing "',
    "Trailing whitespace is trimmed and the books open, as on most login forms", openedWithSpace,
    openedWithSpace ? "opened" : "refused; message: " + await text("#unlockErr"));

  await goto(BASE + "/index.html");
  const emptyPw = await evaluate("document.getElementById('unlockPw').value=''; const f=document.getElementById('unlockForm'); const v=f.checkValidity(); if(v) f.requestSubmit(); return {v, locked: document.body.classList.contains('locked')};");
  rec("A4", "Getting in", "Empty password, pressed Unlock",
    "Nothing happens, still locked, no error thrown", emptyPw.v === false && emptyPw.locked, JSON.stringify(emptyPw));
});

// ============================================================ B. Logging expenses
run.push(async () => {
  console.log("\nB. Logging an expense");
  await reset();

  await submitForm("expenseForm", { exDate: "2026-11-28", exVendor: "Nike", exDesc: "Fall team order", exCat: "Inventory", exAmount: "400", exStatus: "paid" }, "expenses");
  rec("B1", "Expenses", 'Nike / "Fall team order" / Inventory / $400 / Paid / 28 Nov 2026',
    "Saved, no flag, shows in the ledger", await evaluate("return state.ledger.length===1 && state.ledger[0].amount===400 && state.ledger[0].ok===true;"),
    "ledger=" + await evaluate("return JSON.stringify(state.ledger.map(r=>({v:r.vendor,a:r.amount,ok:r.ok})));"));

  const comma = await submitForm("expenseForm", { exDate: "2026-11-29", exVendor: "Varsity Brands", exDesc: "Hoodie restock", exCat: "Inventory", exAmount: "1,250.00", exStatus: "paid" }, "expenses");
  const commaRow = await evaluate("return JSON.stringify(state.ledger.find(r=>r.vendor==='Varsity Brands')||null);");
  rec("B2", "Expenses", 'Amount typed the way it is written on the invoice: "1,250.00"',
    "The $1,250 she typed is kept, not silently thrown away",
    /"amount":1250/.test(commaRow), `saved row: ${commaRow}; browser validity=${comma.valid}; toast=${await toastText()}`);

  const nNeg = await evaluate("return state.ledger.length;");
  const neg = await submitForm("expenseForm", { exDate: "2026-11-29", exVendor: "Refund from Nike", exDesc: "Returned 6 shirts", exCat: "Inventory", exAmount: "-120", exStatus: "paid" }, "expenses", true);
  const negSaved = await evaluate("return state.ledger.some(r => r.amount < 0);");
  rec("B3", "Expenses", 'A refund entered as a negative amount: -120',
    "Refused with an explanation; not silently banked as a negative expense",
    !negSaved && await evaluate("return state.ledger.length;") === nNeg,
    `browser blocked = ${!neg.valid}${neg.blocked.length ? " (" + neg.blocked.join("; ") + ")" : ""}; toast = ${JSON.stringify(await toastText())}; negative row saved = ${negSaved}`);

  let n = await evaluate("return state.ledger.length;");
  await submitForm("expenseForm", {}, "expenses", true);
  rec("B4", "Expenses", "Pressed Save expense with every box empty",
    "Nothing saved, told what is missing",
    await evaluate("return state.ledger.length;") === n && /at least/i.test(await toastText()),
    `rows ${n} before and ${await evaluate("return state.ledger.length;")} after, toast=${JSON.stringify(await toastText())}`);

  n = await evaluate("return state.ledger.length;");
  await submitForm("expenseForm", { exDate: "2026-12-01" }, "expenses", true);
  rec("B5", "Expenses", "Only a date, nothing else (she got interrupted mid-entry)",
    "Nothing saved, told what is missing",
    await evaluate("return state.ledger.length;") === n && /at least/i.test(await toastText()),
    `rows ${n} before and ${await evaluate("return state.ledger.length;")} after, toast=${JSON.stringify(await toastText())}`);

  await submitForm("expenseForm", { exDate: "2026-11-30", exVendor: "Nike", exDesc: "Fall team order", exCat: "Inventory", exAmount: "400", exStatus: "paid" }, "expenses", true);
  rec("B6", "Expenses", "The same Nike $400 invoice entered twice, two days apart",
    "Flagged as a possible duplicate before it is counted twice",
    /possible duplicate/i.test(await evaluate("return JSON.stringify(flagsFor(state.ledger[state.ledger.length-1]));")),
    await evaluate("return JSON.stringify(flagsFor(state.ledger[state.ledger.length-1]));"));

  await reset();
  await submitForm("expenseForm", { exDate: "2026-12-01", exVendor: "🏈", exDesc: "Footballs for the display", exCat: "Inventory", exAmount: "50", exStatus: "paid" }, "expenses");
  await submitForm("expenseForm", { exDate: "2026-12-01", exVendor: "☕", exDesc: "Coffee for the staff", exCat: "Supplies", exAmount: "50", exStatus: "paid" }, "expenses");
  const emojiFlags = await evaluate("return JSON.stringify(flagsFor(state.ledger[1]));");
  rec("B7", "Expenses", 'Two different vendors typed as emoji only — "🏈" $50 and "☕" $50, same day',
    "Two different shops, so no duplicate warning", !/duplicate/i.test(emojiFlags), `flags on the second row: ${emojiFlags}`);

  await reset();
  await submitForm("expenseForm", { exDate: "2026-12-01", exVendor: "Varsity Brands", exDesc: "Spring inventory deposit", exCat: "Inventory", exAmount: "4200", exStatus: "paid" }, "expenses");
  rec("B8", "Expenses", "A $4,200 inventory payment (over the $1,000 confirm threshold)",
    "Flagged as a big expense for her to confirm", /big expense/i.test(await evaluate("return JSON.stringify(flagsFor(state.ledger[0]));")),
    await evaluate("return JSON.stringify(flagsFor(state.ledger[0]));"));

  await reset();
  await submitForm("expenseForm", { exDate: "2026-12-01", exVendor: "State of Virginia", exDesc: "Sales tax owed", exCat: "Sales taxes", exAmount: "9000", exStatus: "unpaid", exDue: "2029-06-30" }, "expenses");
  const safeFar = await text("#heroSafe");
  await evaluate("state.ledger=[]; save(); renderAll(); return true;");
  await sleep(250);
  const safeNone = await text("#heroSafe");
  rec("B9", "Expenses", "An unpaid $9,000 bill that is not due until June 2029, with the look-ahead set to 90 days",
    "A bill due in two and a half years does not reduce today's safe-to-spend number", safeFar === safeNone,
    `with the 2029 bill: ${safeFar}; without it: ${safeNone}`);

  await reset();
  await submitForm("expenseForm", { exDate: "2027-08-01", exVendor: "Nike", exDesc: "Next August's order, prepaid on the calendar", exCat: "Inventory", exAmount: "5000", exStatus: "paid" }, "expenses");
  const safeFuture = await text("#heroSafe");
  await evaluate("state.ledger=[]; save(); renderAll(); return true;");
  await sleep(250);
  rec("B10", "Expenses", "An expense dated 1 Aug 2027 marked Paid (she typed the wrong year)",
    "Money that has not left the bank yet should not come off today's number", safeFuture === await text("#heroSafe"),
    `with the 2027 row: ${safeFuture}; without it: ${await text("#heroSafe")}`);

  await reset();
  await submitForm("expenseForm", { exDate: "2026-12-01", exVendor: `<img src=x onerror="document.title='broken'">`, exDesc: "Testing the box", exCat: "Supplies", exAmount: "25", exStatus: "paid" }, "expenses");
  rec("B11", "Expenses", 'A vendor name pasted in with HTML in it: <img src=x onerror="document.title=\'broken\'">',
    "Shown as plain text, no code runs", await evaluate("return document.title !== 'broken' && document.getElementById('ledgerTable').querySelectorAll('img').length === 0;"),
    "page title is now: " + await evaluate("return document.title;"));

  await reset();
  await submitForm("expenseForm", { exDate: "2026-12-01", exVendor: "Herff Jones", exDesc: "Class rings order", exCat: "Inventory", exAmount: "800", exStatus: "paid", exDeposit: true, exBalance: "", exBalanceDue: "2027-01-15" }, "expenses");
  rec("B12", "Expenses", "An $800 deposit with the remaining balance left blank",
    "A follow-up bill is created and flagged, so the rest is not forgotten",
    await evaluate("return state.ledger.length===2 && /balance/i.test(state.ledger[1].desc) && flagsFor(state.ledger[1]).length>0;"),
    await evaluate("return JSON.stringify(state.ledger.map(r=>({d:r.desc,a:r.amount,f:flagsFor(r)})));"));

  await reset();
  await submitForm("expenseForm", { exDate: "2026-12-01", exVendor: "Sysco", exDesc: "Concession stock", exCat: "Inventory", exAmount: "", exStatus: "paid", exNote: "amount smudged on the slip" }, "expenses");
  const beforeEdit = await evaluate("return flagsFor(state.ledger[0]).length;");
  await evaluate("editExpense(state.ledger[0].id); return true;");
  await submitForm("expenseForm", { exAmount: "212.40", exNote: "" });
  rec("B13", "Expenses", "Logged with the amount unreadable, then edited later to $212.40 with the note cleared",
    "The flag clears once the missing detail is filled in", beforeEdit > 0 && await evaluate("return state.ledger[0].amount===212.4 && flagsFor(state.ledger[0]).length===0;"),
    `flags before: ${beforeEdit}, after: ${await evaluate("return JSON.stringify(flagsFor(state.ledger[0]));")}, amount: ${await evaluate("return state.ledger[0].amount;")}`);

  await evaluate("window.confirm = () => true; document.querySelector('[data-del=\"'+state.ledger[0].id+'\"]').click(); return true;");
  await sleep(300);
  rec("B14", "Expenses", "Pressed ✕ on that row and confirmed the delete",
    "Gone, and it stays gone after a sync", await evaluate("return state.ledger.length===0 && Object.keys(state.deleted||{}).length===1;"),
    `rows=${await evaluate("return state.ledger.length")}, tombstones=${await evaluate("return Object.keys(state.deleted||{}).length")}`);

  await reset();
  await submitForm("expenseForm", { exDate: "2026-12-01", exVendor: "A".repeat(600), exDesc: "Long name test", exCat: "Supplies", exAmount: "10", exStatus: "paid" }, "expenses");
  rec("B15", "Expenses", "A vendor name 600 characters long (a paste accident)",
    "Saved and displayed without the table breaking out of the page",
    await evaluate("return state.ledger.length===1 && document.documentElement.scrollWidth <= window.innerWidth + 2;"),
    `page width ${await evaluate("return document.documentElement.scrollWidth")} vs window ${await evaluate("return window.innerWidth")}`);
});

// ============================================================ C. Bank balance and sales
run.push(async () => {
  console.log("\nC. Bank balance, sales, repeat bills");
  await reset();

  await submitForm("cashForm", { cashDate: "2026-12-01", cashBal: "21650.12" }, "money");
  rec("C1", "Money in", "Bank balance $21,650.12 as of 1 Dec 2026",
    "Saved and the safe-to-spend number moves", await evaluate("return state.cash.some(c=>c.date==='2026-12-01' && c.balance===21650.12);"),
    "cash rows: " + await evaluate("return JSON.stringify(state.cash);"));

  await reset();
  const beforeFuture = await text("#heroSafe");
  await submitForm("cashForm", { cashDate: "2027-12-01", cashBal: "21650" }, "money");
  const afterFuture = await text("#heroSafe");
  const saidSomething = await evaluate("return /2027|future|ahead|not counted|ignored/i.test(document.getElementById('tab-money').textContent + document.getElementById('tab-home').textContent);");
  rec("C2", "Money in", "Bank balance dated 1 Dec 2027 — she typed next year by mistake",
    "Either counted, or she is told the date is in the future; not silently dropped",
    saidSomething || afterFuture !== beforeFuture, `safe before: ${beforeFuture}, after: ${afterFuture}; any warning on screen: ${saidSomething}`);

  await reset();
  await submitForm("cashForm", { cashDate: "2026-12-01", cashBal: "-250" }, "money");
  const overdrawnSaid = await evaluate("return /overdraw|in the red|negative|below zero|-\\$/i.test(document.getElementById('tab-home').textContent);");
  rec("C3", "Money in", "Bank balance of -$250 (the account is overdrawn)",
    "Saved, and the overdraft is said out loud rather than buried under expected sales",
    await evaluate("return state.cash.some(c=>c.balance===-250);") && overdrawnSaid,
    `saved ok; safe-to-spend still reads ${await text("#heroSafe")}; overdraft mentioned on the home page = ${overdrawnSaid}`);

  await reset();
  await submitForm("salesForm", { salesDate: "2026-12-06", salesAmt: "4150" }, "money");
  rec("C4", "Money in", "A week of sales: week ending 6 Dec 2026, $4,150 net",
    "Saved and folded into the expected-sales line", await evaluate("return state.sales.some(s=>s.week==='2026-12-06' && s.net===4150);"),
    "weeks on file: " + await evaluate("return state.sales.length;"));

  const importCsv = (csv) => evaluate(`
    const dt = new DataTransfer();
    dt.items.add(new File([${JSON.stringify(csv)}], 'pos.csv', {type:'text/csv'}));
    const el = document.getElementById('salesCsv');
    el.files = dt.files;
    el.dispatchEvent(new Event('change', {bubbles:true}));
    return true;`);

  await reset();
  const before1 = await evaluate("return state.sales.length;");
  await importCsv("week_ending,net_sales\n2026-10-04,2890\n2026-10-11,3410\n2026-10-18,3025\n");
  await sleep(700);
  rec("C5", "Money in", "POS export with headers week_ending,net_sales and ISO dates (3 weeks)",
    "All three weeks imported", await evaluate("return state.sales.length;") === before1 + 3,
    `${before1} weeks before, ${await evaluate("return state.sales.length;")} after; toast: ${await toastText()}`);

  await reset();
  const before2 = await evaluate("return state.sales.length;");
  await importCsv("Week Ending,Net Sales\n10/04/2026,\"$2,890.00\"\n10/11/2026,\"$3,410.00\"\n");
  await sleep(700);
  rec("C6", "Money in", 'A real Square/Clover export: "10/04/2026","$2,890.00" with US dates and dollar signs',
    "Imported, or she is told which rows could not be read",
    await evaluate("return state.sales.length;") === before2 + 2, `${before2} weeks before, ${await evaluate("return state.sales.length;")} after; toast: ${await toastText()}`);

  await reset();
  const before3 = await evaluate("return state.sales.length;");
  await importCsv("﻿week_ending,net_sales\n2026-10-04,2890\n2026-10-11,3410\n");
  await sleep(700);
  rec("C7", "Money in", "The same clean CSV, but saved by Excel so it begins with a hidden byte-order mark",
    "Imported the same as the file without it", await evaluate("return state.sales.length;") === before3 + 2,
    `${before3} weeks before, ${await evaluate("return state.sales.length;")} after; toast: ${await toastText()}`);

  await reset();
  const before4 = await evaluate("return state.sales.length;");
  await importCsv("week_ending,gross_sales,refunds\n2026-10-04,3100,210\n");
  await sleep(700);
  rec("C8", "Money in", "A POS export with gross_sales and refunds but no net column: 2026-10-04, 3100, 210",
    "Net worked out as 3100 − 210 = 2,890", await evaluate("return state.sales.some(s=>s.week==='2026-10-04' && s.net===2890);"),
    await evaluate("return JSON.stringify(state.sales.find(s=>s.week==='2026-10-04')||null);"));

  await reset();
  const before5 = await evaluate("return state.sales.length;");
  await importCsv("name,hours\nAlex,12\nSam,9\n");
  await sleep(700);
  rec("C9", "Money in", "The wrong file: a staff hours CSV dropped into the POS importer",
    "Nothing imported and she is told so plainly",
    await evaluate("return state.sales.length;") === before5 && /0 week/i.test(await toastText()),
    `sales unchanged=${await evaluate("return state.sales.length;") === before5}; toast: ${JSON.stringify(await toastText())}`);

  await reset();
  await submitForm("recForm", { recName: "Shop rent", recCat: "Supplies", recAmt: "2400", recDue: "2026-12-31", recFreq: "monthly" }, "money");
  const occ = await evaluate("return JSON.stringify(occurrences(state.recurring.find(r=>r.name==='Shop rent'), '2026-12-01', '2027-04-30'));");
  rec("C10", "Repeat bills", "Rent $2,400, next due 31 Dec 2026, Monthly",
    "Falls on the 31st / the last day of each month: Dec 31, Jan 31, Feb 28, Mar 31",
    JSON.parse(occ).slice(0, 4).join(",") === "2026-12-31,2027-01-31,2027-02-28,2027-03-31", `it actually lands on: ${occ}`);

  await reset();
  await submitForm("recForm", { recName: "Annual business licence", recCat: "Supplies", recAmt: "150", recDue: "2026-11-01", recFreq: "once" }, "money");
  const onceShown = await evaluate(`const f = forecast();
    return JSON.stringify({ inForecast: f.upcoming.some(u=>u.name==='Annual business licence'),
      onScreen: /Annual business licence/.test(document.getElementById('tab-home').textContent) });`);
  rec("C11", "Repeat bills", 'A one-off bill, $150, that was due 1 Nov 2026 and has not been paid ("Just once")',
    "Shows up somewhere as overdue rather than vanishing", JSON.parse(onceShown).inForecast || JSON.parse(onceShown).onScreen,
    `${onceShown} (it is still listed under Bills & sales, but counts for nothing)`);

  await reset();
  await submitForm("recForm", { recName: "Insurance", recCat: "Supplies", recAmt: "480", recDue: "2026-09-01", recFreq: "quarterly" }, "money");
  const q = await evaluate("return JSON.stringify(occurrences(state.recurring.find(r=>r.name==='Insurance'), todayISO(), '2027-06-30'));");
  rec("C12", "Repeat bills", "A quarterly $480 bill whose next-due date is already three months in the past (1 Sep 2026)",
    "Rolls forward and shows the next real due date", JSON.parse(q).length >= 2 && JSON.parse(q)[0] >= "2026-12-01", `upcoming dates: ${q}`);

  const bad = await submitForm("recForm", { recName: "Water", recCat: "Supplies", recAmt: "", recDue: "2027-01-10", recFreq: "monthly" }, "money");
  rec("C13", "Repeat bills", "A repeat bill with the amount left blank",
    "Refused, not saved as a $0 bill", bad.valid === false, `browser blocked = ${!bad.valid}: ${bad.blocked.join("; ")}`);
});

// ============================================================ D. Can we afford it
run.push(async () => {
  console.log("\nD. Can we afford it?");
  await reset();
  await submitForm("affordForm", { affordAmount: "2000", affordWhat: "new display racks" }, "afford");
  rec("D1", "Afford", 'Can we afford $2,000 for "new display racks"?',
    "A yes/no answer with the arithmetic shown", /\$2,000/.test(await text("#affordResult")) && /The math/.test(await text("#affordResult")),
    (await text("#affordResult")).slice(0, 160));

  await submitForm("affordForm", { affordAmount: "50000", affordWhat: "a van" }, "afford");
  const noVerdict = await text("#affordResult");
  rec("D2", "Afford", "Can we afford $50,000 for a van?",
    "Pushed back on, with the bills at risk named", /hold off/i.test(noVerdict), noVerdict.slice(0, 160));

  const cents = await submitForm("affordForm", { affordAmount: "1500.50", affordWhat: "the referee invoice" }, "afford");
  rec("D3", "Afford", "Can we afford $1,500.50? (the exact figure on an invoice)",
    "Answered; dollars-and-cents is a normal amount to ask about", cents.valid === true,
    `browser blocked = ${!cents.valid}: ${cents.blocked.join("; ")}`);

  await submitForm("affordForm", { affordAmount: "0", affordWhat: "" }, "afford");
  rec("D4", "Afford", "Can we afford $0? (pressed the button before typing)",
    "Does not answer with a confident yes to a meaningless question", !/Yes, \$0 .*looks safe/i.test(await text("#affordResult")),
    (await text("#affordResult")).slice(0, 120));

  await submitForm("affordForm", { affordAmount: "99999999999999999999", affordWhat: "everything" }, "afford");
  const huge = await text("#affordResult");
  rec("D5", "Afford", "Can we afford $99,999,999,999,999,999,999?",
    "A sensible no, with no NaN or Infinity on screen", /hold off/i.test(huge) && !/NaN|Infinity/.test(huge), huge.slice(0, 140));

  await reset(`(() => { const s = freshState(); s.settings.name='Scot Shop'; return s; })()`);
  await submitForm("affordForm", { affordAmount: "500", affordWhat: "anything" }, "afford");
  const blank = await text("#affordResult");
  rec("D6", "Afford", "Asked whether $500 is affordable on a brand-new, completely empty set of books",
    "Says it cannot tell yet rather than answering from no data", !/Yes, \$500/i.test(blank) || /no (bank )?balance|add|haven't/i.test(blank),
    blank.slice(0, 180));
});

// ============================================================ E. Year-end distribution
run.push(async () => {
  console.log("\nE. Year-end distribution and management checks");
  await reset(`(() => { const s = freshState(); s.settings.name='Scot Shop'; s.settings.categories=SCOT_CATS.slice();
    s.cash=[stamp({date:'2026-11-30',balance:62000})];
    s.sales=[{week:'2026-11-08',net:3100},{week:'2026-11-15',net:3400},{week:'2026-11-22',net:2900},{week:'2026-11-29',net:3200}].map(stamp);
    return s; })()`);

  await submitForm("clubForm", { clubInv: "20000", clubPct: "10" }, "club");
  const d = await evaluate("const d=distribution(); return JSON.stringify({safe:d.f.safe, divisible:d.divisible, mgmt:d.mgmtPool, club:d.club});");
  const dd = JSON.parse(d);
  rec("E1", "Year-end", "Hold back $20,000 to open next season; management gets 10%",
    "Club check = (safe − 20,000) × 90%, shown line by line",
    Math.abs(dd.club - (dd.divisible * 0.9)) < 1 && Math.abs(dd.mgmt - dd.divisible * 0.1) < 1, d);

  await submitForm("clubForm", { clubInv: "250000", clubPct: "10" }, "club");
  const d2 = await evaluate("const d=distribution(); return JSON.stringify({pool:d.pool, divisible:d.divisible, club:d.club});");
  rec("E2", "Year-end", "Hold back $250,000 — far more than the shop has",
    "No negative check is offered; it says next season is not covered yet",
    JSON.parse(d2).club === 0 && /isn't a Sports Club check|not covered|more than/i.test(await text("#clubResult")), `${d2}; on screen: ${(await text("#clubResult")).slice(0, 140)}`);

  const pct150 = await submitForm("clubForm", { clubInv: "20000", clubPct: "150" }, "club");
  rec("E3", "Year-end", "Management percentage typed as 150",
    "Refused or clamped; the stored percentage never goes over 100",
    await evaluate("return state.settings.mgmtPct <= 100;"),
    `browser refused the entry = ${!pct150.valid}; stored percentage is ${await evaluate("return state.settings.mgmtPct;")}`);

  await submitForm("clubForm", { clubInv: "20000", clubPct: "10" }, "club");
  await submitForm("mgmtForm", { mgmtName: "Store manager", mgmtShare: "" }, "mgmt");
  await submitForm("mgmtForm", { mgmtName: "Assistant manager", mgmtShare: "" }, "mgmt");
  const even = await evaluate("const d=distribution(); const sp=mgmtSplit(d.mgmtPool); return JSON.stringify(sp.map(p=>Math.round(p.amount)));");
  rec("E4", "Year-end", "Two people on the management list, both shares left blank",
    "Split evenly, 50/50", JSON.parse(even)[0] === JSON.parse(even)[1] && JSON.parse(even)[0] > 0, "checks: " + even);

  await evaluate("state.mgmt=[]; state.nextMgmtId=1; save(); return true;");
  await submitForm("mgmtForm", { mgmtName: "Store manager", mgmtShare: "60" }, "mgmt");
  await submitForm("mgmtForm", { mgmtName: "Assistant manager", mgmtShare: "40" }, "mgmt");
  const w = await evaluate("const d=distribution(); const sp=mgmtSplit(d.mgmtPool); return JSON.stringify(sp.map(p=>+(p.frac).toFixed(3)));");
  rec("E5", "Year-end", "Shares of 60 and 40 instead of blank",
    "Split 60/40", JSON.parse(w).join(",") === "0.6,0.4", "fractions: " + w);

  await evaluate("state.mgmt=[]; state.nextMgmtId=1; save(); return true;");
  await submitForm("mgmtForm", { mgmtName: "Store manager", mgmtShare: "10" }, "mgmt");
  const negShare = await submitForm("mgmtForm", { mgmtName: "Assistant manager", mgmtShare: "-5" }, "mgmt");
  const split = await evaluate("const d=distribution(); const sp=mgmtSplit(d.mgmtPool); return JSON.stringify(sp.map(p=>({n:p.name, pct:+(p.frac*100).toFixed(1), amt:Math.round(p.amount)})));");
  rec("E6", "Year-end", 'A share typed as -5 (she meant to clear the box)',
    "Refused or treated as 0; nobody is written a negative check and nobody gets more than 100%",
    !JSON.parse(split).some(p => p.amt < 0 || p.pct > 100), `split: ${split}; browser blocked the entry = ${!negShare.valid}`);

  await evaluate("state.mgmt=[]; state.nextMgmtId=1; save(); return true;");
  const noName = await submitForm("mgmtForm", { mgmtName: "   ", mgmtShare: "50" }, "mgmt");
  rec("E7", "Year-end", "Added a person whose name is just spaces",
    "Refused, nothing added", await evaluate("return state.mgmt.length === 0;"),
    `people on the list: ${await evaluate("return state.mgmt.length;")}; toast: ${JSON.stringify(await toastText())}`);
});

// ============================================================ F. Pricing
run.push(async () => {
  console.log("\nF. Pricing a product");
  await reset();
  const price = (f) => evaluate(`document.querySelector('[data-tab=pricing]').click();
    const F = ${JSON.stringify(f)};
    for (const [k,v] of Object.entries(F)) { const el=document.getElementById(k); el.value=v; }
    document.getElementById('priceForm').dispatchEvent(new Event('input',{bubbles:true}));
    const stats = {};
    document.querySelectorAll('#priceResult .stat').forEach(el => { stats[el.querySelector('.k').textContent.trim()] = el.querySelector('.v').textContent.trim(); });
    return { text: document.getElementById('priceResult').textContent.replace(/\\s+/g,' ').trim(), stats };`);

  let r = await price({ prName: "Custom spirit tee", prMat: "6.20", prMin: "20", prWage: "18", prOver: "1.50", prPrice: "14", prTarget: "30" });
  const t=r.text; rec("F1", "Pricing", "Spirit tee: $6.20 materials, 20 min, $18/hr, $1.50 overhead, sold at $14, 30% goal",
    "True cost $13.70, profit $0.30, flagged as below the 30% goal", /\$13\.70/.test(t) && /\$0\.30/.test(t) && /below your 30% goal/i.test(t), t.slice(0, 200));

  r = await price({ prName: "Hand-knit scarf", prMat: "6.20", prMin: "90", prWage: "18", prOver: "1.50", prPrice: "14", prTarget: "30" });
  rec("F2", "Pricing", "Same scarf but 90 minutes of work — it loses money once she pays herself",
    'Says she only looks profitable because her time is free', /only because your time is free/i.test(r.text), r.text.slice(0, 200));

  r = await price({ prName: "Tee", prMat: "6.20", prMin: "20", prWage: "18", prOver: "1.50", prPrice: "14", prTarget: "100" });
  rec("F3", "Pricing", "Profit goal typed as 100%",
    "Does not print a suggested price of $0.00", r.stats["Suggested price"] !== "$0.00", `suggested price shows ${JSON.stringify(r.stats["Suggested price"])}; ${r.text.slice(0, 180)}`);

  r = await price({ prName: "Tee", prMat: "6.20", prMin: "-20", prWage: "18", prOver: "1.50", prPrice: "14", prTarget: "30" });
  rec("F4", "Pricing", "Minutes of work typed as -20 (a stray minus key)",
    "Refused or treated as 0; it must not make the product look cheaper to produce",
    !/-/.test(r.stats["Your time"] || "") && !/-/.test(r.stats["True cost"] || ""),
    `true cost ${r.stats["True cost"]}, her time ${r.stats["Your time"]}, profit ${r.stats["Profit each"]} -- ${r.text.slice(0, 110)}`);

  r = await price({ prName: "Tee", prMat: "6.20", prMin: "20", prWage: "18", prOver: "1.50", prPrice: "0", prTarget: "30" });
  rec("F5", "Pricing", "Current price typed as $0 (a giveaway item)",
    "Handled without NaN or a divide-by-zero", !/NaN|Infinity/.test(r.text), r.text.slice(0, 160));

  r = await price({ prName: "Tee", prMat: "", prMin: "", prWage: "", prOver: "", prPrice: "", prTarget: "" });
  rec("F6", "Pricing", "Every pricing box cleared out",
    "Shows zeros, not NaN", !/NaN|Infinity/.test(r.text), r.text.slice(0, 160));
});

// ============================================================ G. Settings and the weekly update
run.push(async () => {
  console.log("\nG. Settings and the weekly update");
  await reset();

  const h0 = await submitForm("settingsForm", { setName: "Scot Shop", setReserve: "1500", setHorizon: "0", setCaution: "75", setBig: "1000", setCats: "Inventory, Supplies" }, "settings");
  rec("G1", "Settings", 'Look-ahead window typed as 0 days (the box says the minimum is 7)',
    "Refused, or set to the stated minimum of 7 — not silently turned into something else",
    h0.valid === false || await evaluate("return state.settings.horizon === 7;"),
    `browser blocked = ${!h0.valid}; stored horizon = ${await evaluate("return state.settings.horizon;")}`);

  await submitForm("settingsForm", { setName: "Scot Shop", setReserve: "1500", setHorizon: "90", setCaution: "75", setBig: "1000", setCats: "   " }, "settings");
  rec("G2", "Settings", "Deleted every category and saved",
    "Falls back to a default list rather than leaving the dropdown empty",
    await evaluate("return state.settings.categories.length > 0 && document.getElementById('exCat').options.length > 0;"),
    "categories now: " + await evaluate("return state.settings.categories.join(', ');"));

  await submitForm("settingsForm", { setName: `<script>document.title='xss'</script>`, setReserve: "1500", setHorizon: "90", setCaution: "75", setBig: "1000", setCats: "Inventory, Supplies" }, "settings");
  rec("G3", "Settings", "Business name set to <script>document.title='xss'</script>",
    "Shown as plain text in the header, no code runs", await evaluate("return document.title !== 'xss' && document.getElementById('bizName').textContent.includes('script');"),
    `header shows: ${(await text("#bizName")).slice(0, 60)}; title: ${await evaluate("return document.title;")}`);

  await submitForm("settingsForm", { setName: "Scot Shop", setReserve: "1500", setHorizon: "90", setCaution: "0", setBig: "1000", setCats: "Inventory, Supplies" }, "settings");
  rec("G4", "Settings", "Count 0% of expected sales (the most cautious setting there is)",
    "Accepted; future sales stop counting toward the safe number",
    await evaluate("return state.settings.caution === 0 && forecast().expectedSales === 0;"),
    `caution=${await evaluate("return state.settings.caution;")}, expected sales=${await evaluate("return forecast().expectedSales;")}`);

  await submitForm("settingsForm", { setName: "Scot Shop", setReserve: "1500", setHorizon: "90", setCaution: "75", setBig: "0", setCats: "Inventory, Supplies" }, "settings");
  await submitForm("expenseForm", { exDate: "2026-12-01", exVendor: "Kroger", exDesc: "Water for the stand", exCat: "Supplies", exAmount: "8.40", exStatus: "paid" }, "expenses");
  rec("G5", "Settings", 'Confirm-me-over threshold set to $0, then an $8.40 expense logged',
    "Every expense is now flagged, which is what $0 means", /big expense/i.test(await evaluate("return JSON.stringify(flagsFor(state.ledger[0]));")),
    await evaluate("return JSON.stringify(flagsFor(state.ledger[0]));"));

  await reset(`(() => { const s = freshState(); s.settings.name='Scot Shop'; return s; })()`);
  const emptyUpdate = await evaluate("document.querySelector('[data-tab=update]').click(); return document.getElementById('updateText').value;");
  rec("G6", "Weekly update", "Opened the weekly update on a brand-new, empty set of books",
    "Writes a sensible short note, no NaN, no crash", emptyUpdate.length > 40 && !/NaN|undefined|Infinity/.test(emptyUpdate),
    emptyUpdate.replace(/\n/g, " ").slice(0, 180));

  await reset();
  await submitForm("expenseForm", { exDate: "2026-12-01", exVendor: "Sysco", exDesc: "Concession stock", exCat: "Inventory", exAmount: "", exStatus: "paid", exNote: "slip is smudged" }, "expenses");
  const upd = await evaluate("document.querySelector('[data-tab=update]').click(); regenUpdate.click(); return document.getElementById('updateText').value;");
  rec("G7", "Weekly update", "Built the weekly update with one flagged item and a $95 repeat bill due 15 Dec",
    "Names the flagged item and the safe number, with no NaN", /Need your OK/.test(upd) && /Safe to spend/.test(upd) && !/NaN|undefined/.test(upd),
    upd.replace(/\n/g, " ").slice(0, 220));

  const typed = await evaluate(`const ta=document.getElementById('updateText');
    ta.value='Hi Lollie — I rewrote this myself.'; ta.dispatchEvent(new Event('input',{bubbles:true}));
    document.querySelector('[data-tab=home]').click(); document.querySelector('[data-tab=update]').click();
    return ta.value;`);
  rec("G8", "Weekly update", "Rewrote the update by hand, then clicked away to Home and back",
    "Her wording is still there", /I rewrote this myself/.test(typed), typed.slice(0, 120));
});

// ============================================================ H. Backup and restore
run.push(async () => {
  console.log("\nH. Backup, restore, and locking");
  await reset();
  await submitForm("expenseForm", { exDate: "2026-12-01", exVendor: "Nike", exDesc: "Order 3312", exCat: "Inventory", exAmount: "400", exStatus: "paid" }, "expenses");

  const loadBackup = (txt) => evaluate(`
    const dt = new DataTransfer();
    dt.items.add(new File([${JSON.stringify(txt)}], 'backup.json', {type:'application/json'}));
    const el = document.getElementById('importJson');
    el.files = dt.files; el.dispatchEvent(new Event('change', {bubbles:true}));
    return true;`);

  const vaultText = await evaluate("await saving; return localStorage.getItem('silentPartner.vault');");
  rec("H1", "Backup", "Pressed Download a locked backup",
    "The downloaded file is encrypted — no vendor name or figure is readable in it",
    !!vaultText && /"ct"/.test(vaultText) && !/Nike|400/.test(vaultText), "file begins: " + vaultText.slice(0, 80));

  await evaluate("document.querySelector('[data-tab=settings]').click(); return true;");
  await loadBackup("this is my grocery list, not a backup");
  await sleep(500);
  rec("H2", "Backup", "Picked the wrong file to restore from — a plain text file",
    "Told it is not a backup, books untouched", /isn't a Silent Partner backup/i.test(await toastText()) && await evaluate("return state.ledger.length===1;"),
    `toast: ${JSON.stringify(await toastText())}; rows still ${await evaluate("return state.ledger.length;")}`);

  await loadBackup('{"ct":"garbage","salt":"garbage","iv":"garbage"}');
  await sleep(500);
  const promptShown = await evaluate("return !document.getElementById('restoreForm').classList.contains('hidden');");
  await evaluate("document.getElementById('restorePw').value='whatever'; document.getElementById('restoreForm').requestSubmit(); return true;");
  await sleep(900);
  rec("H3", "Backup", "A backup file that has been corrupted, then any password typed at the prompt",
    "Says the password does not open it; the books on the device are untouched",
    await evaluate("return state.ledger.length===1;") && (await toastText()).length > 5,
    `prompt appeared=${promptShown}; toast: ${JSON.stringify(await toastText())}; rows still ${await evaluate("return state.ledger.length;")}`);

  await evaluate("document.getElementById('restoreCancel').click(); return true;");
  await evaluate("document.getElementById('lockBtn').click(); return true;");
  await sleep(600);
  rec("H4", "Locking", "Pressed the 🔒 Lock button",
    "Locks at once and the figures leave the screen",
    await evaluate("return document.body.classList.contains('locked') && !/18,400|Nike/.test(document.body.innerText);"),
    "locked=" + await evaluate("return document.body.classList.contains('locked');"));

  rec("H5", "Locking", "Looked at what is left in the browser's storage while it is locked",
    "Only the sealed blob; no readable figures", await evaluate("const v=localStorage.getItem('silentPartner.vault'); return !!v && !/Nike|18400|Scot Shop/.test(v);"),
    "keys stored: " + await evaluate("return Object.keys(localStorage).join(', ');"));

  await unlock();
  rec("H6", "Locking", "Unlocked again after locking",
    "Everything is still there", await evaluate("return state.ledger.length===1 && state.ledger[0].vendor==='Nike';"),
    "rows: " + await evaluate("return state.ledger.length;"));
});

// ============================================================ run
console.log(`Silent Partner — break it on purpose (${LABEL})\n`);
for (const group of run) await group();

const late = errors();
rec("Z1", "Whole run", "Watched the browser console for the entire 50-input run",
  "No unexpected JavaScript errors", late.length === 0, late.join(" | ").slice(0, 300));

const out = { label: LABEL, when: new Date().toISOString(), pass, fail, total: results.length, results };
fs.writeFileSync(path.join(ROOT, "tools", `stress-results-${LABEL}.json`), JSON.stringify(out, null, 2));
console.log(`\n${pass} passed, ${fail} failed, ${results.length} inputs`);
console.log(`wrote tools/stress-results-${LABEL}.json`);
shutdown();
process.exit(0);
