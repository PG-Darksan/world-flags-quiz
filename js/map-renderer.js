/* インタラクティブ SVG 世界地図 & 首都ロケーターマップ レンダラー
 * Natural Earth 110m (Miller Cylindrical Projection 1000x520) をベースに、
 * 国ポリゴンのハイライト・首都座標ピン・地域ズーム・パン＆ズームを提供します。 */
(function () {
  "use strict";

  const SVG_NS = "http://www.w3.org/2000/svg";

  const REGION_VIEWBOXES = {
    all: { x: 0, y: 0, w: 1000, h: 520, label: "全世界" },
    asia: { x: 523, y: 137, w: 431, h: 224, label: "アジア" },
    europe: { x: 379, y: 67, w: 306, h: 159, label: "ヨーロッパ" },
    africa: { x: 317, y: 201, w: 466, h: 242, label: "アフリカ" },
    "north-america": { x: 1, y: 88, w: 429, h: 223, label: "北中米・カリブ" },
    "south-america": { x: 110, y: 277, w: 455, h: 236, label: "南アメリカ" },
    oceania: { x: 625, y: 283, w: 375, h: 195, label: "オセアニア" }
  };

  function elSvg(tag, attrs) {
    const node = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        node.setAttribute(k, String(v));
      }
    }
    return node;
  }

  function formatCoords(lat, lng) {
    const ns = lat >= 0 ? `北緯 ${Math.abs(lat).toFixed(2)}°` : `南緯 ${Math.abs(lat).toFixed(2)}°`;
    const ew = lng >= 0 ? `東経 ${Math.abs(lng).toFixed(2)}°` : `西経 ${Math.abs(lng).toFixed(2)}°`;
    return `${ns}・${ew}`;
  }

  function distanceFromTokyoKm(lat, lng) {
    const R = 6371;
    const toRad = (d) => (d * Math.PI) / 180;
    const dLat = toRad(lat - 35.68);
    const dLng = toRad(lng - 139.69);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(35.68)) * Math.cos(toRad(lat)) * Math.sin(dLng / 2) ** 2;
    const dist = 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
    return Math.round(dist);
  }

  function approxTimeDiffFromJapan(lng) {
    const approxOffset = Math.round(lng / 15);
    const diff = approxOffset - 9;
    if (diff === 0) return "日本とほぼ同時刻";
    return diff > 0 ? `日本より約 +${diff}時間` : `日本より約 ${diff}時間`;
  }

  function buildGraticuleGroup() {
    const g = elSvg("g", { class: "map-graticule", "aria-hidden": "true" });
    const wm = window.WORLD_MAP;
    // Equator & Tropics & Polar circle
    const lats = [60, 23.44, 0, -23.44, -45];
    for (const lat of lats) {
      const p = wm.projectLatLng(lat, 0);
      g.appendChild(
        elSvg("line", {
          x1: 0,
          y1: p.y,
          x2: wm.width,
          y2: p.y,
          class: lat === 0 ? "map-equator" : "map-grid-line"
        })
      );
    }
    // Meridians every 60 deg
    for (const lng of [-120, -60, 0, 60, 120]) {
      const p = wm.projectLatLng(0, lng);
      g.appendChild(
        elSvg("line", {
          x1: p.x,
          y1: 0,
          x2: p.x,
          y2: wm.height,
          class: lng === 0 ? "map-meridian-zero" : "map-grid-line"
        })
      );
    }
    return g;
  }

  function computeFocusedViewBox(lat, lng, zoomSpan) {
    const wm = window.WORLD_MAP;
    const pt = wm.projectLatLng(lat, lng);
    const w = zoomSpan || 290;
    const h = Math.round((w * wm.height) / wm.width);
    let x = pt.x - w / 2;
    let y = pt.y - h / 2;
    x = Math.max(0, Math.min(wm.width - w, x));
    y = Math.max(0, Math.min(wm.height - h, y));
    return { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, w, h };
  }

  /**
   * 首都位置を示すロケーターミニ地図を描画
   * @param {HTMLElement} container
   * @param {Object} country
   * @param {Object} [opts] { mode: 'zoom' | 'world', hideLabel: boolean, span: number }
   */
  function renderLocatorMap(container, country, opts) {
    if (!container || !country || !window.WORLD_MAP) return;
    const options = opts || {};
    const wm = window.WORLD_MAP;
    const mode = options.mode || "zoom";
    const span = options.span || (country.region === "europe" ? 210 : 300);
    const vb =
      mode === "world"
        ? { x: 0, y: 0, w: wm.width, h: wm.height }
        : computeFocusedViewBox(country.lat, country.lng, span);

    const scale = vb.w / wm.width;
    const pt = wm.projectLatLng(country.lat, country.lng);

    const svg = elSvg("svg", {
      viewBox: `${vb.x} ${vb.y} ${vb.w} ${vb.h}`,
      class: "locator-map-svg",
      role: "img",
      "aria-label": options.hideLabel
        ? "出題国の首都の位置を示す世界地図"
        : `${country.name}の首都「${country.capital}」の位置を示す地図`
    });

    // Ocean backdrop
    svg.appendChild(elSvg("rect", { x: 0, y: 0, width: wm.width, height: wm.height, class: "map-ocean" }));
    svg.appendChild(buildGraticuleGroup());

    const landG = elSvg("g", { class: "map-lands" });
    let hasPolygon = false;
    for (const item of wm.paths) {
      const isTarget = item.c === country.code;
      if (isTarget) hasPolygon = true;
      landG.appendChild(
        elSvg("path", {
          d: item.d,
          class: isTarget ? "map-country is-target" : "map-country",
          "stroke-width": isTarget ? (0.85 * scale).toFixed(2) : (0.5 * scale).toFixed(2)
        })
      );
    }
    svg.appendChild(landG);

    // Capital beacon marker
    const pinG = elSvg("g", { class: "map-target-pin" });
    // Soft halo ring (especially helpful for microstates & islands without 110m polygon)
    pinG.appendChild(
      elSvg("circle", {
        cx: pt.x,
        cy: pt.y,
        r: ((hasPolygon ? 10 : 14) * scale).toFixed(2),
        class: "map-pin-pulse"
      })
    );
    pinG.appendChild(
      elSvg("circle", {
        cx: pt.x,
        cy: pt.y,
        r: ((hasPolygon ? 5.2 : 6.2) * scale).toFixed(2),
        class: "map-pin-core",
        "stroke-width": (1.5 * scale).toFixed(2)
      })
    );

    // Optional label callout
    if (!options.hideLabel) {
      const labelText = country.capital.split("（")[0];
      const placeLeft = pt.x > vb.x + vb.w * 0.68;
      const offsetX = (placeLeft ? -10 : 10) * scale;
      const fontSize = Math.max(4.5, 11.5 * scale);
      const tx = pt.x + offsetX;
      const ty = pt.y + fontSize * 0.35;

      const textBg = elSvg("text", {
        x: tx,
        y: ty,
        "text-anchor": placeLeft ? "end" : "start",
        "font-size": fontSize.toFixed(2),
        "stroke-width": (3.2 * scale).toFixed(2),
        class: "map-pin-label-halo"
      });
      textBg.textContent = labelText;
      pinG.appendChild(textBg);

      const textFg = elSvg("text", {
        x: tx,
        y: ty,
        "text-anchor": placeLeft ? "end" : "start",
        "font-size": fontSize.toFixed(2),
        class: "map-pin-label"
      });
      textFg.textContent = labelText;
      pinG.appendChild(textFg);
    }

    svg.appendChild(pinG);
    container.innerHTML = "";
    container.appendChild(svg);
  }

  /**
   * フルサイズ・インタラクティブ世界地図（ズーム・パン・首都ピン・ホバーツールチップ対応）
   */
  function createInteractiveWorldMap(container, countries, callbacks) {
    const wm = window.WORLD_MAP;
    const countryMap = new Map(countries.map((c) => [c.code, c]));
    let viewBox = { ...REGION_VIEWBOXES.all };
    let selectedCode = null;
    let activeRegionFilter = "all";
    let onlyTricky = false;
    let masteredSet = new Set();

    container.innerHTML = "";

    const stage = document.createElement("div");
    stage.className = "atlas-map-stage";

    const tooltip = document.createElement("div");
    tooltip.className = "atlas-map-tooltip";
    tooltip.hidden = true;

    const svg = elSvg("svg", {
      viewBox: `0 0 ${wm.width} ${wm.height}`,
      class: "atlas-map-svg",
      role: "application",
      "aria-label": "世界の国旗と首都を探索できるインタラクティブ世界地図"
    });

    svg.appendChild(elSvg("rect", { x: 0, y: 0, width: wm.width, height: wm.height, class: "map-ocean" }));
    svg.appendChild(buildGraticuleGroup());

    const landsGroup = elSvg("g", { class: "map-lands" });
    const polyNodes = new Map();

    for (const item of wm.paths) {
      const c = countryMap.get(item.c);
      const path = elSvg("path", {
        d: item.d,
        class: c ? "map-country is-clickable" : "map-country is-unmapped",
        "data-code": item.c
      });
      if (c) {
        path.setAttribute("tabindex", "-1");
        path.addEventListener("mouseenter", (e) => showTooltip(c, e));
        path.addEventListener("mousemove", (e) => moveTooltip(e));
        path.addEventListener("mouseleave", hideTooltip);
        path.addEventListener("click", (e) => {
          if (didDrag) return;
          e.stopPropagation();
          selectCountry(c.code, false);
          if (callbacks && callbacks.onSelect) callbacks.onSelect(c);
        });
      }
      landsGroup.appendChild(path);
      polyNodes.set(item.c, path);
    }
    svg.appendChild(landsGroup);

    // Capital pins layer
    const pinsGroup = elSvg("g", { class: "map-capitals-layer" });
    const pinNodes = new Map();

    for (const c of countries) {
      const pt = wm.projectLatLng(c.lat, c.lng);
      const g = elSvg("g", {
        class: "map-cap-node",
        "data-code": c.code,
        transform: `translate(${pt.x}, ${pt.y})`
      });
      const hit = elSvg("circle", { r: 7, class: "map-cap-hit" });
      const dot = elSvg("circle", { r: 2.7, class: "map-cap-dot" });
      g.appendChild(hit);
      g.appendChild(dot);

      g.addEventListener("mouseenter", (e) => showTooltip(c, e));
      g.addEventListener("mousemove", (e) => moveTooltip(e));
      g.addEventListener("mouseleave", hideTooltip);
      g.addEventListener("click", (e) => {
        if (didDrag) return;
        e.stopPropagation();
        selectCountry(c.code, false);
        if (callbacks && callbacks.onSelect) callbacks.onSelect(c);
      });

      pinsGroup.appendChild(g);
      pinNodes.set(c.code, { g, dot, hit, pt, country: c });
    }
    svg.appendChild(pinsGroup);

    // Selected callout overlay (always rendered on top)
    const activeOverlay = elSvg("g", { class: "map-active-overlay", "pointer-events": "none" });
    svg.appendChild(activeOverlay);

    stage.appendChild(svg);
    stage.appendChild(tooltip);
    container.appendChild(stage);

    function applyViewBox() {
      svg.setAttribute("viewBox", `${viewBox.x} ${viewBox.y} ${viewBox.w} ${viewBox.h}`);
      const scale = viewBox.w / wm.width;
      const strokeW = Math.max(0.18, 0.55 * scale).toFixed(2);
      landsGroup.style.strokeWidth = strokeW;

      const dotR = Math.max(1.1, Math.min(3.4, 3.0 * Math.pow(scale, 0.72))).toFixed(2);
      const hitR = Math.max(2.6, Math.min(8.5, 7.0 * Math.pow(scale, 0.78))).toFixed(2);
      const dotStroke = Math.max(0.25, 0.75 * Math.pow(scale, 0.72)).toFixed(2);

      pinNodes.forEach(({ dot, hit }) => {
        dot.setAttribute("r", dotR);
        dot.setAttribute("stroke-width", dotStroke);
        hit.setAttribute("r", hitR);
      });
      renderSelectedOverlay();
    }

    function renderSelectedOverlay() {
      activeOverlay.innerHTML = "";
      if (!selectedCode) return;
      const entry = pinNodes.get(selectedCode);
      if (!entry) return;
      const scale = viewBox.w / wm.width;
      const { pt, country } = entry;

      activeOverlay.appendChild(
        elSvg("circle", {
          cx: pt.x,
          cy: pt.y,
          r: (11 * Math.pow(scale, 0.75)).toFixed(2),
          class: "map-pin-pulse"
        })
      );
      activeOverlay.appendChild(
        elSvg("circle", {
          cx: pt.x,
          cy: pt.y,
          r: (4.6 * Math.pow(scale, 0.75)).toFixed(2),
          class: "map-pin-core",
          "stroke-width": (1.4 * Math.pow(scale, 0.75)).toFixed(2)
        })
      );

      const label = `${country.name}・${country.capital.split("（")[0]}`;
      const placeLeft = pt.x > viewBox.x + viewBox.w * 0.64;
      const fontSize = Math.max(4.5, 11 * Math.pow(scale, 0.78));
      const tx = pt.x + (placeLeft ? -8 : 8) * Math.pow(scale, 0.75);
      const ty = pt.y + fontSize * 0.35;

      const halo = elSvg("text", {
        x: tx,
        y: ty,
        "text-anchor": placeLeft ? "end" : "start",
        "font-size": fontSize.toFixed(2),
        "stroke-width": (3 * Math.pow(scale, 0.78)).toFixed(2),
        class: "map-pin-label-halo"
      });
      halo.textContent = label;
      activeOverlay.appendChild(halo);

      const fg = elSvg("text", {
        x: tx,
        y: ty,
        "text-anchor": placeLeft ? "end" : "start",
        "font-size": fontSize.toFixed(2),
        class: "map-pin-label"
      });
      fg.textContent = label;
      activeOverlay.appendChild(fg);
    }

    function clampViewBox(vb) {
      const w = Math.max(95, Math.min(wm.width, vb.w));
      const h = (w * wm.height) / wm.width;
      const x = Math.max(0, Math.min(wm.width - w, vb.x));
      const y = Math.max(0, Math.min(wm.height - h, vb.y));
      return { x, y, w, h };
    }

    let animFrame = null;
    function animateToViewBox(target) {
      if (animFrame) window.cancelAnimationFrame(animFrame);
      const end = clampViewBox(target);
      const start = { ...viewBox };
      const t0 = performance.now();
      const dur = 320;
      function tick(now) {
        const p = Math.min(1, (now - t0) / dur);
        const e = 1 - Math.pow(1 - p, 3);
        viewBox = {
          x: start.x + (end.x - start.x) * e,
          y: start.y + (end.y - start.y) * e,
          w: start.w + (end.w - start.w) * e,
          h: start.h + (end.h - start.h) * e
        };
        applyViewBox();
        if (p < 1) {
          animFrame = window.requestAnimationFrame(tick);
        } else {
          animFrame = null;
        }
      }
      animFrame = window.requestAnimationFrame(tick);
    }

    function zoomBy(factor, centerRatioX, centerRatioY) {
      const rx = centerRatioX ?? 0.5;
      const ry = centerRatioY ?? 0.5;
      const newW = Math.max(95, Math.min(wm.width, viewBox.w * factor));
      const newH = (newW * wm.height) / wm.width;
      const cx = viewBox.x + viewBox.w * rx;
      const cy = viewBox.y + viewBox.h * ry;
      viewBox = clampViewBox({
        x: cx - newW * rx,
        y: cy - newH * ry,
        w: newW,
        h: newH
      });
      applyViewBox();
    }

    // Mouse drag panning
    let isDragging = false;
    let didDrag = false;
    let dragStart = null;

    svg.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      isDragging = true;
      didDrag = false;
      dragStart = { clientX: e.clientX, clientY: e.clientY, vbX: viewBox.x, vbY: viewBox.y };
      svg.classList.add("is-dragging");
    });

    window.addEventListener("pointermove", (e) => {
      if (!isDragging || !dragStart) return;
      const dxPx = e.clientX - dragStart.clientX;
      const dyPx = e.clientY - dragStart.clientY;
      if (Math.hypot(dxPx, dyPx) > 5) didDrag = true;
      if (!didDrag) return;
      const rect = svg.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const dxSvg = (dxPx / rect.width) * viewBox.w;
      const dySvg = (dyPx / rect.height) * viewBox.h;
      viewBox = clampViewBox({
        x: dragStart.vbX - dxSvg,
        y: dragStart.vbY - dySvg,
        w: viewBox.w,
        h: viewBox.h
      });
      applyViewBox();
    });

    window.addEventListener("pointerup", () => {
      if (!isDragging) return;
      isDragging = false;
      svg.classList.remove("is-dragging");
      window.setTimeout(() => { didDrag = false; }, 20);
    });

    svg.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const rect = svg.getBoundingClientRect();
        const rx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        const ry = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
        zoomBy(e.deltaY > 0 ? 1.2 : 0.82, rx, ry);
      },
      { passive: false }
    );

    function showTooltip(c, e) {
      tooltip.innerHTML = `
        <img class="tooltip-flag" src="./assets/flags/${c.code}.svg" alt="" />
        <div class="tooltip-text">
          <strong>${c.name}</strong>
          <span>首都：${c.capital.split("（")[0]}${c.capitalTricky ? " ★" : ""}</span>
        </div>
      `;
      tooltip.hidden = false;
      moveTooltip(e);
    }

    function moveTooltip(e) {
      const rect = stage.getBoundingClientRect();
      let left = e.clientX - rect.left + 14;
      let top = e.clientY - rect.top - 14;
      if (left + 210 > rect.width) left = e.clientX - rect.left - 210;
      if (top < 8) top = 12;
      tooltip.style.left = `${Math.max(8, left)}px`;
      tooltip.style.top = `${top}px`;
    }

    function hideTooltip() {
      tooltip.hidden = true;
    }

    function syncClasses() {
      polyNodes.forEach((node, code) => {
        const c = countryMap.get(code);
        node.classList.toggle("is-target", code === selectedCode);
        if (!c) return;
        const matchesRegion = activeRegionFilter === "all" || c.region === activeRegionFilter;
        const matchesTricky = !onlyTricky || c.capitalTricky;
        node.classList.toggle("is-dimmed", !(matchesRegion && matchesTricky));
        node.classList.toggle("is-mastered", masteredSet.has(code));
      });

      pinNodes.forEach(({ g, country }, code) => {
        const matchesRegion = activeRegionFilter === "all" || country.region === activeRegionFilter;
        const matchesTricky = !onlyTricky || country.capitalTricky;
        g.classList.toggle("is-target", code === selectedCode);
        g.classList.toggle("is-tricky", Boolean(country.capitalTricky));
        g.classList.toggle("is-mastered", masteredSet.has(code));
        g.classList.toggle("is-hidden", !(matchesRegion && matchesTricky));
      });
      renderSelectedOverlay();
    }

    function selectCountry(code, focus) {
      selectedCode = code;
      syncClasses();
      if (focus && pinNodes.has(code)) {
        const c = pinNodes.get(code).country;
        const span = c.region === "europe" ? 210 : 280;
        animateToViewBox(computeFocusedViewBox(c.lat, c.lng, span));
      }
    }

    function focusRegion(regionKey) {
      activeRegionFilter = regionKey || "all";
      const preset = REGION_VIEWBOXES[activeRegionFilter] || REGION_VIEWBOXES.all;
      syncClasses();
      animateToViewBox(preset);
    }

    function setOnlyTricky(flag) {
      onlyTricky = Boolean(flag);
      syncClasses();
    }

    function setMastered(setObj) {
      masteredSet = setObj instanceof Set ? setObj : new Set();
      syncClasses();
    }

    applyViewBox();
    syncClasses();

    return {
      focusRegion,
      selectCountry,
      setOnlyTricky,
      setMastered,
      zoomIn: () => zoomBy(0.74),
      zoomOut: () => zoomBy(1.35),
      reset: () => focusRegion("all")
    };
  }

  window.WorldMapRenderer = {
    REGION_VIEWBOXES,
    formatCoords,
    distanceFromTokyoKm,
    approxTimeDiffFromJapan,
    renderLocatorMap,
    createInteractiveWorldMap
  };
})();
