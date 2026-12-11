import {
  collectHeadlines,
  isRefreshHour,
  KV_KEY,
} from "./headlines.js";
import {
  injectSeo,
  robotsTxt,
  sitemapXml,
  siteOrigin,
} from "./seo.js";

const JSON_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-cache",
  "X-Robots-Tag": "noindex",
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

function parsePayload(body) {
  if (!body) return null;
  try {
    const data = JSON.parse(body);
    return data && Array.isArray(data.items) ? data : null;
  } catch (_) {
    return null;
  }
}

/**
 * Latest headlines for server rendering. Reads KV; if KV is empty, fetches
 * live and stores the result. Falls back to the seed file if both fail.
 */
async function latestForRender(env, request) {
  let payload = null;
  try {
    payload = parsePayload(await readLatest(env));
  } catch (err) {
    console.warn("KV read failed", err);
  }
  if (!payload) {
    try {
      payload = parsePayload(await liveRefresh(env));
    } catch (err) {
      console.warn("Live headline fetch failed", err);
    }
  }
  if (!payload && env.ASSETS) {
    try {
      const seedUrl = new URL("/data/headlines.json", request.url);
      const res = await env.ASSETS.fetch(new Request(seedUrl.toString()));
      if (res.ok) payload = parsePayload(await res.text());
    } catch (err) {
      console.warn("Seed read failed", err);
    }
  }
  return payload;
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

async function pageResponse(request, env) {
  const assetUrl = new URL("/index.html", request.url);
  const assetRes = await env.ASSETS.fetch(new Request(assetUrl.toString(), { method: "GET" }));
  if (!assetRes.ok) return assetRes;
  const html = await assetRes.text();
  const payload = await latestForRender(env, request);
  const origin = siteOrigin(env, request.url);
  const out = injectSeo(html, { origin, payload });
  const headers = new Headers(assetRes.headers);
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Cache-Control", "no-cache");
  headers.delete("Content-Length");
  headers.delete("ETag");
  return new Response(request.method === "HEAD" ? null : out, {
    status: 200,
    headers,
  });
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

    if (url.pathname === "/" || url.pathname === "/index.html") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return env.ASSETS.fetch(request);
      }
      return pageResponse(request, env);
    }

    if (url.pathname === "/robots.txt") {
      const origin = siteOrigin(env, request.url);
      return new Response(request.method === "HEAD" ? null : robotsTxt(origin), {
        status: 200,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "public, max-age=3600",
        },
      });
    }

    if (url.pathname === "/sitemap.xml") {
      const origin = siteOrigin(env, request.url);
      let lastmod = "";
      try {
        const payload = parsePayload(await readLatest(env));
        if (payload && payload.updated_at) lastmod = payload.updated_at;
      } catch (_) {
        /* omit lastmod */
      }
      return new Response(request.method === "HEAD" ? null : sitemapXml(origin, lastmod), {
        status: 200,
        headers: {
          "Content-Type": "application/xml; charset=utf-8",
          "Cache-Control": "public, max-age=3600",
        },
      });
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
