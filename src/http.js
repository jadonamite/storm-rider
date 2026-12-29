// Request handler for /v1/storm/*, shared by the Vercel function and the local server.
import { stormAlert } from "./storm.js";

const HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "access-control-allow-origin": "*",
  "cache-control": "public, max-age=300",
};
// Answers with a failed feed or no score are not cached, so the next call reads again.
const partial = (o) => o && "risk_score" in o && (o.risk_score == null || (o.warning_feeds_failed || []).length > 0);
const json = (obj, status = 200) => new Response(JSON.stringify(obj, null, 2), {
  status, headers: status !== 200 || partial(obj) ? { ...HEADERS, "cache-control": "no-store" } : HEADERS,
});

// One log line per question, so calls can be counted and traced in the host's logs.
function logCall(request, url, input, out, ms) {
  console.log(JSON.stringify({
    t: new Date().toISOString(), call: "storm", location: String(input.location || input.query || "").slice(0, 120),
    window_hours: input.window_hours || null, level: out.risk_level ?? null, ms,
    via: url.searchParams.get("via") || undefined, ua: (request.headers.get("user-agent") || "").slice(0, 80),
  }));
}

export async function handle(request) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...HEADERS, "access-control-allow-methods": "GET, OPTIONS" } });
  if (path === "/v1/storm/health") return json({ ok: true });
  if (path === "/v1/storm" ) return json({ service: "storm-rider", endpoints: ["/v1/storm/alert?location=Miami, Florida&window_hours=24", "/v1/storm/health"] });
  if (path !== "/v1/storm/alert") return null;
  const q = url.searchParams;
  const input = { location: q.get("location") || q.get("area") || q.get("place") || "", window_hours: q.get("window_hours") || q.get("hours"), query: q.get("query") || q.get("q") || "" };
  if (!input.location && !input.query) {
    return json({ location: null, risk_score: null, risk_level: null, peak_gust_kmh: null, precipitation_mm: null, window: null, answered: false, answer: "Pass location (a city, region or lat,lon) and optionally window_hours." });
  }
  const t0 = Date.now();
  try {
    const out = await stormAlert(input);
    logCall(request, url, input, out, Date.now() - t0);
    return json(out);
  } catch (err) {
    const out = { location: input.location || null, risk_score: null, risk_level: null, peak_gust_kmh: null, precipitation_mm: null, window: null, answered: false, answer: `Upstream data could not be read: ${String(err.message || err)}`, confidence: 0 };
    logCall(request, url, input, out, Date.now() - t0);
    return json(out, 502);
  }
}
