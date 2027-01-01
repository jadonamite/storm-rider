// Place name or "lat,lon" to coordinates. Open-Meteo's geocoder (GeoNames), then OpenStreetMap Nominatim.

const UA = { "user-agent": "storm-rider/1.0 (weather miner)" };
const fold = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

const US_STATES = {
  al: "alabama", ak: "alaska", az: "arizona", ar: "arkansas", ca: "california", co: "colorado", ct: "connecticut",
  de: "delaware", fl: "florida", ga: "georgia", hi: "hawaii", id: "idaho", il: "illinois", in: "indiana", ia: "iowa",
  ks: "kansas", ky: "kentucky", la: "louisiana", me: "maine", md: "maryland", ma: "massachusetts", mi: "michigan",
  mn: "minnesota", ms: "mississippi", mo: "missouri", mt: "montana", ne: "nebraska", nv: "nevada", nh: "new hampshire",
  nj: "new jersey", nm: "new mexico", ny: "new york", nc: "north carolina", nd: "north dakota", oh: "ohio", ok: "oklahoma",
  or: "oregon", pa: "pennsylvania", ri: "rhode island", sc: "south carolina", sd: "south dakota", tn: "tennessee",
  tx: "texas", ut: "utah", vt: "vermont", va: "virginia", wa: "washington", wv: "west virginia", wi: "wisconsin",
  wy: "wyoming", dc: "district of columbia", pr: "puerto rico",
};
const AU_STATES = {
  nsw: "new south wales", vic: "victoria", qld: "queensland", sa: "south australia", tas: "tasmania",
  act: "australian capital territory", nt: "northern territory", wa: "western australia",
};
const ALIASES = { usa: "united states", us: "united states", uk: "united kingdom", uae: "united arab emirates" };

async function getJson(url, ms = 8000) {
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`${new URL(url).host} ${r.status}`);
  return r.json();
}

function parseCoords(text) {
  const m = String(text).match(/(-?\d{1,2}(?:\.\d+)?)\s*°?\s*([NS])?\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)\s*°?\s*([EW])?/i);
  if (!m) return null;
  let lat = Number(m[1]), lon = Number(m[3]);
  if (m[2] && /s/i.test(m[2])) lat = -Math.abs(lat);
  if (m[4] && /w/i.test(m[4])) lon = -Math.abs(lon);
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  if (!/^\s*-?\d/.test(text)) return null;
  return { name: `${lat.toFixed(3)}, ${lon.toFixed(3)}`, lat, lon, country_code: null, admin1: null, source: "coordinates" };
}

export function qualifierScore(hit, quals) {
  let s = 0;
  const fields = [hit.admin1, hit.admin2, hit.admin3, hit.country, hit.country_code].map(fold);
  for (const q0 of quals) {
    // An abbreviation can mean a US state or an Australian one ("WA"), so both are tried.
    const names = [ALIASES[q0], US_STATES[q0], AU_STATES[q0]].filter(Boolean);
    if (!names.length) names.push(q0);
    // Short codes such as "us" must match exactly: as substrings they hit "australia".
    const same = (f, q) => f === q || (f.length > 3 && q.length > 3 && (f.includes(q) || q.includes(f)));
    if (names.some((q) => fields.some((f) => f && same(f, q)))) s += 1;
  }
  return s;
}

async function geocodeOnce(text) {
  const raw = String(text || "").trim();
  if (!raw) return null;
  const c = parseCoords(raw);
  if (c) {
    try {
      const d = await getJson(`https://nominatim.openstreetmap.org/reverse?lat=${c.lat}&lon=${c.lon}&format=jsonv2&zoom=10&accept-language=en`, 5000);
      const a = d.address || {};
      c.country_code = (a.country_code || "").toUpperCase() || null;
      c.admin1 = a.state || a.region || null;
      c.admin2 = a.county || null;
      const town = a.city || a.town || a.village || a.municipality || a.county;
      if (town) c.name = `${town}${c.admin1 ? ", " + c.admin1 : ""} (${c.name})`;
    } catch { /* coordinates alone still work */ }
    return c;
  }
  const parts = raw.split(/\s*,\s*/).filter(Boolean);
  const name = parts[0];
  const quals = parts.slice(1).map(fold);
  try {
    const d = await getJson(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=20&language=en&format=json`);
    const hits = d.results || [];
    if (hits.length) {
      hits.sort((a, b) => qualifierScore(b, quals) - qualifierScore(a, quals) || (b.population || 0) - (a.population || 0));
      const h = hits[0];
      if (!quals.length || qualifierScore(h, quals) > 0) {
        return {
          name: [h.name, h.admin1, h.country].filter(Boolean).join(", "),
          lat: h.latitude, lon: h.longitude, country_code: h.country_code || null,
          admin1: h.admin1 || null, admin2: h.admin2 || null, timezone: h.timezone || null,
          source: "Open-Meteo geocoding (GeoNames)",
        };
      }
    }
  } catch { /* fall through to Nominatim */ }
  try {
    const d = await getJson(`https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(raw)}&format=jsonv2&limit=1&addressdetails=1&accept-language=en`);
    if (d[0]) {
      const a = d[0].address || {};
      return {
        name: d[0].display_name.split(",").slice(0, 3).join(",").trim(),
        lat: Number(d[0].lat), lon: Number(d[0].lon),
        country_code: (a.country_code || "").toUpperCase() || null,
        admin1: a.state || a.region || null, admin2: a.county || null, timezone: null,
        source: "OpenStreetMap Nominatim",
      };
    }
  } catch { /* no result */ }
  return null;
}

// Warning-zone names such as "Western And Central Hillsborough area of New Hampshire": the plain
// name first, then the name without compass words and "area of", then as a county.
const ZONE_WORDS = /\b(?:north|south|east|west|northern|southern|eastern|western|central|coastal|inland|interior|upper|lower|northeast|northwest|southeast|southwest|northeastern|northwestern|southeastern|southwestern|mountains?|lowlands?|and|of|the)\b/gi;

export async function geocode(text) {
  const raw = String(text || "").trim();
  const first = await geocodeOnce(raw);
  if (first) return first;
  const m = raw.match(/^(.*?)\s+(?:area|zone|region|portion|part)s?\s+of\s+(.+)$/i);
  const core = (m ? m[1] : raw).replace(ZONE_WORDS, " ").replace(/\s+/g, " ").trim();
  const where = m ? m[2].trim() : "";
  for (const t of [where ? `${core} County, ${where}` : null, where ? `${core}, ${where}` : null, core !== raw ? core : null]) {
    if (!t) continue;
    const hit = await geocodeOnce(t);
    if (hit) return { ...hit, name: `${raw} (${hit.name})` };
  }
  return null;
}
