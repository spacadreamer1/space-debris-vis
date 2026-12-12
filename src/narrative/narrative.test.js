const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function loadNarrativeModule() {
  const source = readFileSync(join(__dirname, "narrative.js"), "utf8");
  const window = {};
  const sandbox = {
    window,
    document: {
      querySelector() {
        return null;
      },
      addEventListener() {},
    },
    console,
    setTimeout,
    clearTimeout,
    fetch: async () => {
      throw new Error("Network is unavailable in this unit test.");
    },
  };

  vm.runInNewContext(source, sandbox, { filename: "narrative.js" });
  return window.NarrativeModule;
}

test("exposes the three narrative stages through window.NarrativeModule", () => {
  const narrative = loadNarrativeModule();

  assert.ok(narrative, "window.NarrativeModule should be defined");
  assert.deepEqual(
    Object.values(narrative.STAGES).map(({ start, end }) => [start, end]),
    [
      [1957, 1990],
      [2007, 2009],
      [2019, 2026],
    ]
  );
});

test("uses the published Scrollama browser bundle", () => {
  const narrative = loadNarrativeModule();

  assert.match(narrative.ASSETS.scrollama, /\/build\/scrollama\.min\.js$/);
});

test("formats collision stage statistics from pre-ASAT baseline (2006) to 2009", () => {
  const narrative = loadNarrativeModule();
  const yearly = [
    {
      year: 2006,
      active_satellites: 2292,
      debris_count: 12462,
      leo_count: 11622,
      meo_count: 1990,
      geo_count: 1142,
    },
    {
      year: 2009,
      active_satellites: 2451,
      debris_count: 18100,
      leo_count: 16991,
      meo_count: 2319,
      geo_count: 1241,
    },
  ];

  assert.equal(
    narrative.getStageStat(yearly, "collision"),
    "2006–2009: 14,754 → 20,551 tracked objects"
  );
});

test("builds a zero-baseline stacked chart with string category axis markers", () => {
  const narrative = loadNarrativeModule();
  const yearly = [
    {
      year: 1957,
      active_satellites: 2,
      debris_count: 0,
      leo_count: 2,
      meo_count: 0,
      geo_count: 0,
    },
    {
      year: 2007,
      active_satellites: 2337,
      debris_count: 16099,
      leo_count: 15184,
      meo_count: 2083,
      geo_count: 1169,
    },
    {
      year: 2009,
      active_satellites: 2451,
      debris_count: 18100,
      leo_count: 16991,
      meo_count: 2319,
      geo_count: 1241,
    },
    {
      year: 2026,
      active_satellites: 19061,
      debris_count: 16323,
      leo_count: 29882,
      meo_count: 3598,
      geo_count: 1904,
    },
  ];
  const events = [
    {
      id: "event_2007_fengyun",
      year: 2007,
      title: "2007 Anti-Satellite Missile Test",
      debris_generated: 3500,
      altitude_km: 865,
      description: "Test event.",
    },
    {
      id: "event_2009_collision",
      year: 2009,
      title: "2009 Iridium-Kosmos Collision",
      debris_generated: 2000,
      altitude_km: 789,
      description: "Test event.",
    },
  ];

  const option = narrative.buildChartOption(yearly, events, "collision");

  assert.equal(option.yAxis.min, 0);
  assert.equal(
    JSON.stringify(option.series.map(({ name, stack }) => [name, stack])),
    JSON.stringify([
      ["Debris & defunct", "objects"],
      ["Active satellites", "objects"],
    ])
  );
  assert.equal(
    JSON.stringify(
      option.series[0].markArea.data[0].map(({ xAxis }) => xAxis)
    ),
    JSON.stringify(["2007", "2009"])
  );
  assert.equal(
    JSON.stringify(option.series[0].markLine.data.map(({ xAxis }) => xAxis)),
    JSON.stringify(["2007", "2009"])
  );
  assert.equal(
    JSON.stringify(option.xAxis.data),
    JSON.stringify(["1957", "2007", "2009"])
  );
  const callouts = JSON.stringify(option.graphic);
  assert.match(callouts, /Anti-Satellite Missile Test/);
  assert.match(callouts, /Iridium-Kosmos Collision/);
});
