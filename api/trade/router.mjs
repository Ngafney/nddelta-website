/**
 * Vercel entry for the trading floor's API (nddelta.com/trade). A vercel.json
 * rewrite sends every /api/trade/* request here with the sub-path in ?__path,
 * as the weekly games do.
 */
import { nodeHandler } from "../../trade/server/handler.js";

export default async function (req, res) {
  const url = new URL(req.url, "http://x");
  let route = url.searchParams.get("__path");
  if (route == null) route = url.pathname.replace(/^\/api\/trade\/?/, "");
  route = route.replace(/^\/+/, "").replace(/\/+$/, "");
  return nodeHandler(req, res, route);
}
