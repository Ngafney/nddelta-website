const BASE = "/api/leadership/";

/** One request to the application's API. Errors carry .status and .code; a dead connection sets .network. */
export async function call(route, body, method = "POST") {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 12_000);
  try {
    const res = await fetch(BASE + route, {
      method,
      headers: { "Content-Type": "application/json" },
      body: method === "POST" ? JSON.stringify(body ?? {}) : undefined,
      signal: ctl.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const e = new Error(data.error || "Something went wrong.");
      e.status = res.status;
      e.code = data.code;
      throw e;
    }
    return data;
  } catch (e) {
    if (!e.status) e.network = true;
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
