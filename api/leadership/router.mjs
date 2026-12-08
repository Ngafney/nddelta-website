/**
 * Vercel entry for the board application's API (nddelta.com/leadership). A vercel.json
 * rewrite sends every /api/leadership/* request here with the sub-path in ?__path.
 */
import { nodeHandler } from "../../leadership/server/handler.js";

export default async function (req, res) {
  const url = new URL(req.url, "http://x");
  let route = url.searchParams.get("__path");
  if (route == null) route = url.pathname.replace(/^\/api\/leadership\/?/, "");
  route = route.replace(/^\/+/, "").replace(/\/+$/, "");
  return nodeHandler(req, res, route);
}
