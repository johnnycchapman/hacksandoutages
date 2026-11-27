/**
 * Shared headline fetch/parse helpers for the Worker and for Node tests.
 * No DOMParser — a light regex RSS reader so this stays within the
 * Workers free-plan CPU budget (network wait is not billed as CPU).
 */

export const QUERIES = [
  "outage",
  "service outage OR down",
  "power outage",
  "internet outage OR AWS outage OR Azure outage",
];

export const WINDOW_MS = 48 * 60 * 60 * 1000;
export const MAX_ITEMS = 30;
export const TZ = "America/New_York";
export const SLOT_HOURS = [9, 12, 17, 21];
export const KV_KEY = "latest";

export const UA =
  "OutageWire/1.0 (+https://github.com/; headlines fetcher; compatible; public RSS only)";

export const CATEGORY_RULES = [
  {
    cat: "Cloud",
    re: /\b(aws|amazon web services|azure|microsoft azure|gcp|google cloud|oracle cloud|ibm cloud|cloudflare|fastly|akamai|heroku|digitalocean|ovh|linode|cloudfront|s3|ec2|cloud outage)\b/i,
  },
  {
    cat: "Power",
    re: /\b(power outages?|power cut|blackout|brownout|electricit|power grid|utility|substation|transformer|pg&?e|con ?ed|national grid|duke energy|dominion energy|without power|lost power|power is out|no power|transmission line)\b/i,
  },
  {
    cat: "Internet",
    re: /\b(internet|isp|broadband|fiber|wifi|wi-fi|dns|comcast|xfinity|spectrum|verizon fios|at&t internet|starlink|t-mobile home|optimum|cox communicat|centurylink|lumen|frontier communicat)\b/i,
  },
];

export const MAJOR_RE =
  /\b(major|widespread|nationwide|statewide|global|worldwide|massive|catastrophic|millions|hundreds of thousands|complete outage|total outage|entire (network|grid|region|service|system)|all services|blackout)\b/i;

export function inferCategory(title, source) {
  const hay = (title || "") + " " + (source || "");
  for (const rule of CATEGORY_RULES) {
    if (rule.re.test(hay)) return rule.cat;
  }
  return "Service";
}

export function isMajor(title) {
  return MAJOR_RE.test(title || "");
}

export function rssUrl(query) {
  const params = new URLSearchParams({
    q: query,
    hl: "en-US",
    gl: "US",
    ceid: "US:en",
  });
  return "https://news.google.com/rss/search?" + params.toString();
}

export function decodeEntities(str) {
  if (!str) return "";
  return str
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _;
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _;
    })
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

export function unwrapCdata(inner) {
  const trimmed = (inner || "").trim();
  const m = trimmed.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/);
  return m ? m[1] : trimmed;
}

export function tagValue(block, tag) {
  const re = new RegExp("<" + tag + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + tag + ">", "i");
  const m = block.match(re);
  if (!m) return "";
  return decodeEntities(unwrapCdata(m[1]).replace(/\s+/g, " ").trim());
}

export function parsePubDate(raw) {
  if (!raw) return null;
  const dt = new Date(raw.trim());
  if (Number.isNaN(dt.getTime())) return null;
  return dt;
}

export function toIso(date) {
  return date.toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function normalizeTitle(title) {
  const trimmed = title.replace(/\s+[-–—]\s+[^-–—]+$/, "").trim();
  return trimmed.replace(/\s+/g, " ").toLowerCase();
}

export function sourceFromTitle(title) {
  const parts = title.split(/\s+[-–—]\s+/);
  if (parts.length >= 2) {
    const last = parts[parts.length - 1].trim();
    if (last.length > 1 && last.length < 60) return last;
  }
  return "";
}

export function displayTitle(title, source) {
  if (!source) return title;
  for (const dash of [" - ", " – ", " — "]) {
    const suffix = dash + source;
    if (title.endsWith(suffix)) return title.slice(0, -suffix.length).trim();
  }
  return title;
}

export function parseRss(xml) {
  if (!xml) return [];
  const items = [];
  const re = /<item\b[^>]*>[\s\S]*?<\/item>/gi;
  let match;
  while ((match = re.exec(xml))) {
    const block = match[0];
    let title = tagValue(block, "title");
    const url = tagValue(block, "link");
    const publishedDt = parsePubDate(tagValue(block, "pubDate"));
    if (!title || !url || !publishedDt) continue;
    let source = tagValue(block, "source");
    if (!source) source = sourceFromTitle(title) || "Unknown";
    title = displayTitle(title, source);
    if (!title) continue;
    items.push({
      title,
      source,
      url,
      published: toIso(publishedDt),
      _published: publishedDt,
      _key: normalizeTitle(title),
    });
  }
  return items;
}

export function easternHour(date) {
  if (!date) date = new Date();
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TZ,
    hour: "2-digit",
    hour12: false,
    hourCycle: "h23",
  }).formatToParts(date);
  const raw = (parts.find((p) => p.type === "hour") || {}).value || "0";
  let hour = parseInt(raw, 10);
  if (hour === 24) hour = 0;
  return hour;
}

export function isRefreshHour(date) {
  return SLOT_HOURS.includes(easternHour(date || new Date()));
}

function publicItem(it) {
  return {
    title: it.title,
    source: it.source,
    url: it.url,
    published: it.published,
    category: inferCategory(it.title, it.source),
    major: isMajor(it.title),
  };
}

/**
 * Merge already-parsed feed items: last 48 hours, newest first, cap at 30.
 */
export function assemble(batches, now) {
  if (!now) now = new Date();
  const cutoff = now.getTime() - WINDOW_MS;
  const seen = new Set();
  const collected = [];
  for (const batch of batches) {
    for (const item of batch) {
      if (item._published.getTime() < cutoff) continue;
      if (seen.has(item._key)) continue;
      seen.add(item._key);
      collected.push(item);
    }
  }
  collected.sort((a, b) => b._published.getTime() - a._published.getTime());
  return collected.slice(0, MAX_ITEMS).map(publicItem);
}

export function payloadFromItems(items, now) {
  return {
    updated_at: toIso(now || new Date()),
    items,
  };
}

async function fetchText(url, fetcher) {
  const res = await fetcher(url, {
    headers: {
      "User-Agent": UA,
      Accept: "application/rss+xml, application/xml, text/xml, */*",
    },
  });
  if (!res.ok) throw new Error("HTTP " + res.status + " for " + url);
  return res.text();
}

async function fetchWithRetry(url, fetcher) {
  try {
    return await fetchText(url, fetcher);
  } catch (err) {
    return fetchText(url, fetcher);
  }
}

/**
 * Pull the four Google News RSS queries and return {updated_at, items}.
 * `fetcher` is injectable so tests can stub it; defaults to global fetch.
 */
export async function collectHeadlines(fetcher, now) {
  const doFetch = fetcher || fetch;
  const when = now || new Date();
  const settled = await Promise.allSettled(
    QUERIES.map(async (query) => {
      const xml = await fetchWithRetry(rssUrl(query), doFetch);
      return parseRss(xml);
    })
  );

  const batches = [];
  const errors = [];
  for (let i = 0; i < settled.length; i++) {
    const result = settled[i];
    if (result.status === "fulfilled") batches.push(result.value);
    else errors.push(QUERIES[i] + ": " + (result.reason && result.reason.message ? result.reason.message : result.reason));
  }

  const items = assemble(batches, when);
  if (!items.length && errors.length) {
    throw new Error("All RSS queries failed: " + errors.join("; "));
  }
  return payloadFromItems(items, when);
}
