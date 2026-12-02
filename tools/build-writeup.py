# -*- coding: utf-8 -*-
"""Builds the Word version of the write-up from the recorded runs.

    python3 tools/build-writeup.py

The wording for each of the 66 results lives in tools/build-writeup-wording.py; the
fix notes live in tools/build-writeup-md.py, which builds the Markdown version.
Run from the project root.
"""
import json, re, sys, io, os, contextlib
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import importlib.util
_spec = importlib.util.spec_from_file_location("wording", os.path.join(HERE, "build-writeup-wording.py"))
_w = importlib.util.module_from_spec(_spec); _spec.loader.exec_module(_w)
R = _w.R
from docx import Document
from docx.shared import Pt, Inches, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT

# reuse the fix notes already written for the markdown version
ns = {}
src = open(os.path.join(HERE, "build-writeup-md.py")).read()
with contextlib.redirect_stdout(io.StringIO()):
    exec(compile(src, "build-writeup-md.py", "exec"), ns)
NOTES = ns["NOTES"]

B = {r['id']: r for r in json.load(open('tools/stress-results-before.json'))['results']}
A = {r['id']: r for r in json.load(open('tools/stress-results-after.json'))['results']}

GREEN = RGBColor(0x1B, 0x6B, 0x3A)
RED   = RGBColor(0xA3, 0x1D, 0x1D)
AMBER = RGBColor(0x8A, 0x5A, 0x00)
GREY  = RGBColor(0x5A, 0x5A, 0x5A)
INK   = RGBColor(0x1A, 0x1A, 0x1A)

doc = Document()
# page + base styles
for s in doc.sections:
    s.top_margin = s.bottom_margin = Inches(0.9)
    s.left_margin = s.right_margin = Inches(1.0)
normal = doc.styles["Normal"]
normal.font.name = "Calibri"; normal.font.size = Pt(11); normal.font.color.rgb = INK
normal.paragraph_format.space_after = Pt(8)
normal.paragraph_format.line_spacing = 1.15

TOKEN = re.compile(r"(\*\*.+?\*\*|\*[^*]+?\*|`[^`]+?`)")
def rich(p, text, base_bold=False, color=None, size=None):
    """Render **bold**, *italic* and `code` into real Word runs."""
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    for part in TOKEN.split(text):
        if not part: continue
        if part.startswith("**") and part.endswith("**"):
            r = p.add_run(part[2:-2]); r.bold = True
        elif part.startswith("`") and part.endswith("`"):
            r = p.add_run(part[1:-1]); r.font.name = "Consolas"; r.font.size = Pt(9.5)
        elif part.startswith("*") and part.endswith("*") and len(part) > 2:
            r = p.add_run(part[1:-1]); r.italic = True
        else:
            r = p.add_run(part)
        if base_bold: r.bold = True
        if color is not None: r.font.color.rgb = color
        if size is not None: r.font.size = Pt(size)
    return p

def para(text="", space_after=8, **kw):
    p = doc.add_paragraph(); p.paragraph_format.space_after = Pt(space_after)
    if text: rich(p, text, **kw)
    return p

def labelled(label, text, color=None):
    p = doc.add_paragraph(); p.paragraph_format.space_after = Pt(5)
    p.paragraph_format.left_indent = Inches(0.0)
    r = p.add_run(label + "  "); r.bold = True; r.font.color.rgb = color or GREY; r.font.size = Pt(9.5)
    r.font.all_caps = True
    rich(p, text)
    return p

def h(text, level, color=None, size=None, space_before=18, space_after=6):
    p = doc.add_heading(level=level)
    p.paragraph_format.space_before = Pt(space_before)
    p.paragraph_format.space_after = Pt(space_after)
    r = p.add_run(text)
    r.font.name = "Calibri"; r.font.color.rgb = color or INK
    if size: r.font.size = Pt(size)
    return p

# ----------------------------------------------------------------- cover
t = doc.add_paragraph(); t.paragraph_format.space_after = Pt(2)
r = t.add_run("Break it on purpose"); r.bold = True; r.font.size = Pt(26); r.font.color.rgb = INK
st = doc.add_paragraph(); st.paragraph_format.space_after = Pt(16)
r = st.add_run("Stress-testing Silent Partner with 66 real inputs"); r.font.size = Pt(14); r.font.color.rgb = GREY
para("ENT 1000 mastery option  ·  Caitlyn Crouch  ·  2 December 2026", color=GREY, size=10)

h("What this is", 1, space_before=14)
para("Sixty-six real inputs typed into the real Silent Partner site, each with a single pass/fail "
     "check, run twice: once against the version that was live, and again after changing the site "
     "to fix what the first run found.")
para("Every input is something the Scot Shop’s store manager could plausibly do — an invoice amount "
     "with a comma in it, a POS export straight out of Square, a year typed wrong, a stray minus key. "
     "None of them are tricks that only a programmer would think of, because the point was to find out "
     "what breaks in ordinary use, not to prove the site can be crashed by someone trying to crash it.")

# scoreboard
h("The scoreboard", 2, size=14, space_before=14)
nb = sum(1 for k in B if B[k]['result'] == 'FAIL')
na = sum(1 for k in A if A[k]['result'] == 'FAIL')
tbl = doc.add_table(rows=3, cols=4); tbl.style = "Light Grid Accent 1"; tbl.alignment = WD_TABLE_ALIGNMENT.LEFT
hdr = ["", "Inputs", "Passed", "Failed"]
rows = [["Before the change", str(len(B)), str(len(B)-nb), str(nb)],
        ["After the change",  str(len(A)), str(len(A)-na), str(na)]]
for i, v in enumerate(hdr):
    c = tbl.rows[0].cells[i]; c.text = ""
    rr = c.paragraphs[0].add_run(v); rr.bold = True
for ri, row in enumerate(rows, start=1):
    for ci, v in enumerate(row):
        c = tbl.rows[ri].cells[ci]; c.text = ""
        rr = c.paragraphs[0].add_run(v)
        if ci == 0 or ci == 3: rr.bold = True
        if ci == 3: rr.font.color.rgb = RED if int(v) > 2 else AMBER
para()
para("Ten of the twelve failures were fixed. Two were left failing on purpose, and the reasoning for "
     "each is written out in full (B9 and B10). Nothing that passed before started failing after — and "
     "the project’s five existing test suites, 101 checks covering the merge rules, the password handling, "
     "the GitHub sync and the walkthrough, all still pass too.")

h("How it was run", 2, size=14)
para("tools/stress-test.mjs serves the site on a local port, opens it in a real headless Chrome, and "
     "drives the actual forms — typing into the boxes, letting the browser do its own validation, pressing "
     "the real buttons. It is not testing the maths functions in isolation; it is testing what happens when "
     "a person uses the page. Each run writes a JSON file, so this document is built from what actually "
     "happened rather than from memory.")

h("The backup", 2, size=14)
para("Before anything was touched, the working version was committed and pushed to both GitHub remotes "
     "and tagged `pre-stress-test-2026-12-02`. Running `git checkout pre-stress-test-2026-12-02` returns "
     "the project to exactly what was live before this exercise.")

h("What I changed", 2, size=14)
para("Ten fixes to app.js and index.html, all small, each driven by a specific failure below.")
fixes = [
 "The expense amount box reads what is written on an invoice ($1,250.00), and refuses what it cannot read, out loud.  (B2, B3)",
 "Two vendors whose names are nothing but emoji are no longer treated as the same shop.  (B7)",
 "A bank balance dated in the future says so instead of vanishing.  (C2)",
 "The POS importer copes with real Square and Clover column headings and US-style dates, and reports the rows it skipped.  (C6, C9)",
 "A monthly bill due on the 31st falls on the 31st.  (C10)",
 "A one-off bill that is already past due still counts.  (C11)",
 "The affordability box accepts cents.  (D3)",
 "Asking about $0 gets a prompt, not a confident yes.  (D4)",
 "A 100% profit goal shows an explanation, not a suggested price of $0.00.  (F3)",
 "Nothing on the pricing page can be negative.  (F4)",
]
for i, f in enumerate(fixes, 1):
    p = doc.add_paragraph(style="List Number"); p.paragraph_format.space_after = Pt(3)
    rich(p, f)

doc.add_page_break()

# ----------------------------------------------------------------- the inputs
h("The 66 inputs, one at a time", 1, space_before=0)
para("For each one: what I typed, the pass/fail check it had to meet, what the site did before the "
     "change, what it does now, and how I’d fix it.", color=GREY)

AREA = {"Getting in":"A.  Getting in", "Expenses":"B.  Logging an expense",
        "Money in":"C.  Bank balance, sales and repeat bills", "Repeat bills":"C.  Bank balance, sales and repeat bills",
        "Afford":"D.  “Can we afford it?”", "Year-end":"E.  The year-end distribution",
        "Pricing":"F.  Pricing a product", "Settings":"G.  Settings and the weekly update",
        "Weekly update":"G.  Settings and the weekly update", "Backup":"H.  Backup, restore and locking",
        "Locking":"H.  Backup, restore and locking", "Whole run":"Z.  The whole run"}
STATUS = {("FAIL","PASS"): ("BROKE  →  FIXED", RED),
          ("FAIL","FAIL"): ("BROKE  →  LEFT ALONE ON PURPOSE", AMBER),
          ("PASS","PASS"): ("HELD UP", GREEN),
          ("PASS","FAIL"): ("REGRESSION", RED)}

seen = set()
for k, before in B.items():
    after = A[k]
    title, res_b, res_a = R[k]
    area = AREA[before['area']]
    if area not in seen:
        seen.add(area); h(area, 1, space_before=22)
    label, colour = STATUS[(before['result'], after['result'])]

    ph = doc.add_paragraph(); ph.paragraph_format.space_before = Pt(16); ph.paragraph_format.space_after = Pt(4)
    r = ph.add_run(f"{k}  ·  {title}"); r.bold = True; r.font.size = Pt(13); r.font.color.rgb = INK
    pt_ = doc.add_paragraph(); pt_.paragraph_format.space_after = Pt(7)
    r = pt_.add_run(label); r.bold = True; r.font.size = Pt(8.5); r.font.color.rgb = colour; r.font.all_caps = True

    labelled("What I typed", before['input'])
    labelled("The check", before['expected'] + ".")
    labelled("Before the change", res_b, color=RED if before['result']=='FAIL' else GREEN)
    if res_a:
        labelled("After the change", res_a, color=GREEN if after['result']=='PASS' else AMBER)
    fix, note = NOTES[k]
    labelled("How to fix it", fix)
    if note:
        p = doc.add_paragraph(); p.paragraph_format.space_after = Pt(5)
        p.paragraph_format.left_indent = Inches(0.25)
        rich(p, note, size=10, color=GREY)

# ----------------------------------------------------------------- closing
doc.add_page_break()
h("What I’d take from this", 1, space_before=0)
closing = [
("The failures clustered, and the clusters say something.",
 "Ten of the twelve were about input that is correct but not in the shape the code expected — a comma "
 "inside a number, a US date inside a CSV, a column heading with a space in it, cents in a dollar box. "
 "None of them were failures of the financial logic, which is the part I was most worried about. The "
 "safe-to-spend maths, the year-end split and the management shares came through every case I could think "
 "of. What broke was the seam between a person and the arithmetic."),
("The silent failures are the dangerous ones.",
 "B2 and C2 are the two that would actually hurt. In both, the site accepted what she typed, showed no "
 "error, and quietly dropped it: a $1,250 invoice saved with no amount, a bank balance that simply did not "
 "count. A visible error is a nuisance; a silent one means she is making decisions from a number that is "
 "wrong and has no reason to doubt it. Every fix I wrote for those two is as much about saying something as "
 "it is about the maths."),
("Two failures were the right behaviour.",
 "B9 and B10 are both the site refusing to forget money that is owed. Fixing them would have made the "
 "headline number bigger and less honest. Deciding not to fix a failing test was harder than writing any of "
 "the ten fixes, and it is the part of this I am most confident about: the test encodes what I expected, and "
 "sometimes what I expected was worse than what the site already did."),
("My own checks had bugs in them.",
 "The first run reported eighteen failures. Six were mistakes in the test code — a stale row count, a "
 "mistyped key, a regular expression too narrow to match the words the page actually uses — and one (F4) was "
 "the opposite: a check so loose that it passed a genuine defect, a $13.70 product being reported as costing "
 "$1.70 and praised for it. I only caught it because the harness records the observed output next to every "
 "verdict. A pass/fail column on its own would have hidden it. If I build another one of these, printing "
 "what actually happened is not optional."),
]
for head, body in closing:
    p = doc.add_paragraph(); p.paragraph_format.space_before = Pt(10); p.paragraph_format.space_after = Pt(8)
    r = p.add_run(head + "  "); r.bold = True
    p.add_run(body)

out = "Break it on purpose - Silent Partner.docx"
doc.save(out)
print("wrote", out)
