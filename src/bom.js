// Australian Bureau of Meteorology warnings: CAP files from the public FTP server, matched to the
// forecast district, city area or fire district that holds the place.
import { readFileSync } from "node:fs";
import { ftpSession } from "./ftp.js";

const HOST = "ftp.bom.gov.au", DIR = "/anon/gen/fwo";
const PREFIX = { NSW: "N", ACT: "N", VIC: "V", QLD: "Q", SA: "S", WA: "W", TAS: "T", NT: "D" };
const EVENTS = /storm|wind|gale|cyclone|thunder|rain|flood|snow|surge|hail|surf|tide|tsunami|fire/i;
const FRESH = 5 * 60e3;
const cache = new Map();
let areas = null;

const inRing = (x, y, ring) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i], [bx, by] = ring[j];
    if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
};

// Every district code that holds the point. Even-odd over an area's rings, so holes stay holes.
export function areasAt(lat, lon) {
  areas ??= JSON.parse(readFileSync(new URL("../data/bom-areas.json", import.meta.url)));
  return Object.keys(areas).filter((code) => areas[code].filter((ring) => inRing(lon, lat, ring)).length % 2 === 1);
}

const tag = (xml, name) => (xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`)) || [])[1]?.trim() ?? null;

function weight(headline, severity) {
  if (/cyclone|tsunami/i.test(headline)) return 0.95;
  if (/^(severe|extreme|major flood)/i.test(headline)) return 0.8;
  return { Extreme: 1, Severe: 0.8, Moderate: 0.55, Minor: 0.3 }[severity] ?? 0.45;
}

// Warnings in one CAP file that are current in [from, to] and cover any of the codes.
export function readCap(xml, codes, from, to) {
  if (tag(xml, "status") !== "Actual" || tag(xml, "msgType") === "Cancel") return [];
  const out = [];
  for (const [, info] of xml.matchAll(/<info>([\s\S]*?)<\/info>/g)) {
    const headline = tag(info, "headline") || "", event = tag(info, "event") || "";
    if (/^cancellation/i.test(headline) || !EVENTS.test(`${event} ${headline}`)) continue;
    const onset = tag(info, "onset") || tag(info, "effective"), ends = tag(info, "expires");
    if ((ends && new Date(ends) < from) || (onset && new Date(onset) > to)) continue;
    const hit = [...info.matchAll(/<area>([\s\S]*?)<\/area>/g)]
      .find(([, a]) => [...a.matchAll(/<value>([^<]+)<\/value>/g)].some(([, v]) => codes.includes(v.trim())));
    if (!hit) continue;
    const severity = tag(info, "severity");
    out.push({
      source: "Australian Bureau of Meteorology", event: headline || event, severity, headline,
      area: tag(hit[1], "areaDesc"), onset, ends, weight: weight(headline, severity),
      url: "https://www.bom.gov.au/australia/warnings/",
    });
  }
  return out;
}

async function files(letter) {
  const kept = cache.get(letter);
  if (kept && Date.now() - kept.at < FRESH) return kept.texts;
  const names = await withSession((ftp) => ftp.list(`${DIR}/ID${letter}*.cap.xml`));
  // One session a file: fetched side by side, the server's distance is paid once, not once a file.
  const texts = await Promise.all(names.map((n) => withSession((ftp) => ftp.read(`${DIR}/${n.split("/").pop()}`))));
  cache.set(letter, { at: Date.now(), texts });
  return texts;
}

async function withSession(run) {
  const ftp = await ftpSession(HOST, 12000);
  try { return await run(ftp); } finally { ftp.close(); }
}

export async function bom(place, from, to) {
  const codes = areasAt(place.lat, place.lon);
  const letter = PREFIX[codes[0]?.split("_")[0]];
  if (!letter) return [];
  return (await files(letter)).flatMap((xml) => readCap(xml, codes, from, to));
}
