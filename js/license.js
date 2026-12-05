/* HisatorNotebook 広告非表示（利用者 ID）の判定
 * pg-darksan.github.io 配下の他アプリと同じ localStorage キーを共有し、
 * HisatorNotebook の利用者 ID (UID) を登録すると広告を非表示にできます。 */
(function () {
  "use strict";

  const ADFREE_ENDPOINT = "https://api.hisator-notebook.com/adfree";
  const ADFREE_STORAGE_KEY = "trivia-lab.adfree-uid.v1";
  const REVERIFY_INTERVAL_MS = 12 * 60 * 60 * 1000;
  const OFFLINE_GRACE_MS = 14 * 24 * 60 * 60 * 1000;
  const REQUEST_TIMEOUT_MS = 12000;
  const UID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;
  const AD_FREE_PLANS = new Set(["free", "pro", "max"]);

  let currentStatus = createStatus(null, false, "free", null);
  let verifying = null;
  const listeners = new Set();

  function createStatus(uid, isAdFree, plan, reason) {
    return Object.freeze({
      uid: uid || null,
      isAdFree: Boolean(isAdFree),
      plan: plan || "free",
      reason: reason || null
    });
  }

  function safeGet(key) {
    try { return window.localStorage.getItem(key); } catch (_) { return null; }
  }
  function safeSet(key, val) {
    try { window.localStorage.setItem(key, val); return true; } catch (_) { return false; }
  }
  function safeRemove(key) {
    try { window.localStorage.removeItem(key); return true; } catch (_) { return false; }
  }

  function normalizeUid(raw) {
    return String(raw || "").replace(/\s+/g, "");
  }

  function readRecord() {
    const raw = safeGet(ADFREE_STORAGE_KEY);
    if (!raw) return null;
    try {
      const rec = JSON.parse(raw);
      if (!rec || typeof rec.uid !== "string" || !UID_PATTERN.test(rec.uid)) return null;
      return {
        uid: rec.uid,
        plan: AD_FREE_PLANS.has(rec.plan) ? rec.plan : null,
        verifiedAt: Number.isFinite(rec.verifiedAt) ? rec.verifiedAt : null,
        checkedAt: Number.isFinite(rec.checkedAt) ? rec.checkedAt : null,
        lapsed: rec.lapsed === true
      };
    } catch (_) {
      return null;
    }
  }

  function statusFromRecord(rec) {
    if (!rec) return createStatus(null, false, "free", null);
    if (rec.lapsed) return createStatus(rec.uid, false, "free", "lapsed");
    const valid = Boolean(rec.plan && rec.verifiedAt && (Date.now() - rec.verifiedAt) < OFFLINE_GRACE_MS);
    return createStatus(rec.uid, valid, rec.plan || "free", valid ? "verified" : "expired");
  }

  function setStatus(next) {
    const changed =
      next.isAdFree !== currentStatus.isAdFree ||
      next.uid !== currentStatus.uid ||
      next.plan !== currentStatus.plan ||
      next.reason !== currentStatus.reason;
    currentStatus = next;
    document.documentElement.classList.toggle("is-adfree", next.isAdFree);
    if (changed) {
      listeners.forEach((fn) => {
        try { fn(currentStatus); } catch (_) {}
      });
    }
    return currentStatus;
  }

  async function queryEndpoint(uid) {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? window.setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS) : null;
    try {
      const url = `${ADFREE_ENDPOINT}?uid=${encodeURIComponent(uid)}`;
      const res = await fetch(url, {
        method: "GET",
        mode: "cors",
        cache: "no-store",
        signal: ctrl ? ctrl.signal : undefined
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const plan = typeof data.plan === "string" && AD_FREE_PLANS.has(data.plan) ? data.plan : "free";
      return { adFree: data.adFree === true, plan };
    } finally {
      if (timer) window.clearTimeout(timer);
    }
  }

  async function applyUid(rawUid) {
    const uid = normalizeUid(rawUid);
    if (!UID_PATTERN.test(uid)) {
      return { ok: false, message: "利用者 ID の形式が正しくありません（英数字・._- のみ）。" };
    }
    try {
      const result = await queryEndpoint(uid);
      const now = Date.now();
      if (result.adFree) {
        safeSet(ADFREE_STORAGE_KEY, JSON.stringify({
          uid,
          plan: result.plan,
          verifiedAt: now,
          checkedAt: now,
          lapsed: false
        }));
        setStatus(createStatus(uid, true, result.plan, "verified"));
        return { ok: true, adFree: true, plan: result.plan, message: "認証完了：広告を非表示にしました。" };
      } else {
        safeSet(ADFREE_STORAGE_KEY, JSON.stringify({
          uid,
          plan: "free",
          verifiedAt: null,
          checkedAt: now,
          lapsed: true
        }));
        setStatus(createStatus(uid, false, "free", "lapsed"));
        return { ok: false, adFree: false, message: "この利用者 ID では広告非表示の対象を確認できませんでした。" };
      }
    } catch (_) {
      return { ok: false, message: "認証サーバーに接続できませんでした。しばらくしてからお試しください。" };
    }
  }

  function clearUid() {
    safeRemove(ADFREE_STORAGE_KEY);
    setStatus(createStatus(null, false, "free", null));
  }

  async function reverify(force) {
    const rec = readRecord();
    if (!rec) return currentStatus;
    if (!force && rec.checkedAt && (Date.now() - rec.checkedAt) < REVERIFY_INTERVAL_MS) {
      return currentStatus;
    }
    if (verifying) return verifying;
    verifying = (async () => {
      try {
        const result = await queryEndpoint(rec.uid);
        const now = Date.now();
        safeSet(ADFREE_STORAGE_KEY, JSON.stringify({
          uid: rec.uid,
          plan: result.adFree ? result.plan : "free",
          verifiedAt: result.adFree ? now : rec.verifiedAt,
          checkedAt: now,
          lapsed: !result.adFree
        }));
        return setStatus(createStatus(rec.uid, result.adFree, result.plan, result.adFree ? "verified" : "lapsed"));
      } catch (_) {
        return currentStatus;
      } finally {
        verifying = null;
      }
    })();
    return verifying;
  }

  function onChange(fn) {
    if (typeof fn === "function") listeners.add(fn);
    return () => listeners.delete(fn);
  }

  window.addEventListener("storage", (e) => {
    if (e.storageArea === window.localStorage && (e.key === ADFREE_STORAGE_KEY || e.key === null)) {
      setStatus(statusFromRecord(readRecord()));
    }
  });

  setStatus(statusFromRecord(readRecord()));
  reverify(false);

  window.hisatorLicense = {
    getStatus: () => currentStatus,
    applyUid,
    clearUid,
    reverify,
    onChange
  };
})();
