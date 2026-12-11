import assert from "node:assert/strict";
import { test, describe } from "node:test";
import { readFileSync } from "node:fs";
import worker from "../src/worker.js";
import {
  escapeHtml,
  escapeJsonForScript,
  injectSeo,
  buildJsonLd,
  robotsTxt,
  sitemapXml,
  siteOrigin,
  normalizeItems,
} from "../src/seo.js";

const sample = {
  updated_at: "2026-12-11T20:00:00Z",
  items: [
    {
      title: 'Major <AWS> outage & "errors"',
      source: "Reuters",
      url: "https://example.com/a?x=1&y=2",
      published: "2026-12-11T19:30:00Z",
      category: "Cloud",
      major: true,
    },
    {
      title: "Power outages reported </script><script>alert(1)</script>",
      source: "WCTI",
      url: "https://example.com/b",
      published: "2026-12-11T18:00:00Z",
    },
    { title: "Bad link", source: "X", url: "javascript:alert(1)", published: "2026-12-11T18:00:00Z" },
  ],
};

const indexHtml = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");

describe("escaping", () => {
  test("escapeHtml escapes markup and quotes", () => {
    assert.equal(escapeHtml(`<a href="x">'&'</a>`), "&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
  });

  test("escapeJsonForScript prevents </script> breakouts", () => {
    const out = escapeJsonForScript(JSON.stringify({ t: "</script><b>&" }));
    assert.ok(!out.includes("</script>"));
    assert.ok(!out.includes("<"));
    assert.deepEqual(JSON.parse(out), { t: "</script><b>&" });
  });

  test("normalizeItems drops non-http URLs and infers category", () => {
    const items = normalizeItems(sample);
    assert.equal(items.length, 2);
    assert.equal(items[1].category, "Power");
  });
});

describe("injection", () => {
  const html = injectSeo(indexHtml, { origin: "https://outage-wire.example", payload: sample });

  test("no placeholders remain", () => {
    for (const m of ["<!--SEO_CANONICAL-->", "<!--SEO_JSONLD-->", "<!--SEO_HEADLINES-->", "<!--SEO_INITIAL-->", "{{ORIGIN}}"]) {
      assert.ok(!html.includes(m), m);
    }
  });

  test("canonical and social urls use origin", () => {
    assert.ok(html.includes('<link rel="canonical" href="https://outage-wire.example/">'));
    assert.ok(html.includes('<meta property="og:url" content="https://outage-wire.example/">'));
    assert.ok(html.includes('<meta property="og:image" content="https://outage-wire.example/og-image.png">'));
    assert.ok(html.includes('<meta name="twitter:image" content="https://outage-wire.example/og-image.png">'));
  });

  test("crawlable headlines are escaped and linked", () => {
    assert.ok(html.includes("Major &lt;AWS&gt; outage &amp; &quot;errors&quot;"));
    assert.ok(html.includes('href="https://example.com/a?x=1&amp;y=2"'));
    assert.ok(!html.includes("<AWS>"));
    assert.ok(!html.includes("<h2></h2>"));
    assert.ok(!/Loading headlines/.test(html));
    assert.equal((html.match(/<article class="seo-item">/g) || []).length, 2);
  });

  test("initial data is embedded safely", () => {
    const m = html.match(/window\.__INITIAL_HEADLINES__=(.*?)<\/script>/s);
    assert.ok(m);
    assert.ok(!m[1].includes("</script"));
    const data = JSON.parse(m[1]);
    assert.equal(data.items.length, 2);
    assert.equal(data.updated_at, sample.updated_at);
  });

  test("JSON-LD has WebSite, CollectionPage, ItemList and no NewsArticle", () => {
    const m = html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s);
    assert.ok(m);
    const ld = JSON.parse(m[1]);
    const types = ld["@graph"].map((n) => n["@type"]);
    assert.deepEqual(types, ["WebSite", "CollectionPage", "ItemList"]);
    assert.ok(!m[1].includes("NewsArticle"));
    const list = ld["@graph"][2];
    assert.equal(list.numberOfItems, 2);
    assert.equal(list.itemListElement[0].position, 1);
    assert.equal(list.itemListElement[0].datePublished, "2026-12-11T19:30:00Z");
    assert.equal(list.itemListElement[0].publisher.name, "Reuters");
  });

  test("page without data still renders canonical and empty state", () => {
    const empty = injectSeo(indexHtml, { origin: "https://x.test", payload: null });
    assert.ok(empty.includes('<link rel="canonical" href="https://x.test/">'));
    assert.ok(empty.includes("No recent outage headlines"));
    assert.ok(!empty.includes("__INITIAL_HEADLINES__="));
  });

  test("static template has h1, no empty h2, and popup title is a p", () => {
    assert.ok(indexHtml.includes("<h1>Live Internet, Cloud, Power &amp; Service Outage Headlines</h1>"));
    assert.ok(indexHtml.includes('<p class="card-title" id="popup-title">'));
    assert.ok(!/<h2[^>]*>\s*<\/h2>/.test(indexHtml));
    assert.ok(indexHtml.includes("css/style.css?v=6") && indexHtml.includes("js/app.js?v=6"));
  });
});

describe("origin", () => {
  test("SITE_URL wins and trailing slash is trimmed", () => {
    assert.equal(siteOrigin({ SITE_URL: "https://outage.example/" }, "https://other.test/"), "https://outage.example");
    assert.equal(siteOrigin({}, "https://other.test/path?q=1"), "https://other.test");
  });
});

describe("robots and sitemap", () => {
  test("robots.txt content", () => {
    assert.equal(
      robotsTxt("https://outage.example"),
      "User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /data/\n\nSitemap: https://outage.example/sitemap.xml\n"
    );
  });

  test("sitemap.xml includes lastmod", () => {
    const xml = sitemapXml("https://outage.example", "2026-12-11T20:00:00Z");
    assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
    assert.ok(xml.includes("<loc>https://outage.example/</loc>"));
    assert.ok(xml.includes("<lastmod>2026-12-11T20:00:00Z</lastmod>"));
    assert.ok(!sitemapXml("https://outage.example", "").includes("<lastmod>"));
  });
});

function mockEnv({ kv = null, assets = {} } = {}) {
  const store = { latest: kv };
  return {
    HEADLINES: {
      get: async (k) => store[k] ?? null,
      put: async (k, v) => {
        store[k] = v;
      },
    },
    ASSETS: {
      fetch: async (req) => {
        const path = new URL(req.url).pathname;
        if (path in assets) return new Response(assets[path], { status: 200 });
        return new Response("not found", { status: 404 });
      },
    },
  };
}

describe("worker responses", () => {
  test("GET / injects SEO into index.html", async () => {
    const env = mockEnv({ kv: JSON.stringify(sample), assets: { "/index.html": indexHtml } });
    const res = await worker.fetch(new Request("https://outage.example/"), env);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type"), /text\/html/);
    const html = await res.text();
    assert.ok(html.includes('<link rel="canonical" href="https://outage.example/">'));
    assert.ok(html.includes("Major &lt;AWS&gt; outage"));
  });

  test("GET / uses SITE_URL when set", async () => {
    const env = mockEnv({ kv: JSON.stringify(sample), assets: { "/index.html": indexHtml } });
    env.SITE_URL = "https://custom.example/";
    const html = await (await worker.fetch(new Request("https://outage.example/index.html"), env)).text();
    assert.ok(html.includes('<link rel="canonical" href="https://custom.example/">'));
  });

  test("robots.txt and sitemap.xml responses", async () => {
    const env = mockEnv({ kv: JSON.stringify(sample) });
    const r = await worker.fetch(new Request("https://outage.example/robots.txt"), env);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("content-type"), "text/plain; charset=utf-8");
    assert.ok((await r.text()).includes("Sitemap: https://outage.example/sitemap.xml"));

    const s = await worker.fetch(new Request("https://outage.example/sitemap.xml"), env);
    assert.equal(s.status, 200);
    assert.equal(s.headers.get("content-type"), "application/xml; charset=utf-8");
    assert.ok((await s.text()).includes("<lastmod>2026-12-11T20:00:00Z</lastmod>"));
  });

  test("/api/headlines is noindex", async () => {
    const env = mockEnv({ kv: JSON.stringify(sample) });
    const res = await worker.fetch(new Request("https://outage.example/api/headlines"), env);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("x-robots-tag"), "noindex");
  });

  test("_headers marks /data/* noindex", () => {
    const h = readFileSync(new URL("../public/_headers", import.meta.url), "utf8");
    assert.match(h, /\/data\/\*\s*\n\s*Cache-Control: no-cache\s*\n\s*X-Robots-Tag: noindex/);
  });
});
