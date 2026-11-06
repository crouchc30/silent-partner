/* Silent Partner: keeping the books in one place, so they're there tomorrow.
 *
 * Without this file the books live in one browser on one machine. Clear the browser, switch to
 * the shop iPad, or hand the job to the next manager, and everything typed in is gone. That is
 * the thing this fixes.
 *
 * How it works. A second, PRIVATE GitHub repository holds one file: the same sealed vault the
 * site already writes to this browser. The site reads and writes that file through the GitHub
 * API with a fine-grained token. Every save is a commit, so the repo also becomes an undo
 * history nobody has to maintain.
 *
 * What GitHub can see. The file is the encrypted blob and nothing else: ciphertext, the salt, the
 * iv, and a timestamp saying when it was saved and from which device. The password never leaves
 * this browser and is never written to the repo, so GitHub, and anyone with repo access, holds
 * numbers they cannot read.
 *
 * What that costs. The token is kept in this browser so the page can reach the repo before
 * anyone has unlocked anything. Anyone who can use this computer can therefore write to that one
 * private repo. That's the trade that buys "it's still here tomorrow", and the Settings page
 * says so plainly.
 *
 * Why the password must be changed first. While the books sat only in this browser, the short
 * shared word was a reasonable door. Once the sealed file is sitting on a server, somebody who
 * gets hold of it can guess at that word offline for as long as they like. So sync refuses to
 * turn on until the books have a password of their own.
 */
(function () {
  "use strict";

  const CFG_KEY = "silentPartner.sync";
  const DEVICE_KEY = "silentPartner.device";
  const API = "https://api.github.com";
  const PUSH_DEBOUNCE_MS = 2000;   // let a burst of typing settle into one commit
  const POLL_MS = 45000;           // how often to look for someone else's entries
  const RETRY_MS = 20000;          // after a failure, before trying again

  let cfg = null;
  let hooks = null;                // wired up by app.js so this file never reaches into its state
  let remoteSha = null;            // the blob sha of the file as we last saw it
  let lastMergedSha = null;        // the version of the file we have already taken on board
  let pushTimer = null, pollTimer = null, retryTimer = null;
  let chain = Promise.resolve();   // one pass at a time, in the order they were asked for
  let pendingPush = false;
  let prefetched = null;           // the remote vault, fetched before the lock screen
  let status = { state: "off", text: "Not saving to GitHub", detail: "" };
  const listeners = [];

  /* ---------- small helpers ---------- */

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  function toBase64(str) {
    const bytes = encoder.encode(str);
    let s = "";
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function fromBase64(b64) {
    const clean = String(b64 || "").replace(/\s+/g, "");
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return decoder.decode(bytes);
  }

  function loadCfg() {
    try { cfg = JSON.parse(localStorage.getItem(CFG_KEY)) || null; } catch { cfg = null; }
    return cfg;
  }
  function saveCfg(next) {
    cfg = next;
    if (next) localStorage.setItem(CFG_KEY, JSON.stringify(next));
    else localStorage.removeItem(CFG_KEY);
    return cfg;
  }
  function isOn() { return !!(cfg && cfg.enabled && cfg.token && cfg.owner && cfg.repo); }

  // A name for this machine, so "last saved by" means something to a human.
  function device() {
    let d = null;
    try { d = JSON.parse(localStorage.getItem(DEVICE_KEY)); } catch { /* make a new one */ }
    if (!d || !d.id) {
      const bits = crypto.getRandomValues(new Uint8Array(4));
      d = { id: Array.from(bits).map(b => b.toString(16).padStart(2, "0")).join(""), label: guessDeviceName() };
      localStorage.setItem(DEVICE_KEY, JSON.stringify(d));
    }
    return d;
  }
  function setDeviceLabel(label) {
    const d = device();
    d.label = String(label || "").trim() || guessDeviceName();
    localStorage.setItem(DEVICE_KEY, JSON.stringify(d));
    return d;
  }
  function guessDeviceName() {
    const ua = navigator.userAgent || "";
    if (/iPad/.test(ua)) return "iPad";
    if (/iPhone/.test(ua)) return "iPhone";
    if (/Android/.test(ua)) return "Android phone";
    if (/Macintosh/.test(ua)) return "Mac";
    if (/Windows/.test(ua)) return "Windows PC";
    return "This browser";
  }

  function setStatus(state, text, detail) {
    status = { state, text, detail: detail || "" };
    listeners.forEach(fn => { try { fn(status); } catch { /* a broken listener can't stop a save */ } });
  }
  function onStatus(fn) { listeners.push(fn); fn(status); }

  /* ---------- talking to GitHub ---------- */

  function fileUrl(c) {
    const path = encodeURIComponent(c.path || "vault.json").replace(/%2F/g, "/");
    return `${API}/repos/${encodeURIComponent(c.owner)}/${encodeURIComponent(c.repo)}/contents/${path}`;
  }
  function headers(c) {
    return {
      "Authorization": `Bearer ${c.token}`,
      "Accept": "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json",
    };
  }

  // Turn GitHub's HTTP codes into something the store manager can act on.
  function explain(res, body) {
    const msg = (body && body.message) || "";
    if (res.status === 401) return "GitHub rejected the token. It may have been revoked or typed in wrong.";
    if (res.status === 403 && /rate limit/i.test(msg)) return "GitHub is rate limiting us. It'll sort itself out in a few minutes.";
    if (res.status === 403) return "That token isn't allowed to write to this repository. Check it has Contents: Read and write.";
    if (res.status === 404) return "Can't find that repository. Check the owner and name, and that the token lists this repo.";
    if (res.status === 409 || res.status === 422) return "Someone else saved at the same moment.";
    return `GitHub said ${res.status}${msg ? ": " + msg : ""}.`;
  }

  async function ghGet(c) {
    const url = `${fileUrl(c)}?ref=${encodeURIComponent(c.branch || "main")}&t=${Date.now()}`;
    const res = await fetch(url, { headers: headers(c), cache: "no-store" });
    if (res.status === 404) return { missing: true };
    const body = await res.json().catch(() => null);
    if (!res.ok) { const e = new Error(explain(res, body)); e.status = res.status; throw e; }
    let parsed = null;
    try { parsed = JSON.parse(fromBase64(body.content)); }
    catch { const e = new Error("The file in the repository isn't readable Silent Partner books."); e.status = 0; throw e; }
    return { missing: false, sha: body.sha, vault: parsed };
  }

  async function ghPut(c, vault, sha, message) {
    const res = await fetch(fileUrl(c), {
      method: "PUT",
      headers: headers(c),
      body: JSON.stringify({
        message,
        content: toBase64(JSON.stringify(vault, null, 2)),
        branch: c.branch || "main",
        ...(sha ? { sha } : {}),
      }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) { const e = new Error(explain(res, body)); e.status = res.status; throw e; }
    return body.content.sha;
  }

  /* ---------- before the lock screen ---------- */

  // Fetch whatever is in the repo before anyone types a password, so the unlock screen can try
  // the newest books first. Nothing is decrypted here; this is still just ciphertext.
  async function prefetch() {
    loadCfg();
    if (!isOn()) { setStatus("off", "Not saving to GitHub"); return null; }
    setStatus("working", "Checking GitHub…");
    try {
      const got = await ghGet(cfg);
      if (got.missing) { setStatus("ok", "Nothing saved to GitHub yet"); prefetched = null; return null; }
      remoteSha = got.sha;
      prefetched = got.vault;
      setStatus("ok", `Found books saved ${whenPhrase(got.vault.savedAt)}`, savedByPhrase(got.vault));
      return got.vault;
    } catch (err) {
      setStatus("error", "Couldn't reach GitHub", err.message);
      return null;
    }
  }

  // The unlock screen tries these in order. Newest first, so the most recent work wins, but the
  // local copy is always tried too: if the two were sealed with different passwords, whichever
  // the password opens is the one we keep, and nothing is thrown away.
  function unlockCandidates(localVault) {
    const out = [];
    const localAt = (localVault && localVault.savedAt) || "";
    const remoteAt = (prefetched && prefetched.savedAt) || "";
    if (prefetched && (!localVault || remoteAt >= localAt)) out.push({ from: "github", vault: prefetched });
    if (localVault) out.push({ from: "local", vault: localVault });
    if (prefetched && out.every(c => c.from !== "github")) out.push({ from: "github", vault: prefetched });
    return out;
  }

  /* ---------- the sync cycle ---------- */

  function start(wiring) {
    hooks = wiring;
    loadCfg();
    if (!isOn()) { setStatus("off", "Not saving to GitHub"); return; }
    setStatus("ok", "Saving to GitHub");
    clearInterval(pollTimer);
    pollTimer = setInterval(() => { if (!document.hidden) pull().catch(() => {}); }, POLL_MS);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) pull().catch(() => {}); });
    // One push on the way in, so a device that was edited offline catches the repo up.
    schedulePush();
  }

  function stopTimers() { clearInterval(pollTimer); clearTimeout(pushTimer); clearTimeout(retryTimer); }

  function schedulePush() {
    if (!isOn() || !hooks) return;
    pendingPush = true;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => { pushTimer = null; runCycle("push"); }, PUSH_DEBOUNCE_MS);
  }

  function pull() { return runCycle("pull"); }

  function syncNow() {
    clearTimeout(pushTimer);
    pushTimer = null;
    return runCycle("push");
  }

  // Passes queue up behind each other rather than overlapping. An earlier version dropped a pass
  // that arrived while another was running, which meant a check for someone else's entries could
  // be silently thrown away if it happened to land during a save.
  function runCycle(kind) {
    if (!isOn() || !hooks || !hooks.hasSession()) return Promise.resolve();
    if (kind === "push") pendingPush = true;
    chain = chain.then(() => cycleOnce(kind)).catch(() => {});
    return chain;
  }

  /* One pass of the whole thing:
   *   1. read what's in the repo now
   *   2. if somebody else has saved since we last looked, merge their rows into ours
   *   3. write ours back, but only if there's something to write
   *
   * Step 2 is why nobody's work disappears. The alternative, writing straight over the file,
   * would erase whatever the other person typed between our last look and this one.
   */
  async function cycleOnce(kind, attempt) {
    if (!isOn() || !hooks || !hooks.hasSession()) return;
    attempt = attempt || 1;
    clearTimeout(retryTimer);

    try {
      // Refuse to upload books still sealed with the password everyone was given.
      if (hooks.usesSharedPassword()) {
        setStatus("blocked", "Sync is paused", "These books still use the shared password. Set your own under Privacy & password first.");
        return;
      }

      setStatus("working", kind === "pull" ? "Checking for changes…" : "Saving to GitHub…");
      const got = await ghGet(cfg);
      let theirs = null;

      if (!got.missing) {
        remoteSha = got.sha;
        try { theirs = await hooks.decrypt(got.vault); }
        catch {
          setStatus("error", "The saved books use a different password",
            "The copy in GitHub was locked with a different password, so it can't be merged. Nothing here was changed or overwritten. Lock the page and unlock it with that password to pick it up.");
          return;
        }
        // The blob sha is GitHub's own name for this exact version of the file, so it is what
        // answers "have I already taken this on board?". The time written inside the file can't:
        // two devices saving in the same millisecond share a timestamp, and the merge would then
        // be skipped and somebody's entries quietly left behind.
        if (got.sha !== lastMergedSha) {
          const merged = SPMerge.mergeBooks(
            { state: hooks.getState(), savedAt: hooks.localSavedAt() },
            { state: theirs, savedAt: got.vault.savedAt || "" },
          );
          lastMergedSha = got.sha;
          if (merged.changed) hooks.applyMerged(merged.state, merged);
        }
      }

      // If our books now say exactly what the repository already says, there is nothing to write.
      // Without this check every unlock would add a commit that changed nothing.
      if (!got.missing && sameBooks(hooks.getState(), theirs)) {
        pendingPush = false;
        setStatus("ok", "Up to date", savedByPhrase(got.vault));
        return;
      }

      const vault = await hooks.seal();
      const d = device();
      vault.savedAt = new Date().toISOString();
      vault.savedBy = d.label;
      vault.deviceId = d.id;
      vault.app = "silent-partner";

      const message = `Books saved from ${d.label} · ${new Date().toLocaleString()}`;
      try {
        remoteSha = await ghPut(cfg, vault, got.missing ? null : remoteSha, message);
      } catch (err) {
        // Somebody committed in the half-second since our read. Go round again from the top so
        // their rows are merged in, rather than forcing ours over the top of theirs.
        if ((err.status === 409 || err.status === 422) && attempt < 4) {
          pendingPush = true;
          return cycleOnce("push", attempt + 1);
        }
        throw err;
      }
      lastMergedSha = remoteSha;
      pendingPush = false;
      setStatus("ok", "Saved to GitHub", `Just now, from ${d.label}`);
    } catch (err) {
      setStatus("error", "Not saved to GitHub", `${err.message} Your books are still safe in this browser. Trying again shortly.`);
      retryTimer = setTimeout(() => { runCycle("push"); }, RETRY_MS);
    }
  }

  /* ---------- are these the same books? ---------- */

  // Key order and row order both wander as books are merged, so compare a tidied-up copy rather
  // than the raw objects.
  function stable(v) {
    if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
    if (v && typeof v === "object") {
      return `{${Object.keys(v).sort().map(k => JSON.stringify(k) + ":" + stable(v[k])).join(",")}}`;
    }
    return JSON.stringify(v === undefined ? null : v);
  }
  function canon(books) {
    const out = { settings: books.settings || {}, deleted: books.deleted || {} };
    for (const name of SPMerge.COLLECTIONS) {
      out[name] = (books[name] || []).slice()
        .sort((x, y) => String(SPMerge.keyOf(name, x)).localeCompare(String(SPMerge.keyOf(name, y))));
    }
    return stable(out);
  }
  function sameBooks(a, b) { return !!a && !!b && canon(a) === canon(b); }

  /* ---------- wording ---------- */

  function whenPhrase(iso) {
    if (!iso) return "at some point";
    const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (mins < 1) return "just now";
    if (mins < 60) return `${mins} minute${mins === 1 ? "" : "s"} ago`;
    const hrs = Math.round(mins / 60);
    if (hrs < 24) return `${hrs} hour${hrs === 1 ? "" : "s"} ago`;
    const days = Math.round(hrs / 24);
    return `${days} day${days === 1 ? "" : "s"} ago`;
  }
  function savedByPhrase(vault) {
    if (!vault || !vault.savedAt) return "";
    return `Last saved ${whenPhrase(vault.savedAt)}${vault.savedBy ? ` from ${vault.savedBy}` : ""}`;
  }

  /* ---------- setting it up ---------- */

  // Check the details before turning anything on, so a typo shows up here and not silently later.
  async function test(candidate) {
    const c = Object.assign({ path: "vault.json", branch: "main" }, candidate);
    if (!c.owner || !c.repo || !c.token) throw new Error("Fill in the owner, the repository name and the token.");
    const res = await fetch(`${API}/repos/${encodeURIComponent(c.owner)}/${encodeURIComponent(c.repo)}`, { headers: headers(c) });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(explain(res, body));
    if (!body.private) throw new Error("That repository is public. Make it private before saving books into it.");
    if (!(body.permissions && body.permissions.push)) throw new Error("That token can read the repository but not write to it. It needs Contents: Read and write.");
    return { full: body.full_name, branch: body.default_branch || "main" };
  }

  function clear() {
    stopTimers();
    saveCfg(null);
    remoteSha = null; lastMergedSha = null; prefetched = null; pendingPush = false;
    setStatus("off", "Not saving to GitHub");
  }

  window.SPSync = {
    config: () => (cfg ? Object.assign({}, cfg) : null),
    saveConfig: saveCfg,
    isOn, prefetch, unlockCandidates, start, schedulePush, pull, syncNow, test, clear,
    onStatus, status: () => status,
    device, setDeviceLabel,
    remoteVault: () => prefetched,
    // Called when the lock screen opened the repository's copy rather than this browser's: the
    // books on screen already are that version, so there is nothing to merge from it.
    noteAdopted: () => { lastMergedSha = remoteSha; },
  };
})();
