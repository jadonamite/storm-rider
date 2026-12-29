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
