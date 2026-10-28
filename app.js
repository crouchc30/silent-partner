/* Silent Partner: a back-office helper for any small business.
 *
 * Ported from the ENT 1000 Harness v1 (silent-partner-harness/). The rules carry over:
 *   1. Show the reserve, and push back when an amount is too risky.
 *   2. No guessing: every dollar comes from forecast(), which is the only place money math happens.
 *   3. Never move money or send anything. It drafts and flags; the owner decides.
 *   4. Plain language.
 * Everything is stored in this browser (localStorage). Nothing leaves the device.
 */

const STORE_KEY = "silentPartner.v1";
const STEP_MONTHS = { monthly: 1, quarterly: 3, annual: 12 };
const DEFAULT_CATS = ["Inventory", "Supplies", "Rent", "Payroll", "Printing", "Taxes", "Software", "Insurance", "Donations", "Other"];

// ---------- dates & money ----------
function todayISO() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
function parseISO(s) {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const [y, m, d] = s.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
function toISO(dt) { return dt.toISOString().slice(0, 10); }
function addDays(s, n) { const d = parseISO(s); d.setUTCDate(d.getUTCDate() + n); return toISO(d); }
function addMonths(s, n) {
  const d = parseISO(s);
  const m = d.getUTCMonth() + n;
  return toISO(new Date(Date.UTC(d.getUTCFullYear() + Math.floor(m / 12), ((m % 12) + 12) % 12, Math.min(d.getUTCDate(), 28))));
}
function daysBetween(a, b) { return Math.round((parseISO(b) - parseISO(a)) / 86400000); }
function nice(s) {
  const d = parseISO(s);
  return d ? d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : "no date";
}
function niceLong(s) {
  const d = parseISO(s);
  return d ? d.toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" }) : "";
}
function money(x) {
  const r = Math.round(x);
  return (r < 0 ? "-$" : "$") + Math.abs(r).toLocaleString("en-US");
}
function cents(x) {
  return "$" + Number(x).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function hasAmount(r) { return r.amount !== null && r.amount !== "" && !isNaN(r.amount); }

// ---------- sample business: the Scot Shop (invented data from the harness) ----------
function demoState() {
  const L = (id, date, vendor, desc, cat, amount, status, due, note = "", ok = true, added = "2026-10-01") =>
    ({ id, date, vendor, desc, cat, amount, status, due, note, ok, added });
  return {
    demo: true,
    settings: {
      name: "Scot Shop", type: "Nonprofit-supporting shop",
      goal: "a year-end gift to the high school Sports Club",
      reserve: 1500, horizon: 120, caution: 75, big: 1000, dupDays: 3,
      categories: ["Inventory", "Supplies", "Printing", "Taxes", "Software", "Insurance", "Donations", "Other"],
    },
    ledger: [
      L(1, "2026-08-04", "Custom Ink", "Back-to-school tees (200)", "Inventory", 1180, "paid", ""),
      L(2, "2026-08-11", "Square", "POS subscription - August", "Software", 69, "paid", ""),
      L(3, "2026-08-22", "Michaels", "Vinyl + transfer paper", "Supplies", 54.12, "paid", ""),
      L(4, "2026-09-02", "Lexington Signs", "Window banner - football season", "Printing", 145, "paid", ""),
      L(5, "2026-09-11", "Square", "POS subscription - September", "Software", 69, "paid", ""),
      L(6, "2026-09-18", "Custom Ink", "Hoodies restock (80)", "Inventory", 1720, "paid", ""),
      L(7, "2026-09-30", "Walmart", "Bags + tissue paper", "Supplies", 31.48, "paid", ""),
      L(8, "2026-10-05", "Rockbridge Embroidery", "Coaches polos (24)", "Inventory", 612, "unpaid", "2026-11-05"),
      L(9, "2026-10-11", "Square", "POS subscription - October", "Software", 69, "paid", ""),
      L(10, "2026-10-12", "Michaels", "Design partner's run - vinyl + paper", "Supplies", 86.4, "paid", "", "", true, "2026-10-19"),
      L(11, "2026-10-17", "Walmart", "Bags + tissue paper", "Supplies", 23.17, "paid", "", "", true, "2026-10-19"),
      L(12, "", "Custom Ink", "Homecoming tees", "Inventory", 1240, "unpaid", "2026-11-01", "No order date written on the list", false, "2026-10-19"),
      L(13, "", "Sales tax", "Q3 sales tax payment", "Taxes", 612, "unpaid", "2026-10-20", "No date written. Is it still unpaid? (due 10/20)", false, "2026-10-19"),
      L(14, "", "", "Window letters (\"lettering guy\", ask design partner)", "Printing", null, "", "", "Amount smudged (looks like $1?5). Vendor, date, and paid/unpaid not written", false, "2026-10-19"),
      L(15, "2026-10-12", "Michaels", "Adhesive vinyl (2) + heat transfer paper + weeding tool set", "Supplies", 86.4, "paid", "", "", false, "2026-10-19"),
      L(16, "2026-10-16", "Blue Ridge Sportswear", "Basketball warm-up sets (30) - 50% deposit (invoice BR-2291)", "Inventory", 850, "unpaid", "2026-12-01", "", true, "2026-10-19"),
    ],
    nextId: 17,
    cash: [
      { date: "2026-09-30", balance: 8410 },
      { date: "2026-10-16", balance: 9200 },
    ],
    sales: [
      ["2026-08-29", 380], ["2026-09-05", 455], ["2026-09-12", 610], ["2026-09-19", 340],
      ["2026-09-26", 395], ["2026-10-03", 410], ["2026-10-10", 365], ["2026-10-17", 405],
    ].map(([week, net]) => ({ week, net })),
    recurring: [
      { id: 1, name: "POS subscription (Square)", cat: "Software", amount: 69, due: "2026-11-11", freq: "monthly", notes: "" },
      { id: 2, name: "Virginia sales tax (quarterly)", cat: "Taxes", amount: 1300, due: "2027-01-20", freq: "quarterly", notes: "Estimate. Q4 is the holiday quarter" },
      { id: 3, name: "Spring warm-up order", cat: "Inventory", amount: 2100, due: "2027-01-15", freq: "annual", notes: "Placed every January for spring sports" },
      { id: 4, name: "Business insurance", cat: "Insurance", amount: 450, due: "2027-02-01", freq: "annual", notes: "" },
      { id: 5, name: "Website + domain", cat: "Software", amount: 96, due: "2027-03-14", freq: "annual", notes: "" },
    ],
    nextRecId: 6,
  };
}

function freshState() {
  return {
    demo: false,
    settings: { name: "My Business", type: "Retail shop", goal: "", reserve: 1500, horizon: 90, caution: 75, big: 1000, dupDays: 3, categories: DEFAULT_CATS.slice() },
    ledger: [], nextId: 1, cash: [], sales: [], recurring: [], nextRecId: 1,
  };
}

// ---------- the vault: books are encrypted with the owner's password ----------
// AES-GCM 256 with a key stretched from the password by PBKDF2-SHA256. The password and key
// never touch storage; only the encrypted blob does. Wrong password = decryption fails.
const VAULT_KEY = "silentPartner.vault";
const PBKDF2_ITER = 310000;
const IDLE_LOCK_MS = 15 * 60 * 1000;
const enc = new TextEncoder();
const dec = new TextDecoder();

let state = null;
let session = null; // { key, salt } while unlocked
let saving = Promise.resolve();

function b64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function unb64(s) { return Uint8Array.from(atob(s), c => c.charCodeAt(0)); }

async function deriveKey(password, salt, iterations = PBKDF2_ITER) {
  const base = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
async function sealVault(key, salt, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(JSON.stringify(obj)));
  return { app: "silent-partner", v: 1, iter: PBKDF2_ITER, salt: b64(salt), iv: b64(iv), ct: b64(new Uint8Array(ct)) };
}
async function openVault(password, vault) {
  const salt = unb64(vault.salt);
  const key = await deriveKey(password, salt, vault.iter || PBKDF2_ITER);
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(vault.iv) }, key, unb64(vault.ct));
  return { key, salt, state: JSON.parse(dec.decode(pt)) };
}
function storedVault() {
  try { return JSON.parse(localStorage.getItem(VAULT_KEY)); } catch { return null; }
}

function save() {
  if (!session || !state) return saving;
  const snapshot = JSON.parse(JSON.stringify(state));
  const { key, salt } = session;
  saving = saving.then(() => sealVault(key, salt, snapshot))
    .then(v => localStorage.setItem(VAULT_KEY, JSON.stringify(v)))
    .catch(() => toast("Couldn't save. Is this browser's storage full?"));
  return saving;
}

async function lockNow() {
  await saving;
  location.reload(); // wipes the decrypted books and the key from memory and the page
}

// ---------- the ledger guard: flags for the owner ----------
function normVendor(v) { return (v || "").toLowerCase().replace(/'s/g, "s").replace(/[^a-z0-9]/g, ""); }

function flagsFor(row) {
  if (row.ok) return [];
  const s = state.settings;
  const out = [];
  if (row.note) out.push(row.note);
  else {
    const missing = [["date", row.date], ["who was paid", row.vendor], ["category", row.cat], ["amount", hasAmount(row)], ["paid or not", row.status]]
      .filter(([, v]) => !v).map(([k]) => k);
    if (missing.length) out.push("Missing " + missing.join(", "));
  }
  if (row.date && hasAmount(row)) {
    const dup = state.ledger.find(o => o.id < row.id && o.date && hasAmount(o)
      && normVendor(o.vendor) === normVendor(row.vendor)
      && Math.abs(o.amount - row.amount) < 0.01
      && Math.abs(daysBetween(o.date, row.date)) <= s.dupDays);
    if (dup) out.push(`Possible duplicate of #${dup.id} (same place, same amount, ${nice(dup.date)})`);
  }
  if (hasAmount(row) && row.amount >= s.big) out.push(`Big expense (over ${money(s.big)}). Please confirm`);
  return out;
}
function flaggedRows() { return state.ledger.filter(r => flagsFor(r).length); }

// ---------- the forecast: the ONLY place money math happens ----------
function occurrences(item, start, end) {
  const out = [];
  let due = item.due;
  let guard = 0;
  while (due && due <= end && guard++ < 500) {
    if (due >= start) out.push(due);
    if (!STEP_MONTHS[item.freq]) break;
    due = addMonths(due, STEP_MONTHS[item.freq]);
  }
  return out;
}

function forecast(asOf = todayISO(), proposed = null) {
  const s = state.settings;
  const horizon = Number(s.horizon);
  const end = addDays(asOf, horizon);

  const snaps = state.cash.filter(c => c.date <= asOf).sort((a, b) => a.date.localeCompare(b.date));
  const snap = snaps[snaps.length - 1] || null;
  const cash = snap ? Number(snap.balance) : 0;
  const snapDate = snap ? snap.date : null;

  const paidSince = state.ledger.filter(r => r.status === "paid" && hasAmount(r) && r.date && snapDate && r.date > snapDate);
  const unpaid = state.ledger.filter(r => r.status === "unpaid" && hasAmount(r));
  const uncounted = state.ledger.filter(r => !hasAmount(r) || !r.status);

  const recentSales = state.sales.slice().sort((a, b) => a.week.localeCompare(b.week)).slice(-8);
  const weeklyAvg = recentSales.length ? recentSales.reduce((t, r) => t + Number(r.net), 0) / recentSales.length : 0;
  const expectedSales = weeklyAvg * (horizon / 7) * (Number(s.caution) / 100);

  const upcoming = [];
  for (const item of state.recurring) {
    for (const due of occurrences(item, asOf, end)) upcoming.push({ name: item.name, due, amount: Number(item.amount) });
  }
  upcoming.sort((a, b) => a.due.localeCompare(b.due));

  const sum = (arr, f) => arr.reduce((t, x) => t + Number(f(x)), 0);
  const paidSinceTotal = sum(paidSince, r => r.amount);
  const unpaidTotal = sum(unpaid, r => r.amount);
  const upcomingTotal = sum(upcoming, u => u.amount);
  const reserve = Number(s.reserve);
  const safeRaw = cash - paidSinceTotal + expectedSales - unpaidTotal - upcomingTotal - reserve;

  const result = {
    asOf, end, horizon, cash, snapDate, paidSince, paidSinceTotal, weeklyAvg, expectedSales,
    weeksOfSales: recentSales.length, unpaid, unpaidTotal, upcoming, upcomingTotal, reserve,
    safeRaw, safe: Math.max(safeRaw, 0), uncounted,
  };
  if (proposed !== null) {
    const left = safeRaw + reserve - proposed;
    result.proposed = proposed;
    result.left = left;
    result.ok = proposed <= safeRaw;
    result.shortfallBelowReserve = Math.max(reserve - left, 0);
  }
  return result;
}

// Every bill the business is on the hook for (unpaid ledger rows + repeat bills), soonest first.
function billsAhead(f) {
  const fromLedger = f.unpaid.map(r => ({ name: r.vendor || r.desc || "Unnamed bill", detail: r.desc, due: r.due, amount: r.amount }));
  return fromLedger.concat(f.upcoming.map(u => ({ name: u.name, detail: "repeats", due: u.due, amount: u.amount })))
    .sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"));
}

function dueTag(due) {
  if (!due) return `<span class="tag">no due date</span>`;
  const d = daysBetween(todayISO(), due);
  if (d < 0) return `<span class="tag overdue">overdue ${nice(due)}</span>`;
  if (d === 0) return `<span class="tag overdue">due today</span>`;
  if (d <= 7) return `<span class="tag soon">${nice(due)}</span>`;
  return `<span class="tag">${nice(due)}</span>`;
}

function monthsPhrase(days) {
  const m = Math.round(days / 30);
  if (m <= 1) return days <= 31 ? "next month" : "next " + days + " days";
  return `next ${m} months`;
}

// ---------- rendering ----------
const $ = sel => document.querySelector(sel);

function breakdownHTML(f) {
  const rows = [];
  rows.push(`<tr><td>Money in the bank ${f.snapDate ? `<span class="muted">(as of ${nice(f.snapDate)})</span>` : `<span class="muted">(not entered yet)</span>`}</td><td class="num">${money(f.cash)}</td></tr>`);
  if (f.paidSince.length) {
    rows.push(`<tr><td>Spent since that balance</td><td class="num minus">-${money(f.paidSinceTotal)}</td></tr>`);
    f.paidSince.forEach(r => rows.push(`<tr class="sub"><td>${esc(r.vendor)}, ${nice(r.date)}</td><td class="num">-${money(r.amount)}</td></tr>`));
  }
  rows.push(`<tr><td>Sales we expect over the ${monthsPhrase(f.horizon)} <span class="muted">(${money(f.weeklyAvg)}/week × ${state.settings.caution}%, to be safe)</span></td><td class="num plus">+${money(f.expectedSales)}</td></tr>`);
  rows.push(`<tr><td>Bills you haven't paid yet</td><td class="num minus">-${money(f.unpaidTotal)}</td></tr>`);
  f.unpaid.forEach(r => rows.push(`<tr class="sub"><td>${esc(r.vendor || "?")}: ${esc(r.desc)}${r.due ? `, due ${nice(r.due)}` : ""}</td><td class="num">-${money(r.amount)}</td></tr>`));
  rows.push(`<tr><td>Repeat bills coming due by ${nice(f.end)}</td><td class="num minus">-${money(f.upcomingTotal)}</td></tr>`);
  f.upcoming.forEach(u => rows.push(`<tr class="sub"><td>${esc(u.name)}, ${nice(u.due)}</td><td class="num">-${money(u.amount)}</td></tr>`));
  rows.push(`<tr><td>Cushion always kept for surprises</td><td class="num minus">-${money(f.reserve)}</td></tr>`);
  rows.push(`<tr class="total"><td>Safe to spend or give</td><td class="num">${money(f.safe)}</td></tr>`);
  let html = `<table class="breakdown">${rows.join("")}</table>`;
  if (f.safeRaw < 0) html += `<div class="callout bad">Heads up: your known bills are ${money(-f.safeRaw)} more than you can cover while keeping your cushion. Nothing is safe to spend right now.</div>`;
  if (f.uncounted.length) html += `<div class="callout warn">${f.uncounted.length} item${f.uncounted.length > 1 ? "s aren't" : " isn't"} counted yet because the amount or paid/unpaid is missing. Fix ${f.uncounted.length > 1 ? "them" : "it"} under "Needs your OK."</div>`;
  if (!f.snapDate) html += `<div class="callout warn">Add your bank balance under "Bills &amp; sales" to get a real number.</div>`;
  return html;
}

function renderHome() {
  const f = forecast();
  $("#heroSafe").textContent = money(f.safe);
  $("#heroSub").textContent = `After covering every bill we know about for the ${monthsPhrase(f.horizon)} and keeping ${money(f.reserve)} set aside for surprises.`;

  const flagged = flaggedRows();
  $("#reviewCount").textContent = flagged.length;
  $("#reviewCount").classList.toggle("zero", flagged.length === 0);
  $("#reviewList").innerHTML = flagged.length ? flagged.map(r => `
    <li><div><strong>${esc(r.vendor || "Unknown")}</strong> ${hasAmount(r) ? money(r.amount) : "$?"}
      <div class="meta">${esc(r.desc)}</div>
      <div class="flag-note">${flagsFor(r).map(esc).join(" · ")}</div></div>
      <div class="row-actions">
        <button class="small" data-edit="${r.id}">Fix</button>
        <button class="small" data-ok="${r.id}">Looks right</button>
      </div></li>`).join("")
    : `<li class="empty">All clear. Nothing waiting on you.</li>`;

  const soon = billsAhead(f).filter(b => !b.due || daysBetween(todayISO(), b.due) <= 45);
  $("#upcomingList").innerHTML = soon.length ? soon.map(b => `
    <li><div><strong>${esc(b.name)}</strong><div class="meta">${esc(b.detail === "repeats" ? "Repeat bill" : b.detail)}</div></div>
      <div style="text-align:right"><div class="amt">${money(b.amount)}</div>${dueTag(b.due)}</div></li>`).join("")
    : `<li class="empty">No bills due in the next 45 days.</li>`;

  $("#breakdownHome").innerHTML = breakdownHTML(f);
}

function renderAfford(amount, what) {
  const f = forecast(todayISO(), amount);
  const label = what ? esc(what) : "this";
  const biggest = billsAhead(f).filter(b => b.due && b.due >= todayISO()).sort((a, b) => b.amount - a.amount).slice(0, 3)
    .sort((a, b) => a.due.localeCompare(b.due));
  const billLines = biggest.map(b => `<li>${esc(b.name)}: <strong>${money(b.amount)}</strong> due ${niceLong(b.due)}</li>`).join("");
  const review = flaggedRows().length;
  const reviewNote = review ? `<p><em>${review} item${review > 1 ? "s are" : " is"} still waiting on your OK, so this number could change once ${review > 1 ? "they're" : "it's"} sorted out.</em></p>` : "";

  let html;
  if (f.ok) {
    const room = f.safeRaw - amount;
    html = `<div class="verdict ok">
      <h3>Yes, ${money(amount)} for ${label} looks safe.</h3>
      <p>Safe number today: <strong>${money(f.safe)}</strong>. After ${money(amount)}, you'd still have ${money(room)} of room on top of the ${money(f.reserve)} cushion.</p>
      ${billLines ? `<p>That already covers your biggest bills ahead:</p><ul>${billLines}</ul>` : ""}
      ${reviewNote}
      <p class="decide">Your call. Nothing moves until you move it.</p></div>`;
  } else {
    const middle = Math.max(Math.floor(f.safe / 100) * 100, 0);
    const lastBig = biggest.length ? biggest[biggest.length - 1].due : f.end;
    const revisit = niceLong(lastBig);
    const impact = f.left >= 0
      ? `It would dip ${money(f.reserve - f.left)} into the ${money(f.reserve)} cushion kept for surprises.`
      : `It would use up the whole ${money(f.reserve)} cushion kept for surprises and still leave you <strong>${money(-f.left)} short</strong> on bills.`;
    html = `<div class="verdict no">
      <h3>I'd hold off on ${money(amount)}.</h3>
      <p><strong>${money(f.safe)} is the safe number today.</strong> ${money(amount)} is ${money(amount - f.safe)} more than is safe. ${impact}</p>
      ${billLines ? `<p>The bills at risk:</p><ul>${billLines}</ul>` : ""}
      <p><strong>Middle option:</strong> ${middle > 0 ? `do ${money(middle)} now, then look again after ${revisit}, once those bills are paid.` : `wait until after ${revisit}, once those bills are paid, and check again.`}</p>
      ${reviewNote}
      <p class="decide">Your call. Want to go with ${money(middle)}, or adjust?</p></div>`;
  }
  html += `<div class="card"><h2>The math</h2><p class="muted">Check it yourself. Every line comes from your records.</p>${breakdownHTML(f)}</div>`;
  $("#affordResult").innerHTML = html;
}

function catOptions(selected) {
  const cats = state.settings.categories.slice();
  if (selected && !cats.includes(selected)) cats.push(selected);
  return `<option value="">Choose…</option>` + cats.map(c => `<option ${c === selected ? "selected" : ""}>${esc(c)}</option>`).join("");
}

function renderExpenses() {
  if (!$("#exId").value) $("#exCat").innerHTML = catOptions($("#exCat").value);
  const vendors = [...new Set(state.ledger.map(r => r.vendor).filter(Boolean))];
  $("#vendorList").innerHTML = vendors.map(v => `<option value="${esc(v)}">`).join("");

  const filter = $("#filterStatus").value;
  const rows = state.ledger.slice().sort((a, b) => b.id - a.id).filter(r =>
    filter === "all" ? true : filter === "flag" ? flagsFor(r).length : r.status === filter);
  $("#ledgerTable").innerHTML = `<thead><tr><th>#</th><th>Date</th><th>Who</th><th>What</th><th>Category</th><th style="text-align:right">Amount</th><th>Status</th><th></th></tr></thead><tbody>` +
    (rows.length ? rows.map(r => {
      const flags = flagsFor(r);
      const status = r.status === "paid" ? "Paid" : r.status === "unpaid" ? dueTag(r.due) : `<span class="tag overdue">?</span>`;
      return `<tr class="${flags.length ? "flagged" : ""}">
        <td>${r.id}</td><td>${r.date ? nice(r.date) : "<em>?</em>"}</td><td>${esc(r.vendor) || "<em>?</em>"}</td>
        <td>${esc(r.desc)}${flags.length ? `<div class="flag-note">⚑ ${flags.map(esc).join(" · ")}</div>` : ""}</td>
        <td>${esc(r.cat)}</td><td class="num">${hasAmount(r) ? cents(r.amount) : "<em>?</em>"}</td><td>${status}</td>
        <td><div class="row-actions">
          <button class="small" data-edit="${r.id}">Edit</button>
          ${r.status === "unpaid" ? `<button class="small" data-paid="${r.id}">Mark paid</button>` : ""}
          ${flags.length ? `<button class="small" data-ok="${r.id}">Looks right</button>` : ""}
          <button class="small danger" data-del="${r.id}">✕</button>
        </div></td></tr>`;
    }).join("") : `<tr><td colspan="8" class="muted" style="text-align:center;padding:24px">Nothing here yet.</td></tr>`) + "</tbody>";

  const totals = {};
  state.ledger.filter(hasAmount).forEach(r => { totals[r.cat || "Uncategorized"] = (totals[r.cat || "Uncategorized"] || 0) + Number(r.amount); });
  $("#catTotals").innerHTML = Object.entries(totals).sort((a, b) => b[1] - a[1])
    .map(([c, t]) => `<span class="tag">${esc(c)}: ${money(t)}</span>`).join("");
}

function renderMoney() {
  $("#cautionPct").textContent = state.settings.caution + "%";
  $("#recCat").innerHTML = catOptions($("#recCat").value);
  const cash = state.cash.slice().sort((a, b) => b.date.localeCompare(a.date));
  $("#cashList").innerHTML = cash.length ? cash.map((c, i) => `
    <li><span>${nice(c.date)}${i === 0 ? ` <span class="tag">latest</span>` : ""}</span>
    <span><span class="amt">${cents(c.balance)}</span> <button class="small danger" data-delcash="${c.date}">✕</button></span></li>`).join("")
    : `<li class="empty">No balance yet.</li>`;

  const sales = state.sales.slice().sort((a, b) => b.week.localeCompare(a.week));
  $("#salesList").innerHTML = sales.length ? sales.map(s => `
    <li><span>Week ending ${nice(s.week)}</span>
    <span><span class="amt">${cents(s.net)}</span> <button class="small danger" data-delsale="${s.week}">✕</button></span></li>`).join("")
    : `<li class="empty">No sales yet.</li>`;

  const freqLabel = { monthly: "Monthly", quarterly: "Every 3 months", annual: "Yearly", once: "Once" };
  $("#recTable").innerHTML = `<thead><tr><th>Bill</th><th>Category</th><th style="text-align:right">Amount</th><th>Next due</th><th>How often</th><th>Notes</th><th></th></tr></thead><tbody>` +
    (state.recurring.length ? state.recurring.slice().sort((a, b) => a.due.localeCompare(b.due)).map(r => `
      <tr><td>${esc(r.name)}</td><td>${esc(r.cat)}</td><td class="num">${cents(r.amount)}</td><td>${dueTag(r.due)}</td>
      <td>${freqLabel[r.freq] || esc(r.freq)}</td><td class="muted">${esc(r.notes)}</td>
      <td><button class="small danger" data-delrec="${r.id}">✕</button></td></tr>`).join("")
    : `<tr><td colspan="7" class="muted" style="text-align:center;padding:24px">No repeat bills yet.</td></tr>`) + "</tbody>";
}

function buildUpdate() {
  const f = forecast();
  const today = todayISO();
  const flagged = flaggedRows();
  const weekAgo = addDays(today, -7);
  const newCount = state.ledger.filter(r => r.added && r.added >= weekAgo).length;
  const bills = billsAhead(f).filter(b => b.due);
  const urgent = bills.filter(b => daysBetween(today, b.due) <= 1);

  const lines = [];
  const opener = [];
  if (newCount) opener.push(`${newCount} new item${newCount > 1 ? "s" : ""} logged`);
  if (flagged.length) opener.push(`${flagged.length} quick question${flagged.length > 1 ? "s" : ""}`);
  lines.push(`Hi! ${opener.length ? opener.join(", ") + " this week." : "Quiet week on the books."}`);
  urgent.forEach(b => {
    const d = daysBetween(today, b.due);
    const when = d < 0 ? `was due ${nice(b.due)}` : d === 0 ? "is due today" : "is due tomorrow";
    lines.push(`Heads up: ${b.name} (${money(b.amount)}) ${when}.`);
  });

  if (flagged.length) {
    lines.push("", "Need your OK:");
    flagged.forEach((r, i) => {
      const what = [r.vendor, r.desc].filter(Boolean).join(", ") || "An item";
      lines.push(`${i + 1}. ${what} (${hasAmount(r) ? money(r.amount) : "$?"}): ${flagsFor(r).join(". ")}`);
    });
  }

  const next = bills.filter(b => b.due >= today).slice(0, 3);
  if (next.length) {
    lines.push("", "Coming up:");
    next.forEach(b => lines.push(`- ${nice(b.due)}: ${b.name}, ${money(b.amount)}`));
  }

  const goal = state.settings.goal ? ` (for ${state.settings.goal})` : "";
  lines.push("", `Safe to spend or give right now${goal}: ${money(f.safe)}. That's after covering the ${monthsPhrase(f.horizon)} of bills and keeping ${money(f.reserve)} set aside.` +
    (f.uncounted.length ? ` (${f.uncounted.length} item${f.uncounted.length > 1 ? "s aren't" : " isn't"} counted yet.)` : ""));
  lines.push("", "Paid for anything else? Snap a photo of the receipt and log it.");
  return lines.join("\n");
}

function renderUpdate(force) {
  const ta = $("#updateText");
  if (force || !ta.dataset.touched) { ta.value = buildUpdate(); ta.dataset.touched = ""; }
  countWords();
}
function countWords() {
  const n = $("#updateText").value.trim().split(/\s+/).filter(Boolean).length;
  $("#wordCount").textContent = `${n} words${n > 180 ? " (a bit long for a text)" : ""}`;
}

function renderPricing() {
  const v = id => Number($(id).value) || 0;
  const mat = v("#prMat"), mins = v("#prMin"), wage = v("#prWage"), over = v("#prOver"), price = v("#prPrice"), target = v("#prTarget");
  const labor = (mins / 60) * wage;
  const cost = mat + labor + over;
  const profit = price - cost;
  const margin = price > 0 ? (profit / price) * 100 : 0;
  const suggested = target < 100 ? cost / (1 - target / 100) : 0;
  const withoutYou = price - mat - over;
  const name = esc($("#prName").value || "this item");

  let call;
  if (profit < 0 && withoutYou > 0) call = `<div class="callout bad">You look profitable on ${name} only because your time is free. Once you pay yourself ${money(wage)}/hour, you <strong>lose ${cents(-profit)}</strong> on every one.</div>`;
  else if (profit < 0) call = `<div class="callout bad">You lose ${cents(-profit)} on every ${name}, even before counting your time.</div>`;
  else if (margin < target) call = `<div class="callout warn">You make ${cents(profit)} each, but that's below your ${target}% goal.</div>`;
  else call = `<div class="callout good">Nice. ${name} covers your materials, overhead, and your time, with ${cents(profit)} left over.</div>`;

  $("#priceResult").innerHTML = `
    <div class="stat-row">
      <div class="stat"><div class="k">True cost</div><div class="v">${cents(cost)}</div></div>
      <div class="stat"><div class="k">Your time</div><div class="v">${cents(labor)}</div></div>
      <div class="stat"><div class="k">Profit each</div><div class="v ${profit < 0 ? "minus" : "plus"}">${cents(profit)}</div></div>
      <div class="stat"><div class="k">Suggested price</div><div class="v">${cents(suggested)}</div></div>
    </div>${call}
    <p class="muted" style="margin-top:12px">Suggested price keeps ${target}% of every sale as profit. True cost = materials ${cents(mat)} + your time ${cents(labor)} + overhead ${cents(over)}.</p>`;
}

function renderSettings() {
  const s = state.settings;
  $("#setName").value = s.name; $("#setType").value = s.type; $("#setGoal").value = s.goal || "";
  $("#setReserve").value = s.reserve; $("#setHorizon").value = s.horizon; $("#setCaution").value = s.caution;
  $("#setBig").value = s.big; $("#setCats").value = s.categories.join(", ");
}

function renderAll() {
  $("#bizName").textContent = state.settings.name + (state.demo ? " (demo)" : "");
  $("#demoBanner").classList.toggle("hidden", !state.demo);
  renderHome(); renderExpenses(); renderMoney(); renderUpdate(); renderPricing(); renderSettings();
}

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg; t.classList.remove("hidden");
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add("hidden"), 2600);
}

function showTab(name) {
  document.querySelectorAll(".tab").forEach(t => t.classList.toggle("active", t.id === "tab-" + name));
  document.querySelectorAll("#nav button").forEach(b => b.classList.toggle("active", b.dataset.tab === name));
  if (name === "update") renderUpdate();
  window.scrollTo({ top: 0 });
}

// ---------- expense form ----------
function resetExpenseForm() {
  $("#expenseForm").reset();
  $("#exId").value = "";
  $("#exDate").value = todayISO();
  $("#exCat").innerHTML = catOptions("");
  $("#expenseFormTitle").textContent = "Log an expense or bill";
  $("#exSubmit").textContent = "Save expense";
  $("#exCancel").classList.add("hidden");
  $("#depositExtra").classList.add("hidden");
  $("#photoPreview").classList.add("hidden");
  $("#photoPreview").removeAttribute("src");
}

function editExpense(id) {
  const r = state.ledger.find(x => x.id === id);
  if (!r) return;
  showTab("expenses");
  resetExpenseForm();
  $("#exId").value = r.id; $("#exDate").value = r.date; $("#exVendor").value = r.vendor; $("#exDesc").value = r.desc;
  $("#exCat").innerHTML = catOptions(r.cat); $("#exAmount").value = hasAmount(r) ? r.amount : "";
  $("#exStatus").value = r.status; $("#exDue").value = r.due; $("#exNote").value = r.note;
  $("#expenseFormTitle").textContent = `Fix expense #${r.id}`;
  $("#exSubmit").textContent = "Save changes";
  $("#exCancel").classList.remove("hidden");
  $("#exVendor").focus();
}

// Remember what category the owner used last time for this vendor (the harness's "category corrections" memory).
function rememberedCategory(vendor) {
  const n = normVendor(vendor);
  if (!n) return "";
  const hit = state.ledger.slice().sort((a, b) => b.id - a.id).find(r => normVendor(r.vendor) === n && r.cat);
  return hit ? hit.cat : "";
}

// ---------- CSV ----------
function parseCSV(text) {
  const rows = []; let row = []; let cell = ""; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const head = (rows.shift() || []).map(h => h.trim().toLowerCase());
  return rows.filter(r => r.some(c => c.trim())).map(r => Object.fromEntries(head.map((h, i) => [h, (r[i] || "").trim()])));
}
function csvCell(v) { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }
function download(name, text, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function readFile(input, cb) {
  const file = input.files[0];
  if (!file) return;
  const fr = new FileReader();
  fr.onload = () => { cb(fr.result); input.value = ""; };
  fr.readAsText(file);
}
const pick = (o, ...keys) => { for (const k of keys) if (o[k] !== undefined && o[k] !== "") return o[k]; return ""; };
const num = s => { const n = parseFloat(String(s).replace(/[$,]/g, "")); return isNaN(n) ? null : n; };

// ---------- events ----------
document.addEventListener("click", e => {
  const b = e.target.closest("button");
  if (!b) return;
  const d = b.dataset;
  if (d.tab) return showTab(d.tab);
  if (d.goto) return showTab(d.goto);
  if (d.edit) return editExpense(Number(d.edit));
  if (d.ok) {
    const r = state.ledger.find(x => x.id === Number(d.ok));
    r.ok = true; r.note = ""; save(); renderAll(); return toast(`#${r.id} confirmed`);
  }
  if (d.paid) {
    const r = state.ledger.find(x => x.id === Number(d.paid));
    r.status = "paid"; if (!r.date) r.date = todayISO(); save(); renderAll(); return toast(`#${r.id} marked paid`);
  }
  if (d.del) {
    if (!confirm("Delete this expense?")) return;
    state.ledger = state.ledger.filter(x => x.id !== Number(d.del)); save(); renderAll(); return;
  }
  if (d.delcash) { state.cash = state.cash.filter(c => c.date !== d.delcash); save(); renderAll(); return; }
  if (d.delsale) { state.sales = state.sales.filter(s => s.week !== d.delsale); save(); renderAll(); return; }
  if (d.delrec) { state.recurring = state.recurring.filter(r => r.id !== Number(d.delrec)); save(); renderAll(); return; }
});

$("#affordForm").addEventListener("submit", e => {
  e.preventDefault();
  renderAfford(Number($("#affordAmount").value), $("#affordWhat").value.trim());
});

$("#exVendor").addEventListener("change", () => {
  if ($("#exCat").value) return;
  const c = rememberedCategory($("#exVendor").value);
  if (c) { $("#exCat").innerHTML = catOptions(c); toast(`Filed under ${c}, like last time`); }
});
$("#exDeposit").addEventListener("change", e => $("#depositExtra").classList.toggle("hidden", !e.target.checked));
$("#exPhoto").addEventListener("change", e => {
  const f = e.target.files[0];
  if (!f) return;
  const url = URL.createObjectURL(f);
  $("#photoPreview").src = url; $("#photoPreview").classList.remove("hidden");
});
$("#exCancel").addEventListener("click", resetExpenseForm);

$("#expenseForm").addEventListener("submit", e => {
  e.preventDefault();
  const id = Number($("#exId").value) || null;
  const row = {
    date: $("#exDate").value, vendor: $("#exVendor").value.trim(), desc: $("#exDesc").value.trim(),
    cat: $("#exCat").value, amount: num($("#exAmount").value), status: $("#exStatus").value,
    due: $("#exStatus").value === "unpaid" ? $("#exDue").value : "", note: $("#exNote").value.trim(),
  };
  if (!row.vendor && !row.desc && row.amount === null) return toast("Add at least who was paid, what it was, or an amount");
  if (id) {
    const r = state.ledger.find(x => x.id === id);
    // An edit means a fresh look: the guard re-checks it and the owner confirms again.
    Object.assign(r, row, { ok: false });
    if (!flagsFor(r).length) r.ok = true;
    toast(`#${id} updated`);
  } else {
    const r = { id: state.nextId++, ...row, ok: false, added: todayISO() };
    state.ledger.push(r);
    const flags = flagsFor(r);
    if (!flags.length) r.ok = true;
    if ($("#exDeposit").checked) {
      const bal = num($("#exBalance").value);
      const fu = {
        id: state.nextId++, date: row.date, vendor: row.vendor, desc: `Remaining balance${row.desc ? " for " + row.desc : ""}`,
        cat: row.cat, amount: bal, status: "unpaid", due: $("#exBalanceDue").value,
        note: bal === null ? "Remaining balance not entered" : "", ok: false, added: todayISO(),
      };
      state.ledger.push(fu);
      if (!flagsFor(fu).length) fu.ok = true;
    }
    toast(flags.length ? `Saved #${r.id}, flagged for your OK: ${flags[0]}` : `Saved #${r.id}`);
  }
  save(); resetExpenseForm(); renderAll();
});
$("#filterStatus").addEventListener("change", renderExpenses);

$("#cashForm").addEventListener("submit", e => {
  e.preventDefault();
  const date = $("#cashDate").value;
  state.cash = state.cash.filter(c => c.date !== date).concat({ date, balance: num($("#cashBal").value) });
  save(); e.target.reset(); $("#cashDate").value = todayISO(); renderAll(); toast("Balance saved");
});
$("#salesForm").addEventListener("submit", e => {
  e.preventDefault();
  const week = $("#salesDate").value;
  state.sales = state.sales.filter(s => s.week !== week).concat({ week, net: num($("#salesAmt").value) });
  save(); e.target.reset(); renderAll(); toast("Sales saved");
});
$("#salesCsv").addEventListener("change", e => readFile(e.target, text => {
  let n = 0;
  parseCSV(text).forEach(r => {
    const week = pick(r, "week_ending", "week", "date");
    let net = num(pick(r, "net_sales", "net", "sales", "total"));
    if (net === null && pick(r, "gross_sales")) net = (num(r.gross_sales) || 0) - (num(r.refunds) || 0);
    if (!parseISO(week) || net === null) return;
    state.sales = state.sales.filter(s => s.week !== week).concat({ week, net }); n++;
  });
  save(); renderAll(); toast(`Imported ${n} week${n === 1 ? "" : "s"} of sales`);
}));
$("#recForm").addEventListener("submit", e => {
  e.preventDefault();
  state.recurring.push({
    id: state.nextRecId++, name: $("#recName").value.trim(), cat: $("#recCat").value, amount: num($("#recAmt").value),
    due: $("#recDue").value, freq: $("#recFreq").value, notes: $("#recNotes").value.trim(),
  });
  save(); e.target.reset(); renderAll(); toast("Bill added");
});

$("#updateText").addEventListener("input", e => { e.target.dataset.touched = "1"; countWords(); });
$("#regenUpdate").addEventListener("click", () => { renderUpdate(true); toast("Rebuilt from the latest numbers"); });
$("#copyUpdate").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText($("#updateText").value); toast("Copied. Paste it into a text when you're ready"); }
  catch { $("#updateText").select(); toast("Press Cmd+C to copy"); }
});

$("#priceForm").addEventListener("input", renderPricing);

$("#settingsForm").addEventListener("submit", e => {
  e.preventDefault();
  const s = state.settings;
  s.name = $("#setName").value.trim() || "My Business"; s.type = $("#setType").value; s.goal = $("#setGoal").value.trim();
  s.reserve = num($("#setReserve").value) ?? 0; s.horizon = Math.max(7, num($("#setHorizon").value) || 90);
  s.caution = Math.min(100, Math.max(0, num($("#setCaution").value) ?? 75)); s.big = num($("#setBig").value) ?? 1000;
  s.categories = $("#setCats").value.split(",").map(c => c.trim()).filter(Boolean);
  if (!s.categories.length) s.categories = DEFAULT_CATS.slice();
  save(); renderAll(); toast("Settings saved");
});

$("#exportJson").addEventListener("click", async () => {
  await save();
  download(`silent-partner-backup-${todayISO()}.json`, localStorage.getItem(VAULT_KEY), "application/json");
  toast("Locked backup downloaded");
});
let pendingRestore = null;
$("#importJson").addEventListener("change", e => readFile(e.target, text => {
  let obj;
  try { obj = JSON.parse(text); } catch { return toast("That file isn't a Silent Partner backup"); }
  if (obj && obj.ct && obj.salt && obj.iv) {
    pendingRestore = obj;
    $("#restoreForm").classList.remove("hidden");
    $("#restorePw").focus();
  } else if (obj && obj.settings && Array.isArray(obj.ledger)) {
    if (!confirm("Replace everything here with this backup?")) return;
    state = obj; save(); renderAll(); toast("Backup restored and locked with your current password");
  } else toast("That file isn't a Silent Partner backup");
}));
$("#restoreForm").addEventListener("submit", async e => {
  e.preventDefault();
  try {
    const opened = await openVault($("#restorePw").value, pendingRestore);
    if (!confirm("Replace everything here with this backup?")) return;
    state = opened.state; save(); renderAll();
    toast("Backup restored and locked with your current password");
    hideRestore();
  } catch { toast("That password doesn't open this backup"); }
});
function hideRestore() { pendingRestore = null; $("#restoreForm").reset(); $("#restoreForm").classList.add("hidden"); }
$("#restoreCancel").addEventListener("click", hideRestore);

$("#pwForm").addEventListener("submit", async e => {
  e.preventDefault();
  const err = $("#pwErr");
  err.textContent = "";
  const nw = $("#pwNew").value;
  if (nw.length < 8) return (err.textContent = "Use at least 8 characters.");
  if (nw !== $("#pwNew2").value) return (err.textContent = "The new passwords don't match.");
  try { await openVault($("#pwOld").value, storedVault()); }
  catch { return (err.textContent = "Current password is wrong."); }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  session = { key: await deriveKey(nw, salt), salt };
  await save();
  e.target.reset();
  toast("Password changed. Old backups still need the old password");
});
$("#exportCsv").addEventListener("click", () => {
  const head = ["id", "date", "vendor", "description", "category", "amount", "status", "due_date", "needs_review"];
  const lines = [head.join(",")].concat(state.ledger.map(r =>
    [r.id, r.date, r.vendor, r.desc, r.cat, hasAmount(r) ? r.amount : "", r.status, r.due, flagsFor(r).join("; ")].map(csvCell).join(",")));
  download(`expenses-${todayISO()}.csv`, lines.join("\n"), "text/csv");
});
$("#ledgerCsv").addEventListener("change", e => readFile(e.target, text => {
  let n = 0;
  parseCSV(text).forEach(r => {
    const row = {
      id: state.nextId++, date: parseISO(pick(r, "date")) ? r.date : "", vendor: pick(r, "vendor", "payee", "who"),
      desc: pick(r, "description", "desc", "memo", "what"), cat: pick(r, "category", "cat"),
      amount: num(pick(r, "amount", "total")), status: (pick(r, "status").toLowerCase().match(/^(paid|unpaid)$/) || [""])[0],
      due: pick(r, "due_date", "due"), note: pick(r, "needs_review", "note"), ok: false, added: todayISO(),
    };
    state.ledger.push(row);
    if (!flagsFor(row).length) row.ok = true;
    n++;
  });
  save(); renderAll(); toast(`Imported ${n} expense${n === 1 ? "" : "s"}. Check "Needs your OK"`);
}));

$("#loadDemo").addEventListener("click", () => {
  if (!confirm("Replace everything here with the Scot Shop demo?")) return;
  state = demoState(); save(); resetExpenseForm(); renderAll(); showTab("home"); toast("Demo loaded");
});
function startFresh() {
  if (!confirm("Clear the demo and start with your own business? (Download a backup first if you want to keep anything.)")) return;
  state = freshState(); save(); resetExpenseForm(); renderAll(); showTab("settings");
  toast("Fill in your business, then add your bank balance and bills");
}
$("#startFresh").addEventListener("click", startFresh);
$("#startFreshBanner").addEventListener("click", startFresh);

// ---------- lock screen & boot ----------
function enterApp() {
  document.body.classList.remove("locked");
  $("#cashDate").value = todayISO();
  resetExpenseForm();
  renderAll();
  showTab("home");
  startIdleTimer();
}

function startIdleTimer() {
  let t;
  const reset = () => { clearTimeout(t); t = setTimeout(lockNow, IDLE_LOCK_MS); };
  ["click", "keydown", "mousemove", "touchstart", "scroll"].forEach(ev => document.addEventListener(ev, reset, { passive: true }));
  reset();
}

$("#lockBtn").addEventListener("click", lockNow);

$("#unlockForm").addEventListener("submit", async e => {
  e.preventDefault();
  const btn = e.target.querySelector("button[type=submit]");
  btn.disabled = true; btn.textContent = "Unlocking…"; $("#unlockErr").textContent = "";
  try {
    const opened = await openVault($("#unlockPw").value, storedVault());
    session = { key: opened.key, salt: opened.salt };
    state = opened.state;
    $("#unlockPw").value = "";
    enterApp();
  } catch {
    $("#unlockErr").textContent = "That password didn't work. Try again.";
    btn.disabled = false; btn.textContent = "Unlock";
    $("#unlockPw").select();
  }
});

$("#setupForm").addEventListener("submit", async e => {
  e.preventDefault();
  const pw = $("#setupPw").value;
  if (pw.length < 8) return ($("#setupErr").textContent = "Use at least 8 characters.");
  if (pw !== $("#setupPw2").value) return ($("#setupErr").textContent = "The passwords don't match.");
  const start = document.querySelector("input[name=start]:checked").value;
  if (start === "legacy") {
    try { state = JSON.parse(localStorage.getItem(STORE_KEY)); } catch { state = null; }
  }
  if (!state) state = start === "demo" ? demoState() : freshState();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  session = { key: await deriveKey(pw, salt), salt };
  await save();
  localStorage.removeItem(STORE_KEY); // the old unencrypted copy, if there was one
  $("#setupPw").value = $("#setupPw2").value = "";
  enterApp();
  if (start === "fresh") { showTab("settings"); toast("Fill in your business, then add your bank balance and bills"); }
});

$("#forgotBtn").addEventListener("click", () => {
  if (!confirm("Your password can't be recovered. Without it, the only option is to erase the books on this device and start over. If you have a backup, you can restore it afterward with the password it was saved under.\n\nErase and start over?")) return;
  if (!confirm("Last check: permanently erase the locked books on this device?")) return;
  localStorage.removeItem(VAULT_KEY);
  location.reload();
});

(function boot() {
  if (!window.crypto || !crypto.subtle) {
    $("#noCrypto").classList.remove("hidden");
    return;
  }
  if (storedVault()) {
    $("#unlockForm").classList.remove("hidden");
    $("#unlockPw").focus();
  } else {
    if (localStorage.getItem(STORE_KEY)) {
      $("#legacyOpt").classList.remove("hidden");
      $("#legacyOpt input").checked = true;
    }
    $("#setupForm").classList.remove("hidden");
    $("#setupPw").focus();
  }
})();
