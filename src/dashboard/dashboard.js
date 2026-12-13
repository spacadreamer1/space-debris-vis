(function (window, document) {
  "use strict";

  const ASSETS = Object.freeze({
    markup: "src/dashboard/dashboard.html",
    styles: "src/dashboard/dashboard.css",
    data: "data/debris_sample.json",
    echarts: "https://cdn.jsdelivr.net/npm/echarts@5.5.1/dist/echarts.min.js",
  });

  const PRESETS = Object.freeze({
    leo: [100, 2000],
    meo: [2000, 35000],
    geo: [35000, 42000],
    all: [100, 42000],
  });

  const ALTITUDE_MIN_LIMIT = 100;
  const ALTITUDE_MAX_LIMIT = 42000;

  const state = {
    root: null,
    mounted: false,
    objects: [],
    filtered: [],
    brushed: [],
    selectedIds: new Set(),
    charts: { scatter: null, hist: null, country: null },
    orbit3d: null,
    orbitPlaying: true,
    orbitFast: false,
    panelExpanded: false,
    hasWebGL: true,
    range: [100, 2000],
    category: "all",
    scatterMode: "points",
    ownerFilter: null,
    brushRect: null, // { inc: [min, max], alt: [min, max] }
    brushActive: false,
    lockedObject: null,
    previousFocus: null,
    sliderTimer: null,
    resizeFrame: null,
  };

  function formatNumber(value) {
    return new Intl.NumberFormat("en-US").format(value);
  }

  function formatAltitudeTick(value) {
    if (value >= 10000) {
      return `${(value / 1000).toFixed(0)}k`;
    }
    if (value >= 1000) {
      const k = value / 1000;
      return Number.isInteger(k) ? `${k}k` : `${k.toFixed(1)}k`;
    }
    return `${Math.round(value)}`;
  }

  function escapeHtml(value) {
    return String(value ?? "—").replace(
      /[&<>"']/g,
      (ch) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        }[ch])
    );
  }

  function isActiveObject(obj) {
    return obj.category === "Active Satellite";
  }

  function buildAltitudeBins(objects, minAlt, maxAlt, binCount = 24) {
    const span = Math.max(1, maxAlt - minAlt);
    const step = span / binCount;
    const bins = Array.from({ length: binCount }, (_, idx) => {
      const lo = minAlt + idx * step;
      const hi = lo + step;
      return {
        lo,
        hi,
        shortLabel: formatAltitudeTick(lo),
        label: `${formatNumber(Math.round(lo))}–${formatNumber(Math.round(hi))} km`,
        debris: 0,
        active: 0,
      };
    });

    for (const obj of objects) {
      const rawIdx = Math.floor((obj.altitude_km - minAlt) / step);
      const idx = Math.max(0, Math.min(binCount - 1, rawIdx));
      if (isActiveObject(obj)) {
        bins[idx].active += 1;
      } else {
        bins[idx].debris += 1;
      }
    }
    return bins;
  }

  function enrichObjects(rawList) {
    return rawList.map((item, idx) => ({
      ...item,
      _idx: idx,
    }));
  }

  async function fetchJSON(path) {
    const response = await window.fetch(new URL(path, document.baseURI).href);
    if (!response.ok) {
      throw new Error(`Unable to load ${path}: HTTP ${response.status}`);
    }
    return response.json();
  }

  async function fetchText(path) {
    const response = await window.fetch(new URL(path, document.baseURI).href);
    if (!response.ok) {
      throw new Error(`Unable to load ${path}: HTTP ${response.status}`);
    }
    return response.text();
  }

  function loadDependencies() {
    if (window.SpaceDebrisDeps) {
      return Promise.all([
        window.SpaceDebrisDeps.loadECharts(),
        window.SpaceDebrisDeps.loadThree(),
        window.SpaceDebrisDeps.loadStylesheet(ASSETS.styles),
      ]);
    }
    const load = (src) =>
      new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = src;
        s.async = true;
        s.crossOrigin = "anonymous";
        s.addEventListener("load", resolve, { once: true });
        s.addEventListener(
          "error",
          () => reject(new Error(`Unable to load ${src}`)),
          { once: true }
        );
        document.head.appendChild(s);
      });
    return window.echarts ? Promise.resolve() : load(ASSETS.echarts);
  }

  function applyFilters() {
    const [minAlt, maxAlt] = state.range;
    state.filtered = state.objects.filter((obj) => {
      if (obj.altitude_km < minAlt || obj.altitude_km > maxAlt) {
        return false;
      }
      if (state.category === "active" && !isActiveObject(obj)) {
        return false;
      }
      if (state.category === "debris" && isActiveObject(obj)) {
        return false;
      }
      if (state.ownerFilter && obj.owner !== state.ownerFilter) {
        return false;
      }
      return true;
    });

    if (state.brushRect) {
      const [incMin, incMax] = state.brushRect.inc;
      const [altMin, altMax] = state.brushRect.alt;
      state.brushed = state.filtered.filter(
        (obj) =>
          obj.inclination_deg >= incMin &&
          obj.inclination_deg <= incMax &&
          obj.altitude_km >= altMin &&
          obj.altitude_km <= altMax
      );
    } else {
      state.brushed = state.filtered;
    }

    state.selectedIds = new Set(state.brushed.map((obj) => obj._idx));
  }

  function updateSummaryUI() {
    const countEl = state.root.querySelector("#dashboard-visible-count");
    const labelEl = state.root.querySelector("#dashboard-summary-label");
    const noteEl = state.root.querySelector("#dashboard-summary-note");
    const minOut = state.root.querySelector("#dashboard-altitude-min-value");
    const maxOut = state.root.querySelector("#dashboard-altitude-max-value");
    const minInput = state.root.querySelector("#dashboard-altitude-min");
    const maxInput = state.root.querySelector("#dashboard-altitude-max");
    const pill = state.root.querySelector("#dashboard-brush-pill");

    countEl.textContent = formatNumber(state.brushed.length);
    const activeCount = state.brushed.filter(isActiveObject).length;
    const debrisCount = state.brushed.length - activeCount;
    labelEl.textContent = `${formatNumber(debrisCount)} debris · ${formatNumber(activeCount)} active`;
    if (noteEl) {
      noteEl.textContent =
        state.brushed.length === state.objects.length
          ? "~10% of 35k in-orbit"
          : `of ${formatNumber(state.objects.length)} sample (~10%)`;
    }

    minOut.textContent = `${formatNumber(Math.round(state.range[0]))} km`;
    maxOut.textContent = `${formatNumber(Math.round(state.range[1]))} km`;
    minInput.value = String(Math.round(state.range[0]));
    maxInput.value = String(Math.round(state.range[1]));

    const clearBtn = state.root.querySelector("#dashboard-brush-clear");
    if (clearBtn) {
      clearBtn.hidden = !state.brushRect;
    }

    const tags = [];
    if (state.brushRect) {
      tags.push(
        `Brush: ${state.brushRect.inc[0].toFixed(0)}°–${state.brushRect.inc[1].toFixed(0)}°, ${formatNumber(Math.round(state.brushRect.alt[0]))}–${formatNumber(Math.round(state.brushRect.alt[1]))} km`
      );
    }
    if (state.ownerFilter) {
      tags.push(`Owner: ${state.ownerFilter}`);
    }
    if (tags.length) {
      pill.textContent = tags.join(" · ");
      pill.hidden = false;
    } else {
      pill.hidden = true;
    }

    state.root.querySelectorAll(".dashboard-preset").forEach((btn) => {
      const bounds = PRESETS[btn.dataset.preset];
      const matches =
        bounds &&
        Math.round(state.range[0]) === bounds[0] &&
        Math.round(state.range[1]) === bounds[1];
      btn.classList.toggle("is-active", Boolean(matches));
    });
  }

  function buildDensityGrid(objects, minAlt, maxAlt, xBins = 30, yBins = 20) {
    const incMax = 150;
    const xStep = incMax / xBins;
    const altSpan = Math.max(1, maxAlt - minAlt);
    const yStep = altSpan / yBins;

    const xLabels = Array.from({ length: xBins }, (_, i) => `${Math.round(i * xStep)}°`);
    const yLabels = Array.from({ length: yBins }, (_, i) =>
      formatAltitudeTick(minAlt + i * yStep)
    );

    const grid = new Map();
    let maxCount = 1;

    for (const obj of objects) {
      const ix = Math.max(0, Math.min(xBins - 1, Math.floor(obj.inclination_deg / xStep)));
      const iy = Math.max(0, Math.min(yBins - 1, Math.floor((obj.altitude_km - minAlt) / yStep)));
      const key = `${ix}:${iy}`;
      let cell = grid.get(key);
      if (!cell) {
        cell = {
          ix,
          iy,
          debris: 0,
          active: 0,
          incLabel: `${Math.round(ix * xStep)}°–${Math.round((ix + 1) * xStep)}°`,
          altLabel: `${formatNumber(Math.round(minAlt + iy * yStep))}–${formatNumber(Math.round(minAlt + (iy + 1) * yStep))} km`,
        };
        grid.set(key, cell);
      }
      if (isActiveObject(obj)) {
        cell.active += 1;
      } else {
        cell.debris += 1;
      }
      const total = cell.debris + cell.active;
      if (total > maxCount) {
        maxCount = total;
      }
    }

    const cells = Array.from(grid.values()).map((cell) => ({
      value: [cell.ix, cell.iy, cell.debris + cell.active],
      cell,
    }));

    return { xLabels, yLabels, cells, maxCount };
  }

  function renderDensityHeatmap(chart, compact) {
    const { xLabels, yLabels, cells, maxCount } = buildDensityGrid(
      state.filtered,
      state.range[0],
      state.range[1],
      30,
      20
    );

    chart.setOption(
      {
        animationDuration: 260,
        grid: {
          top: compact ? 42 : 48,
          left: compact ? 52 : 68,
          right: compact ? 12 : 18,
          bottom: compact ? 42 : 48,
        },
        tooltip: {
          trigger: "item",
          backgroundColor: "rgba(11, 14, 20, 0.94)",
          borderColor: "rgba(230, 236, 248, 0.16)",
          textStyle: { color: "#e6ecf8" },
          formatter(params) {
            const c = params.data && params.data.cell;
            if (!c) {
              return "";
            }
            return [
              `<strong>${escapeHtml(c.altLabel)} · ${escapeHtml(c.incLabel)}</strong>`,
              `Debris &amp; defunct: ${formatNumber(c.debris)}`,
              `Active satellites: ${formatNumber(c.active)}`,
              `<span style="color:#9aa8bf">Cell total: ${formatNumber(c.debris + c.active)} objects</span>`,
            ].join("<br>");
          },
        },
        visualMap: {
          type: "continuous",
          min: 1,
          max: Math.max(12, Math.round(maxCount * 0.6)),
          orient: "horizontal",
          left: 0,
          top: 2,
          itemWidth: 10,
          itemHeight: compact ? 90 : 140,
          text: ["Dense", "Sparse"],
          textStyle: { color: "#9aa8bf", fontSize: 11 },
          inRange: {
            color: [
              "#102442",
              "#1d4ed8",
              "#0ea5e9",
              "#36cfc9",
              "#fbbf24",
              "#ff7875",
            ],
          },
        },
        xAxis: {
          type: "category",
          name: "Inclination (°)",
          nameLocation: "middle",
          nameGap: 30,
          data: xLabels,
          axisLabel: {
            color: "#9aa8bf",
            fontSize: compact ? 10 : 12,
            interval: 5,
          },
          nameTextStyle: { color: "#9aa8bf" },
          axisLine: { lineStyle: { color: "rgba(230, 236, 248, 0.2)" } },
          splitArea: { show: false },
        },
        yAxis: {
          type: "category",
          name: "Altitude (km)",
          nameLocation: "middle",
          nameGap: compact ? 36 : 48,
          data: yLabels,
          axisLabel: {
            color: "#9aa8bf",
            fontSize: compact ? 10 : 12,
            interval: 3,
          },
          nameTextStyle: { color: "#9aa8bf", fontSize: compact ? 11 : 12 },
          axisLine: { show: false },
          splitArea: { show: false },
        },
        series: [
          {
            name: "Orbital density",
            type: "heatmap",
            data: cells,
            itemStyle: {
              borderColor: "rgba(7, 10, 16, 0.45)",
              borderWidth: 1,
              borderRadius: 2,
            },
            emphasis: {
              itemStyle: {
                borderColor: "#ffffff",
                borderWidth: 1.5,
              },
            },
          },
        ],
      },
      true
    );

    chart
      .getDom()
      .setAttribute(
        "aria-label",
        `2D orbital density heatmap of altitude and inclination across ${formatNumber(state.filtered.length)} objects`
      );
  }

  function renderScatter() {
    const chart = state.charts.scatter;
    if (!chart) {
      return;
    }

    const compact = chart.getWidth() < 460 || window.innerWidth <= 600;
    if (state.scatterMode === "density") {
      renderDensityHeatmap(chart, compact);
      return;
    }

    const debrisPoints = [];
    const activePoints = [];
    for (const obj of state.filtered) {
      const point = {
        value: [obj.inclination_deg, obj.altitude_km],
        obj,
      };
      if (isActiveObject(obj)) {
        activePoints.push(point);
      } else {
        debrisPoints.push(point);
      }
    }

    chart.setOption(
      {
        animationDuration: 300,
        legend: {
          top: 4,
          left: 0,
          data: ["Debris & defunct", "Active satellites"],
          textStyle: { color: "#c3cde0", fontSize: compact ? 11 : 12 },
          itemWidth: 10,
          itemHeight: 10,
        },
        grid: {
          top: compact ? 42 : 48,
          left: compact ? 52 : 68,
          right: compact ? 12 : 18,
          bottom: compact ? 42 : 48,
        },
        tooltip: {
          trigger: "item",
          backgroundColor: "rgba(11, 14, 20, 0.94)",
          borderColor: "rgba(230, 236, 248, 0.16)",
          textStyle: { color: "#e6ecf8" },
          formatter(params) {
            const obj = params.data && params.data.obj;
            if (!obj) {
              return "";
            }
            return [
              `<strong>${escapeHtml(obj.name)}</strong>`,
              `${escapeHtml(obj.category)} · ${escapeHtml(obj.owner)}`,
              `Altitude: ${formatNumber(Math.round(obj.altitude_km))} km`,
              `Inclination: ${obj.inclination_deg.toFixed(1)}°`,
              `<span style="color:#9aa8bf">Click to lock target</span>`,
            ].join("<br>");
          },
        },
        toolbox: {
          show: false,
          feature: {
            brush: {
              type: ["rect", "clear"],
            },
          },
        },
        brush: {
          xAxisIndex: 0,
          yAxisIndex: 0,
          inBrush: { opacity: 0.92 },
          outOfBrush: { colorAlpha: 0.12 },
          brushStyle: {
            borderWidth: 1,
            color: "rgba(54, 207, 201, 0.12)",
            borderColor: "rgba(54, 207, 201, 0.7)",
          },
        },
        xAxis: {
          type: "value",
          name: "Inclination (°)",
          nameLocation: "middle",
          nameGap: 30,
          min: 0,
          max: 150,
          axisLabel: { color: "#9aa8bf" },
          nameTextStyle: { color: "#9aa8bf" },
          axisLine: { lineStyle: { color: "rgba(230, 236, 248, 0.2)" } },
          splitLine: { lineStyle: { color: "rgba(230, 236, 248, 0.08)" } },
        },
        yAxis: {
          type: "value",
          name: "Altitude (km)",
          nameLocation: "middle",
          nameGap: compact ? 36 : 48,
          min: state.range[0],
          max: state.range[1],
          nameTextStyle: { color: "#9aa8bf", fontSize: compact ? 11 : 12 },
          axisLabel: {
            color: "#9aa8bf",
            fontSize: compact ? 10 : 12,
            formatter: formatAltitudeTick,
          },
          axisLine: { show: false },
          splitLine: { lineStyle: { color: "rgba(230, 236, 248, 0.08)" } },
        },
        series: [
          {
            name: "Debris & defunct",
            type: "scatter",
            symbolSize: compact ? 3.8 : 4.2,
            data: debrisPoints,
            itemStyle: { color: "#ff7875", opacity: 0.65 },
            emphasis: {
              scale: 2.0,
              itemStyle: {
                opacity: 1,
                borderColor: "#e6ecf8",
                borderWidth: 1.2,
              },
            },
          },
          {
            name: "Active satellites",
            type: "scatter",
            symbolSize: compact ? 3.8 : 4.2,
            data: activePoints,
            itemStyle: { color: "#36cfc9", opacity: 0.65 },
            emphasis: {
              scale: 2.0,
              itemStyle: {
                opacity: 1,
                borderColor: "#e6ecf8",
                borderWidth: 1.2,
              },
            },
          },
          {
            name: "Locked target",
            type: "scatter",
            symbolSize: 13,
            z: 20,
            silent: true,
            data:
              state.lockedObject && state.selectedIds.has(state.lockedObject._idx)
                ? [
                    {
                      value: [
                        state.lockedObject.inclination_deg,
                        state.lockedObject.altitude_km,
                      ],
                      obj: state.lockedObject,
                    },
                  ]
                : [],
            itemStyle: {
              color: "#ffffff",
              borderColor:
                state.lockedObject && isActiveObject(state.lockedObject)
                  ? "#36cfc9"
                  : "#ff7875",
              borderWidth: 2.5,
              shadowBlur: 12,
              shadowColor: "rgba(255, 255, 255, 0.75)",
            },
          },
        ],
      },
      true
    );

    chart
      .getDom()
      .setAttribute(
        "aria-label",
        `Scatter plot of orbital altitude and inclination with ${formatNumber(state.filtered.length)} objects`
      );
  }

  function renderAltitudeHist() {
    const chart = state.charts.hist;
    if (!chart) {
      return;
    }

    const bins = buildAltitudeBins(
      state.brushed,
      state.range[0],
      state.range[1],
      24
    );

    const series = [];
    if (state.category !== "active") {
      series.push({
        name: "Debris & defunct",
        type: "bar",
        stack: "density",
        barCategoryGap: "10%",
        data: bins.map((bin) => bin.debris),
        itemStyle: {
          color: "rgba(255, 120, 117, 0.82)",
          borderRadius: state.category === "debris" ? [0, 3, 3, 0] : 0,
        },
      });
    }
    if (state.category !== "debris") {
      series.push({
        name: "Active satellites",
        type: "bar",
        stack: "density",
        barCategoryGap: "10%",
        data: bins.map((bin) => bin.active),
        itemStyle: {
          color: "rgba(54, 207, 201, 0.82)",
          borderRadius: [0, 3, 3, 0],
        },
      });
    }

    const stackedHist = window.innerWidth <= 980;
    const scatterCompact =
      (state.charts.scatter && state.charts.scatter.getWidth() < 460) ||
      window.innerWidth <= 600;
    chart.setOption(
      {
        animationDuration: 220,
        grid: {
          top: stackedHist ? 14 : scatterCompact ? 42 : 48,
          left: stackedHist ? 46 : 6,
          right: 12,
          bottom: stackedHist ? 38 : scatterCompact ? 42 : 48,
        },
        tooltip: {
          trigger: "axis",
          axisPointer: { type: "shadow" },
          backgroundColor: "rgba(11, 14, 20, 0.94)",
          borderColor: "rgba(230, 236, 248, 0.16)",
          textStyle: { color: "#e6ecf8" },
          formatter(params) {
            if (!params || !params.length) {
              return "";
            }
            const bin = bins[params[0].dataIndex];
            if (!bin) {
              return "";
            }
            const rows = params
              .map(
                (p) =>
                  `${p.marker}${p.seriesName}: ${formatNumber(p.value)}`
              )
              .join("<br>");
            return `<strong>${escapeHtml(bin.label)}</strong><br>${rows}<br><span style="color:#9aa8bf">Total: ${formatNumber(bin.debris + bin.active)}</span>`;
          },
        },
        xAxis: {
          type: "value",
          name: "Shell count",
          nameLocation: "middle",
          nameGap: stackedHist ? 24 : 30,
          min: 0,
          splitNumber: 3,
          axisLabel: { color: "#9aa8bf", fontSize: 10 },
          nameTextStyle: { color: "#9aa8bf", fontSize: 11 },
          axisLine: { lineStyle: { color: "rgba(230, 236, 248, 0.2)" } },
          splitLine: { lineStyle: { color: "rgba(230, 236, 248, 0.08)" } },
        },
        yAxis: {
          type: "category",
          data: bins.map((bin) => bin.shortLabel),
          axisLabel: stackedHist
            ? {
                show: true,
                color: "#9aa8bf",
                fontSize: 10,
                interval: (index) =>
                  index === 0 ||
                  index === bins.length - 1 ||
                  index % 4 === 0,
              }
            : { show: false },
          axisTick: { show: false },
          axisLine: { lineStyle: { color: "rgba(230, 236, 248, 0.16)" } },
          splitLine: { show: false },
        },
        series,
      },
      true
    );
  }

  function renderOrbit() {
    if (!state.orbit3d || !state.hasWebGL) {
      return;
    }
    state.orbit3d.setSelection(state.selectedIds);
  }

  function renderCountry() {
    const chart = state.charts.country;
    if (!chart) {
      return;
    }

    const totals = new Map();
    for (const obj of state.brushed) {
      const entry = totals.get(obj.owner) || { debris: 0, active: 0 };
      if (isActiveObject(obj)) {
        entry.active += 1;
      } else {
        entry.debris += 1;
      }
      totals.set(obj.owner, entry);
    }

    const top = Array.from(totals.entries())
      .sort(
        (a, b) => b[1].debris + b[1].active - (a[1].debris + a[1].active)
      )
      .slice(0, 12)
      .reverse();

    const series = [];
    if (state.category !== "active") {
      series.push({
        name: "Debris & defunct",
        type: "bar",
        stack: "owner",
        data: top.map(([, counts]) => counts.debris),
        barMaxWidth: 16,
        itemStyle: {
          color: "#ff7875",
          borderRadius: state.category === "debris" ? [0, 4, 4, 0] : 0,
        },
      });
    }
    if (state.category !== "debris") {
      series.push({
        name: "Active satellites",
        type: "bar",
        stack: "owner",
        data: top.map(([, counts]) => counts.active),
        barMaxWidth: 16,
        itemStyle: { color: "#36cfc9", borderRadius: [0, 4, 4, 0] },
      });
    }

    chart.setOption(
      {
        animationDuration: 220,
        legend: {
          top: 2,
          right: 6,
          textStyle: { color: "#c3cde0", fontSize: 11 },
          itemWidth: 10,
          itemHeight: 10,
        },
        grid: { top: 24, right: 16, bottom: 22, left: 50 },
        tooltip: {
          trigger: "axis",
          axisPointer: { type: "shadow" },
          backgroundColor: "rgba(11, 14, 20, 0.94)",
          borderColor: "rgba(230, 236, 248, 0.16)",
          textStyle: { color: "#e6ecf8" },
        },
        xAxis: {
          type: "value",
          min: 0,
          axisLabel: { color: "#9aa8bf", fontSize: 10 },
          splitLine: { lineStyle: { color: "rgba(230, 236, 248, 0.08)" } },
        },
        yAxis: {
          type: "category",
          data: top.map(([owner]) => owner),
          axisLabel: { color: "#c3cde0", fontSize: 10, interval: 0 },
          axisLine: { lineStyle: { color: "rgba(230, 236, 248, 0.2)" } },
        },
        series,
      },
      true
    );
  }

  function syncScatterLockedMarker() {
    const chart = state.charts.scatter;
    if (!chart || state.scatterMode !== "points") {
      return;
    }
    const obj = state.lockedObject;
    const active = obj && state.selectedIds.has(obj._idx);
    chart.setOption({
      series: [
        {
          name: "Locked target",
          data: active
            ? [{ value: [obj.inclination_deg, obj.altitude_km], obj }]
            : [],
          itemStyle: {
            borderColor: obj && isActiveObject(obj) ? "#36cfc9" : "#ff7875",
          },
        },
      ],
    });
  }

  function updateInspectorUI() {
    if (!state.root) {
      return;
    }
    const bar = state.root.querySelector("#dashboard-inspector");
    if (!bar) {
      return;
    }
    const obj = state.lockedObject;
    if (!obj) {
      bar.hidden = true;
      return;
    }
    const hazard = !isActiveObject(obj);
    bar.classList.toggle("is-hazard", hazard);
    state.root.querySelector("#dashboard-inspector-name").textContent =
      obj.name || obj.id;
    state.root.querySelector("#dashboard-inspector-meta").textContent =
      `NORAD ${obj.norad_id} · ${obj.category} · ${obj.owner} · ${obj.orbit}`;

    const chips = [
      ["Altitude", `${formatNumber(Math.round(obj.altitude_km))} km`],
      [
        "Perigee / Apogee",
        `${formatNumber(Math.round(obj.perigee_km))} / ${formatNumber(Math.round(obj.apogee_km))} km`,
      ],
      ["Inclination", `${obj.inclination_deg.toFixed(1)}°`],
      ["Velocity", `${obj.velocity_kms.toFixed(2)} km/s`],
      ["Decay Est.", obj.decay_estimate],
    ];
    state.root.querySelector("#dashboard-inspector-metrics").innerHTML = chips
      .map(
        ([label, val]) =>
          `<div class="dashboard-inspector-chip"><span>${escapeHtml(label)}</span><strong>${escapeHtml(val)}</strong></div>`
      )
      .join("");
    bar.hidden = false;
  }

  function lockObject(obj) {
    if (!obj) {
      return;
    }
    if (state.lockedObject && state.lockedObject._idx === obj._idx) {
      unlockObject();
      return;
    }
    state.lockedObject = obj;
    if (state.orbit3d) {
      state.orbit3d.highlightOrbitTrack(obj._idx);
    }
    syncScatterLockedMarker();
    updateInspectorUI();
  }

  function unlockObject() {
    if (!state.lockedObject) {
      return;
    }
    state.lockedObject = null;
    if (state.orbit3d) {
      state.orbit3d.clearTrack();
    }
    syncScatterLockedMarker();
    updateInspectorUI();
  }

  function renderAllViews(includeScatter = true) {
    applyFilters();
    if (
      state.lockedObject &&
      !state.selectedIds.has(state.lockedObject._idx)
    ) {
      state.lockedObject = null;
    }
    updateSummaryUI();
    updateInspectorUI();
    if (includeScatter) {
      renderScatter();
    }
    renderAltitudeHist();
    renderOrbit();
    renderCountry();
  }

  function setRange(minAlt, maxAlt) {
    const clampedMin = Math.max(
      ALTITUDE_MIN_LIMIT,
      Math.min(ALTITUDE_MAX_LIMIT, Number(minAlt) || ALTITUDE_MIN_LIMIT)
    );
    const clampedMax = Math.max(
      clampedMin,
      Math.min(ALTITUDE_MAX_LIMIT, Number(maxAlt) || ALTITUDE_MAX_LIMIT)
    );
    state.range = [clampedMin, clampedMax];
    state.brushRect = null;
    renderAllViews(true);
  }

  function showDetails(obj) {
    if (!obj || !state.root) {
      return;
    }
    state.previousFocus = document.activeElement;
    const rows = [
      ["Object ID", obj.id],
      ["NORAD ID", String(obj.norad_id)],
      ["Category", obj.category],
      ["Owner / Country", obj.owner],
      ["Orbit Regime", obj.orbit],
      ["Launch Year", String(obj.launch_year)],
      ["Mean Altitude", `${formatNumber(Math.round(obj.altitude_km))} km`],
      [
        "Perigee / Apogee",
        `${formatNumber(Math.round(obj.perigee_km))} / ${formatNumber(Math.round(obj.apogee_km))} km`,
      ],
      ["Inclination", `${obj.inclination_deg.toFixed(2)}°`],
      ["Orbital Velocity", `${obj.velocity_kms.toFixed(2)} km/s`],
      ["Orbital Period", `${obj.period_min.toFixed(1)} min`],
      ["Decay Estimate", obj.decay_estimate],
    ];

    state.root.querySelector("#dashboard-modal-title").textContent =
      obj.name || obj.id;
    state.root.querySelector("#dashboard-details").innerHTML = rows
      .map(
        ([label, value]) =>
          `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`
      )
      .join("");

    const modal = state.root.querySelector("#dashboard-modal");
    modal.hidden = false;
    state.root.querySelector(".dashboard-modal-close").focus();
  }

  function closeDetails() {
    if (!state.root) {
      return;
    }
    const modal = state.root.querySelector("#dashboard-modal");
    modal.hidden = true;
    if (state.previousFocus && typeof state.previousFocus.focus === "function") {
      state.previousFocus.focus();
    }
  }

  function bindChartEvents() {
    const { scatter, country } = state.charts;

    scatter.on("brushEnd", (params) => {
      const area = params.areas && params.areas[0];
      if (!area || !area.coordRange) {
        state.brushRect = null;
      } else {
        const [xRange, yRange] = area.coordRange;
        state.brushRect = {
          inc: [Math.min(xRange[0], xRange[1]), Math.max(xRange[0], xRange[1])],
          alt: [Math.min(yRange[0], yRange[1]), Math.max(yRange[0], yRange[1])],
        };
      }
      // Keep the scatter brush box intact while updating 3D & Country views
      renderAllViews(false);
    });

    scatter.on("brush", (params) => {
      // Triggered when user clicks the "clear" brush button in toolbox
      if (params.areas && params.areas.length === 0 && state.brushRect) {
        state.brushRect = null;
        renderAllViews(false);
      }
    });

    scatter.on("click", (params) => {
      if (params.data && params.data.obj) {
        lockObject(params.data.obj);
      }
    });

    country.on("click", (params) => {
      const clickedOwner = params.name;
      if (!clickedOwner) {
        return;
      }
      state.ownerFilter =
        state.ownerFilter === clickedOwner ? null : clickedOwner;
      state.brushRect = null;
      renderAllViews(true);
    });
  }

  function scheduleSliderRange(minVal, maxVal) {
    window.clearTimeout(state.sliderTimer);
    state.sliderTimer = window.setTimeout(() => {
      setRange(minVal, maxVal);
    }, 60);
  }

  function bindControls() {
    const minInput = state.root.querySelector("#dashboard-altitude-min");
    const maxInput = state.root.querySelector("#dashboard-altitude-max");
    const categorySelect = state.root.querySelector("#dashboard-category-filter");

    minInput.addEventListener("input", (event) => {
      const nextMin = Number(event.target.value);
      const nextMax = Math.max(nextMin, state.range[1]);
      state.root.querySelector("#dashboard-altitude-min-value").textContent =
        `${formatNumber(nextMin)} km`;
      scheduleSliderRange(nextMin, nextMax);
    });

    maxInput.addEventListener("input", (event) => {
      const nextMax = Number(event.target.value);
      const nextMin = Math.min(state.range[0], nextMax);
      state.root.querySelector("#dashboard-altitude-max-value").textContent =
        `${formatNumber(nextMax)} km`;
      scheduleSliderRange(nextMin, nextMax);
    });

    categorySelect.addEventListener("change", (event) => {
      state.category = event.target.value;
      state.brushRect = null;
      renderAllViews(true);
    });

    state.root.querySelectorAll(".dashboard-preset").forEach((button) => {
      button.addEventListener("click", () => {
        const bounds = PRESETS[button.dataset.preset];
        if (bounds) {
          setRange(bounds[0], bounds[1]);
        }
      });
    });

    const brushToggle = state.root.querySelector("#dashboard-brush-toggle");
    const brushClear = state.root.querySelector("#dashboard-brush-clear");

    function setScatterMode(mode) {
      if (mode !== "points" && mode !== "density") {
        return;
      }
      state.scatterMode = mode;
      state.root.querySelectorAll("[data-scatter-mode]").forEach((btn) => {
        const active = btn.dataset.scatterMode === mode;
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-pressed", String(active));
      });
      if (mode === "density" && state.brushActive && brushToggle) {
        state.brushActive = false;
        brushToggle.classList.remove("is-active");
        brushToggle.setAttribute("aria-pressed", "false");
      }
      renderScatter();
    }

    state.root.querySelectorAll("[data-scatter-mode]").forEach((btn) => {
      btn.addEventListener("click", () => setScatterMode(btn.dataset.scatterMode));
    });

    if (brushToggle) {
      brushToggle.addEventListener("click", () => {
        if (state.scatterMode !== "points") {
          setScatterMode("points");
        }
        state.brushActive = !state.brushActive;
        brushToggle.classList.toggle("is-active", state.brushActive);
        brushToggle.setAttribute("aria-pressed", String(state.brushActive));
        if (state.charts.scatter) {
          state.charts.scatter.dispatchAction({
            type: "takeGlobalCursor",
            key: "brush",
            brushOption: {
              brushType: state.brushActive ? "rect" : false,
              brushMode: "single",
            },
          });
        }
      });
    }

    if (brushClear) {
      brushClear.addEventListener("click", () => {
        state.brushRect = null;
        if (state.charts.scatter) {
          state.charts.scatter.dispatchAction({ type: "brush", areas: [] });
        }
        renderAllViews(false);
      });
    }

    state.root.querySelectorAll("[data-orbit-cam]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.root.querySelectorAll("[data-orbit-cam]").forEach((el) => {
          const active = el === btn;
          el.classList.toggle("is-active", active);
          el.setAttribute("aria-pressed", String(active));
        });
        if (state.orbit3d) {
          state.orbit3d.setCameraPreset(btn.dataset.orbitCam);
        }
      });
    });

    const playBtn = state.root.querySelector("#dashboard-orbit-play");
    if (playBtn) {
      playBtn.addEventListener("click", () => {
        state.orbitPlaying = !state.orbitPlaying;
        playBtn.textContent = state.orbitPlaying ? "Pause" : "Play";
        playBtn.classList.toggle("is-active", !state.orbitPlaying);
        playBtn.setAttribute("aria-pressed", String(state.orbitPlaying));
        if (state.orbit3d) {
          state.orbit3d.setPlaying(state.orbitPlaying);
        }
      });
    }

    const speedBtn = state.root.querySelector("#dashboard-orbit-speed");
    if (speedBtn) {
      speedBtn.addEventListener("click", () => {
        state.orbitFast = !state.orbitFast;
        speedBtn.textContent = state.orbitFast ? "5×" : "1×";
        speedBtn.classList.toggle("is-active", state.orbitFast);
        speedBtn.setAttribute("aria-pressed", String(state.orbitFast));
        if (state.orbit3d) {
          state.orbit3d.setSpeed(state.orbitFast ? 5 : 1);
        }
      });
    }

    const togglePanelBtn = state.root.querySelector("#dashboard-toggle-panel");
    if (togglePanelBtn) {
      togglePanelBtn.addEventListener("click", () => {
        state.panelExpanded = !state.panelExpanded;
        const shell = state.root.querySelector(".dashboard-shell");
        if (shell) {
          shell.classList.toggle("is-3d-expanded", state.panelExpanded);
        }
        togglePanelBtn.textContent = state.panelExpanded
          ? "Show 2D"
          : "Expand 3D";
        togglePanelBtn.classList.toggle("is-active", state.panelExpanded);
        togglePanelBtn.setAttribute("aria-pressed", String(state.panelExpanded));
        onResize();
      });
    }

    const inspectorMore = state.root.querySelector("#dashboard-inspector-more");
    if (inspectorMore) {
      inspectorMore.addEventListener("click", () => {
        if (state.lockedObject) {
          showDetails(state.lockedObject);
        }
      });
    }

    const inspectorClear = state.root.querySelector(
      "#dashboard-inspector-clear"
    );
    if (inspectorClear) {
      inspectorClear.addEventListener("click", unlockObject);
    }

    state.root
      .querySelector("#dashboard-reset")
      .addEventListener("click", () => {
        state.category = "all";
        state.ownerFilter = null;
        state.brushRect = null;
        state.brushActive = false;
        state.lockedObject = null;
        if (brushToggle) {
          brushToggle.classList.remove("is-active");
          brushToggle.setAttribute("aria-pressed", "false");
        }
        if (state.orbit3d) {
          state.orbit3d.clearTrack();
        }
        categorySelect.value = "all";
        setRange(PRESETS.leo[0], PRESETS.leo[1]);
      });

    state.root
      .querySelectorAll("[data-dashboard-close]")
      .forEach((el) => el.addEventListener("click", closeDetails));
  }

  function onKeyDown(event) {
    if (event.key !== "Escape" || !state.root) {
      return;
    }
    const modal = state.root.querySelector("#dashboard-modal");
    if (modal && !modal.hidden) {
      closeDetails();
    } else if (state.lockedObject) {
      unlockObject();
    }
  }

  function onModeChange(event) {
    const mode = event.detail && event.detail.mode;
    if (state.orbit3d) {
      state.orbit3d.setPlaying(mode === "explorer" && state.orbitPlaying);
    }
    if (mode === "explorer") {
      // Wait one frame for container unhiding before resizing WebGL & ECharts
      window.requestAnimationFrame(() => {
        onResize();
      });
    }
  }

  function onResize() {
    window.cancelAnimationFrame(state.resizeFrame);
    state.resizeFrame = window.requestAnimationFrame(() => {
      Object.values(state.charts).forEach((chart) => {
        if (chart) {
          chart.resize();
        }
      });
      if (state.orbit3d) {
        state.orbit3d.resize();
      }
      if (state.mounted) {
        renderScatter();
        renderAltitudeHist();
      }
    });
  }

  function showError(error) {
    const root = document.querySelector("#dashboard");
    if (root) {
      root.innerHTML = `<p class="dashboard-error" role="alert">The dashboard could not be loaded. ${escapeHtml(error.message)}</p>`;
    }
  }

  async function mount(rootSelector = "#dashboard") {
    if (state.mounted) {
      return;
    }

    const root = document.querySelector(rootSelector);
    if (!root) {
      throw new Error(`Dashboard root ${rootSelector} was not found.`);
    }
    state.root = root;

    if (!root.querySelector(".dashboard-shell")) {
      root.innerHTML = await fetchText(ASSETS.markup);
    }

    const [, rawSample] = await Promise.all([
      loadDependencies(),
      fetchJSON(ASSETS.data),
    ]);

    state.objects = enrichObjects(rawSample);
    state.charts.scatter = window.echarts.init(
      root.querySelector("#dashboard-scatter")
    );
    state.charts.hist = window.echarts.init(
      root.querySelector("#dashboard-altitude-hist")
    );
    state.charts.country = window.echarts.init(
      root.querySelector("#dashboard-country")
    );

    const orbitContainer = root.querySelector("#dashboard-orbit");
    try {
      const testCanvas = document.createElement("canvas");
      const gl =
        testCanvas.getContext("webgl2") || testCanvas.getContext("webgl");
      if (!gl) {
        throw new Error("WebGL is unavailable in this browser.");
      }
      if (!window.Orbit3DView) {
        throw new Error("Orbit3DView module is unavailable.");
      }
      state.orbit3d = window.Orbit3DView.create(orbitContainer, {
        onSelect: lockObject,
        onClearSelect: unlockObject,
      });
      state.orbit3d.setObjects(state.objects);
      const isExplorer =
        window.SpaceDebrisRouter &&
        window.SpaceDebrisRouter.getMode() === "explorer";
      state.orbit3d.setPlaying(isExplorer && state.orbitPlaying);
      state.hasWebGL = true;
    } catch (err) {
      state.hasWebGL = false;
      orbitContainer.innerHTML = `<p class="dashboard-fallback">3D orbital view requires WebGL (${escapeHtml(err.message)}).</p>`;
    }

    bindChartEvents();
    bindControls();
    renderAllViews(true);

    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onResize, { passive: true });
    window.addEventListener("space-debris:modechange", onModeChange);
    state.mounted = true;
  }

  function destroy() {
    window.clearTimeout(state.sliderTimer);
    window.cancelAnimationFrame(state.resizeFrame);
    document.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("resize", onResize);
    window.removeEventListener("space-debris:modechange", onModeChange);
    Object.values(state.charts).forEach((chart) => {
      if (chart) {
        chart.dispose();
      }
    });
    if (state.orbit3d) {
      state.orbit3d.dispose();
      state.orbit3d = null;
    }
    state.charts = { scatter: null, hist: null, country: null };
    state.mounted = false;
  }

  function boot() {
    if (document.querySelector("#dashboard")) {
      mount().catch(showError);
    }
  }

  window.DashboardModule = Object.freeze({
    ASSETS,
    PRESETS,
    mount,
    destroy,
    setRange,
    showDetails,
    closeDetails,
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
})(window, document);
