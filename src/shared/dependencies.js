(function (window, document) {
  "use strict";

  const CDN = Object.freeze({
    echarts: "https://cdn.jsdelivr.net/npm/echarts@5.5.1/dist/echarts.min.js",
    echartsGl:
      "https://cdn.jsdelivr.net/npm/echarts-gl@2.0.9/dist/echarts-gl.min.js",
    scrollama:
      "https://cdn.jsdelivr.net/npm/scrollama@3.2.0/build/scrollama.min.js",
    three: "https://cdn.jsdelivr.net/npm/three@0.128.0/build/three.min.js",
    orbitControls:
      "https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/controls/OrbitControls.js",
  });

  const scriptPromises = new Map();
  const stylePromises = new Map();

  function resolveHref(path) {
    return new URL(path, document.baseURI).href;
  }

  function loadScript(src, globalCheck) {
    const url = resolveHref(src);
    if (typeof globalCheck === "function" && globalCheck()) {
      return Promise.resolve();
    }
    if (typeof globalCheck === "string" && window[globalCheck]) {
      return Promise.resolve();
    }
    if (scriptPromises.has(url)) {
      return scriptPromises.get(url);
    }

    const existing = Array.from(document.querySelectorAll("script[src]")).find(
      (el) => el.src === url
    );
    if (existing && existing.dataset.loaded === "true") {
      return Promise.resolve();
    }

    const promise = new Promise((resolve, reject) => {
      const script = existing || document.createElement("script");
      if (!existing) {
        script.src = url;
        script.async = true;
        script.crossOrigin = "anonymous";
      }
      script.addEventListener(
        "load",
        () => {
          script.dataset.loaded = "true";
          resolve();
        },
        { once: true }
      );
      script.addEventListener(
        "error",
        () => {
          scriptPromises.delete(url);
          reject(new Error(`Unable to load script: ${src}`));
        },
        { once: true }
      );
      if (!existing) {
        document.head.appendChild(script);
      }
    });

    scriptPromises.set(url, promise);
    return promise;
  }

  function loadStylesheet(href) {
    const url = resolveHref(href);
    const existing = Array.from(
      document.querySelectorAll('link[rel="stylesheet"]')
    ).find((el) => el.href === url);
    if (existing) {
      return Promise.resolve();
    }
    if (stylePromises.has(url)) {
      return stylePromises.get(url);
    }

    const promise = new Promise((resolve, reject) => {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = url;
      link.addEventListener("load", () => resolve(), { once: true });
      link.addEventListener(
        "error",
        () => {
          stylePromises.delete(url);
          reject(new Error(`Unable to load stylesheet: ${href}`));
        },
        { once: true }
      );
      document.head.appendChild(link);
    });

    stylePromises.set(url, promise);
    return promise;
  }

  function loadECharts() {
    return loadScript(CDN.echarts, "echarts");
  }

  function loadEChartsGL() {
    // ECharts GL must execute strictly after ECharts has initialized on window.
    return loadECharts().then(() =>
      loadScript(
        CDN.echartsGl,
        () =>
          Boolean(
            window.echarts &&
              window.echarts.getMap &&
              document.querySelector(`script[src="${CDN.echartsGl}"][data-loaded="true"]`)
          )
      )
    );
  }

  function loadScrollama() {
    return loadScript(CDN.scrollama, "scrollama");
  }

  function loadThree() {
    return loadScript(CDN.three, "THREE").then(() =>
      loadScript(
        CDN.orbitControls,
        () => Boolean(window.THREE && window.THREE.OrbitControls)
      )
    );
  }

  window.SpaceDebrisDeps = Object.freeze({
    CDN,
    loadScript,
    loadStylesheet,
    loadECharts,
    loadEChartsGL,
    loadScrollama,
    loadThree,
  });
})(window, document);
