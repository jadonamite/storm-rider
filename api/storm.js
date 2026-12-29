// Vercel function: the API under /v1/storm. The rewrite passes the sub-path as ?route=.
import { handle } from "../src/http.js";

export async function GET(request) {
  const url = new URL(request.url);
  const route = url.searchParams.get("route");
  if (route !== null) {
    url.searchParams.delete("route");
    url.pathname = route ? `/v1/storm/${route}` : "/v1/storm";
  }
  const r = await handle(new Request(url, request));
  return r ?? new Response("not found", { status: 404 });
}
export const OPTIONS = GET;
