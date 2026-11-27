import {
  collectHeadlines,
  isRefreshHour,
  KV_KEY,
} from "./headlines.js";

const JSON_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-cache",
};

async function readLatest(env) {
  if (!env.HEADLINES) return null;
  return env.HEADLINES.get(KV_KEY);
}

async function writeLatest(env, payload) {
  const body = typeof payload === "string" ? payload : JSON.stringify(payload);
  await env.HEADLINES.put(KV_KEY, body);
  return body;
}

async function liveRefresh(env) {
  const payload = await collectHeadlines();
  const body = await writeLatest(env, payload);
  return body;
}

async function headlinesResponse(env) {
  try {
    let body = await readLatest(env);
    if (!body) {
      body = await liveRefresh(env);
    }
    return new Response(body, { status: 200, headers: JSON_HEADERS });
  } catch (err) {
    const message = err && err.message ? err.message : "Failed to load headlines";
    return new Response(JSON.stringify({ error: message }), {
      status: 502,
      headers: JSON_HEADERS,
    });
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/headlines") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return new Response("Method Not Allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
      }
      return headlinesResponse(env);
    }
    return env.ASSETS.fetch(request);
  },

  async scheduled(event, env) {
    // One cron expression covers EST and EDT UTC hours. Only write when
    // the local America/New_York hour is 9, 12, 17, or 21.
    if (!isRefreshHour(new Date())) {
      return;
    }
    await liveRefresh(env);
  },
};
