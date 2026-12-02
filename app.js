/* Silent Partner: a back-office helper for any small business.
 *
 * Ported from the ENT 1000 Harness v1 (silent-partner-harness/). The rules carry over:
 *   1. Show the reserve, and push back when an amount is too risky.
 *   2. No guessing: every dollar comes from forecast(), which is the only place money math happens.
 *   3. Never move money or send anything. It drafts and flags; the owner decides.
 *   4. Plain language.
 * Everything is stored in this browser (localStorage). Nothing leaves the device.
 */

const STEP_MONTHS = { monthly: 1, quarterly: 3, annual: 12 };
const DEFAULT_CATS = ["Inventory", "Supplies", "Rent", "Payroll", "Printing", "Taxes", "Software", "Insurance", "Donations", "Other"];

// The Scot Shop's own list, from the October 2026 session with the store manager. Rent, printing,
// software, insurance and "other" came off: the shop pays no rent or insurance, and printing is
// part of what the inventory costs. "Taxes" split into the two kinds she actually files, which are
// unrelated to each other: income tax the shop owes, and sales tax it collects for the state.
// "Donations" became "distribution", because the Sports Club owns the shop. It isn't a gift.
const SCOT_CATS = ["Inventory", "Supplies", "Payroll", "Income taxes", "Sales taxes",
  "End-of-year distribution: Sports Club", "End-of-year distribution: management"];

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
// n months on from s, keeping the day of the month. A bill due on the 31st falls on the 31st
// every month that has one and on the last day of the months that don't -- which is how rent and
// card-machine fees are actually charged. Always measured from the original date, so February
// never drags the rest of the year back with it.
function addMonths(s, n) {
  const d = parseISO(s);
  const m = d.getUTCMonth() + n;
  const y = d.getUTCFullYear() + Math.floor(m / 12), mm = ((m % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(y, mm + 1, 0)).getUTCDate();
  return toISO(new Date(Date.UTC(y, mm, Math.min(d.getUTCDate(), lastDay))));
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

// ---------- row identity, so two devices' books can be merged ----------
// Every row created from here on carries a uid of its own and the moment it was last touched.
// merge.js uses both: the uid to recognise the same row arriving from another device, the
// timestamp to settle it when the row was edited in two places. Rows written before sync existed
// are deliberately left alone: giving them uids now would stop them matching the other device's
// copy of the very same row, and they'd double up.
function newUid() {
  const b = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(b).map(x => x.toString(16).padStart(2, "0")).join("");
}
function stamp(row) { row.touched = new Date().toISOString(); return row; }
function fresh(row) { row.uid = newUid(); return stamp(row); }

// Deleting leaves a marker behind. Without one, the other device still has the row and would
// hand it straight back the next time the books are merged.
function bury(collection, row) {
  if (!row) return;
  if (!state.deleted) state.deleted = {};
  state.deleted[SPMerge.keyOf(collection, row)] = new Date().toISOString();
}

// ---------- a new set of books ----------
// There is no sample data in this site, sealed or otherwise. The only numbers it can ever show
// are the ones somebody typed in themselves.

function freshState() {
  return {
    settings: {
      name: "My Business", type: "Retail shop", goal: "", reserve: 1500, horizon: 90, caution: 75,
      big: 1000, dupDays: 3, categories: DEFAULT_CATS.slice(), nextYearInv: 0, mgmtPct: 0,
    },
    ledger: [], nextId: 1, cash: [], sales: [], recurring: [], nextRecId: 1,
    mgmt: [], nextMgmtId: 1, deleted: {},
  };
}

// Books sealed by an earlier version of the site are missing the year-end fields. Fill them in as
// soon as they're opened, so nothing downstream has to keep testing for them.
function normalizeState(st) {
  const s = st.settings || (st.settings = {});
  if (s.nextYearInv == null) s.nextYearInv = 0;
  if (s.mgmtPct == null) s.mgmtPct = 0;
  if (!Array.isArray(s.categories) || !s.categories.length) s.categories = DEFAULT_CATS.slice();
  if (!Array.isArray(st.mgmt)) st.mgmt = [];
  if (!st.nextMgmtId) st.nextMgmtId = st.mgmt.reduce((m, p) => Math.max(m, p.id || 0), 0) + 1;
  if (!st.deleted || typeof st.deleted !== "object") st.deleted = {};
  // The sample-number walkthrough has been removed. Books that still carry it, from a browser
  // that loaded the demo back when it existed, are emptied the moment they're opened: the whole
  // point of this version is that every figure in it is real. The set-up is kept, so nobody has
  // to configure the shop again.
  if (st.demo) {
    st.ledger = []; st.cash = []; st.sales = []; st.recurring = []; st.mgmt = [];
    st.nextId = 1; st.nextRecId = 1; st.nextMgmtId = 1; st.deleted = {};
    delete st.demo;
    st.clearedDemo = true; // so the page can say so, once
  }
  return st;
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

// The site ships one sealed set of books: blank-vault.js, empty Scot Shop books already set up
// with her reserve, her window and her categories. That is what the shared link opens, so real
// numbers can go straight in with nothing to configure first.
//
// Capitalisation and stray spaces are forgiven, because this password gets read aloud and texted.
function normalizeShared(pw) { return String(pw || "").trim().toLowerCase(); }

async function decryptWith(key, vault) {
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(vault.iv) }, key, unb64(vault.ct));
  return JSON.parse(dec.decode(pt));
}

async function openShared(password) {
  if (typeof BLANK_VAULT === "undefined") throw new Error("blank vault not loaded");
  const salt = unb64(BLANK_VAULT.salt);
  const key = await deriveKey(normalizeShared(password), salt, BLANK_VAULT.iter || PBKDF2_ITER);
  const blank = await decryptWith(key, BLANK_VAULT); // throws on a wrong password
  return { key, salt, state: blank };
}

function save() {
  if (!session || !state) return saving;
  const snapshot = JSON.parse(JSON.stringify(state));
  const { key, salt } = session;
  saving = saving.then(() => sealVault(key, salt, snapshot))
    .then(v => {
      // The time goes on the outside of the vault, in the clear. Merging needs to know which of
      // two sealed files is the newer one without opening either.
      v.savedAt = new Date().toISOString();
      localStorage.setItem(VAULT_KEY, JSON.stringify(v));
      if (window.SPSync && SPSync.isOn()) SPSync.schedulePush();
    })
    .catch(() => toast("Couldn't save. Is this browser's storage full?"));
  return saving;
}

function localSavedAt() { const v = storedVault(); return (v && v.savedAt) || ""; }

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
    // Fall back to the raw name when there are no letters or digits to normalise, so two
    // different emoji aren't both reduced to "" and read as the same shop.
    const vkey = v => normVendor(v) || String(v || "").trim();
    const dup = state.ledger.find(o => o.id < row.id && o.date && hasAmount(o)
      && vkey(o.vendor) === vkey(row.vendor)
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
  if (!item.due) return out;
  const step = STEP_MONTHS[item.freq];
  // A bill that happens once doesn't roll forward, so if its date has gone by it is simply
  // overdue. Still owed, so it still counts; dropping it was how a $150 licence fee could go
  // missing from the forecast the day after it was due.
  if (!step) {
    if (item.due <= end) out.push(item.due);
    return out;
  }
  for (let k = 0, guard = 0; guard++ < 2000; k++) {
    const due = addMonths(item.due, step * k);
    if (due > end) break;
    if (due >= start) out.push(due);
  }
  return out;
}

function forecast(asOf = todayISO(), proposed = null) {
  const s = state.settings;
  const horizon = Number(s.horizon);
  const end = addDays(asOf, horizon);

  const future = state.cash.filter(c => c.date > asOf);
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
    asOf, end, horizon, cash, snapDate, futureSnaps: future, paidSince, paidSinceTotal, weeklyAvg, expectedSales,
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
  if (f.futureSnaps.length) html += `<div class="callout warn">${f.futureSnaps.length === 1 ? "A bank balance is" : f.futureSnaps.length + " bank balances are"} dated in the future (${f.futureSnaps.map(c => nice(c.date)).join(", ")}), so ${f.futureSnaps.length === 1 ? "it isn't" : "they aren't"} being counted. Check the year under "Bills &amp; sales."</div>`;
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
  if (!(amount > 0)) {
    $("#affordResult").innerHTML = `<div class="callout warn">Type the amount you're thinking about and I'll check it against your bills.</div>`;
    return;
  }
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

// ---------- the year-end distribution ----------
// The Sports Club owns the shop, so the year-end check is its share of the year, not a gift. Two
// things come off the top before that check can be figured: the money the shop needs to open next
// season without borrowing, and the management checks. Whatever survives both is the Club's.
//
// This adds no new money math. It starts from forecast().safe, which has already covered every
// known bill and held back the cushion, and divides it.
function distribution(asOf = todayISO()) {
  const s = state.settings;
  const f = forecast(asOf);
  const nextInv = Math.max(0, Number(s.nextYearInv) || 0);
  const pool = f.safe - nextInv;              // negative means next season isn't covered yet
  const pct = Math.min(100, Math.max(0, Number(s.mgmtPct) || 0));
  const divisible = Math.max(pool, 0);
  const mgmtPool = divisible * (pct / 100);
  return { f, nextInv, pool, divisible, pct, mgmtPool, club: divisible - mgmtPool };
}

// A blank share means "split it evenly". Numbers are weights rather than percentages, so 60 and 40
// divides the pool the same way 6 and 4 does, and nobody has to make the shares add up to 100.
function mgmtSplit(pool) {
  const weights = state.mgmt.map(p => Number(p.share) || 0);
  const total = weights.reduce((t, w) => t + w, 0);
  return state.mgmt.map((p, i) => {
    const frac = total > 0 ? weights[i] / total : (state.mgmt.length ? 1 / state.mgmt.length : 0);
    return { ...p, frac, amount: pool * frac };
  });
}

function distributionRows(d) {
  return `<table class="breakdown">
    <tr><td>Safe to spend or give today</td><td class="num">${money(d.f.safe)}</td></tr>
    <tr><td>Held back to open next season</td><td class="num minus">-${money(d.nextInv)}</td></tr>
    <tr class="total"><td>Left to divide</td><td class="num">${money(d.divisible)}</td></tr>
    <tr><td>Management checks <span class="muted">(${d.pct}% of what's left)</span></td><td class="num minus">-${money(d.mgmtPool)}</td></tr>
    <tr class="total"><td>The Sports Club's check</td><td class="num">${money(d.club)}</td></tr>
  </table>`;
}

function renderClub() {
  const s = state.settings;
  // Don't overwrite a box she's typing in: renderAll() runs after every save, from anywhere.
  if (document.activeElement !== $("#clubInv")) $("#clubInv").value = s.nextYearInv || 0;
  if (document.activeElement !== $("#clubPct")) $("#clubPct").value = s.mgmtPct || 0;

  const d = distribution();
  const short = d.pool < 0;
  const review = flaggedRows().length;

  let html = `<div class="verdict ${short ? "no" : "ok"}">
    <h3>${short
      ? "There isn't a Sports Club check in these numbers yet."
      : `The Sports Club's check comes to ${money(d.club)}.`}</h3>
    <p>${short
      ? `Opening next season needs ${money(d.nextInv)}, which is ${money(-d.pool)} more than the ${money(d.f.safe)} that's safe today. The shop's own next year has to come first.`
      : `That's what's left after every bill the shop knows about for the ${monthsPhrase(d.f.horizon)}, the ${money(d.f.reserve)} cushion, ${money(d.nextInv)} held back to open next season, and ${money(d.mgmtPool)} for the management checks.`}</p>
    ${review ? `<p><em>${review} item${review > 1 ? "s are" : " is"} still waiting on your OK, so this could move once ${review > 1 ? "they're" : "it's"} sorted out.</em></p>` : ""}
    <p class="decide">A recommendation, not a decision. No check is written until you write it.</p></div>`;

  html += `<div class="card"><h2>How that check is figured</h2>${distributionRows(d)}
    <p class="muted" style="margin-top:12px">The first line is the safe number from the home page. This is where <em>that</em> one comes from:</p>
    ${breakdownHTML(d.f)}</div>`;

  $("#clubResult").innerHTML = html;
}

function renderMgmt() {
  const d = distribution();
  const split = mgmtSplit(d.mgmtPool);

  $("#mgmtPoolBox").innerHTML = `<div class="stat-row">
    <div class="stat"><div class="k">Left to divide</div><div class="v">${money(d.divisible)}</div></div>
    <div class="stat"><div class="k">Management's share</div><div class="v">${d.pct}%</div></div>
    <div class="stat"><div class="k">Management pool</div><div class="v">${money(d.mgmtPool)}</div></div>
    <div class="stat"><div class="k">Sports Club's check</div><div class="v">${money(d.club)}</div></div>
  </div>`;

  $("#mgmtTable").innerHTML = `<thead><tr><th>Who</th><th>Share</th><th style="text-align:right">Their check</th><th></th></tr></thead><tbody>` +
    (split.length ? split.map(p => `<tr>
        <td>${esc(p.name)}</td>
        <td>${p.share ? esc(String(p.share)) : `<span class="muted">even</span>`}
          <span class="muted">(${(p.frac * 100).toFixed(1)}%)</span></td>
        <td class="num">${money(p.amount)}</td>
        <td><button class="small danger" data-delmgmt="${p.id}">✕</button></td></tr>`).join("")
      : `<tr><td colspan="4" class="muted" style="text-align:center;padding:24px">Nobody added yet.</td></tr>`) + "</tbody>";

  $("#mgmtResult").innerHTML = split.length
    ? `<div class="callout good">${split.length} check${split.length > 1 ? "s" : ""} adding up to ${money(split.reduce((t, p) => t + p.amount, 0))}. The remaining ${money(d.club)} is the Sports Club's.</div>`
    : `<div class="callout warn">Add the people who get a year-end check and this works out what each one comes to.</div>`;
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
  // Nothing here can sensibly be below zero. A stray minus in "minutes of work" used to subtract
  // her own labour from the cost and report a loss-making item as a good one.
  const v = id => Math.max(0, Number($(id).value) || 0);
  const mat = v("#prMat"), mins = v("#prMin"), wage = v("#prWage"), over = v("#prOver"), price = v("#prPrice"), target = v("#prTarget");
  const labor = (mins / 60) * wage;
  const cost = mat + labor + over;
  const profit = price - cost;
  const margin = price > 0 ? (profit / price) * 100 : 0;
  // A margin of 100% means the item costs nothing to make, so there is no price that reaches it.
  const suggested = target > 0 && target < 100 ? cost / (1 - target / 100) : null;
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
      <div class="stat"><div class="k">Suggested price</div><div class="v">${suggested === null ? "&mdash;" : cents(suggested)}</div></div>
    </div>${call}
    <p class="muted" style="margin-top:12px">${suggested === null
      ? `A goal of ${target}% can't be priced for: keeping ${target}% of every sale as profit would mean the item costs nothing to make. Try a goal under 100%.`
      : `Suggested price keeps ${target}% of every sale as profit.`} True cost = materials ${cents(mat)} + your time ${cents(labor)} + overhead ${cents(over)}.</p>`;
}

function renderSettings() {
  const s = state.settings;
  $("#setName").value = s.name; $("#setType").value = s.type; $("#setGoal").value = s.goal || "";
  $("#setReserve").value = s.reserve; $("#setHorizon").value = s.horizon; $("#setCaution").value = s.caution;
  $("#setBig").value = s.big; $("#setCats").value = s.categories.join(", ");
  renderSyncSettings();
}

function renderAll() {
  $("#bizName").textContent = state.settings.name;
  // Real numbers behind a password several people know is the one risk the site can't design away,
  // so say so until she's set her own.
  $("#sharedPwBanner").classList.toggle("hidden", !state.sharedPw);
  renderHome(); renderExpenses(); renderMoney(); renderUpdate(); renderPricing(); renderSettings();
  renderClub(); renderMgmt();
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
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1); // Excel's byte-order mark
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
  // Square writes "Week Ending", Clover writes "Net Sales", Excel writes "Net Sales ". Fold them
  // all down to the same shape so the column names the importer looks for actually match.
  const head = (rows.shift() || []).map(h => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, ""));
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
// POS exports almost never use ISO dates. Accept the two forms Square, Clover and Excel produce
// alongside it, and leave anything else alone so it can be reported as skipped rather than guessed.
function csvDate(s) {
  const t = String(s || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  const us = t.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2}|\d{4})$/);
  if (us) {
    const [, m, d, y] = us;
    const yyyy = y.length === 2 ? String(2000 + Number(y)) : y;
    const iso = `${yyyy}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
    return parseISO(iso) ? iso : "";
  }
  return "";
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
    r.ok = true; r.note = ""; stamp(r); save(); renderAll(); return toast(`#${r.id} confirmed`);
  }
  if (d.paid) {
    const r = state.ledger.find(x => x.id === Number(d.paid));
    r.status = "paid"; if (!r.date) r.date = todayISO(); stamp(r); save(); renderAll(); return toast(`#${r.id} marked paid`);
  }
  if (d.del) {
    if (!confirm("Delete this expense?")) return;
    bury("ledger", state.ledger.find(x => x.id === Number(d.del)));
    state.ledger = state.ledger.filter(x => x.id !== Number(d.del)); save(); renderAll(); return;
  }
  if (d.delcash) {
    bury("cash", state.cash.find(c => c.date === d.delcash));
    state.cash = state.cash.filter(c => c.date !== d.delcash); save(); renderAll(); return;
  }
  if (d.delsale) {
    bury("sales", state.sales.find(s => s.week === d.delsale));
    state.sales = state.sales.filter(s => s.week !== d.delsale); save(); renderAll(); return;
  }
  if (d.delrec) {
    bury("recurring", state.recurring.find(r => r.id === Number(d.delrec)));
    state.recurring = state.recurring.filter(r => r.id !== Number(d.delrec)); save(); renderAll(); return;
  }
  if (d.delmgmt) {
    bury("mgmt", state.mgmt.find(p => p.id === Number(d.delmgmt)));
    state.mgmt = state.mgmt.filter(p => p.id !== Number(d.delmgmt)); save(); renderAll(); return;
  }
});

$("#clubForm").addEventListener("submit", e => {
  e.preventDefault();
  const s = state.settings;
  s.nextYearInv = Math.max(0, num($("#clubInv").value) ?? 0);
  s.mgmtPct = Math.min(100, Math.max(0, num($("#clubPct").value) ?? 0));
  save(); renderAll(); toast("Saved. The check was refigured");
});

$("#mgmtForm").addEventListener("submit", e => {
  e.preventDefault();
  const name = $("#mgmtName").value.trim();
  if (!name) return toast("Add a name first");
  state.mgmt.push(fresh({ id: state.nextMgmtId++, name, share: num($("#mgmtShare").value) ?? "" }));
  save(); e.target.reset(); renderAll(); toast(`${name} added`);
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
  // The amount box takes text, so "$1,250.00" off an invoice arrives intact instead of being
  // emptied by the browser the moment a comma is typed. Anything unreadable is refused out loud
  // rather than saved as a blank.
  const typedAmount = $("#exAmount").value.trim();
  const amount = num(typedAmount);
  if (typedAmount && amount === null) return toast(`I couldn't read "${typedAmount}" as an amount. Try 1250 or 1250.00`);
  if (amount !== null && amount < 0) return toast("Amounts can't be negative. Log a refund on its own line and say so in the note.");
  const row = {
    date: $("#exDate").value, vendor: $("#exVendor").value.trim(), desc: $("#exDesc").value.trim(),
    cat: $("#exCat").value, amount, status: $("#exStatus").value,
    due: $("#exStatus").value === "unpaid" ? $("#exDue").value : "", note: $("#exNote").value.trim(),
  };
  if (!row.vendor && !row.desc && row.amount === null) return toast("Add at least who was paid, what it was, or an amount");
  if (id) {
    const r = state.ledger.find(x => x.id === id);
    // An edit means a fresh look: the guard re-checks it and the owner confirms again.
    Object.assign(r, row, { ok: false });
    stamp(r);
    if (!flagsFor(r).length) r.ok = true;
    toast(`#${id} updated`);
  } else {
    const r = fresh({ id: state.nextId++, ...row, ok: false, added: todayISO() });
    state.ledger.push(r);
    const flags = flagsFor(r);
    if (!flags.length) r.ok = true;
    if ($("#exDeposit").checked) {
      const bal = num($("#exBalance").value);
      const fu = fresh({
        id: state.nextId++, date: row.date, vendor: row.vendor, desc: `Remaining balance${row.desc ? " for " + row.desc : ""}`,
        cat: row.cat, amount: bal, status: "unpaid", due: $("#exBalanceDue").value,
        note: bal === null ? "Remaining balance not entered" : "", ok: false, added: todayISO(),
      });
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
  state.cash = state.cash.filter(c => c.date !== date).concat(stamp({ date, balance: num($("#cashBal").value) }));
  save(); e.target.reset(); $("#cashDate").value = todayISO(); renderAll(); toast("Balance saved");
});
$("#salesForm").addEventListener("submit", e => {
  e.preventDefault();
  const week = $("#salesDate").value;
  state.sales = state.sales.filter(s => s.week !== week).concat(stamp({ week, net: num($("#salesAmt").value) }));
  save(); e.target.reset(); renderAll(); toast("Sales saved");
});
$("#salesCsv").addEventListener("change", e => readFile(e.target, text => {
  let n = 0, skipped = 0;
  parseCSV(text).forEach(r => {
    const week = csvDate(pick(r, "week_ending", "week", "date"));
    let net = num(pick(r, "net_sales", "net", "sales", "total"));
    if (net === null && pick(r, "gross_sales")) net = (num(r.gross_sales) || 0) - (num(r.refunds) || 0);
    if (!week || net === null) { skipped++; return; }
    state.sales = state.sales.filter(s => s.week !== week).concat(stamp({ week, net })); n++;
  });
  save(); renderAll();
  // Say what did not come in. "Imported 0 weeks" on its own left no way to tell a wrong file
  // from a file the importer simply could not read.
  toast(`Imported ${n} week${n === 1 ? "" : "s"} of sales` +
    (skipped ? `. ${skipped} row${skipped === 1 ? "" : "s"} skipped: no date I could read, or no sales figure` : ""));
}));
$("#recForm").addEventListener("submit", e => {
  e.preventDefault();
  state.recurring.push(fresh({
    id: state.nextRecId++, name: $("#recName").value.trim(), cat: $("#recCat").value, amount: num($("#recAmt").value),
    due: $("#recDue").value, freq: $("#recFreq").value, notes: $("#recNotes").value.trim(),
  }));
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
    state = normalizeState(obj); save(); renderAll(); toast("Backup restored and locked with your current password");
  } else toast("That file isn't a Silent Partner backup");
}));
$("#restoreForm").addEventListener("submit", async e => {
  e.preventDefault();
  try {
    const opened = await openVault($("#restorePw").value, pendingRestore);
    if (!confirm("Replace everything here with this backup?")) return;
    state = normalizeState(opened.state); save(); renderAll();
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
  state.sharedPw = false; // these books are hers now, not the shared link's
  await save();
  e.target.reset();
  renderAll();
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
    const row = fresh({
      id: state.nextId++, date: parseISO(pick(r, "date")) ? r.date : "", vendor: pick(r, "vendor", "payee", "who"),
      desc: pick(r, "description", "desc", "memo", "what"), cat: pick(r, "category", "cat"),
      amount: num(pick(r, "amount", "total")), status: (pick(r, "status").toLowerCase().match(/^(paid|unpaid)$/) || [""])[0],
      due: pick(r, "due_date", "due"), note: pick(r, "needs_review", "note"), ok: false, added: todayISO(),
    });
    state.ledger.push(row);
    if (!flagsFor(row).length) row.ok = true;
    n++;
  });
  save(); renderAll(); toast(`Imported ${n} expense${n === 1 ? "" : "s"}. Check "Needs your OK"`);
}));

function startFresh() {
  if (!confirm("Erase everything in these books and start over? (Download a backup first if you want to keep anything.)")) return;
  state = freshState(); save(); resetExpenseForm(); renderAll(); showTab("settings");
  toast("Fill in your business, then add your bank balance and bills");
}
$("#startFresh").addEventListener("click", startFresh);

// ---------- saving to GitHub ----------
// The books still live in this browser exactly as before. What changes is that after each save
// the same sealed file is also written to a private repository, so it survives this computer.

function startSync() {
  if (!window.SPSync || !SPSync.isOn()) return;
  SPSync.start({
    hasSession: () => !!(session && state),
    usesSharedPassword: () => !!(state && state.sharedPw),
    getState: () => state,
    localSavedAt,
    seal: () => sealVault(session.key, session.salt, JSON.parse(JSON.stringify(state))),
    decrypt: (vault) => decryptWith(session.key, vault),
    applyMerged: (mergedState, report) => {
      state = normalizeState(mergedState);
      save();
      resetExpenseForm();
      renderAll();
      const bits = [];
      if (report.added) bits.push(`${report.added} new`);
      if (report.updated) bits.push(`${report.updated} changed`);
      if (report.removed) bits.push(`${report.removed} removed`);
      if (bits.length) toast(`Picked up from another device: ${bits.join(", ")}`);
    },
  });
}

function renderSyncSettings() {
  if (!window.SPSync || !$("#syncForm")) return;
  const c = SPSync.config() || {};
  const on = SPSync.isOn();
  const fill = (sel, v) => { if (document.activeElement !== $(sel)) $(sel).value = v; };
  fill("#syncOwner", c.owner || "");
  fill("#syncRepo", c.repo || "");
  fill("#syncPath", c.path || "vault.json");
  fill("#syncToken", c.token || "");
  fill("#syncDevice", SPSync.device().label);
  $("#syncSaveBtn").textContent = on ? "Re-check and save" : "Check and turn on";
  $("#syncNowBtn").classList.toggle("hidden", !on);
  $("#syncOffBtn").classList.toggle("hidden", !on);
  $("#syncShared").classList.toggle("hidden", !(state && state.sharedPw));
}

function wireSyncStatus() {
  if (!window.SPSync) return;
  const words = { off: "", working: "Saving\u2026", ok: "Saved", error: "Not saved", blocked: "Paused" };
  const tone = { ok: "good", error: "bad", blocked: "warn", working: "warn" };
  SPSync.onStatus(s => {
    const badge = $("#syncBadge");
    if (badge) {
      badge.className = `sync-badge ${s.state}${s.state === "off" ? " hidden" : ""}`;
      badge.textContent = words[s.state] || "";
      badge.title = [s.text, s.detail].filter(Boolean).join(" \u2014 ");
    }
    const line = $("#syncStatus");
    if (line) {
      line.className = `callout ${tone[s.state] || ""}${s.state === "off" ? " hidden" : ""}`;
      line.textContent = [s.text, s.detail].filter(Boolean).join(" ");
    }
  });
}

if ($("#syncForm")) {
  $("#syncForm").addEventListener("submit", async e => {
    e.preventDefault();
    const err = $("#syncErr");
    err.textContent = "";
    // The shared word is fine while the books sit in one browser. It is not fine once the sealed
    // file is on a server where it can be guessed at offline, so this is a hard stop.
    if (state && state.sharedPw) {
      err.textContent = "Set a password of your own first, just above. The shared word isn't strong enough once the books leave this computer.";
      return;
    }
    const btn = $("#syncSaveBtn");
    btn.disabled = true; btn.textContent = "Checking\u2026";
    const candidate = {
      owner: $("#syncOwner").value.trim(),
      repo: $("#syncRepo").value.trim(),
      path: $("#syncPath").value.trim() || "vault.json",
      token: $("#syncToken").value.trim(),
      enabled: true,
    };
    try {
      const info = await SPSync.test(candidate);
      candidate.branch = info.branch;
      SPSync.setDeviceLabel($("#syncDevice").value);
      SPSync.saveConfig(candidate);
      startSync();
      await SPSync.syncNow();
      toast(`Saving to ${info.full}`);
    } catch (e2) {
      err.textContent = e2.message;
    } finally {
      btn.disabled = false;
      renderSyncSettings();
    }
  });

  $("#syncNowBtn").addEventListener("click", async () => {
    await save();
    await SPSync.syncNow();
  });

  $("#syncOffBtn").addEventListener("click", () => {
    if (!confirm("Stop saving to GitHub?\n\nYour books stay in this browser, and the copy already in the repository stays there. They just stop keeping up with each other.")) return;
    SPSync.clear();
    renderSyncSettings();
    toast("Stopped saving to GitHub");
  });
}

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
  const typed = $("#unlockPw").value;
  await syncReady; // the repository was being checked while the password was being typed
  const mine = storedVault();
  let opened = null;
  let openedFrom = null;

  // Newest first. If the repository holds a copy saved after this browser's, that's the one to
  // open, which is what makes the books follow you between devices. This browser's own copy is
  // still tried: if the two were sealed with different passwords, whichever the typed password
  // opens is the one kept, and neither is thrown away.
  const candidates = window.SPSync
    ? SPSync.unlockCandidates(mine)
    : (mine ? [{ from: "local", vault: mine }] : []);
  for (const cand of candidates) {
    for (const pw of [typed, normalizeShared(typed)]) {
      try { opened = await openVault(pw, cand.vault); openedFrom = cand; break; } catch { /* try the next one */ }
    }
    if (opened) break;
  }
  // Otherwise the link opens the blank Scot Shop books that ship with the site.
  //
  // Only when there is nothing to lose. Once books exist anywhere -- on this device or in the
  // repository -- the shared word that came with the link must open nothing, because what it
  // opens is an EMPTY set, and a few lines below here that empty set gets saved. That would
  // quietly write over a year of her work with nothing, and her own password would afterwards
  // open nothing at all. She is far likelier to type the shared word out of habit than anyone
  // is to want blank books on a device that already holds some; "Start this device over", on
  // this screen, is the deliberate way to do that.
  let seeded = false;
  if (!opened && candidates.length === 0) {
    try {
      const shared = await openShared(typed);
      opened = { key: shared.key, salt: shared.salt, state: shared.state };
      seeded = true;
    } catch { /* wrong password */ }
  }

  if (!opened) {
    // Say which mistake it was. "That didn't work" is baffling when the word she typed is the
    // one written on the note beside her, and it was right up until she chose her own.
    let wasSharedWord = false;
    if (candidates.length) {
      try { await openShared(typed); wasSharedWord = true; } catch { /* genuinely the wrong password */ }
    }
    $("#unlockErr").textContent = wasSharedWord
      ? "That is the password the link came with. These books now open with the password you chose for them."
      : "That password didn't work. Try again.";
    btn.disabled = false; btn.textContent = "Unlock";
    $("#unlockPw").select();
    return;
  }

  session = { key: opened.key, salt: opened.salt };
  state = normalizeState(opened.state);
  if (openedFrom && openedFrom.from === "github") {
    SPSync.noteAdopted(openedFrom.vault);
    await save(); // put the repository's copy in this browser too, so it still works offline
  }
  // Books opened straight from the link are still sealed with the password everyone was given.
  // Flag that, so the page can keep saying so until she picks one of her own.
  if (seeded) {
    state.sharedPw = true;
    await save(); // store it on this device so edits survive a refresh
  }

  $("#unlockPw").value = "";
  btn.disabled = false; btn.textContent = "Unlock";
  enterApp();
  startSync();
  if (state.clearedDemo) {
    delete state.clearedDemo;
    await save();
    toast("The old sample numbers have been cleared out. These books are empty and ready for real figures.");
  } else if (openedFrom && openedFrom.from === "github") {
    toast("Opened the books saved in GitHub");
  }
});

$("#forgotBtn").addEventListener("click", () => {
  if (!confirm("Your password can't be recovered. Without it, the only option is to erase the books on this device and start over. If you have a backup, you can restore it afterward with the password it was saved under.\n\nErase and start over?")) return;
  if (!confirm("Last check: permanently erase the locked books on this device?")) return;
  localStorage.removeItem(VAULT_KEY);
  location.reload();
});

let syncReady = Promise.resolve();

(function boot() {
  if (!window.crypto || !crypto.subtle) {
    $("#noCrypto").classList.remove("hidden");
    return;
  }
  // Start fetching the saved books straight away, so they're in hand by the time the password
  // has been typed. This is only ciphertext: nothing is readable until the password opens it.
  wireSyncStatus();
  if (window.SPSync && SPSync.isOn()) syncReady = SPSync.prefetch().catch(() => null);
  // One door for everybody: the shared password opens the empty Scot Shop books, and a returning
  // visitor's own books on this device open with whatever password sealed them.
  $("#unlockForm").classList.remove("hidden");
  $("#unlockPw").focus();
})();
