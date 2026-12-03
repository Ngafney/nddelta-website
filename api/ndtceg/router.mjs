/**
 * Vercel entry for the whole NDTC electronic-game API. A vercel.json rewrite
 * sends every /api/ndtceg/* request here with the sub-path in ?__path, as the
 * weekly games do (the preset won't route a catch-all to nested paths).
 */
import { nodeHandler } from "../../ndtceg/server/handler.js";

export default async function (req, res) {
  const url = new URL(req.url, "http://x");
  let route = url.searchParams.get("__path");
  if (route == null) route = url.pathname.replace(/^\/api\/ndtceg\/?/, "");
  route = route.replace(/^\/+/, "").replace(/\/+$/, "");
  return nodeHandler(req, res, route);
}
