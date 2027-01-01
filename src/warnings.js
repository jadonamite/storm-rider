// Official warnings near a place: US National Weather Service, MeteoAlarm (European met services),
// Australia's Bureau of Meteorology, GDACS.
import { bom } from "./bom.js";

const UA = { "user-agent": "storm-rider/1.0 (weather miner)", accept: "application/geo+json, application/json, */*" };
const fold = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

const NWS_AREAS = new Set(["US", "PR", "VI", "GU", "AS", "MP"]);
const METEOALARM = {
  AT: "austria", BE: "belgium", BA: "bosnia-herzegovina", BG: "bulgaria", HR: "croatia", CY: "cyprus", CZ: "czechia",
  DK: "denmark", EE: "estonia", FI: "finland", FR: "france", DE: "germany", GR: "greece", HU: "hungary", IS: "iceland",
  IE: "ireland", IL: "israel", IT: "italy", LV: "latvia", LT: "lithuania", LU: "luxembourg", MT: "malta", MD: "moldova",
  ME: "montenegro", NL: "netherlands", MK: "republic-of-north-macedonia", NO: "norway", PL: "poland", PT: "portugal",
  RO: "romania", RS: "serbia", SK: "slovakia", SI: "slovenia", ES: "spain", SE: "sweden", CH: "switzerland", UA: "ukraine",
  GB: "united-kingdom",
};

const SEVERITY = { Extreme: 1, Severe: 0.8, Moderate: 0.55, Minor: 0.3, Unknown: 0.2 };
const WEATHER_WORDS = /storm|wind|gale|hurricane|typhoon|cyclone|tornado|thunder|rain|flood|snow|blizzard|ice|squall|surge|tropical|winter|coastal|marine|hail|lightning|avalanche|dust/i;

async function get(url, ms = 7000) {
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`${new URL(url).host} ${r.status}`);
  return r;
}

const overlaps = (a0, a1, b0, b1) => (!a1 || a1 >= b0) && (!a0 || a0 <= b1);

async function nws(place, from, to) {
  const d = await (await get(`https://api.weather.gov/alerts/active?point=${place.lat.toFixed(4)},${place.lon.toFixed(4)}`)).json();
  return (d.features || []).map((f) => f.properties)
    .filter((p) => WEATHER_WORDS.test(p.event) && overlaps(new Date(p.onset || p.effective), new Date(p.ends || p.expires), from, to))
    .map((p) => ({
      source: "US National Weather Service", event: p.event, severity: p.severity, headline: p.headline,
      onset: p.onset || p.effective, ends: p.ends || p.expires, weight: SEVERITY[p.severity] ?? 0.2,
      url: p["@id"] || p.id,
    }));
}

async function meteoalarm(place, from, to) {
  const slug = METEOALARM[place.country_code];
  if (!slug) return [];
  const d = await (await get(`https://feeds.meteoalarm.org/api/v1/warnings/feeds-${slug}`)).json();
  const names = [place.name.split(",")[0], place.admin1, place.admin2].filter(Boolean).map(fold)
    .flatMap((n) => [n, n.replace(/ (district|municipality|county|region|province)$/, "")]);
  const out = [];
  for (const w of d.warnings || []) {
    const infos = w.alert?.info || [];
    const info = infos.find((i) => /^en/i.test(i.language || "")) || infos[0];
    if (!info) continue;
    const areas = (info.area || []).map((a) => a.areaDesc);
    const hit = areas.find((a) => names.some((n) => n.length > 2 && fold(a).includes(n)));
    if (!hit) continue;
    if (!overlaps(new Date(info.onset || info.effective), new Date(info.expires), from, to)) continue;
    const lvl = (info.parameter || []).find((p) => p.valueName === "awareness_level")?.value || "";
    const colour = (lvl.split(";")[1] || "").trim();
    out.push({
      source: `MeteoAlarm (${info.senderName || "national met service"})`, event: info.event, severity: info.severity,
      headline: info.headline, area: hit, onset: info.onset || info.effective, ends: info.expires,
      weight: { red: 0.9, orange: 0.7, yellow: 0.45 }[colour] ?? SEVERITY[info.severity] ?? 0.3, url: info.web || null,
    });
  }
  return out;
}

function km(a, b, c, d) {
  const R = 6371, r = Math.PI / 180;
  const x = Math.sin(((c - a) * r) / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin(((d - b) * r) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

async function gdacs(place) {
  const xml = await (await get("https://www.gdacs.org/xml/rss.xml")).text();
  const out = [];
  for (const item of xml.split("<item>").slice(1)) {
    const tag = (t) => (item.match(new RegExp(`<${t}>([^<]*)</${t}>`)) || [])[1];
    const type = tag("gdacs:eventtype");
    if (!["TC", "FL"].includes(type) || tag("gdacs:iscurrent") !== "true") continue;
    const lat = Number(tag("geo:lat")), lon = Number(tag("geo:long"));
    const bbox = (tag("gdacs:bbox") || "").split(/\s+/).map(Number); // lonmin lonmax latmin latmax
    const inBox = bbox.length === 4 && place.lon >= bbox[0] && place.lon <= bbox[1] && place.lat >= bbox[2] && place.lat <= bbox[3];
    const dist = km(place.lat, place.lon, lat, lon);
    if (!(inBox || dist <= (type === "TC" ? 600 : 150))) continue;
    const level = tag("gdacs:alertlevel");
    out.push({
      source: "GDACS (UN and European Commission disaster alerts)", event: tag("title"), severity: level,
      distance_km: Math.round(dist), weight: { Red: 0.95, Orange: 0.75, Green: 0.4 }[level] ?? 0.3,
      url: (tag("link") || "").replace(/&amp;/g, "&"),
    });
  }
  return out;
}

// Every warning that touches the place in [from, to], with which feeds were read and which failed.
export async function warnings(place, from, to) {
  const jobs = [["GDACS", () => gdacs(place)]];
  if (NWS_AREAS.has(place.country_code)) jobs.push(["NWS", () => nws(place, from, to)]);
  if (METEOALARM[place.country_code]) jobs.push(["MeteoAlarm", () => meteoalarm(place, from, to)]);
  if (place.country_code === "AU") jobs.push(["BoM", () => bom(place, from, to)]);
  const res = await Promise.allSettled(jobs.map(([, f]) => f()));
  const list = [], read = [], failed = [];
  res.forEach((r, i) => {
    if (r.status === "fulfilled") { list.push(...r.value); read.push(jobs[i][0]); }
    else failed.push(jobs[i][0]);
  });
  list.sort((a, b) => b.weight - a.weight);
  return { list, read, failed };
}
