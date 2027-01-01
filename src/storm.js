// Storm risk for a place over the next hours: NOAA GFS forecast plus official warnings.
import { geocode } from "./geocode.js";
import { forecast, GUST_FACTOR } from "./gfs.js";
import { warnings } from "./warnings.js";

const HOUR = 3600e3;
const clamp = (x) => Math.max(0, Math.min(1, x));
const LEVELS = [[0.75, "severe"], [0.5, "high"], [0.25, "moderate"], [0, "low"]];
const levelOf = (s) => LEVELS.find(([t]) => s >= t)[1];

// Location and window read from a plain-language question, when the structured params are absent.
export function readQuestion(text) {
  const t = String(text || "").trim();
  let hours = null;
  const n = t.match(/(?:next|coming|within|over)\s+(\d{1,3})\s*(hours?|hrs?|h|days?|d)\b/i);
  if (n) hours = Number(n[1]) * (/^d/i.test(n[2]) ? 24 : 1);
  else if (/\btonight\b/i.test(t)) hours = 12;
  else if (/\btomorrow\b/i.test(t)) hours = 48;
  else if (/\bweekend\b/i.test(t)) hours = 72;
  else if (/\b(this|next)\s+week\b/i.test(t)) hours = 120;
  else if (/\b(right now|currently|at the moment|today)\b/i.test(t)) hours = 12;
  const stop = /\s+(?:right now|now|today|tonight|tomorrow|this|next|over the|in the next|within|during|currently|at the moment|on|by|before|after|from|between|\d{4}-\d{2})\b.*$/i;
  const m = t.match(/\b(?:for|in|at|near|over|around|across|hit|reach|affect|toward|towards)\s+([A-Z0-9][^?.!;]*?)(?=[?.!;]|$)/);
  let location = m ? m[1].replace(stop, "").replace(/^the\s+/i, "").trim() : null;
  if (location && /^(the|a|an|any|storm|storms|wind|winds)$/i.test(location)) location = null;
  return { location, hours };
}

function score(fc, warns) {
  const parts = {
    wind: clamp(((fc.peak_gust_kmh ?? 0) - 30) / 90),
    rain: clamp(Math.max((fc.precipitation_mm ?? 0) / 100, (fc.max_rain_3h_mm ?? 0) / 40)),
    thunder: fc.thunder_steps ? clamp(0.3 + 0.1 * fc.thunder_steps) : 0,
    warnings: warns.list.length ? warns.list[0].weight : 0,
  };
  const s = Math.max(...Object.values(parts));
  const driver = Object.entries(parts).sort((a, b) => b[1] - a[1])[0][0];
  return { score: +s.toFixed(3), parts, driver };
}

function sentence(place, hours, fc, warns, risk, level, from, to) {
  const w = warns.list[0];
  const warnText = warns.list.length
    ? `${warns.list.length} official warning${warns.list.length > 1 ? "s" : ""} in effect, the strongest ${w.event} (${w.source}).`
    : `No official storm or severe-weather warning covers it in this window (feeds read: ${warns.read.join(", ") || "none"}).`;
  const thunder = fc.thunder_steps ? ` Thunderstorms are possible (unstable air with rain in ${fc.thunder_steps} of the forecast steps).` : "";
  return `Storm risk for ${place.name} over the next ${hours} hours (${from} to ${to} UTC) is ${level} (${risk}): peak gusts about ${fc.peak_gust_kmh} km/h and ${fc.precipitation_mm} mm of rain forecast by NOAA GFS (${fc.cycle} run).${thunder} ${warnText}`;
}

export async function stormAlert({ location, window_hours, query }, now = new Date()) {
  const fromText = readQuestion(query || location);
  const placeText = (location && !/\?/.test(location) && location.length < 80 ? location : fromText.location) || location;
  let hours = Number(window_hours) || fromText.hours || 24;
  hours = Math.max(1, Math.min(120, Math.round(hours)));
  const place = await geocode(placeText);
  if (!place) {
    return {
      location: placeText || null, risk_score: null, risk_level: null, peak_gust_kmh: null, precipitation_mm: null,
      window: `next ${hours} hours`, answered: false,
      answer: `Could not find a place called "${placeText}". Give a city, region or latitude and longitude.`,
      confidence: 0,
    };
  }
  const from = new Date(now), to = new Date(now.getTime() + hours * HOUR);
  const [fc, warns] = await Promise.all([forecast(place.lat, place.lon, hours, now), warnings(place, from, to)]);
  const { score: risk, parts, driver } = score(fc, warns);
  const level = levelOf(risk);
  const iso = (d) => d.toISOString().slice(0, 16);
  return {
    location: place.name,
    risk_score: risk,
    risk_level: level,
    peak_gust_kmh: fc.peak_gust_kmh,
    precipitation_mm: fc.precipitation_mm,
    window: `next ${hours} hours (${iso(from)} to ${iso(to)} UTC)`,
    answer: sentence(place, hours, fc, warns, risk, level, iso(from), iso(to)),
    confidence: warns.failed.length ? 0.7 : 0.85,
    risk_driver: driver,
    risk_parts: parts,
    peak_wind_kmh: fc.peak_wind_kmh,
    max_rain_3h_mm: fc.max_rain_3h_mm,
    thunderstorm_steps: fc.thunder_steps,
    alerts: warns.list,
    warning_feeds_read: warns.read,
    warning_feeds_failed: warns.failed,
    coordinates: { lat: place.lat, lon: place.lon },
    model: fc.model,
    model_cycle: fc.cycle,
    forecast_steps: fc.steps,
    method: `Risk is the largest of four parts, each 0 to 1: wind ((peak gust - 30) / 90 km/h), rain (window total / 100 mm or wettest 3 hours / 40 mm), thunder (0.3 + 0.1 per 3-hour step with CAPE of at least 1000 J/kg and 1 mm of rain) and the strongest official warning (NWS Extreme 1, Severe 0.8, Moderate 0.55; MeteoAlarm red 0.9, orange 0.7, yellow 0.45; Bureau of Meteorology cyclone 0.95, severe warning 0.8, else by stated severity; GDACS red 0.95, orange 0.75, green 0.4). Grades: low below 0.25, moderate below 0.5, high below 0.75, severe from 0.75. Peak gust is the larger of the GFS surface gust and ${GUST_FACTOR} times the 10 m wind.`,
    sources: [
      { name: "NOAA GFS 0.25 degree forecast via NOMADS", url: fc.source_url },
      ...warns.read.map((r) => ({ name: r, url: { NWS: "https://api.weather.gov/alerts/active", MeteoAlarm: "https://feeds.meteoalarm.org", BoM: "https://www.bom.gov.au/australia/warnings/", GDACS: "https://www.gdacs.org/xml/rss.xml" }[r] })),
      { name: place.source, url: null },
    ],
    as_of: now.toISOString(),
  };
}
