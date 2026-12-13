(function (window, document) {
  "use strict";

  const CAMERA_PRESETS = Object.freeze({
    overview: [0, 3.0, 6.2],
    polar: [0, 7.1, 0.02],
    equatorial: [0, 0.14, 7.1],
  });

  const WORLD_LAND_TOPOJSON_URL =
    "https://cdn.jsdelivr.net/npm/world-atlas@2/land-110m.json";

  function hashUnit(seed) {
    let x = (seed | 0) ^ 0x6d2b79f5;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  }

  function altitudeToRadius(altitudeKm) {
    return 1.0 + Math.log10(1.0 + Math.max(altitudeKm, 0) / 350.0);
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

  function formatNumber(value) {
    return new Intl.NumberFormat("en-US").format(value);
  }

  // Minimal TopoJSON arc decoder for world-atlas/land-110m.json
  function decodeTopoJsonRings(topology) {
    const scale = (topology.transform && topology.transform.scale) || [1, 1];
    const translate = (topology.transform && topology.transform.translate) || [
      0, 0,
    ];

    const decodedArcs = (topology.arcs || []).map((arc) => {
      let x = 0;
      let y = 0;
      return arc.map(([dx, dy]) => {
        x += dx;
        y += dy;
        return [x * scale[0] + translate[0], y * scale[1] + translate[1]];
      });
    });

    function buildRing(arcIndices) {
      const coords = [];
      for (let i = 0; i < arcIndices.length; i += 1) {
        const idx = arcIndices[i];
        const pts =
          idx >= 0 ? decodedArcs[idx] : decodedArcs[~idx].slice().reverse();
        for (let j = i === 0 ? 0 : 1; j < pts.length; j += 1) {
          coords.push(pts[j]);
        }
      }
      return coords;
    }

    const polygons = [];
    function collect(geom) {
      if (!geom) {
        return;
      }
      if (geom.type === "GeometryCollection") {
        (geom.geometries || []).forEach(collect);
      } else if (geom.type === "Polygon") {
        polygons.push((geom.arcs || []).map(buildRing));
      } else if (geom.type === "MultiPolygon") {
        (geom.arcs || []).forEach((polyArcs) => {
          polygons.push(polyArcs.map(buildRing));
        });
      }
    }

    if (topology.objects && topology.objects.land) {
      collect(topology.objects.land);
    }
    return polygons;
  }

  // Unwrap longitudes continuously along a ring so polygons crossing ±180°
  // (e.g. Fiji, Chukotka) never draw horizontal streaks across the map.
  function unwrapRing(ring) {
    if (!ring.length) {
      return [];
    }
    const out = [ring[0]];
    let prevLon = ring[0][0];
    for (let i = 1; i < ring.length; i += 1) {
      let lon = ring[i][0];
      const lat = ring[i][1];
      while (lon - prevLon > 180) {
        lon -= 360;
      }
      while (lon - prevLon < -180) {
        lon += 360;
      }
      out.push([lon, lat]);
      prevLon = lon;
    }
    return out;
  }

  function renderEarthCanvas(polygons) {
    const canvas = document.createElement("canvas");
    canvas.width = 2048;
    canvas.height = 1024;
    const ctx = canvas.getContext("2d");

    // Deep space ocean base
    const bg = ctx.createLinearGradient(0, 0, 0, canvas.height);
    bg.addColorStop(0, "#0a172e");
    bg.addColorStop(0.5, "#060e1d");
    bg.addColorStop(1, "#0a172e");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // 1) Real world continents & coastlines (antimeridian-safe)
    if (polygons && polygons.length) {
      ctx.fillStyle = "#163058";
      ctx.strokeStyle = "rgba(96, 180, 255, 0.56)";
      ctx.lineWidth = 1.5;
      ctx.lineJoin = "round";

      for (const poly of polygons) {
        const unwrappedRings = poly.map(unwrapRing).filter((r) => r.length > 2);
        if (!unwrappedRings.length) {
          continue;
        }
        // Check if any vertex spills outside [-180, 180] so we wrap cleanly
        let minLon = Infinity;
        let maxLon = -Infinity;
        for (const ring of unwrappedRings) {
          for (const [lon] of ring) {
            if (lon < minLon) minLon = lon;
            if (lon > maxLon) maxLon = lon;
          }
        }
        const shifts = [0];
        if (minLon < -180) shifts.push(360);
        if (maxLon > 180) shifts.push(-360);

        for (const shift of shifts) {
          ctx.beginPath();
          for (const ring of unwrappedRings) {
            for (let i = 0; i < ring.length; i += 1) {
              const x = ((ring[i][0] + shift + 180) / 360) * canvas.width;
              const y = ((90 - ring[i][1]) / 180) * canvas.height;
              if (i === 0) {
                ctx.moveTo(x, y);
              } else {
                ctx.lineTo(x, y);
              }
            }
            ctx.closePath();
          }
          ctx.fill("evenodd");
          ctx.stroke();
        }
      }
    }

    // 2) Graticule drawn ON TOP of landmasses so meridians & polar circles are always crisp
    ctx.strokeStyle = "rgba(96, 180, 255, 0.16)";
    ctx.lineWidth = 1.1;
    for (let lat = -60; lat <= 60; lat += 30) {
      const y = ((90 - lat) / 180) * canvas.height;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(canvas.width, y);
      ctx.stroke();
    }
    for (let lon = 0; lon < 360; lon += 30) {
      const x = (lon / 360) * canvas.width;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, canvas.height);
      ctx.stroke();
    }

    // Arctic & Antarctic polar circles (±66.5°)
    ctx.save();
    ctx.setLineDash([8, 8]);
    ctx.strokeStyle = "rgba(125, 211, 252, 0.34)";
    ctx.lineWidth = 1.3;
    for (const polarLat of [66.5, -66.5]) {
      const y = ((90 - polarLat) / 180) * canvas.height;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(canvas.width, y);
      ctx.stroke();
    }
    ctx.restore();

    // Highlighted Equator
    ctx.strokeStyle = "rgba(54, 207, 201, 0.38)";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(0, canvas.height / 2);
    ctx.lineTo(canvas.width, canvas.height / 2);
    ctx.stroke();

    return canvas;
  }

  function createPolarAxis(THREE) {
    // Extends past the LEO shell (±2.25) with tapered alpha/brightness at the tips
    const positions = new Float32Array([
      0, -2.25, 0,
      0, -1.0, 0,
      0, 1.0, 0,
      0, 2.25, 0,
    ]);
    const colors = new Float32Array([
      0.16, 0.36, 0.56,
      0.49, 0.83, 0.99,
      0.49, 0.83, 0.99,
      0.16, 0.36, 0.56,
    ]);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    const material = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
    });
    return new THREE.Line(geometry, material);
  }

  function createAtmosphereMesh(THREE) {
    const geometry = new THREE.SphereGeometry(1.055, 48, 48);
    const material = new THREE.ShaderMaterial({
      vertexShader: [
        "varying vec3 vNormal;",
        "void main() {",
        "  vNormal = normalize(normalMatrix * normal);",
        "  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);",
        "}",
      ].join("\n"),
      fragmentShader: [
        "varying vec3 vNormal;",
        "void main() {",
        "  float intensity = pow(0.64 - dot(vNormal, vec3(0.0, 0.0, 1.0)), 3.6);",
        "  gl_FragColor = vec4(0.22, 0.62, 1.0, 1.0) * intensity * 0.7;",
        "}",
      ].join("\n"),
      blending: THREE.AdditiveBlending,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
    });
    return new THREE.Mesh(geometry, material);
  }

  function createEquatorialRing(THREE, radius, colorHex, opacity) {
    const segments = 128;
    const positions = new Float32Array((segments + 1) * 3);
    for (let i = 0; i <= segments; i += 1) {
      const theta = (i / segments) * Math.PI * 2;
      positions[i * 3] = radius * Math.cos(theta);
      positions[i * 3 + 1] = 0;
      positions[i * 3 + 2] = radius * Math.sin(theta);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const material = new THREE.LineBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity,
      depthWrite: false,
    });
    return new THREE.Line(geometry, material);
  }

  function createStarfield(THREE) {
    const count = 440;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) {
      const u = hashUnit(i * 19937 + 7);
      const v = hashUnit(i * 44497 + 13);
      const theta = u * Math.PI * 2;
      const phi = Math.acos(2 * v - 1);
      const r = 18 + hashUnit(i * 86243 + 31) * 14;
      positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.cos(phi);
      positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const material = new THREE.PointsMaterial({
      color: 0xcbd5e1,
      size: 0.08,
      transparent: true,
      opacity: 0.4,
      depthWrite: false,
    });
    return new THREE.Points(geometry, material);
  }

  function buildOrbitLine(THREE, param, opacity) {
    const segments = 128;
    const pts = new Float32Array(segments * 3);
    for (let s = 0; s < segments; s += 1) {
      const u = (s / segments) * Math.PI * 2;
      const cosU = Math.cos(u);
      const sinU = Math.sin(u);
      pts[s * 3] = param.r * (param.cosO * cosU - param.sinO * sinU * param.cosI);
      pts[s * 3 + 1] = param.r * (sinU * param.sinI);
      pts[s * 3 + 2] = param.r * (param.sinO * cosU + param.cosO * sinU * param.cosI);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(pts, 3));
    const material = new THREE.LineBasicMaterial({
      color: param.isActive ? 0x36cfc9 : 0xff7875,
      transparent: true,
      opacity,
      depthWrite: false,
    });
    return new THREE.LineLoop(geometry, material);
  }

  function createReticleMarker(THREE, sizePx) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      "position",
      new THREE.BufferAttribute(new Float32Array([0, 0, 0]), 3)
    );
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const material = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(0x36cfc9) },
        uSize: { value: sizePx * dpr },
      },
      vertexShader: [
        "uniform float uSize;",
        "void main() {",
        "  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);",
        "  gl_PointSize = uSize;",
        "  gl_Position = projectionMatrix * mvPosition;",
        "}",
      ].join("\n"),
      fragmentShader: [
        "uniform vec3 uColor;",
        "void main() {",
        "  float d = length(gl_PointCoord - vec2(0.5));",
        "  if (d > 0.5) discard;",
        "  float core = 1.0 - smoothstep(0.16, 0.22, d);",
        "  float ring = smoothstep(0.32, 0.37, d) * (1.0 - smoothstep(0.43, 0.49, d));",
        "  vec3 col = mix(uColor, vec3(1.0), core);",
        "  float alpha = max(core, ring * 0.96);",
        "  if (alpha < 0.02) discard;",
        "  gl_FragColor = vec4(col, alpha);",
        "}",
      ].join("\n"),
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    const marker = new THREE.Points(geometry, material);
    marker.visible = false;
    marker.renderOrder = 10;
    return marker;
  }

  function createOrbit3DView(container, options = {}) {
    const THREE = window.THREE;
    if (!THREE || !THREE.OrbitControls) {
      throw new Error("Three.js and OrbitControls are required for View 2.");
    }

    const onSelect =
      typeof options.onSelect === "function" ? options.onSelect : () => {};
    const onClearSelect =
      typeof options.onClearSelect === "function"
        ? options.onClearSelect
        : () => {};
    const reducedMotion = Boolean(
      window.matchMedia &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );

    const width = Math.max(container.clientWidth, 300);
    const height = Math.max(container.clientHeight, 260);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100);
    camera.position.set(...CAMERA_PRESETS.overview);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.setClearColor(0x000000, 0);

    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const tooltip = document.createElement("div");
    tooltip.className = "orbit3d-tooltip";
    tooltip.hidden = true;
    container.appendChild(tooltip);

    // Balanced matte lighting
    scene.add(new THREE.AmbientLight(0xc7dcf5, 0.88));
    const sunLight = new THREE.DirectionalLight(0xe0f2fe, 0.65);
    sunLight.position.set(7, 4, 6);
    scene.add(sunLight);

    // Earth Globe + Polar Axis + Atmosphere + Reference Rings
    let earthTexture = new THREE.CanvasTexture(renderEarthCanvas(null));
    const earthMaterial = new THREE.MeshLambertMaterial({
      map: earthTexture,
      color: new THREE.Color(0xffffff),
    });
    const earthMesh = new THREE.Mesh(
      new THREE.SphereGeometry(1.0, 56, 56),
      earthMaterial
    );
    scene.add(earthMesh);
    scene.add(createPolarAxis(THREE));

    window
      .fetch(WORLD_LAND_TOPOJSON_URL)
      .then((res) => (res.ok ? res.json() : null))
      .then((topology) => {
        if (disposed || !topology) {
          return;
        }
        const polygons = decodeTopoJsonRings(topology);
        const nextTex = new THREE.CanvasTexture(renderEarthCanvas(polygons));
        nextTex.needsUpdate = true;
        const oldTex = earthTexture;
        earthTexture = nextTex;
        earthMaterial.map = nextTex;
        earthMaterial.needsUpdate = true;
        oldTex.dispose();
      })
      .catch(() => {
        // Keep clean graticule texture silently if offline
      });

    scene.add(createAtmosphereMesh(THREE));
    scene.add(
      createEquatorialRing(THREE, altitudeToRadius(2000), 0x36cfc9, 0.24)
    );
    scene.add(
      createEquatorialRing(THREE, altitudeToRadius(35786), 0xe2e8f0, 0.2)
    );
    scene.add(createStarfield(THREE));

    const hoverMarker = createReticleMarker(THREE, 16.0);
    const lockedMarker = createReticleMarker(THREE, 19.0);
    lockedMarker.renderOrder = 12;
    scene.add(hoverMarker);
    scene.add(lockedMarker);

    const controls = new THREE.OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.enablePan = false;
    controls.minDistance = 2.0;
    controls.maxDistance = 14.0;
    controls.autoRotate = false;

    // Two-pass point cloud:
    // 1) solidPoints (depthWrite: true, opaque cutout with dark rim -> real 3D Z-buffer occlusion!)
    // 2) dimmedPoints (depthWrite: false, translucent context layer)
    let objects = [];
    let orbitParams = [];
    let selectedIndices = new Set();
    let solidPoints = null;
    let dimmedPoints = null;
    let positionAttr = null;
    let colorAttr = null;
    let solidVisibleAttr = null;
    let solidSizeAttr = null;
    let dimAlphaAttr = null;
    let dimSizeAttr = null;
    let trackLine = null;
    let lockedIndex = -1;
    let previewTrackLine = null;
    let hoveredIndex = -1;
    let simTime = 0;
    let playing = !reducedMotion;
    let speedMultiplier = 1;
    let cameraTargetPos = null;
    let lastTimestamp = performance.now();
    let rafId = null;
    let disposed = false;

    const projVec = new THREE.Vector3();
    let pointerDownPos = null;

    function syncMarker(marker, targetIdx) {
      if (targetIdx < 0 || !positionAttr) {
        marker.visible = false;
        return;
      }
      const arr = positionAttr.array;
      const idx = targetIdx * 3;
      const mPos = marker.geometry.attributes.position;
      mPos.array[0] = arr[idx];
      mPos.array[1] = arr[idx + 1];
      mPos.array[2] = arr[idx + 2];
      mPos.needsUpdate = true;
      marker.visible = true;
    }

    function updatePositions() {
      if (!positionAttr) {
        return;
      }
      const arr = positionAttr.array;
      for (let i = 0; i < orbitParams.length; i += 1) {
        const p = orbitParams[i];
        const u = p.u0 + p.omega * simTime;
        const cosU = Math.cos(u);
        const sinU = Math.sin(u);
        const idx = i * 3;
        arr[idx] = p.r * (p.cosO * cosU - p.sinO * sinU * p.cosI);
        arr[idx + 1] = p.r * (sinU * p.sinI);
        arr[idx + 2] = p.r * (p.sinO * cosU + p.cosO * sinU * p.cosI);
      }
      positionAttr.needsUpdate = true;
      syncMarker(hoverMarker, hoveredIndex);
      syncMarker(lockedMarker, lockedIndex);
    }

    function applySelectionStyles() {
      if (
        !colorAttr ||
        !solidVisibleAttr ||
        !solidSizeAttr ||
        !dimAlphaAttr ||
        !dimSizeAttr
      ) {
        return;
      }
      const colors = colorAttr.array;
      const solidVis = solidVisibleAttr.array;
      const solidSize = solidSizeAttr.array;
      const dimAlpha = dimAlphaAttr.array;
      const dimSize = dimSizeAttr.array;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const hasFocusLock = lockedIndex >= 0;

      for (let i = 0; i < orbitParams.length; i += 1) {
        const p = orbitParams[i];
        const isSelected = selectedIndices.has(i);
        const isLocked = i === lockedIndex;
        const cIdx = i * 3;

        if (isLocked) {
          colors[cIdx] = 1.0;
          colors[cIdx + 1] = 1.0;
          colors[cIdx + 2] = 1.0;
          solidVis[i] = 1.0;
          solidSize[i] = 6.2 * dpr;
          dimAlpha[i] = 0.0;
          dimSize[i] = 0.0;
        } else if (isSelected) {
          if (p.isActive) {
            colors[cIdx] = 0.212;
            colors[cIdx + 1] = 0.812;
            colors[cIdx + 2] = 0.788;
          } else {
            colors[cIdx] = 1.0;
            colors[cIdx + 1] = 0.471;
            colors[cIdx + 2] = 0.459;
          }
          if (hasFocusLock) {
            // Focus Mode: move non-locked satellites to soft translucent layer
            solidVis[i] = 0.0;
            solidSize[i] = 0.0;
            dimAlpha[i] = 0.16;
            dimSize[i] = 3.2 * dpr;
          } else {
            // Normal Mode: solid Z-buffered dots with crisp dark rim
            solidVis[i] = 1.0;
            solidSize[i] = 4.6 * dpr;
            dimAlpha[i] = 0.0;
            dimSize[i] = 0.0;
          }
        } else {
          colors[cIdx] = 0.36;
          colors[cIdx + 1] = 0.43;
          colors[cIdx + 2] = 0.54;
          solidVis[i] = 0.0;
          solidSize[i] = 0.0;
          dimAlpha[i] = hasFocusLock ? 0.04 : 0.11;
          dimSize[i] = 2.6 * dpr;
        }
      }
      colorAttr.needsUpdate = true;
      solidVisibleAttr.needsUpdate = true;
      solidSizeAttr.needsUpdate = true;
      dimAlphaAttr.needsUpdate = true;
      dimSizeAttr.needsUpdate = true;
    }

    function clearPreviewTrack() {
      if (previewTrackLine) {
        scene.remove(previewTrackLine);
        previewTrackLine.geometry.dispose();
        previewTrackLine.material.dispose();
        previewTrackLine = null;
      }
    }

    function clearHoverState() {
      hoveredIndex = -1;
      hoverMarker.visible = false;
      clearPreviewTrack();
      tooltip.hidden = true;
    }

    function clearTrack() {
      lockedIndex = -1;
      lockedMarker.visible = false;
      if (trackLine) {
        scene.remove(trackLine);
        trackLine.geometry.dispose();
        trackLine.material.dispose();
        trackLine = null;
      }
      applySelectionStyles();
    }

    function highlightOrbitTrack(index) {
      if (trackLine) {
        scene.remove(trackLine);
        trackLine.geometry.dispose();
        trackLine.material.dispose();
        trackLine = null;
      }
      const p = orbitParams[index];
      if (!p) {
        lockedIndex = -1;
        lockedMarker.visible = false;
        applySelectionStyles();
        return;
      }
      lockedIndex = index;
      if (hoveredIndex === index) {
        clearPreviewTrack();
      }
      lockedMarker.material.uniforms.uColor.value.setHex(
        p.isActive ? 0x36cfc9 : 0xff7875
      );
      syncMarker(lockedMarker, lockedIndex);
      trackLine = buildOrbitLine(THREE, p, 0.94);
      scene.add(trackLine);
      applySelectionStyles();
    }

    function setHoveredIndex(index) {
      if (index === hoveredIndex) {
        return;
      }
      clearPreviewTrack();
      hoveredIndex = index;
      if (hoveredIndex < 0 || !orbitParams[hoveredIndex]) {
        hoverMarker.visible = false;
        return;
      }
      const p = orbitParams[hoveredIndex];
      hoverMarker.material.uniforms.uColor.value.setHex(
        p.isActive ? 0x36cfc9 : 0xff7875
      );
      syncMarker(hoverMarker, hoveredIndex);

      if (hoveredIndex !== lockedIndex) {
        previewTrackLine = buildOrbitLine(THREE, p, 0.34);
        scene.add(previewTrackLine);
      }
    }

    function setObjects(rawList) {
      if (solidPoints) {
        scene.remove(solidPoints);
        solidPoints.geometry.dispose();
        solidPoints.material.dispose();
        solidPoints = null;
      }
      if (dimmedPoints) {
        scene.remove(dimmedPoints);
        dimmedPoints.geometry.dispose();
        dimmedPoints.material.dispose();
        dimmedPoints = null;
      }
      clearTrack();
      clearHoverState();

      objects = rawList || [];
      orbitParams = objects.map((obj) => {
        const seed = Number(obj.norad_id) || 1;
        const raan = hashUnit(seed * 2654435761) * Math.PI * 2;
        const u0 = hashUnit((seed * 2246822519) ^ 0x9e3779b9) * Math.PI * 2;
        const incRad = (Number(obj.inclination_deg) || 0) * (Math.PI / 180);
        const periodMin = Math.max(85, Number(obj.period_min) || 95);
        const omega = (Math.PI * 2 * 3.6) / periodMin;
        return {
          r: altitudeToRadius(obj.altitude_km),
          cosO: Math.cos(raan),
          sinO: Math.sin(raan),
          cosI: Math.cos(incRad),
          sinI: Math.sin(incRad),
          u0,
          omega,
          isActive: obj.category === "Active Satellite",
        };
      });

      const n = objects.length;
      positionAttr = new THREE.BufferAttribute(new Float32Array(n * 3), 3);
      colorAttr = new THREE.BufferAttribute(new Float32Array(n * 3), 3);
      solidVisibleAttr = new THREE.BufferAttribute(new Float32Array(n), 1);
      solidSizeAttr = new THREE.BufferAttribute(new Float32Array(n), 1);
      dimAlphaAttr = new THREE.BufferAttribute(new Float32Array(n), 1);
      dimSizeAttr = new THREE.BufferAttribute(new Float32Array(n), 1);

      // 1) Solid Z-buffered points (sphere-impostor shading + depth cueing + sublinear zoom)
      const solidGeom = new THREE.BufferGeometry();
      solidGeom.setAttribute("position", positionAttr);
      solidGeom.setAttribute("aColor", colorAttr);
      solidGeom.setAttribute("aVisible", solidVisibleAttr);
      solidGeom.setAttribute("aSize", solidSizeAttr);

      const solidMat = new THREE.ShaderMaterial({
        vertexShader: [
          "attribute vec3 aColor;",
          "attribute float aVisible;",
          "attribute float aSize;",
          "varying vec3 vColor;",
          "varying float vVisible;",
          "varying float vDepthCue;",
          "void main() {",
          "  vColor = aColor;",
          "  vVisible = aVisible;",
          "  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);",
          "  float dist = max(1.6, -mvPosition.z);",
          "  float scale = clamp(pow(6.5 / dist, 0.42), 0.75, 1.6);",
          "  vDepthCue = clamp(1.12 - (dist - 4.2) * 0.075, 0.64, 1.08);",
          "  gl_PointSize = aVisible > 0.5 ? aSize * scale : 0.0;",
          "  gl_Position = projectionMatrix * mvPosition;",
          "}",
        ].join("\n"),
        fragmentShader: [
          "varying vec3 vColor;",
          "varying float vVisible;",
          "varying float vDepthCue;",
          "void main() {",
          "  if (vVisible < 0.5) discard;",
          "  vec2 p = (gl_PointCoord - vec2(0.5)) * 2.0;",
          "  float r2 = dot(p, p);",
          "  if (r2 > 0.92) discard;",
          "  // Sphere-impostor normal & soft key light (natural edge separation without black rim)",
          "  float z = sqrt(max(0.0, 1.0 - r2));",
          "  vec3 normal = normalize(vec3(p.x, -p.y, z));",
          "  float diffuse = clamp(dot(normal, normalize(vec3(-0.35, 0.45, 0.82))), 0.0, 1.0);",
          "  float shade = (0.68 + 0.42 * diffuse) * vDepthCue;",
          "  vec3 col = min(vec3(1.0), vColor * shade);",
          "  gl_FragColor = vec4(col, 1.0);",
          "}",
        ].join("\n"),
        transparent: false,
        depthTest: true,
        depthWrite: true,
      });

      solidPoints = new THREE.Points(solidGeom, solidMat);
      scene.add(solidPoints);

      // 2) Translucent dimmed context layer (depthTest true, depthWrite false)
      const dimGeom = new THREE.BufferGeometry();
      dimGeom.setAttribute("position", positionAttr);
      dimGeom.setAttribute("aColor", colorAttr);
      dimGeom.setAttribute("aAlpha", dimAlphaAttr);
      dimGeom.setAttribute("aSize", dimSizeAttr);

      const dimMat = new THREE.ShaderMaterial({
        vertexShader: [
          "attribute vec3 aColor;",
          "attribute float aAlpha;",
          "attribute float aSize;",
          "varying vec3 vColor;",
          "varying float vAlpha;",
          "void main() {",
          "  vColor = aColor;",
          "  vAlpha = aAlpha;",
          "  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);",
          "  float scale = clamp(pow(6.5 / max(1.6, -mvPosition.z), 0.42), 0.75, 1.5);",
          "  gl_PointSize = aAlpha > 0.01 ? aSize * scale : 0.0;",
          "  gl_Position = projectionMatrix * mvPosition;",
          "}",
        ].join("\n"),
        fragmentShader: [
          "varying vec3 vColor;",
          "varying float vAlpha;",
          "void main() {",
          "  if (vAlpha <= 0.01) discard;",
          "  float d = length(gl_PointCoord - vec2(0.5));",
          "  if (d > 0.48) discard;",
          "  float disc = 1.0 - smoothstep(0.34, 0.48, d);",
          "  gl_FragColor = vec4(vColor, disc * vAlpha);",
          "}",
        ].join("\n"),
        transparent: true,
        depthTest: true,
        depthWrite: false,
      });

      dimmedPoints = new THREE.Points(dimGeom, dimMat);
      scene.add(dimmedPoints);

      updatePositions();
      applySelectionStyles();
    }

    function setSelection(idSet) {
      selectedIndices = idSet instanceof Set ? idSet : new Set();
      if (hoveredIndex >= 0 && !selectedIndices.has(hoveredIndex)) {
        clearHoverState();
      }
      if (lockedIndex >= 0 && !selectedIndices.has(lockedIndex)) {
        clearTrack();
      } else {
        applySelectionStyles();
      }
      container.setAttribute(
        "aria-label",
        `Interactive 3D Earth globe with ${formatNumber(selectedIndices.size)} orbital objects highlighted`
      );
    }

    // True Earth-sphere occlusion check: returns true if the segment from camera C
    // to satellite P intersects the Earth sphere (radius ~0.995) at the origin.
    function isOccludedByEarth(cx, cy, cz, px, py, pz) {
      const dx = px - cx;
      const dy = py - cy;
      const dz = pz - cz;
      const lenSq = dx * dx + dy * dy + dz * dz;
      if (lenSq < 1e-8) {
        return false;
      }
      let t = -(cx * dx + cy * dy + cz * dz) / lenSq;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
      const qx = cx + t * dx;
      const qy = cy + t * dy;
      const qz = cz + t * dz;
      return qx * qx + qy * qy + qz * qz < 0.99;
    }

    // Screen-space pixel-accurate picking with Earth occlusion and Z-buffer tie-breaking
    function pickObject(clientX, clientY, isTouch) {
      if (!positionAttr || !selectedIndices.size) {
        return -1;
      }
      const rect = renderer.domElement.getBoundingClientRect();
      const mouseX = clientX - rect.left;
      const mouseY = clientY - rect.top;
      const maxRadiusPx = isTouch ? 18 : 9;

      const cx = camera.position.x;
      const cy = camera.position.y;
      const cz = camera.position.z;
      const arr = positionAttr.array;

      let bestIdx = -1;
      let bestDistPx = Infinity;
      let bestCamDistSq = Infinity;

      for (const i of selectedIndices) {
        const base = i * 3;
        const px = arr[base];
        const py = arr[base + 1];
        const pz = arr[base + 2];

        // Reject satellites hidden behind the Earth globe
        if (isOccludedByEarth(cx, cy, cz, px, py, pz)) {
          continue;
        }

        projVec.set(px, py, pz).project(camera);
        if (projVec.z < -1 || projVec.z > 1) {
          continue;
        }

        const sx = (projVec.x * 0.5 + 0.5) * rect.width;
        const sy = (-projVec.y * 0.5 + 0.5) * rect.height;
        const dPx = Math.hypot(sx - mouseX, sy - mouseY);
        if (dPx > maxRadiusPx) {
          continue;
        }

        const dx = px - cx;
        const dy = py - cy;
        const dz = pz - cz;
        const camDistSq = dx * dx + dy * dy + dz * dz;

        if (bestIdx < 0) {
          bestIdx = i;
          bestDistPx = dPx;
          bestCamDistSq = camDistSq;
        } else if (Math.abs(dPx - bestDistPx) < 2.8) {
          // Nearly overlapping on screen: pick the front-most satellite matching Z-buffer
          if (camDistSq < bestCamDistSq) {
            bestIdx = i;
            bestDistPx = dPx;
            bestCamDistSq = camDistSq;
          }
        } else if (dPx < bestDistPx) {
          bestIdx = i;
          bestDistPx = dPx;
          bestCamDistSq = camDistSq;
        }
      }

      return bestIdx;
    }

    function handlePointerMove(event) {
      if (event.pointerType === "touch") {
        return;
      }
      const idx = pickObject(event.clientX, event.clientY, false);
      setHoveredIndex(idx);
      if (idx < 0 || !objects[idx]) {
        tooltip.hidden = true;
        renderer.domElement.style.cursor = "grab";
        return;
      }
      const obj = objects[idx];
      renderer.domElement.style.cursor = "pointer";
      tooltip.innerHTML = [
        `<strong>${escapeHtml(obj.name)}</strong>`,
        `${escapeHtml(obj.orbit)} · ${formatNumber(Math.round(obj.altitude_km))} km · ${obj.inclination_deg.toFixed(1)}°`,
        `${escapeHtml(obj.category)} · ${escapeHtml(obj.owner)}`,
      ].join("<br>");
      tooltip.hidden = false;

      const rect = container.getBoundingClientRect();
      const left = Math.min(
        rect.width - 196,
        Math.max(10, event.clientX - rect.left + 14)
      );
      const top = Math.min(
        rect.height - 76,
        Math.max(10, event.clientY - rect.top - 12)
      );
      tooltip.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    }

    function handlePointerLeave() {
      clearHoverState();
    }

    function handlePointerDown(event) {
      pointerDownPos = { x: event.clientX, y: event.clientY };
      cameraTargetPos = null;
    }

    function handlePointerUp(event) {
      if (!pointerDownPos) {
        return;
      }
      const dx = event.clientX - pointerDownPos.x;
      const dy = event.clientY - pointerDownPos.y;
      pointerDownPos = null;
      if (Math.hypot(dx, dy) > 8) {
        return;
      }

      const isTouch = event.pointerType === "touch";
      const idx = pickObject(event.clientX, event.clientY, isTouch);
      if (idx >= 0 && objects[idx]) {
        if (idx === lockedIndex) {
          clearTrack();
          onClearSelect();
        } else {
          highlightOrbitTrack(idx);
          onSelect(objects[idx]);
        }
      } else if (lockedIndex >= 0) {
        clearTrack();
        onClearSelect();
      }
    }

    renderer.domElement.addEventListener("pointermove", handlePointerMove);
    renderer.domElement.addEventListener("pointerleave", handlePointerLeave);
    renderer.domElement.addEventListener("pointerdown", handlePointerDown);
    renderer.domElement.addEventListener("pointerup", handlePointerUp);

    function setCameraPreset(presetName) {
      const coords = CAMERA_PRESETS[presetName];
      if (!coords) {
        return;
      }
      cameraTargetPos = new THREE.Vector3(coords[0], coords[1], coords[2]);
    }

    function setPlaying(nextPlaying) {
      playing = Boolean(nextPlaying);
    }

    function setSpeed(multiplier) {
      speedMultiplier = Number(multiplier) || 1;
    }

    function resize() {
      if (disposed) {
        return;
      }
      const w = Math.max(container.clientWidth, 240);
      const h = Math.max(container.clientHeight, 220);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    }

    function animate(now) {
      if (disposed) {
        return;
      }
      rafId = window.requestAnimationFrame(animate);
      const dt = Math.min(0.05, Math.max(0, (now - lastTimestamp) / 1000));
      lastTimestamp = now;

      if (playing) {
        simTime += dt * speedMultiplier;
        earthMesh.rotation.y += dt * 0.04 * speedMultiplier;
        updatePositions();
      }

      if (cameraTargetPos) {
        camera.position.lerp(cameraTargetPos, 0.09);
        if (camera.position.distanceTo(cameraTargetPos) < 0.03) {
          camera.position.copy(cameraTargetPos);
          cameraTargetPos = null;
        }
      }

      controls.update();
      renderer.render(scene, camera);
    }

    rafId = window.requestAnimationFrame(animate);

    function dispose() {
      disposed = true;
      window.cancelAnimationFrame(rafId);
      renderer.domElement.removeEventListener("pointermove", handlePointerMove);
      renderer.domElement.removeEventListener("pointerleave", handlePointerLeave);
      renderer.domElement.removeEventListener("pointerdown", handlePointerDown);
      renderer.domElement.removeEventListener("pointerup", handlePointerUp);
      clearTrack();
      clearHoverState();
      if (solidPoints) {
        solidPoints.geometry.dispose();
        solidPoints.material.dispose();
      }
      if (dimmedPoints) {
        dimmedPoints.geometry.dispose();
        dimmedPoints.material.dispose();
      }
      hoverMarker.geometry.dispose();
      hoverMarker.material.dispose();
      lockedMarker.geometry.dispose();
      lockedMarker.material.dispose();
      earthTexture.dispose();
      controls.dispose();
      renderer.dispose();
    }

    return Object.freeze({
      setObjects,
      setSelection,
      setCameraPreset,
      setPlaying,
      setSpeed,
      clearTrack,
      highlightOrbitTrack,
      resize,
      dispose,
    });
  }

  window.Orbit3DView = Object.freeze({
    CAMERA_PRESETS,
    create: createOrbit3DView,
  });
})(window, document);
