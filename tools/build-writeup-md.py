"""Builds the Markdown version of the write-up from the recorded runs.

    python3 tools/build-writeup-md.py > mastery-break-it-on-purpose.md

Run from the project root.
"""
import json, datetime
B={r['id']:r for r in json.load(open('tools/stress-results-before.json'))['results']}
A={r['id']:r for r in json.load(open('tools/stress-results-after.json'))['results']}

OK = "Nothing to fix."

NOTES = {
"A1": (OK, None),
"A2": (OK, "It says \"That password didn't work. Try again.\" and does not hint at how close the guess was."),
"A3": (OK, "It already works: the unlock handler retries with a trimmed, lower-cased copy of whatever was typed, because the shared password gets read aloud and texted around."),
"A4": (OK, "The browser's own `required` attribute stops the form before any code runs."),

"B1": (OK, None),
"B2": ("Changed the amount box from `type=\"number\"` to `type=\"text\" inputmode=\"decimal\"` (so phones still show a number pad) and let the app read it with the `num()` helper it already had, which strips `$` and commas. If what she typed cannot be read as a number at all, it now refuses by name — \"I couldn't read 'abc' as an amount\" — instead of saving a blank.", None),
"B3": (OK, "The protection moved rather than disappeared. Before, the browser's `min=\"0\"` blocked it silently. Now that the box takes text, the app itself refuses with a sentence of its own: \"Amounts can't be negative. Log a refund on its own line and say so in the note.\" Same result, with words attached."),
"B4": (OK, None),
"B5": (OK, None),
"B6": (OK, "This is the flag working as designed — it is a question, not a rejection, and there is a \"Looks right\" button to dismiss it."),
"B7": ("The duplicate check compares a normalised vendor name that strips everything except letters and digits — which turned every emoji into an empty string, so all of them matched each other. Added a fallback: when normalising leaves nothing, compare the raw trimmed name instead.", None),
"B8": (OK, None),
"B9": ("**Not fixed — deliberate.** The one-line change would be to ignore unpaid bills due after the look-ahead window. I decided against it. A bill she has already logged is money she genuinely owes, and the app's first rule is to be cautious. Excluding it would make the safe number jump up today and drop by $9,000 the moment the bill crossed into the window — the opposite of a helper you can plan against. Being wrong in the cautious direction costs her nothing; being wrong the other way is how a shop writes a check it cannot cover. If this becomes a real annoyance, the right change is a *label* on the breakdown line (\"$9,000 of this is not due until Jun 2029\") rather than removing the money from the maths.", None),
"B10": ("**Not fixed — deliberate**, and for the same reason as B9. The fix would be to only subtract paid rows dated on or before today. But \"Paid\" means the money has left; the date records *when*, not *whether*. A post-dated check she has already written and mailed is gone, and dropping it from the maths would overstate what she can spend. The genuine problem here is a typo in the year, and the better answer is the same one I built for C2: notice dates that are implausibly far out and ask about them, rather than quietly changing the arithmetic. That check is worth adding later; it is a new feature, not a bug fix.", None),
"B11": (OK, "Everything written into the ledger goes through an `esc()` helper, so the tags are shown as literal characters."),
"B12": (OK, None),
"B13": (OK, "Editing a row clears its OK flag and re-runs the guard, so a fixed row stops nagging on its own."),
"B14": (OK, "The tombstone is what stops the row coming back from the other device next time the books are merged."),
"B15": (OK, None),

"C1": (OK, None),
"C2": ("`forecast()` now also collects any balance dated after today and hands them back on the result. The breakdown — which appears on Home and under \"Can we afford it?\" — shows a warning naming the dates: \"A bank balance is dated in the future (Dec 1), so it isn't being counted. Check the year under 'Bills & sales'.\" The maths is unchanged; the silence is what was broken.", None),
"C3": (OK, "A weak pass, worth saying out loud: the −$250 does show as a line in the maths, but the headline still reads $28,340 because 90 days of expected sales outweigh the overdraft. If I did more here I would put a plain sentence at the top — \"your account is overdrawn by $250 right now\" — above the forecast, because an owner who is overdrawn today does not care what the next quarter looks like."),
"C4": (OK, None),
"C5": (OK, None),
"C6": ("Two separate causes, both fixed. (1) The headers were \"Week Ending\" and \"Net Sales\" with spaces, and the importer looked for `week_ending` and `net_sales`; `parseCSV` now folds every header down to that shape. (2) The dates were `10/04/2026`, which the ISO-only date check rejected; a small `csvDate()` helper now accepts `M/D/YYYY` and `M/D/YY` as well. The toast also reports skipped rows now, so \"Imported 0 weeks\" is never the whole story.", None),
"C7": (OK, "This already worked, because JavaScript's `trim()` happens to strip a byte-order mark. I added an explicit strip in `parseCSV` anyway so it does not depend on that quirk."),
"C8": (OK, None),
"C9": (OK, "Now reports \"Imported 0 weeks of sales. 2 rows skipped: no date I could read, or no sales figure\", which tells her it was the wrong file rather than a broken importer."),
"C10": ("Two bugs in one. `addMonths()` clamped the day of the month to 28 — presumably to dodge February — so a bill due on the 31st moved to the 28th and never moved back. And `occurrences()` stepped forward from the date it had just worked out, so that one clamp dragged the whole rest of the year with it. Now `addMonths()` keeps the real day of the month and clamps only to that month's actual last day, and `occurrences()` always measures *n* months from the original due date.", None),
"C11": ("`occurrences()` only returned dates on or after today, which is right for a repeating bill (it rolls forward on its own) but wrong for a one-off (it does not — it is simply overdue). One-offs now come back whenever their date is before the end of the window, past or future, so an unpaid licence fee shows up tagged \"overdue\" instead of disappearing the day after it was due.", None),
"C12": (OK, None),
"C13": (OK, None),

"D1": (OK, None),
"D2": (OK, None),
"D3": ("One character: the amount box had `step=\"1\"`, so the browser rejected anything with cents. Changed to `step=\"0.01\"`.", None),
"D4": ("Added a guard at the top of `renderAfford()`: if the amount is not above zero it shows \"Type the amount you're thinking about and I'll check it against your bills\" instead of a confident yes.", None),
"D5": (OK, "The figure is rounded to $100,000,000,000,000,000,000 because that is the limit of ordinary number precision. At that scale it does not matter; the answer is still no."),
"D6": (OK, "The breakdown adds its own line — \"Add your bank balance under 'Bills & sales' to get a real number\" — so she is not left thinking $0 is a finding."),

"E1": (OK, None),
"E2": (OK, "It says exactly how far short she is, which is more useful than refusing to answer."),
"E3": (OK, "The `max=\"100\"` on the box refuses the entry. The old value stays and the box snaps back to it on the next redraw, which is quiet but not wrong."),
"E4": (OK, None),
"E5": (OK, "Shares are weights, not percentages, so 60/40 and 6/4 behave the same and nobody has to make them add to 100."),
"E6": (OK, None),
"E7": (OK, None),

"F1": (OK, None),
"F2": (OK, "This is the whole point of the pricing page and it works: it separates \"profitable\" from \"profitable only because you aren't paying yourself\"."),
"F3": ("`suggested = cost / (1 - target/100)` divides by zero at 100%, and the old code papered over it by printing $0.00 — which reads as advice to give the item away. It now shows an em dash and explains: \"A goal of 100% can't be priced for: keeping 100% of every sale as profit would mean the item costs nothing to make.\"", None),
"F4": ("None of the pricing boxes can sensibly be negative, so the helper that reads them now floors every one at zero, and the inputs got `min=\"0\"` so the browser pushes back too. **Worth flagging:** this one passed on the first run only because my own check had a typo in it. The app was reporting a true cost of $1.70 on a $13.70 item and calling it a good product. I found it by reading the recorded output rather than the pass/fail column, which is an argument for always printing what actually happened next to the verdict.", None),
"F5": (OK, None),
"F6": (OK, "Cosmetic oddity left alone: with every box empty it says \"Nice. Tee covers your materials, overhead, and your time, with $0.00 left over.\" It is technically true of a product that costs nothing and sells for nothing, and nobody reaches that screen on purpose."),

"G1": (OK, "The `min=\"7\"` on the box refuses it, so the stored value stays at 90. Not perfect — she gets a browser bubble rather than a sentence from the app — but no bad value lands."),
"G2": (OK, None),
"G3": (OK, "The header is written with `textContent`, not HTML, so the tags are shown as characters."),
"G4": (OK, None),
"G5": (OK, None),
"G6": (OK, None),
"G7": (OK, None),
"G8": (OK, "The textarea marks itself as touched, so a redraw will not overwrite her wording. Only \"Rebuild from latest numbers\" does."),

"H1": (OK, "The downloaded file is the sealed blob itself — the vendor name and the figure are not in it anywhere."),
"H2": (OK, None),
"H3": (OK, None),
"H4": (OK, None),
"H5": (OK, None),
"H6": (OK, None),
"Z1": (OK, None),
}

AREA_TITLES = {
 "Getting in": "A. Getting in",
 "Expenses": "B. Logging an expense",
 "Money in": "C. Bank balance and sales",
 "Repeat bills": "C. Bank balance and sales",
 "Afford": "D. \"Can we afford it?\"",
 "Year-end": "E. The year-end distribution",
 "Pricing": "F. Pricing a product",
 "Settings": "G. Settings and the weekly update",
 "Weekly update": "G. Settings and the weekly update",
 "Backup": "H. Backup, restore and locking",
 "Locking": "H. Backup, restore and locking",
 "Whole run": "Z. The whole run",
}

L=[]
w=L.append
nb_fail=[k for k in B if B[k]['result']=='FAIL']
na_fail=[k for k in A if A[k]['result']=='FAIL']
fixed=[k for k in nb_fail if A[k]['result']=='PASS']

w("# Break it on purpose — Silent Partner")
w("")
w("**ENT 1000 mastery option · Caitlyn Crouch · 2 December 2026**")
w("")
w("---")
w("")
w("## What this is")
w("")
w("Sixty-six real inputs typed into the real Silent Partner site, each one with a single")
w("pass/fail check, run twice: once against the version that was live, and again after")
w("changing the site to fix what the first run found.")
w("")
w("Every input is something the Scot Shop's store manager could plausibly do — an invoice")
w("amount with a comma in it, a POS export straight out of Square, a year typed wrong, a")
w("stray minus key. None of them are tricks that only a programmer would think of, because")
w("the point was to find out what breaks in ordinary use, not to prove the site can be")
w("crashed by someone trying to crash it.")
w("")
w("### The scoreboard")
w("")
w("| | Inputs | Passed | Failed |")
w("|---|---|---|---|")
w(f"| **Before** the change | {len(B)} | {len(B)-len(nb_fail)} | **{len(nb_fail)}** |")
w(f"| **After** the change | {len(A)} | {len(A)-len(na_fail)} | **{len(na_fail)}** |")
w("")
w(f"{len(fixed)} of the {len(nb_fail)} failures were fixed. {len(na_fail)} were left alone on purpose, and the reasoning for")
w("each is written out below (B9 and B10). Nothing that passed before started failing after —")
w("and the project's five existing test suites (101 checks covering the merge rules, the")
w("password handling, the GitHub sync and the walkthrough) all still pass too.")
w("")
w("### How it was run")
w("")
w("`tools/stress-test.mjs` serves the site on a local port, opens it in a real headless")
w("Chrome, and drives the actual forms — typing into the boxes, letting the browser do its")
w("own validation, pressing the real buttons. It is not testing the maths functions in")
w("isolation; it is testing what happens when a person uses the page. Each run writes a JSON")
w("file (`tools/stress-results-before.json`, `tools/stress-results-after.json`) so this")
w("document is built from what actually happened rather than from memory.")
w("")
w("```")
w("node tools/stress-test.mjs --label before")
w("node tools/stress-test.mjs --label after")
w("```")
w("")
w("### The backup")
w("")
w("Before anything was touched, the working version was committed and pushed to both GitHub")
w("remotes and tagged `pre-stress-test-2026-12-02`. To go back to exactly what was live before")
w("this exercise:")
w("")
w("```")
w("git checkout pre-stress-test-2026-12-02")
w("```")
w("")
w("### What \"the change\" was")
w("")
w("Ten fixes to `app.js` and `index.html`, all small and all driven by a specific failure below:")
w("")
w("1. The expense amount box reads what is written on an invoice (`$1,250.00`), and refuses what it cannot read out loud. *(B2, B3)*")
w("2. Two vendors whose names are nothing but emoji are no longer treated as the same shop. *(B7)*")
w("3. A bank balance dated in the future says so instead of vanishing. *(C2)*")
w("4. The POS importer copes with real Square/Clover column headings and US-style dates, and reports rows it skipped. *(C6, C9)*")
w("5. A monthly bill due on the 31st falls on the 31st. *(C10)*")
w("6. A one-off bill that is already past due still counts. *(C11)*")
w("7. The affordability box accepts cents. *(D3)*")
w("8. Asking about $0 gets a prompt, not a confident yes. *(D4)*")
w("9. A 100% profit goal shows an em dash and an explanation, not a suggested price of $0.00. *(F3)*")
w("10. Nothing on the pricing page can be negative. *(F4)*")
w("")
w("---")
w("")
w("## The inputs, one at a time")
w("")
w("Each entry: what was typed, what a reasonable person would expect, what the site did")
w("before the change, what it does now, and the fix.")
w("")

seen=set()
for k, r in B.items():
    title=AREA_TITLES[r['area']]
    if title not in seen:
        seen.add(title); w(f"## {title}"); w("")
    before, after = B[k], A[k]
    verdict = {("FAIL","PASS"):"🔧 broke → fixed", ("FAIL","FAIL"):"⚠️ broke → left alone on purpose",
               ("PASS","PASS"):"✅ held up", ("PASS","FAIL"):"❌ REGRESSION"}[(before['result'],after['result'])]
    w(f"### {k} — {verdict}")
    w("")
    w(f"**What I typed.** {r['input']}")
    w("")
    w(f"**What should happen.** {r['expected']}")
    w("")
    if before['result']=='FAIL':
        w(f"**Before — FAIL.** {before['observed']}")
    else:
        w(f"**Before — pass.** {before['observed']}")
    w("")
    if before['observed'] != after['observed'] or before['result'] != after['result']:
        w(f"**After — {'PASS' if after['result']=='PASS' else 'still FAIL'}.** {after['observed']}")
        w("")
    fix, note = NOTES[k]
    w(f"**Fix.** {fix}")
    if note:
        w("")
        w(f"*{note}*")
    w("")

w("---")
w("")
w("## What I'd take from this")
w("")
w("**The failures clustered, and the clusters say something.** Ten of the twelve were about")
w("*input that is correct but not in the shape the code expected* — a comma inside a number, a")
w("US date inside a CSV, a column heading with a space in it, cents in a dollar box. None of")
w("them were failures of the financial logic, which is the part I was most worried about. The")
w("safe-to-spend maths, the year-end split and the management shares came through every case")
w("I could think of. What broke was the seam between a person and the arithmetic.")
w("")
w("**The silent failures are the dangerous ones.** B2 and C2 are the two that would actually")
w("hurt. In both, the site accepted what she typed, showed no error, and quietly dropped it: a")
w("$1,250 invoice saved with no amount, a bank balance that simply did not count. A visible")
w("error is a nuisance; a silent one means she is making decisions from a number that is wrong")
w("and has no reason to doubt it. Every fix I wrote for those two is as much about saying")
w("something as it is about the maths.")
w("")
w("**Two failures were the right behaviour.** B9 and B10 are both the site refusing to forget")
w("money that is owed. Fixing them would have made the headline number bigger and less honest.")
w("Deciding not to fix a failing test was harder than writing any of the ten fixes, and it is")
w("the part of this I am most confident about: the test encodes what I expected, and sometimes")
w("what I expected was worse than what the site already did.")
w("")
w("**My own checks had bugs in them.** The first run reported eighteen failures. Six were")
w("mistakes in the test code — a stale row count, a mistyped key, a regular expression too")
w("narrow to match the words the page actually uses — and one (F4) was the opposite: a check so")
w("loose that it passed a genuine defect, a $13.70 product being reported as costing $1.70. I")
w("only caught it because the harness records the observed output next to every verdict. A")
w("pass/fail column on its own would have hidden it. If I build another one of these, printing")
w("what actually happened is not optional.")
w("")
print("\n".join(L))
