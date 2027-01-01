import { qualifierScore } from "../src/geocode.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readGrib, nearest } from "../src/grib.js";
import { readQuestion } from "../src/storm.js";

test("decodes a NOMADS cut-out the way eccodes does", () => {
  const msgs = readGrib(readFileSync(new URL("./fixtures/gfs-miami-f012.grb", import.meta.url)));
  const gust = msgs.find((m) => m.category === 2 && m.number === 22);
  assert.equal(gust.grid.ni, 3);
  assert.equal(gust.grid.la1, 25.5);
  assert.deepEqual(Array.from(gust.values.slice(0, 3)).map((v) => +v.toFixed(2)), [8.23, 7.23, 7.33]);
  const acc = msgs.find((m) => m.category === 1 && m.number === 8 && m.start === 0);
  assert.equal(acc.end, 12);
  assert.equal(+nearest(acc, 25.5, 280).toFixed(2), 0.13);
});

test("reads place and window from a question", () => {
  assert.deepEqual(readQuestion("Is there a hurricane warning in effect for Miami, Florida right now?"), { location: "Miami, Florida", hours: 12 });
  assert.deepEqual(readQuestion("Will high winds hit Chicago in the next 36 hours?"), { location: "Chicago", hours: 36 });
  assert.equal(readQuestion("Any storms expected in Lisbon tomorrow?").location, "Lisbon");
  assert.equal(readQuestion("storm risk near Makassar over the next 3 hours").hours, 3);
});

test("matches Bureau warnings to the district and skips cancellations", async () => {
  const { areasAt, readCap } = await import("../src/bom.js");
  const codes = areasAt(-27.47, 153.03);
  assert.ok(codes.some((c) => c.startsWith("QLD_PW")) && codes.some((c) => c.startsWith("QLD_ME")));
  const info = (headline) => `<info><event>Thunderstorm</event><severity>Unknown</severity><effective>2026-12-31T08:00:00+00:00</effective><expires>2026-12-31T11:00:00+00:00</expires><headline>${headline}</headline><area><areaDesc>Queensland</areaDesc><geocode><value>${codes[0]}</value></geocode></area></info>`;
  const cap = `<alert><status>Actual</status><msgType>Update</msgType>${info("Severe Thunderstorm Warning")}${info("Cancellation of Severe Thunderstorm Warning")}</alert>`;
  const from = new Date("2026-12-31T09:00:00Z"), to = new Date("2027-01-01T09:00:00Z");
  assert.equal(readCap(cap, codes, from, to).length, 1);
  assert.equal(readCap(cap, codes, from, to)[0].weight, 0.8);
  assert.equal(readCap(cap, ["NSW_PW001"], from, to).length, 0);
  assert.equal(readCap(cap, codes, new Date("2026-12-31T12:00:00Z"), to).length, 0);
});

test("matches a state qualifier without catching short country codes", () => {
  const albanyUs = { admin1: "New York", country: "United States", country_code: "US" };
  const albanyAu = { admin1: "Western Australia", country: "Australia", country_code: "AU" };
  for (const q of ["western australia", "wa"]) assert.equal(qualifierScore(albanyAu, [q]), 1);
  assert.equal(qualifierScore(albanyUs, ["western australia"]), 0);
  assert.equal(qualifierScore({ admin1: "Saskatchewan", country: "Canada", country_code: "CA" }, ["sa"]), 0);
  assert.equal(qualifierScore({ admin1: "South Australia", country: "Australia", country_code: "AU" }, ["sa"]), 1);
});
