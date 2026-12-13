(function (window, document) {
  "use strict";

  const STAGES = Object.freeze({
    early: Object.freeze({
      start: 1957,
      end: 1990,
      title: "A quiet orbit begins",
      summary:
        "Catalogue growth is gradual as early launches leave a modest trail of tracked objects.",
    }),
    collision: Object.freeze({
      start: 2007,
      end: 2009,
      title: "Two events reshape the catalogue",
      summary:
        "An anti-satellite test and an accidental collision each release thousands of new tracked fragments.",
    }),
    present: Object.freeze({
      start: 2019,
      end: 2026,
      title: "A dense new LEO emerges",
      summary:
        "Mega-constellation deployments accelerate active-satellite growth and concentrate traffic in low Earth orbit.",
    }),
  });

  const ASSETS = Object.freeze({
    markup: "src/narrative/narrative.html",
    styles: "src/narrative/narrative.css",
    yearlyData: "data/yearly_summary.json",
    events: "data/events.json",
    echarts: "https://cdn.jsdelivr.net/npm/echarts@5.5.1/dist/echarts.min.js",
    scrollama:
      "https://cdn.jsdelivr.net/npm/scrollama@3.2.0/build/scrollama.min.js",
  });

  const state = {
    mounted: false,
    root: null,
    chart: null,
    scroller: null,
    yearly: [],
    events: [],
    stageId: "early",
    mode: "stacked",
    resizeFrame: null,
  };

  function formatNumber(value) {
    return new Intl.NumberFormat("en-US").format(value);
  }

  function formatCompactNumber(value) {
    return new Intl.NumberFormat("en-US", {
      notation: "compact",
      maximumFractionDigits: 1,
    }).format(value);
  }

  function isCompactViewport() {
    return typeof window.innerWidth === "number" && window.innerWidth <= 600;
  }

  function buildEventCallout(stageEvents) {
    const major = stageEvents.filter((event) => Number(event.debris_generated) > 0);
    if (!major.length) {
      return [];
    }

    const compact = isCompactViewport();
    const lines = major.map((event) => {
      const shortLabel = compact
        ? event.id.includes("fengyun")
          ? "ASAT"
          : "Collision"
        : event.title.replace(/^\d{4}\s+/, "");
      return `${event.year} ${shortLabel}: +${formatCompactNumber(event.debris_generated)}`;
    });

    const lineHeight = compact ? 15 : 18;
    const boxHeight = (compact ? 14 : 18) + lines.length * lineHeight;
    const maxLineLength = Math.max(...lines.map((line) => line.length));
    const boxWidth = compact
      ? Math.max(138, Math.min(186, maxLineLength * 6.4 + 18))
      : Math.max(210, Math.min(320, maxLineLength * 6.8 + 24));

    return [
      {
        type: "group",
        left: compact ? 48 : 72,
        top: compact ? 36 : 50,
        z: 20,
        children: [
          {
            type: "rect",
            shape: { width: boxWidth, height: boxHeight, r: 7 },
            style: {
              fill: "rgba(11, 14, 20, 0.88)",
              stroke: "rgba(255, 120, 117, 0.42)",
              lineWidth: 1,
            },
          },
          {
            type: "text",
            left: compact ? 9 : 12,
            top: compact ? 7 : 10,
            style: {
              text: lines.join("\n"),
              fill: "#ffb3b1",
              font: compact
                ? "600 10px Inter, sans-serif"
                : "600 11px Inter, sans-serif",
              lineHeight,
            },
          },
        ],
      },
    ];
  }

  function buildSeriesForMode(visible, mode, markAreaData, markLineData) {
    const commonMarkers = {
      markArea: {
        silent: true,
        itemStyle: { color: "rgba(255, 120, 117, 0.1)" },
        data: markAreaData,
      },
      markLine: {
        silent: true,
        symbol: ["none", "none"],
        lineStyle: { color: "#ffb3b1", type: "dashed", width: 1.2 },
        label: {
          color: "#ffb3b1",
          fontSize: 11,
          fontWeight: 700,
          backgroundColor: "rgba(11, 14, 20, 0.72)",
          padding: [2, 5],
          borderRadius: 4,
        },
        data: markLineData,
      },
    };

    if (mode === "orbit") {
      return [
        {
          name: "LEO (<2,000 km)",
          type: "line",
          stack: "orbits",
          smooth: 0.2,
          symbol: "none",
          lineStyle: { width: 2.2, color: "#36cfc9" },
          itemStyle: { color: "#36cfc9" },
          areaStyle: { color: "rgba(54, 207, 201, 0.45)" },
          emphasis: { focus: "series" },
          data: visible.map((row) => row.leo_count),
          ...commonMarkers,
        },
        {
          name: "MEO (2k–35k km)",
          type: "line",
          stack: "orbits",
          smooth: 0.2,
          symbol: "none",
          lineStyle: { width: 2, color: "#69b1ff" },
          itemStyle: { color: "#69b1ff" },
          areaStyle: { color: "rgba(105, 177, 255, 0.45)" },
          emphasis: { focus: "series" },
          data: visible.map((row) => row.meo_count),
        },
        {
          name: "GEO (≥35k km)",
          type: "line",
          stack: "orbits",
          smooth: 0.2,
          symbol: "none",
          lineStyle: { width: 2, color: "#ffd666" },
          itemStyle: { color: "#ffd666" },
          areaStyle: { color: "rgba(255, 214, 102, 0.48)" },
          emphasis: { focus: "series" },
          data: visible.map((row) => row.geo_count),
        },
      ];
    }

    const isStacked = mode !== "separate";
    return [
      {
        name: "Debris & defunct",
        type: "line",
        ...(isStacked ? { stack: "objects" } : {}),
        smooth: 0.2,
        symbol: "none",
        lineStyle: { width: 2.4, color: "#ff7875" },
        itemStyle: { color: "#ff7875" },
        areaStyle: {
          color: isStacked
            ? "rgba(255, 120, 117, 0.48)"
            : "rgba(255, 120, 117, 0.14)",
        },
        emphasis: { focus: "series" },
        data: visible.map((row) => row.debris_count),
        ...commonMarkers,
      },
      {
        name: "Active satellites",
        type: "line",
        ...(isStacked ? { stack: "objects" } : {}),
        smooth: 0.2,
        symbol: "none",
        lineStyle: { width: 2.4, color: "#36cfc9" },
        itemStyle: { color: "#36cfc9" },
        areaStyle: {
          color: isStacked
            ? "rgba(54, 207, 201, 0.48)"
            : "rgba(54, 207, 201, 0.14)",
        },
        emphasis: { focus: "series" },
        data: visible.map((row) => row.active_satellites),
      },
    ];
  }

  function buildChartOption(yearly, events, stageId, mode = "stacked") {
    const stage = STAGES[stageId] || STAGES.early;
    const visible = yearly
      .map((row) => ({ ...row, year: Number(row.year) }))
      .filter((row) => Number.isFinite(row.year) && row.year <= stage.end)
      .sort((left, right) => left.year - right.year);

    const visibleYears = new Set(visible.map((row) => String(row.year)));
    const stageEvents = events.filter(
      (event) =>
        event.year >= stage.start &&
        event.year <= stage.end &&
        visibleYears.has(String(event.year))
    );

    const markAreaData =
      visibleYears.has(String(stage.start)) && visibleYears.has(String(stage.end))
        ? [[{ xAxis: String(stage.start) }, { xAxis: String(stage.end) }]]
        : [];

    const markLineData = stageEvents.map((event, idx) => ({
      xAxis: String(event.year),
      label: {
        rotate: 0,
        position: "end",
        align: stageEvents.length > 1 ? (idx === 0 ? "right" : "left") : "center",
        distance: 6,
        formatter: () => String(event.year),
      },
    }));

    const series = buildSeriesForMode(visible, mode, markAreaData, markLineData);

    const compact = isCompactViewport();
    return {
      animation: true,
      animationDuration: 650,
      animationEasing: "cubicOut",
      color: mode === "orbit" ? ["#36cfc9", "#69b1ff", "#ffd666"] : ["#ff7875", "#36cfc9"],
      grid: {
        top: compact ? 38 : 40,
        right: compact ? 42 : 44,
        bottom: compact ? 28 : 44,
        left: compact ? 44 : 60,
        containLabel: false,
      },
      graphic: buildEventCallout(stageEvents),
      tooltip: {
        trigger: "axis",
        backgroundColor: "rgba(11, 14, 20, 0.94)",
        borderColor: "rgba(230, 236, 248, 0.16)",
        textStyle: { color: "#e6ecf8" },
        formatter(parameters) {
          if (!parameters || !parameters.length) {
            return "";
          }
          const total = parameters.reduce(
            (sum, item) => sum + (Number(item.value) || 0),
            0
          );
          const rows = parameters
            .map(
              (parameter) =>
                `${parameter.marker}${parameter.seriesName}: ${formatNumber(parameter.value)}`
            )
            .join("<br>");
          return `<strong>${parameters[0].axisValue}</strong><br>${rows}<br><span style="color:#9aa8bf">Total: ${formatNumber(total)}</span>`;
        },
      },
      xAxis: {
        type: "category",
        boundaryGap: false,
        data: visible.map((row) => String(row.year)),
        axisLine: { lineStyle: { color: "rgba(230, 236, 248, 0.2)" } },
        axisTick: { show: false },
        axisLabel: {
          color: "#9aa8bf",
          interval: (index) =>
            index === 0 ||
            index === visible.length - 1 ||
            index % Math.max(1, Math.ceil(visible.length / 6)) === 0,
        },
        splitLine: { show: false },
      },
      yAxis: {
        type: "value",
        min: 0,
        name: "Tracked objects",
        nameTextStyle: {
          color: "#9aa8bf",
          fontSize: compact ? 10 : 12,
          padding: compact ? [0, 0, 4, 18] : [0, 0, 8, 0],
        },
        axisLabel: {
          color: "#9aa8bf",
          fontSize: compact ? 10 : 12,
          formatter: formatCompactNumber,
        },
        axisLine: { show: false },
        splitLine: { lineStyle: { color: "rgba(230, 236, 248, 0.08)" } },
      },
      series,
    };
  }

  function fetchJSON(path) {
    return window.fetch(new URL(path, document.baseURI).href).then((response) => {
      if (!response.ok) {
        throw new Error(`Unable to load ${path}: HTTP ${response.status}`);
      }
      return response.json();
    });
  }

  function loadDependencies() {
    if (window.SpaceDebrisDeps) {
      return Promise.all([
        window.SpaceDebrisDeps.loadECharts(),
        window.SpaceDebrisDeps.loadScrollama(),
        window.SpaceDebrisDeps.loadStylesheet(ASSETS.styles),
      ]);
    }

    function loadFallbackScript(src, globalName) {
      if (window[globalName]) {
        return Promise.resolve();
      }
      return new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = src;
        script.async = true;
        script.crossOrigin = "anonymous";
        script.addEventListener("load", resolve, { once: true });
        script.addEventListener(
          "error",
          () => reject(new Error(`Unable to load ${src}`)),
          { once: true }
        );
        document.head.append(script);
      });
    }

    return Promise.all([
      loadFallbackScript(ASSETS.echarts, "echarts"),
      loadFallbackScript(ASSETS.scrollama, "scrollama"),
    ]);
  }

  function rowAtOrBefore(yearly, year) {
    return yearly
      .filter((row) => Number(row.year) <= year)
      .sort((left, right) => Number(right.year) - Number(left.year))[0];
  }

  function getStageStat(yearly, stageId) {
    const stage = STAGES[stageId];
    if (!stage) {
      return "";
    }
    const baselineYear = stageId === "collision" ? stage.start - 1 : stage.start;
    const startRow = rowAtOrBefore(yearly, baselineYear);
    const endRow = rowAtOrBefore(yearly, stage.end);
    if (!startRow || !endRow) {
      return "";
    }
    const startTotal =
      Number(startRow.active_satellites) + Number(startRow.debris_count);
    const endTotal =
      Number(endRow.active_satellites) + Number(endRow.debris_count);
    return `${startRow.year}–${endRow.year}: ${formatNumber(startTotal)} → ${formatNumber(endTotal)} tracked objects`;
  }

  function populateAllStepStats() {
    state.root.querySelectorAll(".narrative-step").forEach((element) => {
      const stageId = element.dataset.stage;
      const stepStat = element.querySelector(".narrative-step-stat");
      if (stepStat && stageId) {
        stepStat.textContent = getStageStat(state.yearly, stageId);
      }
    });
  }

  function updateLegendForMode(mode) {
    const legend = state.root && state.root.querySelector("#narrative-legend");
    if (!legend) {
      return;
    }
    if (mode === "orbit") {
      legend.innerHTML = [
        '<span class="narrative-legend-item"><span class="narrative-legend-swatch narrative-legend-swatch-leo"></span>LEO (&lt;2,000 km)</span>',
        '<span class="narrative-legend-item"><span class="narrative-legend-swatch narrative-legend-swatch-meo"></span>MEO (2k–35k km)</span>',
        '<span class="narrative-legend-item"><span class="narrative-legend-swatch narrative-legend-swatch-geo"></span>GEO (≥35k km)</span>',
      ].join("");
    } else {
      legend.innerHTML = [
        '<span class="narrative-legend-item"><span class="narrative-legend-swatch narrative-legend-swatch-debris"></span>Debris &amp; defunct objects</span>',
        '<span class="narrative-legend-item"><span class="narrative-legend-swatch narrative-legend-swatch-active"></span>Active satellites</span>',
      ].join("");
    }
  }

  function setMode(mode) {
    if (!["stacked", "separate", "orbit"].includes(mode)) {
      return;
    }
    state.mode = mode;
    if (state.root) {
      state.root.querySelectorAll(".narrative-mode-btn").forEach((btn) => {
        const active = btn.dataset.mode === mode;
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-pressed", String(active));
      });
    }
    updateLegendForMode(mode);
    setStage(state.stageId);
  }

  function setStage(stageId) {
    const stage = STAGES[stageId];
    if (!stage || !state.chart) {
      return;
    }
    state.stageId = stageId;

    const option = buildChartOption(state.yearly, state.events, stageId, state.mode);
    option.animation = !(
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
    state.chart.setOption(option, true);

    const stageIndex = Object.keys(STAGES).indexOf(stageId);
    const stageCount = state.root.querySelector("#narrative-stage-count");
    const stageTitle = state.root.querySelector("#narrative-stage-title");
    const stageSummary = state.root.querySelector("#narrative-stage-summary");
    const statusText = state.root.querySelector("#narrative-status-text");
    const chartElement = state.root.querySelector("#narrative-chart");

    stageCount.textContent = `${String(stageIndex + 1).padStart(2, "0")} / 03`;
    stageTitle.textContent = stage.title;
    stageSummary.textContent = stage.summary;
    statusText.textContent = getStageStat(state.yearly, stageId);
    chartElement.setAttribute(
      "aria-label",
      `Stacked area chart of debris and active satellites from 1957 to ${stage.end}`
    );

    state.root.querySelectorAll(".narrative-step").forEach((element) => {
      const isActive = element.dataset.stage === stageId;
      element.classList.toggle("narrative-is-active", isActive);
      if (isActive) {
        element.setAttribute("aria-current", "step");
      } else {
        element.removeAttribute("aria-current");
      }
    });

    const stageKeys = Object.keys(STAGES);
    state.root.querySelectorAll(".narrative-step-pill").forEach((pill) => {
      const active = pill.dataset.jumpStage === stageId;
      pill.classList.toggle("is-active", active);
      if (active) {
        pill.setAttribute("aria-current", "step");
      } else {
        pill.removeAttribute("aria-current");
      }
    });

    const prevBtn = state.root.querySelector("#narrative-prev-btn");
    const nextBtn = state.root.querySelector("#narrative-next-btn");
    if (prevBtn) {
      prevBtn.disabled = stageIndex <= 0;
    }
    if (nextBtn) {
      nextBtn.disabled = stageIndex >= stageKeys.length - 1;
    }
  }

  function jumpToStage(stageId, scrollIntoView = true) {
    if (!STAGES[stageId]) {
      return;
    }
    setStage(stageId);
    if (scrollIntoView && state.root) {
      if (stageId === "early") {
        const scrolly = state.root.querySelector("#narrative-scrolly");
        if (scrolly && typeof scrolly.scrollIntoView === "function") {
          scrolly.scrollIntoView({ behavior: "smooth", block: "start" });
          return;
        }
      }
      const stepEl = state.root.querySelector(
        `.narrative-step[data-stage="${stageId}"]`
      );
      if (stepEl && typeof stepEl.scrollIntoView === "function") {
        stepEl.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }
  }

  function bindNavigationControls() {
    const startBtn = state.root.querySelector("#narrative-start-btn");
    if (startBtn) {
      startBtn.addEventListener("click", () => {
        const scrolly = state.root.querySelector("#narrative-scrolly");
        if (scrolly) {
          scrolly.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      });
    }

    state.root.querySelectorAll(".narrative-step").forEach((step) => {
      const card = step.querySelector(".narrative-step-card");
      if (!card) {
        return;
      }
      const activate = () => jumpToStage(step.dataset.stage, true);
      card.addEventListener("click", activate);
      card.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          activate();
        }
      });
    });

    state.root.querySelectorAll(".narrative-step-pill").forEach((pill) => {
      pill.addEventListener("click", () =>
        jumpToStage(pill.dataset.jumpStage, true)
      );
    });

    const prevBtn = state.root.querySelector("#narrative-prev-btn");
    const nextBtn = state.root.querySelector("#narrative-next-btn");
    const stageKeys = Object.keys(STAGES);

    if (prevBtn) {
      prevBtn.addEventListener("click", () => {
        const idx = stageKeys.indexOf(state.stageId);
        if (idx > 0) {
          jumpToStage(stageKeys[idx - 1], true);
        }
      });
    }
    if (nextBtn) {
      nextBtn.addEventListener("click", () => {
        const idx = stageKeys.indexOf(state.stageId);
        if (idx >= 0 && idx < stageKeys.length - 1) {
          jumpToStage(stageKeys[idx + 1], true);
        }
      });
    }
  }

  function setupScrollama() {
    const triggerOffset =
      typeof window.innerWidth === "number" && window.innerWidth <= 900
        ? 0.72
        : 0.48;
    state.scroller = window
      .scrollama()
      .setup({
        step: ".narrative-step",
        offset: triggerOffset,
        progress: false,
      })
      .onStepEnter(({ element }) => setStage(element.dataset.stage));
  }

  function onResize() {
    window.cancelAnimationFrame(state.resizeFrame);
    state.resizeFrame = window.requestAnimationFrame(() => {
      if (state.chart) {
        setStage(state.stageId);
        state.chart.resize();
      }
      if (state.scroller) {
        state.scroller.resize();
      }
    });
  }

  function showError(error) {
    const root = document.querySelector("#narrative");
    if (!root) {
      return;
    }
    const message = document.createElement("div");
    message.className = "narrative-error";
    message.setAttribute("role", "alert");
    message.textContent =
      "The narrative visualization could not be loaded. " + error.message;
    root.replaceChildren(message);
  }

  async function mount(rootSelector = "#narrative") {
    if (state.mounted) {
      return;
    }

    const root = document.querySelector(rootSelector);
    if (!root) {
      throw new Error(`Narrative root ${rootSelector} was not found.`);
    }
    state.root = root;

    if (!root.querySelector(".narrative-chart")) {
      const response = await window.fetch(
        new URL(ASSETS.markup, document.baseURI).href
      );
      if (!response.ok) {
        throw new Error(`Unable to load narrative markup: HTTP ${response.status}`);
      }
      root.innerHTML = await response.text();
    }

    const [, yearly, events] = await Promise.all([
      loadDependencies(),
      fetchJSON(ASSETS.yearlyData),
      fetchJSON(ASSETS.events),
    ]);

    state.yearly = yearly;
    state.events = events;
    populateAllStepStats();
    root.querySelectorAll(".narrative-mode-btn").forEach((btn) => {
      btn.addEventListener("click", () => setMode(btn.dataset.mode));
    });
    bindNavigationControls();
    state.chart = window.echarts.init(root.querySelector("#narrative-chart"));
    setupScrollama();
    setMode("stacked");
    window.addEventListener("resize", onResize, { passive: true });
    window.addEventListener("space-debris:modechange", onModeChange);
    state.mounted = true;
  }

  function onModeChange(event) {
    if (event.detail && event.detail.mode === "briefing") {
      onResize();
    }
  }

  function destroy() {
    window.removeEventListener("resize", onResize);
    window.removeEventListener("space-debris:modechange", onModeChange);
    window.cancelAnimationFrame(state.resizeFrame);
    if (state.chart) {
      state.chart.dispose();
    }
    state.chart = null;
    state.scroller = null;
    state.mounted = false;
  }

  function boot() {
    if (!document.querySelector("#narrative")) {
      return;
    }
    mount().catch(showError);
  }

  window.NarrativeModule = Object.freeze({
    ASSETS,
    STAGES,
    getStageStat,
    buildChartOption,
    mount,
    setStage,
    setMode,
    destroy,
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
})(window, document);
