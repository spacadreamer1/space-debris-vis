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

  assert.match(
    narrative.ASSETS.scrollama,
    /\/build\/scrollama\.min\.js$/
  );
});

test("formats stage statistics from the processed yearly data", () => {
  const narrative = loadNarrativeModule();
  const yearly = [
    {
      year: 2007,
      active_satellites: 3643,
      debris_count: 19165,
      leo_count: 19556,
      meo_count: 2312,
      geo_count: 940,
    },
    {
      year: 2009,
      active_satellites: 3822,
      debris_count: 18737,
      leo_count: 18999,
      meo_count: 2557,
      geo_count: 1003,
    },
  ];

  assert.equal(
    narrative.getStageStat(yearly, "collision"),
    "22,808 → 22,559 tracked objects"
  );
});

test("builds a zero-baseline stacked chart and highlights collision years", () => {
  const narrative = loadNarrativeModule();
  const yearly = [
    {
      year: 1957,
      active_satellites: 2,
      debris_count: 5,
      leo_count: 7,
      meo_count: 0,
      geo_count: 0,
    },
    {
      year: 2007,
      active_satellites: 3100,
      debris_count: 10300,
      leo_count: 10533,
      meo_count: 1259,
      geo_count: 1608,
    },
    {
      year: 2009,
      active_satellites: 3300,
      debris_count: 12600,
      leo_count: 12434,
      meo_count: 1558,
      geo_count: 1908,
    },
    {
      year: 2026,
      active_satellites: 12800,
      debris_count: 30100,
      leo_count: 39468,
      meo_count: 1287,
      geo_count: 2145,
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
      ["Debris", "objects"],
      ["Active satellites", "objects"],
    ])
  );
  assert.equal(
    JSON.stringify(
      option.series[0].markArea.data[0].map(({ xAxis }) => xAxis)
    ),
    JSON.stringify([2007, 2009])
  );
  assert.equal(
    JSON.stringify(option.series[0].markLine.data.map(({ xAxis }) => xAxis)),
    JSON.stringify([2007, 2009])
  );
  assert.equal(
    JSON.stringify(option.xAxis.data),
    JSON.stringify([1957, 2007, 2009])
  );
  const callouts = JSON.stringify(option.graphic);
  assert.match(callouts, /2007 ASAT/);
  assert.match(callouts, /2009 collision/);
});
