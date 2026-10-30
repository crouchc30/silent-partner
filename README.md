# Silent Partner

A free, private back-office helper for small businesses. It keeps track of money all year so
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

The owner makes every decision. The site organizes, flags, and recommends.

## Privacy

- **One shared password opens blank Scot Shop books.** They ship encrypted in `blank-vault.js`
  (AES-256-GCM, key stretched with PBKDF2-SHA256, 310k rounds). There are no numbers in them at
  all: just the store manager's own set-up, so she can start typing instead of configuring. The
  old sample-number demo is still there in `demo-vault.js`, under the same password, and loads
  from Settings when someone wants the walkthrough.
- Anything a visitor types afterwards is encrypted with that same password and stored **only in
  their own browser**. Nothing is uploaded, and no visitor can see another visitor's numbers.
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

## How to open it

Download or clone this repository and open `index.html` in Chrome, Safari, Edge, or Firefox.
There's nothing to install. Enter the shared password at the lock screen.

The books open empty. Any figures in the Settings → "Load Scot Shop demo" walkthrough are invented
sample data.

## Changing the demo data

The demo lives encrypted, so unlock it, edit it, and seal it again:

```
node tools/seal-demo.mjs unseal   # writes demo-plain.json
# edit demo-plain.json
node tools/seal-demo.mjs seal     # rewrites demo-vault.js and verifies it reopens
```

Both steps ask for the shared password. `demo-plain.json` is gitignored — keep it that way, and
never upload it to the web server, or the encryption is pointless.

Sealing the demo picks a **new random salt**, and the blank books deliberately share that salt so
the site stretches the password once and opens both. So always re-seal the blank books afterwards:

```
node tools/seal-blank.mjs
```

It refuses to run if the password doesn't also open `demo-vault.js`, and it checks the books it
just sealed really are empty before writing them. To change the Scot Shop's starting set-up (the
cushion, the window, the categories), edit `blankBooks()` in that script and run it again.

## Files

| File | What it is |
|---|---|
| `index.html` | The pages |
| `app.js` | Everything the site does, including the forecast math and encryption |
| `blank-vault.js` | Empty Scot Shop books, encrypted. This is what the link opens |
| `demo-vault.js` | The sample-number demo, encrypted. Loads from Settings |
| `styles.css` | The look |
| `_headers` | Security settings used if the site is hosted on Netlify or Cloudflare Pages |
| `robots.txt` | Keeps the site out of search results |
| `tools/seal-demo.mjs` | Unseals and re-seals the demo data when the numbers change |
| `tools/seal-blank.mjs` | Rebuilds the blank books, and verifies they're empty before shipping |
