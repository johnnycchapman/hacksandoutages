/**
 * SEO helpers: HTML escaping, server-side headline markup, JSON-LD,
 * robots.txt and sitemap.xml. Pure functions so they can be unit tested in Node.
 */

import { inferCategory, isMajor } from "./headlines.js";

export const SITE_NAME = "Outage Wire";
export const SITE_TITLE = "Outage Wire: Live Internet, Cloud & Power Outage Headlines";
export const SITE_DESCRIPTION =
  "Track live internet, cloud, power, and major service outage headlines in one ticker. Updated four times daily at 9 AM, 12 PM, 5 PM, and 9 PM ET.";

export function escapeHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Escape a JSON string for safe embedding inside a <script> element. */
export function escapeJsonForScript(json) {
  return String(json)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export function normalizeOrigin(value) {
  return String(value || "").trim().replace(/\/+$/, "");
}

export function siteOrigin(env, requestUrl) {
  const configured = env && env.SITE_URL ? normalizeOrigin(env.SITE_URL) : "";
  if (configured) return configured;
  return new URL(requestUrl).origin;
}

/** Only allow http(s) links into href attributes. */
export function safeUrl(url) {
  const s = String(url || "").trim();
  return /^https?:\/\//i.test(s) ? s : "";
}

export function normalizeItems(payload) {
  const raw = payload && Array.isArray(payload.items) ? payload.items : [];
  return raw
    .filter((it) => it && it.title && safeUrl(it.url))
    .map((it) => {
      const source = it.source || "Unknown";
      return {
        title: String(it.title),
        source,
        url: safeUrl(it.url),
        published: it.published || "",
        category: it.category || inferCategory(String(it.title), source),
        major: typeof it.major === "boolean" ? it.major : isMajor(String(it.title)),
      };
    });
}

function formatTimestamp(iso) {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return "";
  const parts = {};
  for (const p of new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(d)) {
    if (p.type !== "literal") parts[p.type] = p.value;
  }
  return `${parts.month} ${parts.day}, ${parts.year}, ${parts.hour}:${parts.minute} ${String(parts.dayPeriod || "").toUpperCase()} ET`;
}

/** Crawlable list of headlines placed inside #feed before the ticker hydrates. */
export function renderHeadlineList(items) {
  if (!items.length) {
    return '<p class="state">No recent outage headlines in the last 48 hours.</p>';
  }
  const rows = items
    .map((it) => {
      const when = formatTimestamp(it.published);
      const time = it.published
        ? `<time datetime="${escapeHtml(it.published)}">${escapeHtml(when)}</time>`
        : "";
      return (
        '<li><article class="seo-item">' +
        `<a href="${escapeHtml(it.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(it.title)}</a>` +
        '<p class="seo-meta">' +
        `<span>${escapeHtml(it.source)}</span> · <span>${escapeHtml(it.category)}</span>` +
        (time ? " · " + time : "") +
        (it.major ? " · <span>Major</span>" : "") +
        "</p></article></li>"
      );
    })
    .join("\n");
  return (
    '<section class="seo-headlines" aria-label="Latest outage headlines">' +
    '<h2 class="seo-heading">Latest outage headlines</h2>' +
    `<ol class="seo-list">\n${rows}\n</ol></section>`
  );
}

export function buildJsonLd(origin, payload, items) {
  const home = origin + "/";
  const updated = payload && payload.updated_at ? payload.updated_at : undefined;
  const list = {
    "@type": "ItemList",
    "@id": home + "#headlines",
    name: "Latest outage headlines",
    numberOfItems: items.length,
    itemListOrder: "https://schema.org/ItemListOrderDescending",
    itemListElement: items.map((it, i) => {
      const entry = {
        "@type": "ListItem",
        position: i + 1,
        name: it.title,
        url: it.url,
      };
      if (it.published) entry.datePublished = it.published;
      if (it.source) entry.publisher = { "@type": "Organization", name: it.source };
      return entry;
    }),
  };
  const page = {
    "@type": "CollectionPage",
    "@id": home + "#webpage",
    url: home,
    name: SITE_TITLE,
    description: SITE_DESCRIPTION,
    isPartOf: { "@id": home + "#website" },
    mainEntity: { "@id": home + "#headlines" },
    inLanguage: "en",
  };
  if (updated) page.dateModified = updated;
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        "@id": home + "#website",
        url: home,
        name: SITE_NAME,
        description: SITE_DESCRIPTION,
        inLanguage: "en",
      },
      page,
      list,
    ],
  };
}

function replaceMarker(html, marker, replacement) {
  if (!html.includes(marker)) return html;
  return html.split(marker).join(replacement);
}

/**
 * Inject SEO tags, structured data, crawlable headlines and initial data
 * into the static index.html using explicit placeholder comments.
 */
export function injectSeo(html, { origin, payload }) {
  const items = normalizeItems(payload);
  const home = origin + "/";
  const image = origin + "/og-image.png";

  let out = html;
  out = replaceMarker(
    out,
    "<!--SEO_CANONICAL-->",
    `<link rel="canonical" href="${escapeHtml(home)}">`
  );
  out = replaceMarker(out, "{{ORIGIN}}", escapeHtml(origin));
  out = replaceMarker(
    out,
    "<!--SEO_JSONLD-->",
    '<script type="application/ld+json">' +
      escapeJsonForScript(JSON.stringify(buildJsonLd(origin, payload, items))) +
      "</script>"
  );
  out = replaceMarker(out, "<!--SEO_HEADLINES-->", renderHeadlineList(items));

  const initial = payload && Array.isArray(payload.items)
    ? { updated_at: payload.updated_at || null, items }
    : null;
  out = replaceMarker(
    out,
    "<!--SEO_INITIAL-->",
    initial
      ? '<script id="initial-headlines">window.__INITIAL_HEADLINES__=' +
          escapeJsonForScript(JSON.stringify(initial)) +
          "</script>"
      : ""
  );
  // og:image / twitter:image use {{ORIGIN}} too; ensure image path is present.
  void image;
  return out;
}

export function robotsTxt(origin) {
  return [
    "User-agent: *",
    "Allow: /",
    "Disallow: /api/",
    "Disallow: /data/",
    "",
    `Sitemap: ${origin}/sitemap.xml`,
    "",
  ].join("\n");
}

export function sitemapXml(origin, lastmod) {
  const mod = lastmod && !Number.isNaN(new Date(lastmod).getTime()) ? lastmod : "";
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    "  <url>\n" +
    `    <loc>${escapeHtml(origin + "/")}</loc>\n` +
    (mod ? `    <lastmod>${escapeHtml(mod)}</lastmod>\n` : "") +
    "  </url>\n" +
    "</urlset>\n"
  );
}
