# Silent Partner

A free, private back-office helper for small businesses. It keeps track of money all year so
decisions like "how much can we give or spend?" take minutes instead of a week.

Built for ENT 1000 (Washington and Lee, Fall 2026) by Jillian Gangaram, with Caitlyn Crouch and
Claudia Ramirez. It's based on our interviews with local businesses, especially the Scot Shop.

## What it does

- **Safe-to-spend number:** money left after upcoming bills and a cushion for surprises, with every line of the math shown
- **Can we afford it?:** checks a specific amount and pushes back, naming the bills at risk, if it's too risky
- **Expense log:** missing details, possible duplicates, and big amounts get flagged for the owner to confirm
- **Bills & sales:** bank balance, weekly sales (POS spreadsheet import), and repeat bills
- **Weekly update:** a plain-language text summary to copy. Nothing is ever sent automatically
- **Pricing:** shows whether a product still makes money once the owner pays themselves

The owner makes every decision. The site organizes, flags, and recommends.

## Privacy

- **One shared password opens the Scot Shop demo.** The demo numbers ship encrypted in
  `demo-vault.js` (AES-256-GCM, key stretched with PBKDF2-SHA256, 310k rounds). They are not
  readable in the source. Without the password there is nothing on the page to read.
- Anything a visitor types afterwards is encrypted with that same password and stored **only in
  their own browser**. Nothing is uploaded, and no visitor can see another visitor's numbers.
- The site locks itself after 15 minutes without use.
- The page is marked `noindex` and `robots.txt` blocks crawlers, so it stays link-only.

**What the password does and does not do.** It is a door, not a vault. The shared password is a
single short word that several people know, and the encrypted file is served to anyone who loads
the page — so someone determined, with the file in hand, can guess at it offline. That is an
acceptable trade for invented demo data. **Do not put real Scot Shop figures into the hosted
copy.** Real books belong on one machine, under a long password nobody else has.

## How to open it

Download or clone this repository and open `index.html` in Chrome, Safari, Edge, or Firefox.
There's nothing to install. Enter the shared password at the lock screen.

All Scot Shop figures are invented sample data.

## Changing the demo data

The demo lives encrypted, so unlock it, edit it, and seal it again:

```
node tools/seal-demo.mjs unseal   # writes demo-plain.json
# edit demo-plain.json
node tools/seal-demo.mjs seal     # rewrites demo-vault.js and verifies it reopens
```

Both steps ask for the shared password. `demo-plain.json` is gitignored — keep it that way, and
never upload it to the web server, or the encryption is pointless.

## Files

| File | What it is |
|---|---|
| `index.html` | The pages |
| `app.js` | Everything the site does, including the forecast math and encryption |
| `demo-vault.js` | The Scot Shop demo, encrypted. Unreadable without the shared password |
| `styles.css` | The look |
| `_headers` | Security settings used if the site is hosted on Netlify or Cloudflare Pages |
| `robots.txt` | Keeps the site out of search results |
| `tools/seal-demo.mjs` | Unseals and re-seals the demo data when the numbers change |
