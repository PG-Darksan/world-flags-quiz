/* 世界の国旗・首都アトラス — メインアプリケーションロジック */
(function () {
  "use strict";

  const ALL_COUNTRIES = (window.WORLD_FLAGS_PARTS || []).flat();
  const COUNTRY_MAP = new Map(ALL_COUNTRIES.map((c) => [c.code, c]));
  const GUIDE = window.WORLD_FLAGS_GUIDE || { timeline: [], families: [], lookalikes: [] };
  const MAP_API = window.WorldMapRenderer;

  const REGION_LABELS = {
    all: "全世界",
    asia: "アジア",
    europe: "ヨーロッパ",
    africa: "アフリカ",
    "north-america": "北中米・カリブ",
    "south-america": "南アメリカ",
    oceania: "オセアニア"
  };

  const STORAGE_KEY = "wfq.progress.v1";

  /* ========================================================================
     Persistence (Mastered, Weak, Bookmarks, Best Streak)
     ======================================================================== */

  function loadProgress() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) throw new Error("empty");
      const parsed = JSON.parse(raw);
      return {
        mastered: new Set(Array.isArray(parsed.mastered) ? parsed.mastered : []),
        weak: new Set(Array.isArray(parsed.weak) ? parsed.weak : []),
        bookmarks: new Set(Array.isArray(parsed.bookmarks) ? parsed.bookmarks : []),
        bestStreak: Number.isFinite(parsed.bestStreak) ? parsed.bestStreak : 0
      };
    } catch (_) {
      return {
        mastered: new Set(),
        weak: new Set(),
        bookmarks: new Set(),
        bestStreak: 0
      };
    }
  }

  function saveProgress() {
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          mastered: Array.from(progress.mastered),
          weak: Array.from(progress.weak),
          bookmarks: Array.from(progress.bookmarks),
          bestStreak: progress.bestStreak
        })
      );
    } catch (_) {}
    updateHeroStats();
    if (interactiveMap) interactiveMap.setMastered(progress.mastered);
  }

  const progress = loadProgress();

  /* ========================================================================
     Utilities
     ======================================================================== */

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function shortCapital(c) {
    return c.capital.split("（")[0];
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("is-visible");
    if (toastTimer) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => el.classList.remove("is-visible"), 2400);
  }

  function updateHeroStats() {
    const m = progress.mastered.size;
    const total = ALL_COUNTRIES.length;
    const statM = document.getElementById("stat-mastered");
    const statS = document.getElementById("stat-best-streak");
    const statB = document.getElementById("stat-bookmarks");
    const fill = document.getElementById("mastery-bar-fill");
    const bar = document.getElementById("mastery-progress-bar");

    if (statM) statM.textContent = String(m);
    if (statS) statS.textContent = String(progress.bestStreak);
    if (statB) statB.textContent = String(progress.bookmarks.size);
    if (fill) fill.style.width = `${Math.round((m / Math.max(1, total)) * 100)}%`;
    if (bar) bar.setAttribute("aria-valuenow", String(m));
  }

  function toggleBookmark(code) {
    if (progress.bookmarks.has(code)) {
      progress.bookmarks.delete(code);
      showToast("復習リストから外しました");
    } else {
      progress.bookmarks.add(code);
      showToast("復習リストに追加しました");
    }
    saveProgress();
  }

  /* ========================================================================
     View Routing
     ======================================================================== */

  const VIEWS = ["flag-quiz", "capital-quiz", "map", "atlas", "history"];
  let currentView = "flag-quiz";
  let interactiveMap = null;
  let mapSelectedCode = "jp";

  function switchView(viewName, updateHash) {
    if (!VIEWS.includes(viewName)) viewName = "flag-quiz";
    currentView = viewName;

    VIEWS.forEach((v) => {
      const panel = document.getElementById(`view-${v}`);
      const tab = document.getElementById(`tab-${v}`);
      const active = v === viewName;
      if (panel) panel.hidden = !active;
      if (tab) {
        tab.classList.toggle("is-active", active);
        tab.setAttribute("aria-selected", String(active));
      }
    });

    if (updateHash !== false) {
      try {
        window.history.replaceState(null, "", `#${viewName}`);
      } catch (_) {}
    }

    if (viewName === "map") {
      ensureWorldMapMounted();
    } else if (viewName === "atlas") {
      renderAtlasGrid();
    } else if (viewName === "history") {
      renderHistoryContent();
    }
  }

  /* ========================================================================
     Quiz Engine (Shared between Flag Quiz and Capital Quiz)
     ======================================================================== */

  function createQuizState(kind) {
    return {
      kind, // 'flag' | 'capital'
      mode: kind === "flag" ? "flag-to-name" : "country-to-capital",
      region: "all",
      diff: 1,
      count: "10",
      showFlagHint: true,
      queue: [],
      index: 0,
      score: 0,
      streak: 0,
      answered: false,
      currentQuestion: null,
      mistakes: [],
      finished: false
    };
  }

  const flagQuiz = createQuizState("flag");
  const capitalQuiz = createQuizState("capital");

  function getPoolForQuiz(qState) {
    let pool = ALL_COUNTRIES.slice();

    if (qState.kind === "flag" && qState.mode === "lookalike") {
      pool = pool.filter((c) => Array.isArray(c.similar) && c.similar.length > 0);
      if (qState.region !== "all") {
        const reg = pool.filter((c) => c.region === qState.region);
        if (reg.length >= 4) pool = reg;
      }
      return pool;
    }

    if (qState.kind === "capital" && qState.mode === "tricky-capitals") {
      pool = pool.filter((c) => c.capitalTricky);
      if (qState.region !== "all") {
        const reg = pool.filter((c) => c.region === qState.region);
        if (reg.length >= 4) pool = reg;
      }
      return pool;
    }

    if (qState.count === "weak") {
      const weakIds = new Set([...progress.weak, ...progress.bookmarks]);
      const weakPool = pool.filter((c) => weakIds.has(c.code));
      if (weakPool.length >= 1) return weakPool;
    }

    if (qState.region !== "all") {
      pool = pool.filter((c) => c.region === qState.region);
    }

    const diffFiltered = pool.filter((c) => c.difficulty <= qState.diff);
    if (diffFiltered.length >= 4) {
      pool = diffFiltered;
    }

    return pool;
  }

  function pickDistractors(target, qState) {
    const distractors = [];
    const used = new Set([target.code]);

    // Priority 1: Similar flags in lookalike mode (or 1 similar distractor for challenge)
    if (qState.kind === "flag" && Array.isArray(target.similar) && target.similar.length > 0) {
      const simCandidates = shuffle(
        target.similar.map((code) => COUNTRY_MAP.get(code)).filter(Boolean)
      );
      const maxSim = qState.mode === "lookalike" ? 3 : 1;
      for (const s of simCandidates) {
        if (distractors.length >= maxSim) break;
        if (!used.has(s.code)) {
          used.add(s.code);
          distractors.push(s);
        }
      }
    }

    // Priority 2: Same region / similar difficulty for realistic options
    const sameRegion = shuffle(
      ALL_COUNTRIES.filter(
        (c) => !used.has(c.code) && c.region === target.region && c.difficulty <= Math.max(2, qState.diff)
      )
    );
    for (const c of sameRegion) {
      if (distractors.length >= 3) break;
      used.add(c.code);
      distractors.push(c);
    }

    // Priority 3: Any other country
    if (distractors.length < 3) {
      const rest = shuffle(ALL_COUNTRIES.filter((c) => !used.has(c.code)));
      for (const c of rest) {
        if (distractors.length >= 3) break;
        used.add(c.code);
        distractors.push(c);
      }
    }

    return shuffle([target, ...distractors]);
  }

  function startQuiz(qState, customQueue) {
    const pool = customQueue && customQueue.length ? customQueue.slice() : getPoolForQuiz(qState);
    if (!pool.length) return;

    const shuffled = shuffle(pool);
    const maxLen =
      qState.count === "endless"
        ? shuffled.length
        : qState.count === "weak"
          ? shuffled.length
          : Math.min(Number(qState.count) || 10, shuffled.length);

    qState.queue = shuffled.slice(0, maxLen);
    qState.index = 0;
    qState.score = 0;
    qState.streak = 0;
    qState.mistakes = [];
    qState.answered = false;
    qState.finished = false;
    prepareQuestion(qState);
    renderQuizStage(qState);
  }

  function prepareQuestion(qState) {
    if (qState.index >= qState.queue.length) {
      if (qState.count === "endless") {
        qState.queue = shuffle(getPoolForQuiz(qState));
        qState.index = 0;
      } else {
        qState.finished = true;
        qState.currentQuestion = null;
        return;
      }
    }
    const target = qState.queue[qState.index];
    const options = pickDistractors(target, qState);
    qState.currentQuestion = {
      target,
      options,
      selectedCode: null,
      isCorrect: false
    };
    qState.answered = false;
  }

  function answerQuestion(qState, chosenCode) {
    if (qState.answered || !qState.currentQuestion) return;
    qState.answered = true;
    const q = qState.currentQuestion;
    q.selectedCode = chosenCode;
    q.isCorrect = chosenCode === q.target.code;

    if (q.isCorrect) {
      qState.score += 1;
      qState.streak += 1;
      if (qState.streak > progress.bestStreak) {
        progress.bestStreak = qState.streak;
      }
      progress.mastered.add(q.target.code);
      progress.weak.delete(q.target.code);
    } else {
      qState.streak = 0;
      qState.mistakes.push(q.target);
      progress.weak.add(q.target.code);
    }
    saveProgress();
    renderQuizStage(qState);
  }

  function nextQuestion(qState) {
    if (!qState.answered) return;
    qState.index += 1;
    prepareQuestion(qState);
    renderQuizStage(qState);
  }

  function renderQuizStage(qState) {
    const stageId = qState.kind === "flag" ? "flag-quiz-stage" : "capital-quiz-stage";
    const stage = document.getElementById(stageId);
    if (!stage) return;

    if (qState.finished) {
      renderQuizResult(stage, qState);
      return;
    }

    const q = qState.currentQuestion;
    if (!q) return;
    const target = q.target;
    const totalCount = qState.count === "endless" ? "∞" : qState.queue.length;
    const questionNum = qState.count === "endless" ? qState.score + qState.mistakes.length + (qState.answered ? 0 : 1) : qState.index + 1;
    const progressPct =
      qState.count === "endless"
        ? 100
        : Math.round(((qState.index + (qState.answered ? 1 : 0)) / Math.max(1, qState.queue.length)) * 100);

    // Prompt HTML
    let promptHtml = "";
    let isFlagChoices = false;

    if (qState.kind === "flag") {
      if (qState.mode === "name-to-flag") {
        isFlagChoices = true;
        promptHtml = `
          <p class="quiz-question-kicker">この国の国旗はどれ？</p>
          <h3 class="quiz-question-title">${esc(target.name)}</h3>
          <p class="quiz-question-sub">${esc(target.nameEn)} · ${esc(target.subregion)}</p>
        `;
      } else {
        const kicker = qState.mode === "lookalike" ? "似ている国旗に注意！この国旗はどこの国？" : "この国旗はどこの国？";
        promptHtml = `
          <p class="quiz-question-kicker">${kicker}</p>
          <div class="flag-showcase">
            <img src="./assets/flags/${esc(target.code)}.svg" alt="出題中の国旗" />
          </div>
        `;
      }
    } else {
      // Capital quiz modes
      if (qState.mode === "capital-to-country") {
        promptHtml = `
          <p class="quiz-question-kicker">この首都がある国はどこ？</p>
          <h3 class="quiz-question-title">${esc(shortCapital(target))}</h3>
          <p class="quiz-question-sub">${esc(target.capitalEn)}${target.capitalTricky ? ' · <span class="tricky-badge">★ 最大都市と異なる首都</span>' : ""}</p>
        `;
      } else if (qState.mode === "map-to-capital") {
        promptHtml = `
          <p class="quiz-question-kicker">地図の赤い国・金色ピンの場所にある「首都」はどこ？</p>
          ${
            qState.showFlagHint
              ? `<div class="quiz-hint-flag"><img src="./assets/flags/${esc(target.code)}.svg" alt="" /><span>ヒント：${esc(target.subregion)}</span></div>`
              : ""
          }
          <div class="quiz-map-prompt" id="quiz-map-prompt-mount"></div>
        `;
      } else {
        // country-to-capital OR tricky-capitals
        const kicker =
          qState.mode === "tricky-capitals"
            ? "最大都市と混同注意！この国の首都はどこ？"
            : "この国の首都はどこ？";
        promptHtml = `
          <p class="quiz-question-kicker">${kicker}</p>
          ${
            qState.showFlagHint
              ? `<div class="quiz-hint-flag"><img src="./assets/flags/${esc(target.code)}.svg" alt="" /><span>${esc(target.subregion)}</span></div>`
              : ""
          }
          <h3 class="quiz-question-title">${esc(target.name)}</h3>
          <p class="quiz-question-sub">${esc(target.nameEn)}（${esc(target.officialName)}）</p>
        `;
      }
    }

    // Options HTML
    const optionsHtml = q.options
      .map((opt, idx) => {
        let cls = "quiz-option-btn";
        if (isFlagChoices) cls += " is-flag-choice";
        if (qState.answered) {
          if (opt.code === target.code) cls += " is-correct";
          else if (opt.code === q.selectedCode) cls += " is-wrong";
          else cls += " is-muted";
        }

        let inner = "";
        if (isFlagChoices) {
          inner = `
            <span class="option-key">${idx + 1}</span>
            <img src="./assets/flags/${esc(opt.code)}.svg" alt="選択肢 ${idx + 1} の国旗" />
            ${qState.answered ? `<span class="flag-choice-reveal">${esc(opt.name)}</span>` : ""}
          `;
        } else if (qState.kind === "capital" && qState.mode !== "capital-to-country") {
          inner = `
            <span class="option-key">${idx + 1}</span>
            <span>
              <span class="option-label">${esc(shortCapital(opt))}</span>
              <span class="option-sub">${esc(opt.capitalEn)}${qState.answered ? `（${esc(opt.name)}）` : ""}</span>
            </span>
          `;
        } else {
          inner = `
            <span class="option-key">${idx + 1}</span>
            <span>
              <span class="option-label">${esc(opt.name)}</span>
              <span class="option-sub">${esc(opt.nameEn)}${qState.answered ? ` · 首都：${esc(shortCapital(opt))}` : ""}</span>
            </span>
          `;
        }

        return `
          <button
            type="button"
            class="${cls}"
            data-quiz-answer="${esc(opt.code)}"
            data-quiz-kind="${qState.kind}"
            ${qState.answered ? "disabled" : ""}
          >${inner}</button>
        `;
      })
      .join("");

    // Feedback panel HTML
    let feedbackHtml = "";
    if (qState.answered) {
      const isBookmarked = progress.bookmarks.has(target.code);
      const distKm = MAP_API.distanceFromTokyoKm(target.lat, target.lng);
      const distText = target.code === "jp" ? "基準地点（東京）" : `東京から約 ${distKm.toLocaleString("ja-JP")} km`;

      feedbackHtml = `
        <div class="quiz-feedback ${q.isCorrect ? "is-correct" : "is-wrong"}">
          <div class="feedback-head">
            <span class="feedback-verdict">
              ${q.isCorrect ? "正解！" : `不正解 — 正解は「${esc(qState.kind === "capital" && qState.mode !== "capital-to-country" ? shortCapital(target) : target.name)}」`}
            </span>
            <span class="meta-pill">${esc(target.name)} · 首都：${esc(shortCapital(target))}</span>
          </div>

          <div class="feedback-body-grid">
            <div class="feedback-facts">
              <p class="feedback-fact-row"><strong>首都の場所：</strong>${esc(target.capitalLocation)}${target.capitalNote ? `（※${esc(target.capitalNote)}）` : ""}</p>
              <p class="feedback-fact-row"><strong>国旗の意味：</strong>${esc(target.meaning)}</p>
              <p class="feedback-fact-row"><strong>国旗の歴史（${esc(target.adopted)}）：</strong>${esc(target.history)}</p>
              <p class="feedback-fact-row"><strong>豆知識：</strong>${esc(target.trivia)}</p>
            </div>

            <div class="feedback-minimap-wrap">
              <div id="feedback-minimap-${qState.kind}"></div>
              <div class="feedback-minimap-caption">
                <span>${esc(shortCapital(target))}（${esc(target.subregion)}）</span>
                <span class="mono">${esc(distText)}</span>
              </div>
            </div>
          </div>

          <div class="feedback-actions">
            <div style="display:flex;flex-wrap:wrap;gap:8px;">
              <button type="button" class="btn btn-outline btn-sm" data-open-detail="${esc(target.code)}">
                詳細図鑑で詳しく学ぶ
              </button>
              <button type="button" class="btn btn-outline btn-sm" data-toggle-bookmark="${esc(target.code)}">
                ${isBookmarked ? "★ 復習リスト済み" : "☆ 復習リストに追加"}
              </button>
            </div>
            <div style="display:flex;align-items:center;gap:10px;">
              <span class="kbd-hint">Enter キーでも次へ</span>
              <button type="button" class="btn btn-navy" data-quiz-next="${qState.kind}" id="${qState.kind}-next-btn">
                ${qState.count !== "endless" && qState.index + 1 >= qState.queue.length ? "結果を見る →" : "次の問題へ →"}
              </button>
            </div>
          </div>
        </div>
      `;
    }

    stage.innerHTML = `
      <div class="quiz-topbar">
        <div class="quiz-meta-pills">
          <span class="meta-pill">第 ${questionNum} / ${totalCount} 問</span>
          <span class="meta-pill">正解 ${qState.score}</span>
          ${qState.streak >= 2 ? `<span class="meta-pill is-combo">🔥 ${qState.streak} 連続正解</span>` : ""}
        </div>
        <span class="kbd-hint">キーボード 1〜4 で選択</span>
      </div>

      <div class="quiz-progress-bar">
        <div class="quiz-progress-fill" style="width:${progressPct}%"></div>
      </div>

      <div class="quiz-prompt-area">${promptHtml}</div>
      <div class="quiz-options">${optionsHtml}</div>
      ${feedbackHtml}
    `;

    // Mount SVG locator maps if needed
    if (qState.kind === "capital" && qState.mode === "map-to-capital") {
      const promptMapMount = document.getElementById("quiz-map-prompt-mount");
      MAP_API.renderLocatorMap(promptMapMount, target, {
        mode: "zoom",
        hideLabel: !qState.answered,
        span: target.region === "europe" ? 230 : 340
      });
    }

    if (qState.answered) {
      const miniMount = document.getElementById(`feedback-minimap-${qState.kind}`);
      MAP_API.renderLocatorMap(miniMount, target, { mode: "zoom", hideLabel: false });
    }
  }

  function renderQuizResult(stage, qState) {
    const total = qState.queue.length;
    const rate = Math.round((qState.score / Math.max(1, total)) * 100);
    const rank = rate >= 90 ? "S" : rate >= 75 ? "A" : rate >= 50 ? "B" : "C";
    const message =
      rate === 100
        ? "全問正解！お見事な世界地理マスターです。"
        : rate >= 80
          ? "素晴らしい正答率です！さらなる難易度にも挑戦してみましょう。"
          : rate >= 50
            ? "ナイスチャレンジ！間違えた国を復習すると一気に記憶が定着します。"
            : "まずは図鑑や世界地図で眺めながら、少しずつ攻略していきましょう！";

    const mistakesHtml = qState.mistakes.length
      ? `
        <div class="result-mistakes">
          <h3>間違えた国の復習（${qState.mistakes.length}件 — クリックで詳細を表示）</h3>
          <div class="mistake-list">
            ${qState.mistakes
              .map(
                (c) => `
              <button type="button" class="mistake-item" data-open-detail="${esc(c.code)}">
                <img src="./assets/flags/${esc(c.code)}.svg" alt="${esc(c.name)}の国旗" />
                <span>
                  <strong>${esc(c.name)}</strong>
                  <span>首都：${esc(shortCapital(c))}</span>
                </span>
              </button>
            `
              )
              .join("")}
          </div>
        </div>
      `
      : "";

    stage.innerHTML = `
      <div class="quiz-result-box">
        <div class="result-rank-badge">${rank}</div>
        <h3 class="result-score-line">${total}問中 ${qState.score}問 正解（${rate}%）</h3>
        <p class="result-sub">${message}</p>
        <div style="display:flex;justify-content:center;flex-wrap:wrap;gap:10px;">
          <button type="button" class="btn btn-primary" data-quiz-replay="${qState.kind}">もう1回挑戦する</button>
          ${
            qState.mistakes.length
              ? `<button type="button" class="btn btn-navy" data-quiz-retry-mistakes="${qState.kind}">間違えた ${qState.mistakes.length}問だけ再挑戦</button>`
              : ""
          }
          <button type="button" class="btn btn-outline" data-switch-view="${qState.kind === "flag" ? "capital-quiz" : "flag-quiz"}">
            ${qState.kind === "flag" ? "首都クイズにも挑戦 →" : "国旗クイズにも挑戦 →"}
          </button>
        </div>
        ${mistakesHtml}
      </div>
    `;
  }

  /* ========================================================================
     Interactive World Map View (#map)
     ======================================================================== */

  function ensureWorldMapMounted() {
    if (interactiveMap) {
      interactiveMap.setMastered(progress.mastered);
      return;
    }
    const mount = document.getElementById("world-map-mount");
    if (!mount) return;
    interactiveMap = MAP_API.createInteractiveWorldMap(mount, ALL_COUNTRIES, {
      onSelect: (country) => {
        mapSelectedCode = country.code;
        renderMapInspector(country);
      }
    });
    interactiveMap.setMastered(progress.mastered);
    const initial = COUNTRY_MAP.get(mapSelectedCode) || ALL_COUNTRIES[0];
    interactiveMap.selectCountry(initial.code, false);
    renderMapInspector(initial);
  }

  function renderMapInspector(c) {
    const panel = document.getElementById("map-inspector");
    if (!panel || !c) return;
    const dist = MAP_API.distanceFromTokyoKm(c.lat, c.lng);
    const distStr = c.code === "jp" ? "0 km（基準）" : `約 ${dist.toLocaleString("ja-JP")} km`;
    const isBookmarked = progress.bookmarks.has(c.code);

    panel.innerHTML = `
      <div class="inspector-flag-bar">
        <div class="inspector-flag-box">
          <img src="./assets/flags/${esc(c.code)}.svg" alt="${esc(c.name)}の国旗" />
        </div>
        <div>
          <h3 class="inspector-name">${esc(c.name)}</h3>
          <span class="inspector-en">${esc(c.nameEn)} · ${esc(c.subregion)}</span>
          ${c.capitalTricky ? `<div style="margin-top:4px;"><span class="tricky-badge">★ 最大都市と異なる首都</span></div>` : ""}
        </div>
      </div>

      <div class="geo-kv-grid">
        <div class="geo-kv">
          <span class="geo-kv-label">首都</span>
          <span class="geo-kv-val">${esc(shortCapital(c))}</span>
        </div>
        <div class="geo-kv">
          <span class="geo-kv-label">東京からの距離</span>
          <span class="geo-kv-val">${esc(distStr)}</span>
        </div>
        <div class="geo-kv">
          <span class="geo-kv-label">首都の座標</span>
          <span class="geo-kv-val mono">${esc(MAP_API.formatCoords(c.lat, c.lng))}</span>
        </div>
        <div class="geo-kv">
          <span class="geo-kv-label">日本との時差目安</span>
          <span class="geo-kv-val">${esc(MAP_API.approxTimeDiffFromJapan(c.lng))}</span>
        </div>
      </div>

      <p style="margin:0 0 10px;font-size:13.5px;color:var(--ink-secondary);">
        <strong style="color:var(--ink-primary);">首都の場所：</strong>${esc(c.capitalLocation)}
        ${c.capitalNote ? `<br /><span style="font-size:12px;color:var(--ink-muted);">※${esc(c.capitalNote)}</span>` : ""}
      </p>

      <p style="margin:0 0 14px;font-size:13.5px;color:var(--ink-secondary);">
        <strong style="color:var(--ink-primary);">国旗の歴史（${esc(c.adopted)}）：</strong>${esc(c.history)}
      </p>

      <div style="display:flex;flex-wrap:wrap;gap:8px;">
        <button type="button" class="btn btn-navy btn-sm" data-open-detail="${esc(c.code)}">詳細図鑑を開く</button>
        <button type="button" class="btn btn-outline btn-sm" id="map-focus-country-btn" data-map-focus="${esc(c.code)}">この国にズーム</button>
        <button type="button" class="btn btn-outline btn-sm" data-toggle-bookmark="${esc(c.code)}">${isBookmarked ? "★ 復習済み" : "☆ 復習に追加"}</button>
      </div>
    `;
  }

  /* ========================================================================
     Encyclopedia / Atlas View (#atlas)
     ======================================================================== */

  const atlasFilter = {
    query: "",
    region: "all",
    color: "all",
    motif: "all",
    special: "all",
    sort: "default"
  };

  function renderAtlasGrid() {
    const grid = document.getElementById("atlas-grid");
    const countEl = document.getElementById("atlas-result-count");
    if (!grid) return;

    const q = atlasFilter.query.trim().toLowerCase();
    let list = ALL_COUNTRIES.filter((c) => {
      if (atlasFilter.region !== "all" && c.region !== atlasFilter.region) return false;
      if (atlasFilter.color !== "all" && !(c.colors || []).includes(atlasFilter.color)) return false;
      if (atlasFilter.motif !== "all" && !(c.motifs || []).includes(atlasFilter.motif)) return false;
      if (atlasFilter.special === "tricky" && !c.capitalTricky) return false;
      if (atlasFilter.special === "bookmarked" && !progress.bookmarks.has(c.code)) return false;
      if (atlasFilter.special === "unmastered" && progress.mastered.has(c.code)) return false;

      if (q) {
        const hay = `${c.name} ${c.nameEn} ${c.officialName} ${c.capital} ${c.capitalEn} ${c.subregion} ${c.meaning} ${c.history} ${c.capitalLocation} ${c.trivia}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (atlasFilter.sort === "name") {
      list.sort((a, b) => a.name.localeCompare(b.name, "ja"));
    } else if (atlasFilter.sort === "capital") {
      list.sort((a, b) => a.capital.localeCompare(b.capital, "ja"));
    } else if (atlasFilter.sort === "distance") {
      list.sort(
        (a, b) => MAP_API.distanceFromTokyoKm(a.lat, a.lng) - MAP_API.distanceFromTokyoKm(b.lat, b.lng)
      );
    } else if (atlasFilter.sort === "difficulty") {
      list.sort((a, b) => a.difficulty - b.difficulty || a.name.localeCompare(b.name, "ja"));
    }

    if (countEl) {
      countEl.textContent = `${list.length} / ${ALL_COUNTRIES.length} カ国・地域を表示中`;
    }

    if (!list.length) {
      grid.innerHTML = `<p style="grid-column:1/-1;text-align:center;padding:36px 0;color:var(--ink-muted);">該当する国・地域が見つかりませんでした。検索条件をゆるめてお試しください。</p>`;
      return;
    }

    grid.innerHTML = list
      .map((c) => {
        const isMastered = progress.mastered.has(c.code);
        return `
          <button type="button" class="country-card" data-open-detail="${esc(c.code)}">
            <div class="country-card-flag">
              <img src="./assets/flags/${esc(c.code)}.svg" alt="${esc(c.name)}の国旗" loading="lazy" decoding="async" />
              <div class="card-corner-badges">
                ${c.capitalTricky ? `<span class="corner-badge is-tricky" title="最大都市と異なる首都">★ 首都注意</span>` : ""}
                ${isMastered ? `<span class="corner-badge is-mastered">習得</span>` : ""}
              </div>
            </div>
            <div class="country-card-body">
              <span class="country-card-region">${esc(c.subregion)} · ${esc(c.adopted)}</span>
              <span class="country-card-name">${esc(c.name)}</span>
              <span class="country-card-capital">首都：${esc(shortCapital(c))}</span>
              <p class="country-card-snippet">${esc(c.meaning)}</p>
            </div>
          </button>
        `;
      })
      .join("");
  }

  /* ========================================================================
     Flag History & Guide View (#history)
     ======================================================================== */

  let activeHistoryTab = "timeline";

  function flagPillHtml(code) {
    const c = COUNTRY_MAP.get(code);
    if (!c) return "";
    return `
      <button type="button" class="flag-pill-btn" data-open-detail="${esc(c.code)}">
        <img src="./assets/flags/${esc(c.code)}.svg" alt="" loading="lazy" />
        <span>${esc(c.name)}</span>
      </button>
    `;
  }

  function renderHistoryContent() {
    const container = document.getElementById("history-content");
    if (!container) return;

    if (activeHistoryTab === "timeline") {
      container.innerHTML = `
        <div class="timeline-list">
          ${GUIDE.timeline
            .map(
              (item) => `
            <article class="timeline-card">
              <div class="timeline-meta">
                <span class="timeline-year">${esc(item.year)}</span>
                <span class="timeline-era">${esc(item.era)}</span>
              </div>
              <h3>${esc(item.title)}</h3>
              <p>${esc(item.summary)}</p>
              <div class="flag-pill-row">${item.codes.map(flagPillHtml).join("")}</div>
            </article>
          `
            )
            .join("")}
        </div>
      `;
    } else if (activeHistoryTab === "families") {
      container.innerHTML = `
        <div class="family-grid">
          ${GUIDE.families
            .map(
              (fam) => `
            <article class="guide-card">
              <h3>${esc(fam.name)}</h3>
              <p class="guide-card-sub">${esc(fam.subtitle)}</p>
              <p>${esc(fam.description)}</p>
              <div class="flag-pill-row">${fam.codes.map(flagPillHtml).join("")}</div>
            </article>
          `
            )
            .join("")}
        </div>
      `;
    } else if (activeHistoryTab === "lookalikes") {
      container.innerHTML = `
        <div class="lookalike-grid">
          ${GUIDE.lookalikes
            .map(
              (pair) => `
            <article class="guide-card">
              <h3>${esc(pair.title)}</h3>
              <div class="lookalike-flags-strip">
                ${pair.codes
                  .map((code) => {
                    const c = COUNTRY_MAP.get(code);
                    if (!c) return "";
                    return `
                      <button type="button" class="lookalike-flag-tile" data-open-detail="${esc(c.code)}">
                        <img src="./assets/flags/${esc(c.code)}.svg" alt="${esc(c.name)}の国旗" loading="lazy" />
                        <span>${esc(c.name)}</span>
                      </button>
                    `;
                  })
                  .join("")}
              </div>
              <p style="margin:0;"><strong>見分け方：</strong>${esc(pair.tip)}</p>
            </article>
          `
            )
            .join("")}
        </div>
      `;
    } else if (activeHistoryTab === "tricky") {
      const trickyList = ALL_COUNTRIES.filter((c) => c.capitalTricky);
      container.innerHTML = `
        <div style="margin-bottom:14px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
          <p style="margin:0;font-size:14px;color:var(--ink-secondary);">
            シドニーではなくキャンベラ、ニューヨークではなくワシントンD.C.、イスタンブールではなくアンカラなど、クイズで間違いやすい ${trickyList.length} カ国の首都を一覧で確認できます。
          </p>
          <button type="button" class="btn btn-primary btn-sm" id="launch-tricky-quiz-btn">この33カ国で首都クイズに挑戦 →</button>
        </div>
        <div class="tricky-table-grid">
          ${trickyList
            .map(
              (c) => `
            <button type="button" class="tricky-card" data-open-detail="${esc(c.code)}">
              <img src="./assets/flags/${esc(c.code)}.svg" alt="${esc(c.name)}の国旗" loading="lazy" />
              <span>
                <strong>${esc(c.name)}（${esc(c.subregion)}）</strong>
                <span class="tricky-cap">首都：${esc(c.capital)}</span>
                <p>${esc(c.capitalLocation)}</p>
              </span>
            </button>
          `
            )
            .join("")}
        </div>
      `;
    }
  }

  /* ========================================================================
     Country Detail Modal
     ======================================================================== */

  let detailMapMode = "zoom";
  let detailCountryCode = null;

  function openCountryDetail(code) {
    const c = COUNTRY_MAP.get(code);
    if (!c) return;
    detailCountryCode = code;
    detailMapMode = "zoom";

    const modal = document.getElementById("modal-country");
    const title = document.getElementById("modal-country-title");
    const body = document.getElementById("modal-country-body");
    if (!modal || !body) return;

    title.textContent = `${c.name}（${c.nameEn}）`;

    const dist = MAP_API.distanceFromTokyoKm(c.lat, c.lng);
    const distStr = c.code === "jp" ? "基準地点（東京）" : `東京から約 ${dist.toLocaleString("ja-JP")} km`;
    const isBookmarked = progress.bookmarks.has(c.code);

    const similarHtml =
      c.similar && c.similar.length
        ? `
        <div class="detail-section">
          <h3>似ている国旗・比較して覚えたい国旗</h3>
          <div class="flag-pill-row">${c.similar.map(flagPillHtml).join("")}</div>
        </div>
      `
        : "";

    body.innerHTML = `
      <div class="detail-hero-grid">
        <div class="detail-flag-stage">
          <img src="./assets/flags/${esc(c.code)}.svg" alt="${esc(c.name)}の国旗" />
          <div class="detail-flag-specs">
            制定：${esc(c.adopted)}<br />
            縦横比：${esc(c.ratio)} · ISO：${esc(c.code.toUpperCase())}
          </div>
        </div>

        <div>
          <p style="margin:0 0 6px;font-size:13px;color:var(--ink-muted);">${esc(c.officialName)} · ${esc(c.subregion)}</p>
          <div class="geo-kv-grid">
            <div class="geo-kv">
              <span class="geo-kv-label">首都</span>
              <span class="geo-kv-val">${esc(c.capital)}</span>
            </div>
            <div class="geo-kv">
              <span class="geo-kv-label">東京からの直線距離</span>
              <span class="geo-kv-val">${esc(distStr)}</span>
            </div>
            <div class="geo-kv">
              <span class="geo-kv-label">首都の緯度・経度</span>
              <span class="geo-kv-val mono">${esc(MAP_API.formatCoords(c.lat, c.lng))}</span>
            </div>
            <div class="geo-kv">
              <span class="geo-kv-label">日本との時差目安</span>
              <span class="geo-kv-val">${esc(MAP_API.approxTimeDiffFromJapan(c.lng))}</span>
            </div>
          </div>

          <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:10px;">
            <button type="button" class="btn btn-outline btn-sm" data-toggle-bookmark="${esc(c.code)}">
              ${isBookmarked ? "★ 復習リスト済み" : "☆ 復習リストに追加"}
            </button>
            <button type="button" class="btn btn-outline btn-sm" data-jump-to-map="${esc(c.code)}">
              大きな世界地図で見る →
            </button>
          </div>
        </div>
      </div>

      <div class="detail-section">
        <h3>国旗の色の意味・象徴</h3>
        <p>${esc(c.meaning)}</p>
        <h3>国旗の歴史と成り立ち</h3>
        <p>${esc(c.history)}</p>
        <p style="background:var(--bg-paper);padding:10px 14px;border-radius:var(--radius-sm);border:1px solid var(--border-hair);">
          <strong style="color:var(--ink-primary);">豆知識：</strong>${esc(c.trivia)}
        </p>
      </div>

      <div class="detail-section">
        <div class="detail-map-bar">
          <h3 style="margin:0;">首都「${esc(shortCapital(c))}」の位置</h3>
          <div class="chip-group">
            <button type="button" class="chip is-active" id="detail-map-zoom-btn">周辺拡大</button>
            <button type="button" class="chip" id="detail-map-world-btn">世界全体</button>
          </div>
        </div>
        <p>${esc(c.capitalLocation)}${c.capitalNote ? `<br /><span style="font-size:12.5px;color:var(--ink-muted);">※${esc(c.capitalNote)}</span>` : ""}</p>
        <div class="detail-map-frame" id="detail-map-mount"></div>
      </div>

      ${similarHtml}
    `;

    openModal("modal-country");
    renderDetailMap(c);
  }

  function renderDetailMap(c) {
    const mount = document.getElementById("detail-map-mount");
    if (!mount || !c) return;
    MAP_API.renderLocatorMap(mount, c, { mode: detailMapMode, hideLabel: false });
  }

  /* ========================================================================
     HisatorNotebook Ad-Free Modal
     ======================================================================== */

  function renderAdFreeModal() {
    const body = document.getElementById("modal-adfree-body");
    if (!body) return;
    const lic = window.hisatorLicense;
    const status = lic ? lic.getStatus() : { isAdFree: false, uid: null, plan: "free" };

    body.innerHTML = `
      <p style="margin:0 0 12px;font-size:14px;color:var(--ink-secondary);">
        <strong>HisatorNotebook</strong> にログインしている方は、アプリ内の利用者 ID (UID) を登録することで、サイト上の広告バナー・ヘッダー広告ボタンを非表示にできます（pg-darksan.github.io 配下の他アプリとも設定を共有します）。
      </p>
      <div style="padding:12px 14px;border-radius:var(--radius-sm);background:var(--bg-paper);border:1px solid var(--border-hair);margin-bottom:14px;font-size:13.5px;">
        現在の状態：
        <strong style="color:${status.isAdFree ? "var(--ok)" : "var(--ink-primary)"};">
          ${status.isAdFree ? `広告非表示 有効（プラン：${esc(status.plan)}）` : "通常表示（広告あり）"}
        </strong>
        ${status.uid ? `<div style="font-family:var(--font-mono);font-size:12px;color:var(--ink-muted);margin-top:4px;">登録 UID：${esc(status.uid)}</div>` : ""}
      </div>

      <form class="uid-form" id="adfree-uid-form">
        <input
          type="text"
          class="uid-input"
          id="adfree-uid-input"
          placeholder="HisatorNotebook の利用者 ID (UID) を入力"
          value="${esc(status.uid || "")}"
          autocomplete="off"
        />
        <button type="submit" class="btn btn-navy" id="adfree-submit-btn">確認して適用</button>
      </form>
      <p id="adfree-feedback" style="margin:6px 0 12px;font-size:13px;color:var(--ink-secondary);"></p>

      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-top:14px;padding-top:12px;border-top:1px solid var(--border-hair);">
        <a href="https://hisator-notebook.com/" target="_blank" rel="sponsored noopener noreferrer" style="font-size:13px;">
          HisatorNotebook 公式サイトを見る ↗
        </a>
        ${
          status.uid
            ? `<button type="button" class="btn btn-outline btn-sm" id="adfree-clear-btn">登録を解除</button>`
            : ""
        }
      </div>
    `;

    const form = document.getElementById("adfree-uid-form");
    const input = document.getElementById("adfree-uid-input");
    const fb = document.getElementById("adfree-feedback");
    const clearBtn = document.getElementById("adfree-clear-btn");

    if (form && lic) {
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        fb.textContent = "認証を確認しています…";
        const res = await lic.applyUid(input.value);
        fb.textContent = res.message;
        fb.style.color = res.ok ? "var(--ok)" : "var(--bad)";
        if (res.ok) {
          showToast("広告を非表示にしました");
          window.setTimeout(() => renderAdFreeModal(), 450);
        }
      });
    }

    if (clearBtn && lic) {
      clearBtn.addEventListener("click", () => {
        lic.clearUid();
        showToast("利用者 ID の登録を解除しました");
        renderAdFreeModal();
      });
    }
  }

  function openModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.hidden = false;
    document.body.style.overflow = "hidden";
    const heading = el.querySelector(".modal-title");
    if (heading) heading.focus();
  }

  function closeAllModals() {
    ["modal-country", "modal-ad", "modal-adfree"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.hidden = true;
    });
    document.body.style.overflow = "";
  }

  /* ========================================================================
     Event Wiring
     ======================================================================== */

  function setActiveInGroup(parentEl, attrName, value) {
    if (!parentEl) return;
    parentEl.querySelectorAll(`[${attrName}]`).forEach((btn) => {
      btn.classList.toggle("is-active", btn.getAttribute(attrName) === String(value));
    });
  }

  function bindEvents() {
    // Global delegated clicks
    document.addEventListener("click", (e) => {
      const target = e.target;

      // View switcher
      const switchEl = target.closest("[data-switch-view]");
      if (switchEl) {
        e.preventDefault();
        switchView(switchEl.getAttribute("data-switch-view"));
        return;
      }

      // Close modal
      if (target.closest("[data-modal-close]") || target.classList.contains("modal-overlay")) {
        closeAllModals();
        return;
      }

      // Open country detail modal
      const detailBtn = target.closest("[data-open-detail]");
      if (detailBtn) {
        openCountryDetail(detailBtn.getAttribute("data-open-detail"));
        return;
      }

      // Jump from detail modal to interactive world map
      const jumpMapBtn = target.closest("[data-jump-to-map]");
      if (jumpMapBtn) {
        const code = jumpMapBtn.getAttribute("data-jump-to-map");
        closeAllModals();
        mapSelectedCode = code;
        switchView("map");
        ensureWorldMapMounted();
        const c = COUNTRY_MAP.get(code);
        if (c && interactiveMap) {
          interactiveMap.selectCountry(code, true);
          renderMapInspector(c);
        }
        return;
      }

      // Focus selected country on map
      const mapFocusBtn = target.closest("[data-map-focus]");
      if (mapFocusBtn && interactiveMap) {
        interactiveMap.selectCountry(mapFocusBtn.getAttribute("data-map-focus"), true);
        return;
      }

      // Toggle bookmark
      const bmBtn = target.closest("[data-toggle-bookmark]");
      if (bmBtn) {
        const code = bmBtn.getAttribute("data-toggle-bookmark");
        toggleBookmark(code);
        if (detailCountryCode === code && !document.getElementById("modal-country").hidden) {
          openCountryDetail(code);
        }
        if (currentView === "flag-quiz") renderQuizStage(flagQuiz);
        if (currentView === "capital-quiz") renderQuizStage(capitalQuiz);
        if (currentView === "map") {
          const c = COUNTRY_MAP.get(mapSelectedCode);
          if (c) renderMapInspector(c);
        }
        if (currentView === "atlas") renderAtlasGrid();
        return;
      }

      // Quiz answer button
      const ansBtn = target.closest("[data-quiz-answer]");
      if (ansBtn) {
        const kind = ansBtn.getAttribute("data-quiz-kind");
        answerQuestion(kind === "flag" ? flagQuiz : capitalQuiz, ansBtn.getAttribute("data-quiz-answer"));
        return;
      }

      // Quiz next button
      const nextBtn = target.closest("[data-quiz-next]");
      if (nextBtn) {
        const kind = nextBtn.getAttribute("data-quiz-next");
        nextQuestion(kind === "flag" ? flagQuiz : capitalQuiz);
        return;
      }

      // Quiz replay / retry mistakes
      const replayBtn = target.closest("[data-quiz-replay]");
      if (replayBtn) {
        const kind = replayBtn.getAttribute("data-quiz-replay");
        startQuiz(kind === "flag" ? flagQuiz : capitalQuiz);
        return;
      }

      const retryBtn = target.closest("[data-quiz-retry-mistakes]");
      if (retryBtn) {
        const kind = retryBtn.getAttribute("data-quiz-retry-mistakes");
        const qs = kind === "flag" ? flagQuiz : capitalQuiz;
        startQuiz(qs, qs.mistakes);
        return;
      }

      // Detail modal map zoom/world toggle
      if (target.id === "detail-map-zoom-btn" || target.id === "detail-map-world-btn") {
        detailMapMode = target.id === "detail-map-world-btn" ? "world" : "zoom";
        document.getElementById("detail-map-zoom-btn")?.classList.toggle("is-active", detailMapMode === "zoom");
        document.getElementById("detail-map-world-btn")?.classList.toggle("is-active", detailMapMode === "world");
        renderDetailMap(COUNTRY_MAP.get(detailCountryCode));
        return;
      }

      // Launch Tricky Capitals quiz from History guide
      if (target.id === "launch-tricky-quiz-btn") {
        capitalQuiz.mode = "tricky-capitals";
        setActiveInGroup(document.getElementById("cap-mode-group"), "data-cap-mode", "tricky-capitals");
        startQuiz(capitalQuiz);
        switchView("capital-quiz");
        return;
      }

      // Open Ad-Free modal
      if (target.closest("[data-open-adfree]") || target.id === "modal-ad-open-adfree") {
        closeAllModals();
        renderAdFreeModal();
        openModal("modal-adfree");
        return;
      }
    });

    // Header PR button -> Sponsor modal
    document.getElementById("header-ad-btn")?.addEventListener("click", () => {
      openModal("modal-ad");
    });

    // Flag Quiz Sidebar Controls
    document.getElementById("flag-mode-group")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-flag-mode]");
      if (!btn) return;
      flagQuiz.mode = btn.getAttribute("data-flag-mode");
      setActiveInGroup(e.currentTarget, "data-flag-mode", flagQuiz.mode);
      startQuiz(flagQuiz);
    });

    document.getElementById("flag-region-group")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-flag-region]");
      if (!btn) return;
      flagQuiz.region = btn.getAttribute("data-flag-region");
      setActiveInGroup(e.currentTarget, "data-flag-region", flagQuiz.region);
      startQuiz(flagQuiz);
    });

    document.getElementById("flag-diff-group")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-flag-diff]");
      if (!btn) return;
      flagQuiz.diff = Number(btn.getAttribute("data-flag-diff"));
      setActiveInGroup(e.currentTarget, "data-flag-diff", flagQuiz.diff);
      startQuiz(flagQuiz);
    });

    document.getElementById("flag-count-group")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-flag-count]");
      if (!btn) return;
      flagQuiz.count = btn.getAttribute("data-flag-count");
      setActiveInGroup(e.currentTarget, "data-flag-count", flagQuiz.count);
      startQuiz(flagQuiz);
    });

    document.getElementById("flag-restart-btn")?.addEventListener("click", () => startQuiz(flagQuiz));

    // Capital Quiz Sidebar Controls
    document.getElementById("cap-mode-group")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-cap-mode]");
      if (!btn) return;
      capitalQuiz.mode = btn.getAttribute("data-cap-mode");
      setActiveInGroup(e.currentTarget, "data-cap-mode", capitalQuiz.mode);
      startQuiz(capitalQuiz);
    });

    document.getElementById("cap-region-group")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-cap-region]");
      if (!btn) return;
      capitalQuiz.region = btn.getAttribute("data-cap-region");
      setActiveInGroup(e.currentTarget, "data-cap-region", capitalQuiz.region);
      startQuiz(capitalQuiz);
    });

    document.getElementById("cap-diff-group")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-cap-diff]");
      if (!btn) return;
      capitalQuiz.diff = Number(btn.getAttribute("data-cap-diff"));
      setActiveInGroup(e.currentTarget, "data-cap-diff", capitalQuiz.diff);
      startQuiz(capitalQuiz);
    });

    document.getElementById("cap-count-group")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-cap-count]");
      if (!btn) return;
      capitalQuiz.count = btn.getAttribute("data-cap-count");
      setActiveInGroup(e.currentTarget, "data-cap-count", capitalQuiz.count);
      startQuiz(capitalQuiz);
    });

    document.getElementById("cap-flag-hint-toggle")?.addEventListener("change", (e) => {
      capitalQuiz.showFlagHint = e.target.checked;
      renderQuizStage(capitalQuiz);
    });

    document.getElementById("cap-restart-btn")?.addEventListener("click", () => startQuiz(capitalQuiz));

    // Interactive Map View Controls
    document.getElementById("map-region-chips")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-map-region]");
      if (!btn) return;
      const reg = btn.getAttribute("data-map-region");
      setActiveInGroup(e.currentTarget, "data-map-region", reg);
      if (interactiveMap) interactiveMap.focusRegion(reg);
    });

    let mapTrickyOnly = false;
    document.getElementById("map-tricky-toggle")?.addEventListener("click", (e) => {
      mapTrickyOnly = !mapTrickyOnly;
      e.currentTarget.classList.toggle("is-active", mapTrickyOnly);
      e.currentTarget.setAttribute("aria-pressed", String(mapTrickyOnly));
      if (interactiveMap) interactiveMap.setOnlyTricky(mapTrickyOnly);
    });

    document.getElementById("map-zoom-in")?.addEventListener("click", () => interactiveMap?.zoomIn());
    document.getElementById("map-zoom-out")?.addEventListener("click", () => interactiveMap?.zoomOut());
    document.getElementById("map-zoom-reset")?.addEventListener("click", () => {
      setActiveInGroup(document.getElementById("map-region-chips"), "data-map-region", "all");
      interactiveMap?.reset();
    });

    // Atlas Filter Controls
    document.getElementById("atlas-search-input")?.addEventListener("input", (e) => {
      atlasFilter.query = e.target.value;
      renderAtlasGrid();
    });

    document.getElementById("atlas-sort-select")?.addEventListener("change", (e) => {
      atlasFilter.sort = e.target.value;
      renderAtlasGrid();
    });

    document.getElementById("atlas-region-chips")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-atlas-region]");
      if (!btn) return;
      atlasFilter.region = btn.getAttribute("data-atlas-region");
      setActiveInGroup(e.currentTarget, "data-atlas-region", atlasFilter.region);
      renderAtlasGrid();
    });

    document.getElementById("atlas-color-chips")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-atlas-color]");
      if (!btn) return;
      atlasFilter.color = btn.getAttribute("data-atlas-color");
      setActiveInGroup(e.currentTarget, "data-atlas-color", atlasFilter.color);
      renderAtlasGrid();
    });

    document.getElementById("atlas-motif-chips")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-atlas-motif]");
      if (!btn) return;
      atlasFilter.motif = btn.getAttribute("data-atlas-motif");
      setActiveInGroup(e.currentTarget, "data-atlas-motif", atlasFilter.motif);
      renderAtlasGrid();
    });

    document.getElementById("atlas-special-chips")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-atlas-special]");
      if (!btn) return;
      atlasFilter.special = btn.getAttribute("data-atlas-special");
      setActiveInGroup(e.currentTarget, "data-atlas-special", atlasFilter.special);
      renderAtlasGrid();
    });

    document.getElementById("atlas-filter-reset")?.addEventListener("click", () => {
      atlasFilter.query = "";
      atlasFilter.region = "all";
      atlasFilter.color = "all";
      atlasFilter.motif = "all";
      atlasFilter.special = "all";
      atlasFilter.sort = "default";
      const inp = document.getElementById("atlas-search-input");
      const sel = document.getElementById("atlas-sort-select");
      if (inp) inp.value = "";
      if (sel) sel.value = "default";
      setActiveInGroup(document.getElementById("atlas-region-chips"), "data-atlas-region", "all");
      setActiveInGroup(document.getElementById("atlas-color-chips"), "data-atlas-color", "all");
      setActiveInGroup(document.getElementById("atlas-motif-chips"), "data-atlas-motif", "all");
      setActiveInGroup(document.getElementById("atlas-special-chips"), "data-atlas-special", "all");
      renderAtlasGrid();
    });

    // History Guide Subtabs
    document.getElementById("history-subtabs")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-history-tab]");
      if (!btn) return;
      activeHistoryTab = btn.getAttribute("data-history-tab");
      setActiveInGroup(e.currentTarget, "data-history-tab", activeHistoryTab);
      renderHistoryContent();
    });

    // Keyboard shortcuts (1-4 answer, Enter next, Esc close modal)
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeAllModals();
        return;
      }
      const tag = (e.target && e.target.tagName) || "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (!document.getElementById("modal-country").hidden || !document.getElementById("modal-ad").hidden || !document.getElementById("modal-adfree").hidden) {
        return;
      }

      if (currentView !== "flag-quiz" && currentView !== "capital-quiz") return;
      const qs = currentView === "flag-quiz" ? flagQuiz : capitalQuiz;
      if (qs.finished || !qs.currentQuestion) return;

      if (!qs.answered && ["1", "2", "3", "4"].includes(e.key)) {
        const idx = Number(e.key) - 1;
        const opt = qs.currentQuestion.options[idx];
        if (opt) answerQuestion(qs, opt.code);
      } else if (qs.answered && e.key === "Enter") {
        e.preventDefault();
        nextQuestion(qs);
      }
    });

    window.addEventListener("hashchange", () => {
      const hash = window.location.hash.replace(/^#/, "");
      if (VIEWS.includes(hash) && hash !== currentView) {
        switchView(hash, false);
      }
    });
  }

  /* ========================================================================
     Init
     ======================================================================== */

  function init() {
    updateHeroStats();
    bindEvents();
    startQuiz(flagQuiz);
    startQuiz(capitalQuiz);

    const initialHash = window.location.hash.replace(/^#/, "");
    switchView(VIEWS.includes(initialHash) ? initialHash : "flag-quiz", false);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
