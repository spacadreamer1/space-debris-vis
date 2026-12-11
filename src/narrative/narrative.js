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

  function buildChartOption(yearly, events, stageId) {
    const stage = STAGES[stageId] || STAGES.early;
    const visible = yearly
      .map((row) => ({ ...row, year: Number(row.year) }))
      .filter((row) => Number.isFinite(row.year) && row.year <= stage.end)
      .sort((left, right) => left.year - right.year);
    const stageEvents = events.filter(
      (event) => event.year >= stage.start && event.year <= stage.end
    );

    return {
      animation: true,
      animationDuration: 850,
      animationEasing: "cubicOut",
      color: ["#ff7875", "#36cfc9"],
      grid: {
        top: 38,
        right: 22,
        bottom: 46,
        left: 58,
        containLabel: false,
      },
      graphic:
        stageId === "collision"
          ? [
              {
                type: "group",
                left: 12,
                top: 56,
                z: 20,
                children: [
                  {
                    type: "rect",
                    shape: { width: 156, height: 52, r: 8 },
                    style: {
                      fill: "rgba(11, 14, 20, 0.82)",
                      stroke: "rgba(255, 120, 117, 0.35)",
                      lineWidth: 1,
                    },
                  },
                  {
                    type: "text",
                    left: 10,
                    top: 8,
                    style: {
                      text: "2007 ASAT  +3.5K\n2009 collision  +2K",
                      fill: "#ffb3b1",
                      font: "700 11px Inter, sans-serif",
                      lineHeight: 17,
                    },
                  },
                ],
              },
            ]
          : [],
      tooltip: {
        trigger: "axis",
        backgroundColor: "rgba(11, 14, 20, 0.94)",
        borderColor: "rgba(230, 236, 248, 0.16)",
        textStyle: { color: "#e6ecf8" },
        formatter(parameters) {
          const rows = parameters
            .map(
              (parameter) =>
                `${parameter.marker}${parameter.seriesName}: ${formatNumber(parameter.value)}`
            )
            .join("<br>");
          return `<strong>${parameters[0].axisValue}</strong><br>${rows}`;
        },
      },
      xAxis: {
        type: "category",
        boundaryGap: false,
        data: visible.map((row) => row.year),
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
        nameTextStyle: { color: "#9aa8bf", padding: [0, 0, 8, 0] },
        axisLabel: {
          color: "#9aa8bf",
          formatter: formatCompactNumber,
        },
        axisLine: { show: false },
        splitLine: { lineStyle: { color: "rgba(230, 236, 248, 0.08)" } },
      },
      series: [
        {
          name: "Debris",
          type: "line",
          stack: "objects",
          smooth: 0.25,
          symbol: "none",
          lineStyle: { width: 2.5, color: "#ff7875" },
          itemStyle: { color: "#ff7875" },
          areaStyle: { color: "rgba(255, 120, 117, 0.52)" },
          emphasis: { focus: "series" },
          data: visible.map((row) => row.debris_count),
          markArea: {
            silent: true,
            itemStyle: { color: "rgba(255, 120, 117, 0.08)" },
            data: [
              [
                { xAxis: stage.start },
                { xAxis: stage.end },
              ],
            ],
          },
          markLine: {
            silent: true,
            symbol: ["none", "none"],
            lineStyle: { color: "#ffb3b1", type: "dashed", width: 1 },
            label: {
              color: "#ffb3b1",
              fontSize: 10,
              fontWeight: 700,
              formatter: (parameter) => {
                const event = stageEvents[parameter.dataIndex];
                if (!event) {
                  return "";
                }
                const addition =
                  event.debris_generated > 0
                    ? ` +${formatCompactNumber(event.debris_generated)}`
                    : "";
                return `${event.year}${addition}`;
              },
            },
            data: stageEvents.map((event) => ({ xAxis: event.year })),
          },
        },
        {
          name: "Active satellites",
          type: "line",
          stack: "objects",
          smooth: 0.25,
          symbol: "none",
          lineStyle: { width: 2.5, color: "#36cfc9" },
          itemStyle: { color: "#36cfc9" },
          areaStyle: { color: "rgba(54, 207, 201, 0.52)" },
          emphasis: { focus: "series" },
          data: visible.map((row) => row.active_satellites),
        },
      ],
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

  function loadStylesheet(path) {
    if (document.querySelector(`link[data-narrative-styles="${path}"]`)) {
      return Promise.resolve();
    }

    return new Promise((resolve, reject) => {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = new URL(path, document.baseURI).href;
      link.dataset.narrativeStyles = path;
      link.addEventListener("load", resolve, { once: true });
      link.addEventListener(
        "error",
        () => reject(new Error(`Unable to load ${path}`)),
        { once: true }
      );
      document.head.append(link);
    });
  }

  function loadScript(path, globalName) {
    if (window[globalName]) {
      return Promise.resolve();
    }

    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = path;
      script.async = true;
      script.crossOrigin = "anonymous";
      script.addEventListener("load", resolve, { once: true });
      script.addEventListener(
        "error",
        () => reject(new Error(`Unable to load ${path}`)),
        { once: true }
      );
      document.head.append(script);
    });
  }

  function rowAtOrBefore(yearly, year) {
    return yearly
      .filter((row) => row.year <= year)
      .sort((left, right) => right.year - left.year)[0];
  }

  function getStageStat(yearly, stageId) {
    const stage = STAGES[stageId];
    if (!stage) {
      return "";
    }
    const startRow = rowAtOrBefore(yearly, stage.start);
    const endRow = rowAtOrBefore(yearly, stage.end);
    if (!startRow || !endRow) {
      return "";
    }
    const startTotal =
      Number(startRow.active_satellites) + Number(startRow.debris_count);
    const endTotal = Number(endRow.active_satellites) + Number(endRow.debris_count);
    return `${formatNumber(startTotal)} → ${formatNumber(endTotal)} tracked objects`;
  }

  function setStage(stageId) {
    const stage = STAGES[stageId];
    if (!stage || !state.chart) {
      return;
    }

    const option = buildChartOption(state.yearly, state.events, stageId);
    option.animation = !(
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
    state.chart.setOption(option, true);

    const stageIndex = Object.keys(STAGES).indexOf(stageId);
    const endRow = rowAtOrBefore(state.yearly, stage.end);
    const startRow = rowAtOrBefore(state.yearly, stage.start);
    const stageCount = state.root.querySelector("#narrative-stage-count");
    const stageTitle = state.root.querySelector("#narrative-stage-title");
    const stageSummary = state.root.querySelector("#narrative-stage-summary");
    const statusText = state.root.querySelector("#narrative-status-text");
    const chartElement = state.root.querySelector("#narrative-chart");
    const totalAtEnd =
      Number(endRow.active_satellites) + Number(endRow.debris_count);
    const totalAtStart =
      Number(startRow.active_satellites) + Number(startRow.debris_count);

    stageCount.textContent = `${String(stageIndex + 1).padStart(2, "0")} / 03`;
    stageTitle.textContent = stage.title;
    stageSummary.textContent = stage.summary;
    const activeStep = state.root.querySelector(
      `.narrative-step[data-stage="${stageId}"]`
    );
    const stepStat = activeStep.querySelector(".narrative-step-stat");
    stepStat.textContent = getStageStat(state.yearly, stageId);
    statusText.textContent =
      stage.start === stage.end
        ? `${stage.end}: ${formatNumber(totalAtEnd)} tracked objects`
        : `${stage.start}–${stage.end}: ${formatNumber(totalAtStart)} → ${formatNumber(totalAtEnd)} tracked objects`;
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
  }

  function setupScrollama() {
    state.scroller = window
      .scrollama()
      .setup({
        step: ".narrative-step",
        offset: 0.58,
        progress: false,
      })
      .onStepEnter(({ element }) => setStage(element.dataset.stage));
  }

  function onResize() {
    window.cancelAnimationFrame(state.resizeFrame);
    state.resizeFrame = window.requestAnimationFrame(() => {
      if (state.chart) {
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
      loadScript(ASSETS.echarts, "echarts"),
      fetchJSON(ASSETS.yearlyData),
      fetchJSON(ASSETS.events),
      loadScript(ASSETS.scrollama, "scrollama"),
      loadStylesheet(ASSETS.styles),
    ]);

    state.yearly = yearly;
    state.events = events;
    state.chart = window.echarts.init(root.querySelector("#narrative-chart"));
    setupScrollama();
    setStage("early");
    window.addEventListener("resize", onResize, { passive: true });
    state.mounted = true;
  }

  function destroy() {
    window.removeEventListener("resize", onResize);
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
    destroy,
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
})(window, document);
