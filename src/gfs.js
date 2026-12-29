// NOAA GFS 0.25-degree forecast at a point, from the NOMADS grib filter (keyless).
import { readGrib, nearest } from "./grib.js";

const BASE = "https://nomads.ncep.noaa.gov/cgi-bin/filter_gfs_0p25.pl";
const UA = { "user-agent": "storm-rider/1.0 (weather miner)" };
const HOUR = 3600e3;
// Sustained 10 m wind to peak gust, inside the WMO range for open terrain (1.4 to 2.0).
export const GUST_FACTOR = 1.6;
const pad = (n, w = 2) => String(n).padStart(w, "0");
const ymd = (d) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;

function url(cycle, step, box) {
  const hh = pad(cycle.getUTCHours());
  const q = new URLSearchParams({
    dir: `/gfs.${ymd(cycle)}/${hh}/atmos`,
    file: `gfs.t${hh}z.pgrb2.0p25.f${pad(step, 3)}`,
    var_GUST: "on", var_APCP: "on", var_CAPE: "on", var_UGRD: "on", var_VGRD: "on", lev_surface: "on", lev_10_m_above_ground: "on",
    subregion: "", toplat: box.top, bottomlat: box.bottom, leftlon: box.left, rightlon: box.right,
  });
  return `${BASE}?${q}`;
}

async function fetchGrib(u, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(12000) });
      if (r.status === 404) return null;
      if (r.ok) {
        const b = new Uint8Array(await r.arrayBuffer());
        if (b[0] === 0x47 && b[1] === 0x52) return b;
        return null; // NOMADS answers 200 with an HTML page when a file is not there yet
      }
    } catch { /* retry */ }
    await new Promise((res) => setTimeout(res, 400 * (i + 1)));
  }
  throw new Error("NOMADS did not answer");
}

function boxAround(lat, lon) {
  const lon360 = ((lon % 360) + 360) % 360;
  const left = Math.max(0, Math.min(359.5, lon360 - 0.2));
  return {
    top: Math.min(90, lat + 0.2).toFixed(2), bottom: Math.max(-90, lat - 0.2).toFixed(2),
    left: left.toFixed(2), right: Math.min(359.75, left + 0.4).toFixed(2), lon360,
  };
}

let cycleCache = null;
// Newest cycle whose files up to `lastStep` hours are published.
async function pickCycle(now, lastStep, box) {
  if (cycleCache && cycleCache.until > now.getTime() && cycleCache.lastStep >= lastStep) return cycleCache.cycle;
  const base = new Date(Math.floor((now.getTime() - 3.5 * HOUR) / (6 * HOUR)) * 6 * HOUR);
  for (let k = 0; k < 4; k++) {
    const cycle = new Date(base.getTime() - k * 6 * HOUR);
    const step = Math.ceil((now - cycle) / HOUR / 3) * 3 + lastStep;
    if (await fetchGrib(url(cycle, Math.min(step, 384), box))) {
      cycleCache = { cycle, lastStep, until: now.getTime() + 10 * 60e3 };
      return cycle;
    }
  }
  throw new Error("no recent GFS cycle is published on NOMADS");
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]); }
  }));
  return out;
}

// Peak gust, rain total and thunderstorm signal over the next `hours` at lat/lon.
export async function forecast(lat, lon, hours, now = new Date()) {
  const box = boxAround(lat, lon);
  const cycle = await pickCycle(now, hours, box);
  const h0 = (now - cycle) / HOUR;
  const first = Math.floor(h0 / 6) * 6;
  const last = Math.min(384, Math.ceil((h0 + hours) / 3) * 3);
  const steps = [];
  for (let s = first; s <= last; s += 3) steps.push(s);
  const files = await pool(steps, 6, async (s) => ({ s, b: await fetchGrib(url(cycle, s, box)) }));

  const cum = { 0: 0 };
  const rows = [];
  for (const { s, b } of files) {
    if (!b) continue;
    const msgs = readGrib(b);
    const at = (cat, num, pick) => msgs.find((m) => m.category === cat && m.number === num && pick(m));
    const gust = at(2, 22, () => true);
    const cape = at(7, 6, () => true);
    const u = at(2, 2, () => true), v = at(2, 3, () => true);
    const wind = u && v ? Math.hypot(nearest(u, lat, box.lon360), nearest(v, lat, box.lon360)) * 3.6 : null;
    const g = gust ? nearest(gust, lat, box.lon360) * 3.6 : null;
    const acc0 = at(1, 8, (m) => m.start === 0 && m.end === s);
    const bucket = at(1, 8, (m) => m.end === s && m.start > 0);
    if (acc0) cum[s] = nearest(acc0, lat, box.lon360);
    else if (bucket && cum[bucket.start] != null) cum[s] = cum[bucket.start] + nearest(bucket, lat, box.lon360);
    rows.push({
      step: s, valid: new Date(cycle.getTime() + s * HOUR).toISOString().slice(0, 16) + "Z",
      wind_kmh: wind == null ? null : +wind.toFixed(1),
      model_gust_kmh: g == null ? null : +g.toFixed(1),
      gust_kmh: g == null && wind == null ? null : +Math.max(g ?? 0, (wind ?? 0) * GUST_FACTOR).toFixed(1),
      cape: cape ? Math.round(nearest(cape, lat, box.lon360)) : null,
    });
  }
  for (const r of rows) {
    const prev = r.step - 3;
    r.rain_mm_3h = cum[r.step] != null && cum[prev] != null ? +Math.max(0, cum[r.step] - cum[prev]).toFixed(1) : null;
  }
  const inWindow = rows.filter((r) => r.step > h0 - 1.5 && r.step <= h0 + hours + 1.5);
  const start = Math.floor(h0 / 3) * 3;
  const end = last;
  const rain = cum[end] != null && cum[start] != null ? Math.max(0, cum[end] - cum[start]) : null;
  const gusts = inWindow.map((r) => r.gust_kmh).filter((v) => v != null);
  const thunder = inWindow.filter((r) => (r.cape ?? 0) >= 1000 && (r.rain_mm_3h ?? 0) >= 1).length;
  return {
    model: "NOAA GFS 0.25 degree",
    cycle: cycle.toISOString().slice(0, 13) + "Z",
    grid_point: { lat: +lat.toFixed(2), lon: +lon.toFixed(2) },
    peak_gust_kmh: gusts.length ? Math.max(...gusts) : null,
    peak_wind_kmh: Math.max(0, ...inWindow.map((r) => r.wind_kmh ?? 0)),
    precipitation_mm: rain == null ? null : +rain.toFixed(1),
    max_rain_3h_mm: Math.max(0, ...inWindow.map((r) => r.rain_mm_3h ?? 0)),
    thunder_steps: thunder,
    steps: inWindow,
    source_url: url(cycle, start, box),
  };
}
