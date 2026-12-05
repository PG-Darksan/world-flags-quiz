/* グローバル来客数カウンター（累計 & 本日）
 * Abacus Counting API (https://abacus.jasoncameron.dev) を使用して全訪問者のアクセスを永続計測。
 * 1セッションにつき1回だけ +1（同セッション内リロードは /get で最新値を取得）し、
 * オフライン・通信遮断時はローカル記録へ自動フォールバックします。 */
(function () {
  "use strict";

  const NAMESPACE = "pg-darksan.github.io";
  const TOTAL_KEY = "world-flags-quiz-visits";
  const SESSION_FLAG = "wfq.visit.counted.v1";
  const LOCAL_CACHE_KEY = "wfq.visit.cache.v1";
  const TIMEOUT_MS = 7000;

  function getTodayKey() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `world-flags-quiz-d-${y}-${m}-${d}`;
  }

  function readLocalCache() {
    try {
      const raw = window.localStorage.getItem(LOCAL_CACHE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (_) {
      return {};
    }
  }

  function writeLocalCache(obj) {
    try {
      window.localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(obj));
    } catch (_) {}
  }

  function animateNumber(el, target) {
    if (!el || !Number.isFinite(target)) return;
    const duration = 650;
    const startVal = Math.max(0, Math.floor(target * 0.72));
    const startTime = performance.now();

    function step(now) {
      const t = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const current = Math.round(startVal + (target - startVal) * eased);
      el.textContent = current.toLocaleString("ja-JP");
      if (t < 1) {
        window.requestAnimationFrame(step);
      } else {
        el.textContent = target.toLocaleString("ja-JP");
      }
    }
    window.requestAnimationFrame(step);
  }

  function updateDom(total, today, isLive) {
    const totalEls = document.querySelectorAll("[data-visitor-total]");
    const todayEls = document.querySelectorAll("[data-visitor-today]");
    const statusEls = document.querySelectorAll("[data-visitor-status]");

    totalEls.forEach((el) => animateNumber(el, total));
    todayEls.forEach((el) => {
      if (Number.isFinite(today)) {
        animateNumber(el, today);
      }
    });
    statusEls.forEach((el) => {
      el.dataset.state = isLive ? "live" : "local";
      el.title = isLive
        ? "グローバル来客数（リアルタイム計測中）"
        : "オフラインのためローカル訪問回数を表示中";
    });
  }

  async function fetchCounter(endpoint, key) {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? window.setTimeout(() => ctrl.abort(), TIMEOUT_MS) : null;
    try {
      const url = `https://abacus.jasoncameron.dev/${endpoint}/${encodeURIComponent(NAMESPACE)}/${encodeURIComponent(key)}`;
      const res = await fetch(url, {
        method: "GET",
        mode: "cors",
        cache: "no-store",
        signal: ctrl ? ctrl.signal : undefined
      });
      if (!res.ok) {
        if (endpoint === "get" && res.status === 404) {
          return await fetchCounter("hit", key);
        }
        throw new Error(`HTTP ${res.status}`);
      }
      const data = await res.json();
      if (typeof data.value !== "number") throw new Error("Invalid counter payload");
      return data.value;
    } finally {
      if (timer) window.clearTimeout(timer);
    }
  }

  async function initVisitorCounter() {
    let alreadyCounted = false;
    try {
      alreadyCounted = window.sessionStorage.getItem(SESSION_FLAG) === "1";
    } catch (_) {}

    const todayKey = getTodayKey();
    const cache = readLocalCache();

    // Immediately show cached count if present while fetching fresh global value
    if (Number.isFinite(cache.total)) {
      const cachedToday = cache.dayKey === todayKey && Number.isFinite(cache.today) ? cache.today : undefined;
      updateDom(cache.total, cachedToday, true);
    }

    const op = alreadyCounted ? "get" : "hit";

    try {
      const [totalVal, todayVal] = await Promise.all([
        fetchCounter(op, TOTAL_KEY),
        fetchCounter(op, todayKey).catch(() => null)
      ]);

      if (!alreadyCounted) {
        try { window.sessionStorage.setItem(SESSION_FLAG, "1"); } catch (_) {}
      }

      writeLocalCache({
        total: totalVal,
        today: typeof todayVal === "number" ? todayVal : cache.today || 1,
        dayKey: todayKey,
        updatedAt: Date.now()
      });

      updateDom(totalVal, typeof todayVal === "number" ? todayVal : undefined, true);
    } catch (_) {
      // Graceful local fallback when offline or blocked
      const prevTotal = Number.isFinite(cache.total) ? cache.total : 0;
      const prevToday = cache.dayKey === todayKey && Number.isFinite(cache.today) ? cache.today : 0;
      const nextTotal = alreadyCounted ? Math.max(1, prevTotal) : prevTotal + 1;
      const nextToday = alreadyCounted ? Math.max(1, prevToday) : prevToday + 1;

      if (!alreadyCounted) {
        try { window.sessionStorage.setItem(SESSION_FLAG, "1"); } catch (_) {}
      }
      writeLocalCache({
        total: nextTotal,
        today: nextToday,
        dayKey: todayKey,
        updatedAt: Date.now()
      });
      updateDom(nextTotal, nextToday, false);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initVisitorCounter);
  } else {
    initVisitorCounter();
  }
})();
