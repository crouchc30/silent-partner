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

- Each person creates their own password. Their data is encrypted with it (AES-256, PBKDF2) and
  stored only in their own browser. Nothing is uploaded anywhere.
- Anyone who opens the site sees only the lock screen. Nobody can see anyone else's numbers.
- It locks itself after 15 minutes without use. Forgotten passwords can't be recovered, so
  download a (locked) backup from Settings now and then.

## How to open it

Download or clone this repository and open `index.html` in Chrome, Safari, Edge, or Firefox.
There's nothing to install.

To try it with sample numbers, pick **The Scot Shop demo** when you create a password.
All Scot Shop figures are invented sample data.

## Files

| File | What it is |
|---|---|
| `index.html` | The pages |
| `app.js` | Everything the site does, including the forecast math and encryption |
| `styles.css` | The look |
| `_headers` | Security settings used if the site is hosted on Netlify or Cloudflare Pages |
