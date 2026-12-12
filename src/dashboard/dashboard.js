(function (window, document) {
  "use strict";

  const ASSETS = Object.freeze({
    markup: "src/dashboard/dashboard.html",
    styles: "src/dashboard/dashboard.css",
    data: "data/debris_sample.json",
    echarts: "https://cdn.jsdelivr.net/npm/echarts@5.5.1/dist/echarts.min.js",
    echartsGl:
      "https://cdn.jsdelivr.net/npm/echarts-gl@2.0.9/dist/echarts-gl.min.js",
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
    charts: { scatter: null, hist: null, orbit: null, country: null },
    hasWebGL: true,
    range: [100, 2000],
    category: "all",
    ownerFilter: null,
    brushRect: null, // { inc: [min, max], alt: [min, max] }
    brushActive: false,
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

  // Deterministic, independent pseudo-random unit hash in [0, 1).
  function hashUnit(seed) {
    let x = (seed | 0) ^ 0x6d2b79f5;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  }

  function altitudeToRadius(altitudeKm) {
    return 1.0 + Math.log10(1.0 + Math.max(altitudeKm, 0) / 350.0);
  }

  // Deterministic 3D spherical shell projection around Earth (radius = 1).
  // Uses two independent hashes for RAAN and argument of latitude so objects
  // distribute across realistic 3D orbital shells rather than a Lissajous curve.
  function projectOrbit3D(obj) {
    const seed = Number(obj.norad_id) || 1;
    const raan = hashUnit(seed * 2654435761) * Math.PI * 2;
    const argLat = hashUnit((seed * 2246822519) ^ 0x9e3779b9) * Math.PI * 2;
    const incRad = (Number(obj.inclination_deg) || 0) * (Math.PI / 180);

    const r = altitudeToRadius(obj.altitude_km);
    const cosU = Math.cos(argLat);
    const sinU = Math.sin(argLat);
    const cosO = Math.cos(raan);
    const sinO = Math.sin(raan);
    const cosI = Math.cos(incRad);
    const sinI = Math.sin(incRad);

    const x = r * (cosO * cosU - sinO * sinU * cosI);
    const y = r * (sinO * cosU + cosO * sinU * cosI);
    const z = r * (sinU * sinI);
    return [Number(x.toFixed(3)), Number(y.toFixed(3)), Number(z.toFixed(3))];
  }

  function buildEquatorialRing(radius, segments = 96, latDeg = 0) {
    const pts = [];
    const latRad = (latDeg * Math.PI) / 180;
    const z = radius * Math.sin(latRad);
    const r = radius * Math.cos(latRad);
    for (let i = 0; i <= segments; i += 1) {
      const theta = (i / segments) * Math.PI * 2;
      pts.push([
        Number((r * Math.cos(theta)).toFixed(3)),
        Number((r * Math.sin(theta)).toFixed(3)),
        Number(z.toFixed(3)),
      ]);
    }
    return pts;
  }

  function buildMeridianRing(radius, lonDeg, segments = 72) {
    const pts = [];
    const lonRad = (lonDeg * Math.PI) / 180;
    const cosL = Math.cos(lonRad);
    const sinL = Math.sin(lonRad);
    for (let i = 0; i <= segments; i += 1) {
      const phi = (i / segments) * Math.PI * 2;
      const r = radius * Math.cos(phi);
      pts.push([
        Number((r * cosL).toFixed(3)),
        Number((r * sinL).toFixed(3)),
        Number((radius * Math.sin(phi)).toFixed(3)),
      ]);
    }
    return pts;
  }

  const EARTH_LATITUDE_RINGS = [-60, -30, 0, 30, 60].map((lat) => ({
    lat,
    points: buildEquatorialRing(1.0, 64, lat),
  }));
  const EARTH_MERIDIAN_RINGS = [0, 30, 60, 90, 120, 150].map((lon) =>
    buildMeridianRing(1.0, lon, 64)
  );
  const LEO_RING_POINTS = buildEquatorialRing(altitudeToRadius(2000));
  const GEO_RING_POINTS = buildEquatorialRing(altitudeToRadius(35786));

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
      _xyz: projectOrbit3D(item),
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
        window.SpaceDebrisDeps.loadEChartsGL(),
        window.SpaceDebrisDeps.loadStylesheet(ASSETS.styles),
      ]);
    }
    // Sequential fallback if dependencies.js was not preloaded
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
    const chain = window.echarts
      ? Promise.resolve()
      : load(ASSETS.echarts);
    return chain.then(() => load(ASSETS.echartsGl));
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
    const minOut = state.root.querySelector("#dashboard-altitude-min-value");
    const maxOut = state.root.querySelector("#dashboard-altitude-max-value");
    const minInput = state.root.querySelector("#dashboard-altitude-min");
    const maxInput = state.root.querySelector("#dashboard-altitude-max");
    const pill = state.root.querySelector("#dashboard-brush-pill");

    countEl.textContent = formatNumber(state.brushed.length);
    const activeCount = state.brushed.filter(isActiveObject).length;
    const debrisCount = state.brushed.length - activeCount;
    labelEl.textContent = `${formatNumber(debrisCount)} debris · ${formatNumber(activeCount)} active`;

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

  function renderScatter() {
    const chart = state.charts.scatter;
    if (!chart) {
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

    const compact = window.innerWidth <= 600;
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
              `<span style="color:#9aa8bf">Click for details</span>`,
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
          outOfBrush: { colorAlpha: 0.14 },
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
            symbolSize: 6,
            large: true,
            largeThreshold: 2000,
            data: debrisPoints,
            itemStyle: { color: "#ff7875", opacity: 0.72 },
            emphasis: {
              scale: 1.8,
              itemStyle: { borderColor: "#e6ecf8", borderWidth: 1.2 },
            },
          },
          {
            name: "Active satellites",
            type: "scatter",
            symbolSize: 6,
            large: true,
            largeThreshold: 2000,
            data: activePoints,
            itemStyle: { color: "#36cfc9", opacity: 0.72 },
            emphasis: {
              scale: 1.8,
              itemStyle: { borderColor: "#e6ecf8", borderWidth: 1.2 },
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

    const stackedHist = window.innerWidth <= 928;
    chart.setOption(
      {
        animationDuration: 220,
        grid: {
          top: stackedHist ? 14 : 48,
          left: stackedHist ? 46 : 10,
          right: 16,
          bottom: stackedHist ? 38 : 48,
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
    const chart = state.charts.orbit;
    if (!chart || !state.hasWebGL) {
      return;
    }

    const selectedDebris = [];
    const selectedActive = [];
    const dimmed = [];

    for (const obj of state.objects) {
      const point = {
        value: obj._xyz,
        obj,
      };
      if (state.selectedIds.has(obj._idx)) {
        if (isActiveObject(obj)) {
          selectedActive.push(point);
        } else {
          selectedDebris.push(point);
        }
      } else {
        dimmed.push(point);
      }
    }

    chart.setOption(
      {
        backgroundColor: "transparent",
        tooltip: {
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
              `${escapeHtml(obj.orbit)} · ${formatNumber(Math.round(obj.altitude_km))} km`,
              `${escapeHtml(obj.category)} · ${escapeHtml(obj.owner)}`,
            ].join("<br>");
          },
        },
        xAxis3D: {
          type: "value",
          min: -3.2,
          max: 3.2,
          show: false,
        },
        yAxis3D: {
          type: "value",
          min: -3.2,
          max: 3.2,
          show: false,
        },
        zAxis3D: {
          type: "value",
          min: -3.2,
          max: 3.2,
          show: false,
        },
        grid3D: {
          boxWidth: 110,
          boxDepth: 110,
          boxHeight: 110,
          show: false,
          environment: "none",
          viewControl: {
            autoRotate: true,
            autoRotateSpeed: 6,
            distance: 195,
          },
          light: {
            main: { intensity: 1.15 },
            ambient: { intensity: 0.4 },
          },
        },
        series: [
          {
            name: "Earth Core",
            type: "scatter3D",
            symbolSize: 32,
            silent: true,
            data: [[0, 0, 0]],
            itemStyle: {
              color: "#1890ff",
              opacity: 0.22,
            },
          },
          ...EARTH_LATITUDE_RINGS.map(({ lat, points }) => ({
            name: `Earth lat ${lat}`,
            type: "line3D",
            silent: true,
            data: points,
            lineStyle: {
              color:
                lat === 0
                  ? "rgba(24, 144, 255, 0.52)"
                  : "rgba(24, 144, 255, 0.24)",
              width: lat === 0 ? 1.4 : 0.9,
            },
          })),
          ...EARTH_MERIDIAN_RINGS.map((points, idx) => ({
            name: `Earth lon ${idx}`,
            type: "line3D",
            silent: true,
            data: points,
            lineStyle: {
              color: "rgba(24, 144, 255, 0.22)",
              width: 0.9,
            },
          })),
          {
            name: "LEO boundary (2,000 km)",
            type: "line3D",
            silent: true,
            data: LEO_RING_POINTS,
            lineStyle: {
              color: "rgba(54, 207, 201, 0.3)",
              width: 1.1,
            },
          },
          {
            name: "GEO belt (35,786 km)",
            type: "line3D",
            silent: true,
            data: GEO_RING_POINTS,
            lineStyle: {
              color: "rgba(230, 236, 248, 0.24)",
              width: 1.1,
            },
          },
          {
            name: "Context",
            type: "scatter3D",
            symbolSize: 3,
            silent: true,
            data: dimmed,
            itemStyle: { color: "#5c6d8a", opacity: 0.08 },
          },
          {
            name: "Debris & defunct",
            type: "scatter3D",
            symbolSize: 4.5,
            data: selectedDebris,
            itemStyle: { color: "#ff7875", opacity: 0.85 },
            emphasis: { label: { show: false } },
          },
          {
            name: "Active satellites",
            type: "scatter3D",
            symbolSize: 4.5,
            data: selectedActive,
            itemStyle: { color: "#36cfc9", opacity: 0.85 },
            emphasis: { label: { show: false } },
          },
        ],
      },
      true
    );

    chart
      .getDom()
      .setAttribute(
        "aria-label",
        `Three-dimensional orbital point cloud with ${formatNumber(state.selectedIds.size)} objects highlighted`
      );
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
        grid: { top: 30, right: 20, bottom: 26, left: 68 },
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
          axisLabel: { color: "#9aa8bf" },
          splitLine: { lineStyle: { color: "rgba(230, 236, 248, 0.08)" } },
        },
        yAxis: {
          type: "category",
          data: top.map(([owner]) => owner),
          axisLabel: { color: "#c3cde0" },
          axisLine: { lineStyle: { color: "rgba(230, 236, 248, 0.2)" } },
        },
        series,
      },
      true
    );
  }

  function renderAllViews(includeScatter = true) {
    applyFilters();
    updateSummaryUI();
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
    const { scatter, orbit, country } = state.charts;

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
        showDetails(params.data.obj);
      }
    });

    if (orbit && state.hasWebGL) {
      orbit.on("click", (params) => {
        if (params.data && params.data.obj) {
          showDetails(params.data.obj);
        }
      });
    }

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

    if (brushToggle) {
      brushToggle.addEventListener("click", () => {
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

    state.root
      .querySelector("#dashboard-reset")
      .addEventListener("click", () => {
        state.category = "all";
        state.ownerFilter = null;
        state.brushRect = null;
        state.brushActive = false;
        if (brushToggle) {
          brushToggle.classList.remove("is-active");
          brushToggle.setAttribute("aria-pressed", "false");
        }
        categorySelect.value = "all";
        setRange(PRESETS.leo[0], PRESETS.leo[1]);
      });

    state.root
      .querySelectorAll("[data-dashboard-close]")
      .forEach((el) => el.addEventListener("click", closeDetails));
  }

  function onKeyDown(event) {
    if (
      event.key === "Escape" &&
      state.root &&
      !state.root.querySelector("#dashboard-modal").hidden
    ) {
      closeDetails();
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
      state.charts.orbit = window.echarts.init(orbitContainer);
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
    state.mounted = true;
  }

  function destroy() {
    window.clearTimeout(state.sliderTimer);
    window.cancelAnimationFrame(state.resizeFrame);
    document.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("resize", onResize);
    Object.values(state.charts).forEach((chart) => {
      if (chart) {
        chart.dispose();
      }
    });
    state.charts = { scatter: null, hist: null, orbit: null, country: null };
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
