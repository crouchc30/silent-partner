# Silent Partner

A private back-office helper for small businesses. It keeps track of money all year so
decisions like "how much can we give or spend?" take minutes instead of a week.

Built for ENT 1000 (Washington and Lee, Fall 2026) by Jillian Gangaram, with Caitlyn Crouch and
Claudia Ramirez. It's based on our interviews with local businesses, especially the Scot Shop.

## What it does

- **Safe-to-spend number:** money left after upcoming bills and a cushion for surprises, with every line of the math shown
- **Can we afford it?:** checks a specific amount and pushes back, naming the bills at risk, if it's too risky
- **Sports Club check:** the end-of-year distribution. Holds back what the shop needs to open next
  season and the management checks, then shows what's left for the Sports Club, with the work shown
- **Management checks:** splits the management pool between the people who get a check, evenly or by
  weighted shares
- **Expense log:** missing details, possible duplicates, and big amounts get flagged for the owner to confirm
- **Bills & sales:** bank balance, weekly sales (POS spreadsheet import), and repeat bills
- **Weekly update:** a plain-language text summary to copy. Nothing is ever sent automatically
- **Pricing:** shows whether a product still makes money once the owner pays themselves
- **Keeping the books:** optionally saves every change to a private GitHub repository, so the
  books survive the computer and follow you to another device. Off until you set it up; see
  [SETUP-SYNC.md](SETUP-SYNC.md)
- **A walkthrough for the owner:** `guide.html`, 27 pages in plain English with a picture of
  every part of the site. Linked from the lock screen and the top bar

The owner makes every decision. The site organizes, flags, and recommends.

## Privacy

- **One shared password opens blank Scot Shop books.** They ship encrypted in `blank-vault.js`
  (AES-256-GCM, key stretched with PBKDF2-SHA256, 310k rounds). There are no numbers in them at
  all: just the store manager's own set-up, so she can start typing instead of configuring.
  The sample-number demo that used to ship alongside has been **deleted**, so there is no way for
  the site to show a figure that nobody typed in. Books from a browser that had loaded the demo
  are emptied automatically the first time they're opened.
- Anything a visitor types afterwards is encrypted with that same password and stored **only in
  their own browser**. Nothing is uploaded, and no visitor can see another visitor's numbers.
  That stays true unless the owner deliberately turns on saving to GitHub, below.
- The site locks itself after 15 minutes without use.
- The page is marked `noindex` and `robots.txt` blocks crawlers, so it stays link-only.

**What the password does and does not do.** It is a door, not a vault. The shared password is a
single short word that several people know, and `blank-vault.js` is served to anyone who loads the
page — so someone determined, with that file in hand, can guess at the password offline. That
matters very little while the file is empty, which is exactly why what ships is empty.

It starts to matter the moment real figures are typed in. Those figures are encrypted and stay in
that one browser, so guessing the shared password off the website does not reveal them — an
attacker would also need the machine. But anyone who knows the shared word and can reach the
computer can open the books.

**So: whoever enters real numbers should change the password first.** Settings → Privacy &
password, one long phrase nobody else has. Until that happens the site says so in a banner on
every page. After that, the shared word no longer opens those books, and a backup downloaded
beforehand still needs the old one.

## Keeping the books: saving to GitHub

Everything above lives in one browser on one machine, which is private but fragile: clear the
browser, switch to the shop iPad, or hand the shop over to the next manager, and it's gone.

Settings → **Keeping your books** turns on saving to a **private** GitHub repository. After every
change the same sealed file is written there through the GitHub API, using a fine-grained token
with write access to that one repository and nothing else. Every save is a commit, so the
repository doubles as an undo history nobody has to maintain. Full instructions, including how to
confirm it actually worked: **[SETUP-SYNC.md](SETUP-SYNC.md)**.

What the repository can see: the ciphertext, the salt, the iv, and the time each save was made
and from which device. Not the password, which never leaves the browser, and not one number.

Two people can work at once. The books are merged row by row rather than file over file, so
nobody's entries get wiped by whoever saved second: both sides' rows are kept, the later edit
wins a genuine clash, and a deleted row stays deleted instead of coming back from the other
device.

Three suites cover this, 65 cases in total, all exiting 0 when they pass:

```
node tools/sync-selftest.mjs    # the merge rules on their own
node tools/sync-roundtrip.mjs   # two devices against a stand-in for the GitHub API
node tools/browser-check.mjs    # the real page in headless Chrome: unlock, type, reload, delete
```

**Two things to know before turning it on.**

The site refuses to sync books that still use the shared password, on purpose. A short word
several people know is a fine door while the books sit in one browser. Once the sealed file is on
a server, it can be guessed at offline by anyone who gets a copy. Set your own password first.

The token is kept in the browser, because the page has to reach the repository before anyone has
unlocked anything. Whoever can use that computer can therefore write to that one private
repository, though they still can't read a number without the password. On a shared machine,
press **Stop saving to GitHub** when you're done.

## The walkthrough

`guide.html` is a 27-page click-through explaining every page of the site and what it is for,
written for someone who is not comfortable with computers. Large type, one idea per page, big
Back and Next buttons, arrow keys, a contents list, and a Print button that lays the whole thing
out as a paper handout. It remembers where you stopped. It is linked from the lock screen and
from the top bar, and it opens without a password, so it can be read before getting in.

The wording lives in `tools/build-guide.py` rather than in the HTML. To change it:

```
python3 tools/build-guide.py     # rebuild guide.html from the wording in that file
node tools/guide-shots.mjs       # re-photograph the site, if the look of it changed
node tools/guide-check.mjs       # 22 checks: every page shows, every picture loads
```

The pictures use example figures that exist only inside `tools/guide-shots.mjs` and are labelled
as examples wherever they appear. Nothing invented is ever written into the site itself.

## Breaking it on purpose

`tools/stress-test.mjs` types 66 deliberately awkward but entirely realistic things into
the real forms in a real browser — an invoice amount with a comma in it, a Square export
with US dates, a bank balance with the wrong year, a bill due on the 31st — and checks each
one against what a reasonable person would expect. It found twelve things; ten were fixed
and two were left alone on purpose. The run, the failures and the reasoning are written up in
**[mastery-break-it-on-purpose.md](mastery-break-it-on-purpose.md)**.

```
node tools/stress-test.mjs --label after
```

## How to open it

Download or clone this repository and open `index.html` in Chrome, Safari, Edge, or Firefox.
There's nothing to install. Enter the shared password at the lock screen.

The books open empty. Every figure in the site is one somebody typed in.

## Changing the starting set-up

The blank books carry the Scot Shop's own set-up — the cushion, the 90-day window, how cautious to
be about expected sales, what counts as big enough to confirm, and her categories — so nothing has
to be configured before real numbers can go in. To change any of that, edit `blankBooks()` in
`tools/seal-blank.mjs` and re-seal:

```
node tools/seal-blank.mjs
```

It asks for the shared password, picks a fresh random salt, and checks the books it just sealed
really are empty before writing them. It prints the set-up it sealed, so you can see what the link
will open.

## Files

| File | What it is |
|---|---|
| `index.html` | The pages |
| `app.js` | Everything the site does, including the forecast math and encryption |
| `guide.html` | The walkthrough. Generated &mdash; edit `tools/build-guide.py`, not this |
| `guide.css`, `guide.js` | How the walkthrough looks and turns its pages |
| `guide/img/` | Pictures of the real site, made by `tools/guide-shots.mjs` |
| `merge.js` | Combining two devices' books without losing either one's entries |
| `sync.js` | Reading and writing the sealed file in the private GitHub repository |
| `blank-vault.js` | Empty Scot Shop books, encrypted. This is what the link opens |
| `styles.css` | The look |
| `_headers` | Security settings used if the site is hosted on Netlify or Cloudflare Pages |
| `robots.txt` | Keeps the site out of search results |
| `tools/seal-blank.mjs` | Rebuilds the blank books, and verifies they're empty before shipping |
| `tools/sync-selftest.mjs` | The merge rules, 21 cases |
| `tools/sync-roundtrip.mjs` | Two devices against a stand-in GitHub, 17 cases |
| `tools/browser-check.mjs` | Drives the real page in headless Chrome, 27 cases |
| `tools/guide-check.mjs` | Checks the walkthrough: every page, every picture, 22 cases |
| `tools/stress-test.mjs` | 66 real inputs typed into the real forms, on purpose awkward ones |
| `mastery-break-it-on-purpose.md` | What those 66 inputs found, before and after fixing it |
| `tools/build-guide.py` | Builds `guide.html`. The wording lives here, not in the HTML |
| `tools/guide-shots.mjs` | Photographs the real site into `guide/img/` |
| `SETUP-SYNC.md` | How to set up saving to GitHub, and how to tell it worked |
