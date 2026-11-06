# Keeping the books: setting up saving to GitHub

Out of the box, Silent Partner keeps the books in one browser on one computer. That's private,
but it's also fragile: clear the browser, switch to the shop iPad, or hand the shop to next
year's manager, and everything typed in is gone.

Turning this on means every save also writes the same locked file to a **private** repository.
The books then survive the computer, and anyone you set up the same way sees the same numbers.

It takes about ten minutes, once.

---

## Before you start: change the password

Sync will refuse to turn on while the books still use the shared word from the link, and that
refusal is deliberate.

While the books sat only in this browser, a short word several people know was a reasonable
door. Once the locked file is sitting on a server, somebody who gets hold of it can guess at
that word offline, for as long as they like, with no one watching. So:

**Settings → Privacy & password → pick one long phrase nobody else has.**

Write it down somewhere safe. There is no reset: without it the books cannot be opened, by you
or anyone.

---

## 1. Make the storage repository

1. Go to <https://github.com/new>.
2. **Repository name:** `silent-partner-books`
3. **Private.** Not public. The site checks this and refuses to save to a public repository.
4. Tick **Add a README file**, so the repository starts with a branch in it.
5. **Create repository.**

Nothing else goes in here. It holds one file, `vault.json`, and that file is ciphertext.

If Jillian and Claudia need to see it, add them under **Settings → Collaborators**. They will
each still need a token of their own (step 2) to use it from the site.

## 2. Make a token

1. Go to <https://github.com/settings/personal-access-tokens/new>. That's the
   **fine-grained** token page: Settings → Developer settings → Personal access tokens →
   Fine-grained tokens.
2. **Token name:** `silent-partner-books`
3. **Expiration:** pick a date. Put it in your calendar. When it expires the site stops saving
   to GitHub and says so; your books stay safe in the browser either way.
4. **Repository access:** *Only select repositories* → `silent-partner-books`.
   Do not choose "All repositories".
5. **Permissions → Repository permissions → Contents → Read and write.**
   Leave every other permission alone. Contents is the only one needed.
6. **Generate token**, then copy it. GitHub shows it once.

## 3. Turn it on in the site

Open Silent Partner, unlock, then **Settings → Keeping your books: save to GitHub**:

| Field | What to put |
|---|---|
| Repository owner | `crouchc30` |
| Repository name | `silent-partner-books` |
| File name | `vault.json` |
| Name for this device | something you'll recognise, like `Shop iPad` |
| Access token | the token you just copied |

Press **Check and turn on**. The site checks the repository exists, that it's private, and that
the token can actually write to it, before it saves anything.

### How you know it worked

Three things, in this order:

1. The box in Settings turns green and says **Saved to GitHub**.
2. A small **Saved** badge appears in the blue bar at the top of every page.
3. Go to `https://github.com/crouchc30/silent-partner-books` and you'll see a commit named
   **"Books saved from Shop iPad"** and a `vault.json` file. Open it: it's a wall of base64.
   That's what GitHub can see, and that's all it can see.

If instead it shows a red box, the message says which of the five fields is wrong.

## 4. Set up the second device

On the other computer or the iPad, open the site, unlock with **the same password**, and fill in
the same three fields and the same token. Give it a different device name.

From then on both devices keep up with each other: they check for the other's changes when the
page is opened, when you switch back to the tab, and every 45 seconds while it's in front of you.

---

## What happens when two people type at once

Nothing is lost, and that is tested rather than hoped for.

Both sets of entries are kept. If the very same row was edited in two places, the later edit
wins. If somebody deleted a row, it stays deleted instead of reappearing from the other device.
When changes arrive from elsewhere you'll see a short note at the bottom of the screen:
*"Picked up from another device: 2 new, 1 changed."*

Run the tests yourself:

```
node tools/sync-selftest.mjs     # the merge rules, 21 cases
node tools/sync-roundtrip.mjs    # two devices against a stand-in GitHub, 17 cases
node tools/browser-check.mjs     # the real page in headless Chrome, 27 cases
```

All three print `0 failed` and exit 0 when they pass. What they can't check is your own token:
whether it has the right permission and hasn't expired. The three signs in step 3 are how you
confirm that part.

---

## Things that will happen eventually

**The token expires.** The badge turns red and says GitHub rejected the token. Make a new one
(step 2), paste it into Settings, press **Re-check and save**. Nothing is lost in the meantime:
the books carry on saving in the browser and go up as soon as the token works again.

**You change the password.** The books are re-locked with the new one and sent up on the next
save. Other devices will say *"The saved books use a different password"* and, correctly, refuse
to touch anything. On each of those devices, press **Lock**, then unlock with the new password.
They'll pick the books up and carry on.

**You want to stop.** Settings → **Stop saving to GitHub**. The books stay in the browser and
the copy in the repository stays where it is; they just stop keeping up with each other.

**Something looks wrong and you want yesterday's numbers.** Every save is a commit. Open the
repository, click **History** on `vault.json`, and download an older version. Rename it to
anything ending `.json` and load it with Settings → **Restore backup**, using the password that
was in use at the time.

---

## What this costs, honestly

The token is kept in this browser so the page can reach the repository before anyone has
unlocked anything. That means **whoever can use this computer can write to that one private
repository.** They still cannot read a single number without the password, because the file is
encrypted before it ever leaves the page, and the password is never stored or sent anywhere.

So: keep the repository private, give the token access to nothing else, and on any shared or
borrowed machine press **Stop saving to GitHub** when you're done.
