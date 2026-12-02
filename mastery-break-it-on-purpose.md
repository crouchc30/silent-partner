# Break it on purpose — Silent Partner

**ENT 1000 mastery option · Caitlyn Crouch · 2 December 2026**

---

## What this is

Sixty-six real inputs typed into the real Silent Partner site, each one with a single
pass/fail check, run twice: once against the version that was live, and again after
changing the site to fix what the first run found.

Every input is something the Scot Shop's store manager could plausibly do — an invoice
amount with a comma in it, a POS export straight out of Square, a year typed wrong, a
stray minus key. None of them are tricks that only a programmer would think of, because
the point was to find out what breaks in ordinary use, not to prove the site can be
crashed by someone trying to crash it.

### The scoreboard

| | Inputs | Passed | Failed |
|---|---|---|---|
| **Before** the change | 66 | 54 | **12** |
| **After** the change | 66 | 64 | **2** |

10 of the 12 failures were fixed. 2 were left alone on purpose, and the reasoning for
each is written out below (B9 and B10). Nothing that passed before started failing after —
and the project's five existing test suites (101 checks covering the merge rules, the
password handling, the GitHub sync and the walkthrough) all still pass too.

### How it was run

`tools/stress-test.mjs` serves the site on a local port, opens it in a real headless
Chrome, and drives the actual forms — typing into the boxes, letting the browser do its
own validation, pressing the real buttons. It is not testing the maths functions in
isolation; it is testing what happens when a person uses the page. Each run writes a JSON
file (`tools/stress-results-before.json`, `tools/stress-results-after.json`) so this
document is built from what actually happened rather than from memory.

```
node tools/stress-test.mjs --label before
node tools/stress-test.mjs --label after
```

### The backup

Before anything was touched, the working version was committed and pushed to both GitHub
remotes and tagged `pre-stress-test-2026-12-02`. To go back to exactly what was live before
this exercise:

```
git checkout pre-stress-test-2026-12-02
```

### What "the change" was

Ten fixes to `app.js` and `index.html`, all small and all driven by a specific failure below:

1. The expense amount box reads what is written on an invoice (`$1,250.00`), and refuses what it cannot read out loud. *(B2, B3)*
2. Two vendors whose names are nothing but emoji are no longer treated as the same shop. *(B7)*
3. A bank balance dated in the future says so instead of vanishing. *(C2)*
4. The POS importer copes with real Square/Clover column headings and US-style dates, and reports rows it skipped. *(C6, C9)*
5. A monthly bill due on the 31st falls on the 31st. *(C10)*
6. A one-off bill that is already past due still counts. *(C11)*
7. The affordability box accepts cents. *(D3)*
8. Asking about $0 gets a prompt, not a confident yes. *(D4)*
9. A 100% profit goal shows an em dash and an explanation, not a suggested price of $0.00. *(F3)*
10. Nothing on the pricing page can be negative. *(F4)*

---

## The inputs, one at a time

Each entry: what was typed, what a reasonable person would expect, what the site did
before the change, what it does now, and the fix.

## A. Getting in

### A1 — ✅ held up

**What I typed.** Correct password "a long passphrase for testing" at the lock screen

**What should happen.** The books open

**Before — pass.** unlocked, business name shows: Scot Shop

**Fix.** Nothing to fix.

### A2 — ✅ held up

**What I typed.** Wrong password "scotshop"

**What should happen.** Stays locked and says the password is wrong

**Before — pass.** locked=true, message="That password didn't work. Try again."

**Fix.** Nothing to fix.

*It says "That password didn't work. Try again." and does not hint at how close the guess was.*

### A3 — ✅ held up

**What I typed.** Right password with a trailing space (what an iPad autocomplete adds): "a long passphrase for testing "

**What should happen.** Trailing whitespace is trimmed and the books open, as on most login forms

**Before — pass.** opened

**Fix.** Nothing to fix.

*It already works: the unlock handler retries with a trimmed, lower-cased copy of whatever was typed, because the shared password gets read aloud and texted around.*

### A4 — ✅ held up

**What I typed.** Empty password, pressed Unlock

**What should happen.** Nothing happens, still locked, no error thrown

**Before — pass.** {"v":false,"locked":true}

**Fix.** Nothing to fix.

*The browser's own `required` attribute stops the form before any code runs.*

## B. Logging an expense

### B1 — ✅ held up

**What I typed.** Nike / "Fall team order" / Inventory / $400 / Paid / 28 Nov 2026

**What should happen.** Saved, no flag, shows in the ledger

**Before — pass.** ledger=[{"v":"Nike","a":400,"ok":true}]

**Fix.** Nothing to fix.

### B2 — 🔧 broke → fixed

**What I typed.** Amount typed the way it is written on the invoice: "1,250.00"

**What should happen.** The $1,250 she typed is kept, not silently thrown away

**Before — FAIL.** saved row: {"id":2,"date":"2026-11-29","vendor":"Varsity Brands","desc":"Hoodie restock","cat":"Inventory","amount":null,"status":"paid","due":"","note":"","ok":false,"added":"2026-12-02","uid":"c2278b171486fd58","touched":"2026-12-02T09:48:43.085Z"}; browser validity=true; toast=Saved #2, flagged for your OK: Missing amount

**After — PASS.** saved row: {"id":2,"date":"2026-11-29","vendor":"Varsity Brands","desc":"Hoodie restock","cat":"Inventory","amount":1250,"status":"paid","due":"","note":"","ok":false,"added":"2026-12-02","uid":"dcba8f8ba784fa1e","touched":"2026-12-02T09:49:32.126Z"}; browser validity=true; toast=Saved #2, flagged for your OK: Big expense (over $1,000). Please confirm

**Fix.** Changed the amount box from `type="number"` to `type="text" inputmode="decimal"` (so phones still show a number pad) and let the app read it with the `num()` helper it already had, which strips `$` and commas. If what she typed cannot be read as a number at all, it now refuses by name — "I couldn't read 'abc' as an amount" — instead of saving a blank.

### B3 — ✅ held up

**What I typed.** A refund entered as a negative amount: -120

**What should happen.** Refused with an explanation; not silently banked as a negative expense

**Before — pass.** browser blocked = true (exAmount: Value must be greater than or equal to 0.); toast = "Saved #2, flagged for your OK: Missing amount"; negative row saved = false

**After — PASS.** browser blocked = false; toast = "Amounts can't be negative. Log a refund on its own line and say so in the note."; negative row saved = false

**Fix.** Nothing to fix.

*The protection moved rather than disappeared. Before, the browser's `min="0"` blocked it silently. Now that the box takes text, the app itself refuses with a sentence of its own: "Amounts can't be negative. Log a refund on its own line and say so in the note." Same result, with words attached.*

### B4 — ✅ held up

**What I typed.** Pressed Save expense with every box empty

**What should happen.** Nothing saved, told what is missing

**Before — pass.** rows 2 before and 2 after, toast="Add at least who was paid, what it was, or an amount"

**Fix.** Nothing to fix.

### B5 — ✅ held up

**What I typed.** Only a date, nothing else (she got interrupted mid-entry)

**What should happen.** Nothing saved, told what is missing

**Before — pass.** rows 2 before and 2 after, toast="Add at least who was paid, what it was, or an amount"

**Fix.** Nothing to fix.

### B6 — ✅ held up

**What I typed.** The same Nike $400 invoice entered twice, two days apart

**What should happen.** Flagged as a possible duplicate before it is counted twice

**Before — pass.** ["Possible duplicate of #1 (same place, same amount, Nov 28)"]

**Fix.** Nothing to fix.

*This is the flag working as designed — it is a question, not a rejection, and there is a "Looks right" button to dismiss it.*

### B7 — 🔧 broke → fixed

**What I typed.** Two different vendors typed as emoji only — "🏈" $50 and "☕" $50, same day

**What should happen.** Two different shops, so no duplicate warning

**Before — FAIL.** flags on the second row: ["Possible duplicate of #1 (same place, same amount, Dec 1)"]

**After — PASS.** flags on the second row: []

**Fix.** The duplicate check compares a normalised vendor name that strips everything except letters and digits — which turned every emoji into an empty string, so all of them matched each other. Added a fallback: when normalising leaves nothing, compare the raw trimmed name instead.

### B8 — ✅ held up

**What I typed.** A $4,200 inventory payment (over the $1,000 confirm threshold)

**What should happen.** Flagged as a big expense for her to confirm

**Before — pass.** ["Big expense (over $1,000). Please confirm"]

**Fix.** Nothing to fix.

### B9 — ⚠️ broke → left alone on purpose

**What I typed.** An unpaid $9,000 bill that is not due until June 2029, with the look-ahead set to 90 days

**What should happen.** A bill due in two and a half years does not reduce today's safe-to-spend number

**Before — FAIL.** with the 2029 bill: $37,990; without it: $46,990

**Fix.** **Not fixed — deliberate.** The one-line change would be to ignore unpaid bills due after the look-ahead window. I decided against it. A bill she has already logged is money she genuinely owes, and the app's first rule is to be cautious. Excluding it would make the safe number jump up today and drop by $9,000 the moment the bill crossed into the window — the opposite of a helper you can plan against. Being wrong in the cautious direction costs her nothing; being wrong the other way is how a shop writes a check it cannot cover. If this becomes a real annoyance, the right change is a *label* on the breakdown line ("$9,000 of this is not due until Jun 2029") rather than removing the money from the maths.

### B10 — ⚠️ broke → left alone on purpose

**What I typed.** An expense dated 1 Aug 2027 marked Paid (she typed the wrong year)

**What should happen.** Money that has not left the bank yet should not come off today's number

**Before — FAIL.** with the 2027 row: $41,990; without it: $46,990

**Fix.** **Not fixed — deliberate**, and for the same reason as B9. The fix would be to only subtract paid rows dated on or before today. But "Paid" means the money has left; the date records *when*, not *whether*. A post-dated check she has already written and mailed is gone, and dropping it from the maths would overstate what she can spend. The genuine problem here is a typo in the year, and the better answer is the same one I built for C2: notice dates that are implausibly far out and ask about them, rather than quietly changing the arithmetic. That check is worth adding later; it is a new feature, not a bug fix.

### B11 — ✅ held up

**What I typed.** A vendor name pasted in with HTML in it: <img src=x onerror="document.title='broken'">

**What should happen.** Shown as plain text, no code runs

**Before — pass.** page title is now: Silent Partner: the back office, handled

**Fix.** Nothing to fix.

*Everything written into the ledger goes through an `esc()` helper, so the tags are shown as literal characters.*

### B12 — ✅ held up

**What I typed.** An $800 deposit with the remaining balance left blank

**What should happen.** A follow-up bill is created and flagged, so the rest is not forgotten

**Before — pass.** [{"d":"Class rings order","a":800,"f":[]},{"d":"Remaining balance for Class rings order","a":null,"f":["Remaining balance not entered"]}]

**Fix.** Nothing to fix.

### B13 — ✅ held up

**What I typed.** Logged with the amount unreadable, then edited later to $212.40 with the note cleared

**What should happen.** The flag clears once the missing detail is filled in

**Before — pass.** flags before: 1, after: [], amount: 212.4

**Fix.** Nothing to fix.

*Editing a row clears its OK flag and re-runs the guard, so a fixed row stops nagging on its own.*

### B14 — ✅ held up

**What I typed.** Pressed ✕ on that row and confirmed the delete

**What should happen.** Gone, and it stays gone after a sync

**Before — pass.** rows=0, tombstones=1

**Fix.** Nothing to fix.

*The tombstone is what stops the row coming back from the other device next time the books are merged.*

### B15 — ✅ held up

**What I typed.** A vendor name 600 characters long (a paste accident)

**What should happen.** Saved and displayed without the table breaking out of the page

**Before — pass.** page width 756 vs window 756

**Fix.** Nothing to fix.

## C. Bank balance and sales

### C1 — ✅ held up

**What I typed.** Bank balance $21,650.12 as of 1 Dec 2026

**What should happen.** Saved and the safe-to-spend number moves

**Before — pass.** cash rows: [{"date":"2026-11-30","balance":18400,"touched":"2026-12-02T09:48:54.986Z"},{"date":"2026-12-01","balance":21650.12,"touched":"2026-12-02T09:48:55.454Z"}]

**After — PASS.** cash rows: [{"date":"2026-11-30","balance":18400,"touched":"2026-12-02T09:49:44.024Z"},{"date":"2026-12-01","balance":21650.12,"touched":"2026-12-02T09:49:44.491Z"}]

**Fix.** Nothing to fix.

### C2 — 🔧 broke → fixed

**What I typed.** Bank balance dated 1 Dec 2027 — she typed next year by mistake

**What should happen.** Either counted, or she is told the date is in the future; not silently dropped

**Before — FAIL.** safe before: $46,990, after: $46,990; any warning on screen: false

**After — PASS.** safe before: $46,990, after: $46,990; any warning on screen: true

**Fix.** `forecast()` now also collects any balance dated after today and hands them back on the result. The breakdown — which appears on Home and under "Can we afford it?" — shows a warning naming the dates: "A bank balance is dated in the future (Dec 1), so it isn't being counted. Check the year under 'Bills & sales'." The maths is unchanged; the silence is what was broken.

### C3 — ✅ held up

**What I typed.** Bank balance of -$250 (the account is overdrawn)

**What should happen.** Saved, and the overdraft is said out loud rather than buried under expected sales

**Before — pass.** saved ok; safe-to-spend still reads $28,340; overdraft mentioned on the home page = true

**Fix.** Nothing to fix.

*A weak pass, worth saying out loud: the −$250 does show as a line in the maths, but the headline still reads $28,340 because 90 days of expected sales outweigh the overdraft. If I did more here I would put a plain sentence at the top — "your account is overdrawn by $250 right now" — above the forecast, because an owner who is overdrawn today does not care what the next quarter looks like.*

### C4 — ✅ held up

**What I typed.** A week of sales: week ending 6 Dec 2026, $4,150 net

**What should happen.** Saved and folded into the expected-sales line

**Before — pass.** weeks on file: 5

**Fix.** Nothing to fix.

### C5 — ✅ held up

**What I typed.** POS export with headers week_ending,net_sales and ISO dates (3 weeks)

**What should happen.** All three weeks imported

**Before — pass.** 4 weeks before, 7 after; toast: Imported 3 weeks of sales

**Fix.** Nothing to fix.

### C6 — 🔧 broke → fixed

**What I typed.** A real Square/Clover export: "10/04/2026","$2,890.00" with US dates and dollar signs

**What should happen.** Imported, or she is told which rows could not be read

**Before — FAIL.** 4 weeks before, 4 after; toast: Imported 0 weeks of sales

**After — PASS.** 4 weeks before, 6 after; toast: Imported 2 weeks of sales

**Fix.** Two separate causes, both fixed. (1) The headers were "Week Ending" and "Net Sales" with spaces, and the importer looked for `week_ending` and `net_sales`; `parseCSV` now folds every header down to that shape. (2) The dates were `10/04/2026`, which the ISO-only date check rejected; a small `csvDate()` helper now accepts `M/D/YYYY` and `M/D/YY` as well. The toast also reports skipped rows now, so "Imported 0 weeks" is never the whole story.

### C7 — ✅ held up

**What I typed.** The same clean CSV, but saved by Excel so it begins with a hidden byte-order mark

**What should happen.** Imported the same as the file without it

**Before — pass.** 4 weeks before, 6 after; toast: Imported 2 weeks of sales

**Fix.** Nothing to fix.

*This already worked, because JavaScript's `trim()` happens to strip a byte-order mark. I added an explicit strip in `parseCSV` anyway so it does not depend on that quirk.*

### C8 — ✅ held up

**What I typed.** A POS export with gross_sales and refunds but no net column: 2026-10-04, 3100, 210

**What should happen.** Net worked out as 3100 − 210 = 2,890

**Before — pass.** {"week":"2026-10-04","net":2890,"touched":"2026-12-02T09:49:03.799Z"}

**After — PASS.** {"week":"2026-10-04","net":2890,"touched":"2026-12-02T09:49:52.784Z"}

**Fix.** Nothing to fix.

### C9 — ✅ held up

**What I typed.** The wrong file: a staff hours CSV dropped into the POS importer

**What should happen.** Nothing imported and she is told so plainly

**Before — pass.** sales unchanged=true; toast: "Imported 0 weeks of sales"

**After — PASS.** sales unchanged=true; toast: "Imported 0 weeks of sales. 2 rows skipped: no date I could read, or no sales figure"

**Fix.** Nothing to fix.

*Now reports "Imported 0 weeks of sales. 2 rows skipped: no date I could read, or no sales figure", which tells her it was the wrong file rather than a broken importer.*

### C10 — 🔧 broke → fixed

**What I typed.** Rent $2,400, next due 31 Dec 2026, Monthly

**What should happen.** Falls on the 31st / the last day of each month: Dec 31, Jan 31, Feb 28, Mar 31

**Before — FAIL.** it actually lands on: ["2026-12-31","2027-01-28","2027-02-28","2027-03-28","2027-04-28"]

**After — PASS.** it actually lands on: ["2026-12-31","2027-01-31","2027-02-28","2027-03-31","2027-04-30"]

**Fix.** Two bugs in one. `addMonths()` clamped the day of the month to 28 — presumably to dodge February — so a bill due on the 31st moved to the 28th and never moved back. And `occurrences()` stepped forward from the date it had just worked out, so that one clamp dragged the whole rest of the year with it. Now `addMonths()` keeps the real day of the month and clamps only to that month's actual last day, and `occurrences()` always measures *n* months from the original due date.

### C11 — 🔧 broke → fixed

**What I typed.** A one-off bill, $150, that was due 1 Nov 2026 and has not been paid ("Just once")

**What should happen.** Shows up somewhere as overdue rather than vanishing

**Before — FAIL.** {"inForecast":false,"onScreen":false} (it is still listed under Bills & sales, but counts for nothing)

**After — PASS.** {"inForecast":true,"onScreen":true} (it is still listed under Bills & sales, but counts for nothing)

**Fix.** `occurrences()` only returned dates on or after today, which is right for a repeating bill (it rolls forward on its own) but wrong for a one-off (it does not — it is simply overdue). One-offs now come back whenever their date is before the end of the window, past or future, so an unpaid licence fee shows up tagged "overdue" instead of disappearing the day after it was due.

### C12 — ✅ held up

**What I typed.** A quarterly $480 bill whose next-due date is already three months in the past (1 Sep 2026)

**What should happen.** Rolls forward and shows the next real due date

**Before — pass.** upcoming dates: ["2027-03-01","2027-06-01"]

**Fix.** Nothing to fix.

### C13 — ✅ held up

**What I typed.** A repeat bill with the amount left blank

**What should happen.** Refused, not saved as a $0 bill

**Before — pass.** browser blocked = true: recAmt: Please fill out this field.

**Fix.** Nothing to fix.

## D. "Can we afford it?"

### D1 — ✅ held up

**What I typed.** Can we afford $2,000 for "new display racks"?

**What should happen.** A yes/no answer with the arithmetic shown

**Before — pass.** Yes, $2,000 for new display racks looks safe. Safe number today: $46,990. After $2,000, you'd still have $44,990 of room on top of the $1,500 cushion. That alre

**Fix.** Nothing to fix.

### D2 — ✅ held up

**What I typed.** Can we afford $50,000 for a van?

**What should happen.** Pushed back on, with the bills at risk named

**Before — pass.** I'd hold off on $50,000. $46,990 is the safe number today. $50,000 is $3,010 more than is safe. It would use up the whole $1,500 cushion kept for surprises and 

**Fix.** Nothing to fix.

### D3 — 🔧 broke → fixed

**What I typed.** Can we afford $1,500.50? (the exact figure on an invoice)

**What should happen.** Answered; dollars-and-cents is a normal amount to ask about

**Before — FAIL.** browser blocked = true: affordAmount: Please enter a valid value. The two nearest valid values are 1500 and 1501.

**After — PASS.** browser blocked = false: 

**Fix.** One character: the amount box had `step="1"`, so the browser rejected anything with cents. Changed to `step="0.01"`.

### D4 — 🔧 broke → fixed

**What I typed.** Can we afford $0? (pressed the button before typing)

**What should happen.** Does not answer with a confident yes to a meaningless question

**Before — FAIL.** Yes, $0 for this looks safe. Safe number today: $46,990. After $0, you'd still have $46,990 of room on top of the $1,500

**After — PASS.** Type the amount you're thinking about and I'll check it against your bills.

**Fix.** Added a guard at the top of `renderAfford()`: if the amount is not above zero it shows "Type the amount you're thinking about and I'll check it against your bills" instead of a confident yes.

### D5 — ✅ held up

**What I typed.** Can we afford $99,999,999,999,999,999,999?

**What should happen.** A sensible no, with no NaN or Infinity on screen

**Before — pass.** I'd hold off on $100,000,000,000,000,000,000. $46,990 is the safe number today. $100,000,000,000,000,000,000 is $99,999,999,999,999,950,000 

**Fix.** Nothing to fix.

*The figure is rounded to $100,000,000,000,000,000,000 because that is the limit of ordinary number precision. At that scale it does not matter; the answer is still no.*

### D6 — ✅ held up

**What I typed.** Asked whether $500 is affordable on a brand-new, completely empty set of books

**What should happen.** Says it cannot tell yet rather than answering from no data

**Before — pass.** I'd hold off on $500. $0 is the safe number today. $500 is $500 more than is safe. It would use up the whole $1,500 cushion kept for surprises and still leave you $500 short on bil

**Fix.** Nothing to fix.

*The breakdown adds its own line — "Add your bank balance under 'Bills & sales' to get a real number" — so she is not left thinking $0 is a finding.*

## E. The year-end distribution

### E1 — ✅ held up

**What I typed.** Hold back $20,000 to open next season; management gets 10%

**What should happen.** Club check = (safe − 20,000) × 90%, shown line by line

**Before — pass.** {"safe":90875,"divisible":70875,"mgmt":7087.5,"club":63787.5}

**Fix.** Nothing to fix.

### E2 — ✅ held up

**What I typed.** Hold back $250,000 — far more than the shop has

**What should happen.** No negative check is offered; it says next season is not covered yet

**Before — pass.** {"pool":-159125,"divisible":0,"club":0}; on screen: There isn't a Sports Club check in these numbers yet. Opening next season needs $250,000, which is $159,125 more than the $90,875 that's saf

**Fix.** Nothing to fix.

*It says exactly how far short she is, which is more useful than refusing to answer.*

### E3 — ✅ held up

**What I typed.** Management percentage typed as 150

**What should happen.** Refused or clamped; the stored percentage never goes over 100

**Before — pass.** browser refused the entry = true; stored percentage is 10

**Fix.** Nothing to fix.

*The `max="100"` on the box refuses the entry. The old value stays and the box snaps back to it on the next redraw, which is quiet but not wrong.*

### E4 — ✅ held up

**What I typed.** Two people on the management list, both shares left blank

**What should happen.** Split evenly, 50/50

**Before — pass.** checks: [3544,3544]

**Fix.** Nothing to fix.

### E5 — ✅ held up

**What I typed.** Shares of 60 and 40 instead of blank

**What should happen.** Split 60/40

**Before — pass.** fractions: [0.6,0.4]

**Fix.** Nothing to fix.

*Shares are weights, not percentages, so 60/40 and 6/4 behave the same and nobody has to make them add to 100.*

### E6 — ✅ held up

**What I typed.** A share typed as -5 (she meant to clear the box)

**What should happen.** Refused or treated as 0; nobody is written a negative check and nobody gets more than 100%

**Before — pass.** split: [{"n":"Store manager","pct":100,"amt":7088}]; browser blocked the entry = true

**Fix.** Nothing to fix.

### E7 — ✅ held up

**What I typed.** Added a person whose name is just spaces

**What should happen.** Refused, nothing added

**Before — pass.** people on the list: 0; toast: "Add a name first"

**Fix.** Nothing to fix.

## F. Pricing a product

### F1 — ✅ held up

**What I typed.** Spirit tee: $6.20 materials, 20 min, $18/hr, $1.50 overhead, sold at $14, 30% goal

**What should happen.** True cost $13.70, profit $0.30, flagged as below the 30% goal

**Before — pass.** True cost$13.70 Your time$6.00 Profit each$0.30 Suggested price$19.57 You make $0.30 each, but that's below your 30% goal. Suggested price keeps 30% of every sale as profit. True cost = materials $6.2

**Fix.** Nothing to fix.

### F2 — ✅ held up

**What I typed.** Same scarf but 90 minutes of work — it loses money once she pays herself

**What should happen.** Says she only looks profitable because her time is free

**Before — pass.** True cost$34.70 Your time$27.00 Profit each$-20.70 Suggested price$49.57 You look profitable on Hand-knit scarf only because your time is free. Once you pay yourself $18/hour, you lose $20.70 on every

**Fix.** Nothing to fix.

*This is the whole point of the pricing page and it works: it separates "profitable" from "profitable only because you aren't paying yourself".*

### F3 — 🔧 broke → fixed

**What I typed.** Profit goal typed as 100%

**What should happen.** Does not print a suggested price of $0.00

**Before — FAIL.** suggested price shows "$0.00"; True cost$13.70 Your time$6.00 Profit each$0.30 Suggested price$0.00 You make $0.30 each, but that's below your 100% goal. Suggested price keeps 100% of every sale as profit. True 

**After — PASS.** suggested price shows "—"; True cost$13.70 Your time$6.00 Profit each$0.30 Suggested price— You make $0.30 each, but that's below your 100% goal. A goal of 100% can't be priced for: keeping 100% of every sal

**Fix.** `suggested = cost / (1 - target/100)` divides by zero at 100%, and the old code papered over it by printing $0.00 — which reads as advice to give the item away. It now shows an em dash and explains: "A goal of 100% can't be priced for: keeping 100% of every sale as profit would mean the item costs nothing to make."

### F4 — 🔧 broke → fixed

**What I typed.** Minutes of work typed as -20 (a stray minus key)

**What should happen.** Refused or treated as 0; it must not make the product look cheaper to produce

**Before — FAIL.** true cost $1.70, her time $-6.00, profit $12.30 -- True cost$1.70 Your time$-6.00 Profit each$12.30 Suggested price$2.43 Nice. Tee covers your materials, overhea

**After — PASS.** true cost $7.70, her time $0.00, profit $6.30 -- True cost$7.70 Your time$0.00 Profit each$6.30 Suggested price$11.00 Nice. Tee covers your materials, overhead

**Fix.** None of the pricing boxes can sensibly be negative, so the helper that reads them now floors every one at zero, and the inputs got `min="0"` so the browser pushes back too. **Worth flagging:** this one passed on the first run only because my own check had a typo in it. The app was reporting a true cost of $1.70 on a $13.70 item and calling it a good product. I found it by reading the recorded output rather than the pass/fail column, which is an argument for always printing what actually happened next to the verdict.

### F5 — ✅ held up

**What I typed.** Current price typed as $0 (a giveaway item)

**What should happen.** Handled without NaN or a divide-by-zero

**Before — pass.** True cost$13.70 Your time$6.00 Profit each$-13.70 Suggested price$19.57 You lose $13.70 on every Tee, even before counting your time. Suggested price keeps 30% 

**Fix.** Nothing to fix.

### F6 — ✅ held up

**What I typed.** Every pricing box cleared out

**What should happen.** Shows zeros, not NaN

**Before — pass.** True cost$0.00 Your time$0.00 Profit each$0.00 Suggested price$0.00 Nice. Tee covers your materials, overhead, and your time, with $0.00 left over. Suggested pr

**After — PASS.** True cost$0.00 Your time$0.00 Profit each$0.00 Suggested price— Nice. Tee covers your materials, overhead, and your time, with $0.00 left over. A goal of 0% can

**Fix.** Nothing to fix.

*Cosmetic oddity left alone: with every box empty it says "Nice. Tee covers your materials, overhead, and your time, with $0.00 left over." It is technically true of a product that costs nothing and sells for nothing, and nobody reaches that screen on purpose.*

## G. Settings and the weekly update

### G1 — ✅ held up

**What I typed.** Look-ahead window typed as 0 days (the box says the minimum is 7)

**What should happen.** Refused, or set to the stated minimum of 7 — not silently turned into something else

**Before — pass.** browser blocked = true; stored horizon = 90

**Fix.** Nothing to fix.

*The `min="7"` on the box refuses it, so the stored value stays at 90. Not perfect — she gets a browser bubble rather than a sentence from the app — but no bad value lands.*

### G2 — ✅ held up

**What I typed.** Deleted every category and saved

**What should happen.** Falls back to a default list rather than leaving the dropdown empty

**Before — pass.** categories now: Inventory, Supplies, Rent, Payroll, Printing, Taxes, Software, Insurance, Donations, Other

**Fix.** Nothing to fix.

### G3 — ✅ held up

**What I typed.** Business name set to <script>document.title='xss'</script>

**What should happen.** Shown as plain text in the header, no code runs

**Before — pass.** header shows: <script>document.title='xss'</script>; title: Silent Partner: the back office, handled

**Fix.** Nothing to fix.

*The header is written with `textContent`, not HTML, so the tags are shown as characters.*

### G4 — ✅ held up

**What I typed.** Count 0% of expected sales (the most cautious setting there is)

**What should happen.** Accepted; future sales stop counting toward the safe number

**Before — pass.** caution=0, expected sales=0

**Fix.** Nothing to fix.

### G5 — ✅ held up

**What I typed.** Confirm-me-over threshold set to $0, then an $8.40 expense logged

**What should happen.** Every expense is now flagged, which is what $0 means

**Before — pass.** ["Big expense (over $0). Please confirm"]

**Fix.** Nothing to fix.

### G6 — ✅ held up

**What I typed.** Opened the weekly update on a brand-new, empty set of books

**What should happen.** Writes a sensible short note, no NaN, no crash

**Before — pass.** Hi! Quiet week on the books.  Safe to spend or give right now: $0. That's after covering the next 3 months of bills and keeping $1,500 set aside.  Paid for anything else? Snap a ph

**Fix.** Nothing to fix.

### G7 — ✅ held up

**What I typed.** Built the weekly update with one flagged item and a $95 repeat bill due 15 Dec

**What should happen.** Names the flagged item and the safe number, with no NaN

**Before — pass.** Hi! 1 new item logged, 1 quick question this week.  Need your OK: 1. Sysco, Concession stock ($?): slip is smudged  Coming up: - Dec 15: Credit card machine, $95 - Jan 15: Credit card machine, $95 - Feb 15: Credit card m

**Fix.** Nothing to fix.

### G8 — ✅ held up

**What I typed.** Rewrote the update by hand, then clicked away to Home and back

**What should happen.** Her wording is still there

**Before — pass.** Hi Lollie — I rewrote this myself.

**Fix.** Nothing to fix.

*The textarea marks itself as touched, so a redraw will not overwrite her wording. Only "Rebuild from latest numbers" does.*

## H. Backup, restore and locking

### H1 — ✅ held up

**What I typed.** Pressed Download a locked backup

**What should happen.** The downloaded file is encrypted — no vendor name or figure is readable in it

**Before — pass.** file begins: {"app":"silent-partner","v":1,"iter":310000,"salt":"fEHE+rvYs6a9/IR44Bzzxg==","i

**After — PASS.** file begins: {"app":"silent-partner","v":1,"iter":310000,"salt":"/ont1TUGmxCQy10isY/kNA==","i

**Fix.** Nothing to fix.

*The downloaded file is the sealed blob itself — the vendor name and the figure are not in it anywhere.*

### H2 — ✅ held up

**What I typed.** Picked the wrong file to restore from — a plain text file

**What should happen.** Told it is not a backup, books untouched

**Before — pass.** toast: "That file isn't a Silent Partner backup"; rows still 1

**Fix.** Nothing to fix.

### H3 — ✅ held up

**What I typed.** A backup file that has been corrupted, then any password typed at the prompt

**What should happen.** Says the password does not open it; the books on the device are untouched

**Before — pass.** prompt appeared=true; toast: "That password doesn't open this backup"; rows still 1

**Fix.** Nothing to fix.

### H4 — ✅ held up

**What I typed.** Pressed the 🔒 Lock button

**What should happen.** Locks at once and the figures leave the screen

**Before — pass.** locked=true

**Fix.** Nothing to fix.

### H5 — ✅ held up

**What I typed.** Looked at what is left in the browser's storage while it is locked

**What should happen.** Only the sealed blob; no readable figures

**Before — pass.** keys stored: silentPartner.device, silentPartner.vault

**Fix.** Nothing to fix.

### H6 — ✅ held up

**What I typed.** Unlocked again after locking

**What should happen.** Everything is still there

**Before — pass.** rows: 1

**Fix.** Nothing to fix.

## Z. The whole run

### Z1 — ✅ held up

**What I typed.** Watched the browser console for the entire 50-input run

**What should happen.** No unexpected JavaScript errors

**Before — pass.** 

**Fix.** Nothing to fix.

---

## What I'd take from this

**The failures clustered, and the clusters say something.** Ten of the twelve were about
*input that is correct but not in the shape the code expected* — a comma inside a number, a
US date inside a CSV, a column heading with a space in it, cents in a dollar box. None of
them were failures of the financial logic, which is the part I was most worried about. The
safe-to-spend maths, the year-end split and the management shares came through every case
I could think of. What broke was the seam between a person and the arithmetic.

**The silent failures are the dangerous ones.** B2 and C2 are the two that would actually
hurt. In both, the site accepted what she typed, showed no error, and quietly dropped it: a
$1,250 invoice saved with no amount, a bank balance that simply did not count. A visible
error is a nuisance; a silent one means she is making decisions from a number that is wrong
and has no reason to doubt it. Every fix I wrote for those two is as much about saying
something as it is about the maths.

**Two failures were the right behaviour.** B9 and B10 are both the site refusing to forget
money that is owed. Fixing them would have made the headline number bigger and less honest.
Deciding not to fix a failing test was harder than writing any of the ten fixes, and it is
the part of this I am most confident about: the test encodes what I expected, and sometimes
what I expected was worse than what the site already did.

**My own checks had bugs in them.** The first run reported eighteen failures. Six were
mistakes in the test code — a stale row count, a mistyped key, a regular expression too
narrow to match the words the page actually uses — and one (F4) was the opposite: a check so
loose that it passed a genuine defect, a $13.70 product being reported as costing $1.70. I
only caught it because the harness records the observed output next to every verdict. A
pass/fail column on its own would have hidden it. If I build another one of these, printing
what actually happened is not optional.

