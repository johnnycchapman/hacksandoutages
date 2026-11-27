import assert from "node:assert/strict";
import { test, describe } from "node:test";
import {
  parseRss,
  assemble,
  collectHeadlines,
  isRefreshHour,
  easternHour,
  inferCategory,
  isMajor,
  decodeEntities,
  tagValue,
  rssUrl,
  SLOT_HOURS,
  QUERIES,
} from "../src/headlines.js";

describe("decodeEntities / tagValue", () => {
  test("decodes named and numeric entities, with &amp; last", () => {
    assert.equal(decodeEntities("Tom &amp; Jerry"), "Tom & Jerry");
    assert.equal(decodeEntities("&lt;down&gt;"), "<down>");
    assert.equal(decodeEntities("&#39;quoted&#39;"), "'quoted'");
    assert.equal(decodeEntities("&#x27;hex&#x27;"), "'hex'");
    assert.equal(decodeEntities("&amp;lt;"), "&lt;");
  });

  test("unwraps CDATA in a title tag", () => {
    const block = "<item><title><![CDATA[Grid fails - Reuters]]></title></item>";
    assert.equal(tagValue(block, "title"), "Grid fails - Reuters");
  });
});

describe("parseRss", () => {
  test("extracts title, source, link, and pubDate from a Google-like item", () => {
    const xml = `<?xml version="1.0"?><rss><channel>
      <item>
        <title>Major AWS outage knocks services offline - Reuters</title>
        <link>https://example.com/aws</link>
        <pubDate>Thu, 26 Nov 2026 15:04:00 GMT</pubDate>
        <source url="https://www.reuters.com">Reuters</source>
      </item>
      <item>
        <title><![CDATA[Neighborhood power outages after storm - WCTI]]></title>
        <link>https://example.com/power</link>
        <pubDate>Thu, 26 Nov 2026 14:00:00 GMT</pubDate>
      </item>
      <item>
        <title>Too old to keep</title>
        <link>https://example.com/old</link>
        <pubDate>Mon, 23 Nov 2026 00:00:00 GMT</pubDate>
        <source>Archive</source>
      </item>
    </channel></rss>`;
    const items = parseRss(xml);
    assert.equal(items.length, 3);
    assert.equal(items[0].title, "Major AWS outage knocks services offline");
    assert.equal(items[0].source, "Reuters");
    assert.equal(items[0].url, "https://example.com/aws");
    assert.equal(items[0].published, "2026-11-26T15:04:00Z");

    assert.equal(items[1].title, "Neighborhood power outages after storm");
    assert.equal(items[1].source, "WCTI");

    const now = new Date("2026-11-26T16:00:00Z");
    const assembled = assemble([items], now);
    assert.equal(assembled.length, 2);
    assert.equal(assembled[0].category, "Cloud");
    assert.equal(assembled[0].major, true);
    assert.equal(assembled[1].category, "Power");
    assert.equal(assembled[1].major, false);
  });

  test("dedupes by normalized title and keeps the newest 30", () => {
    const blocks = [];
    for (let i = 0; i < 40; i++) {
      const min = String(i).padStart(2, "0");
      blocks.push(`<item>
        <title>Story ${i} - Wire</title>
        <link>https://example.com/${i}</link>
        <pubDate>Thu, 26 Nov 2026 12:${min}:00 GMT</pubDate>
        <source>Wire</source>
      </item>`);
    }
    // Duplicate of story 39 with a different source suffix.
    blocks.push(`<item>
      <title>Story 39 - Other</title>
      <link>https://example.com/39-b</link>
      <pubDate>Thu, 26 Nov 2026 13:00:00 GMT</pubDate>
      <source>Other</source>
    </item>`);
    const xml = `<rss><channel>${blocks.join("")}</channel></rss>`;
    const assembled = assemble([parseRss(xml)], new Date("2026-11-26T16:00:00Z"));
    assert.equal(assembled.length, 30);
    assert.equal(assembled[0].title, "Story 39");
    assert.equal(assembled[0].source, "Wire"); // first occurrence wins
    assert.equal(assembled[1].title, "Story 38");
  });
});

describe("category and severity", () => {
  test("classifies Cloud, Power, Internet, and Service", () => {
    assert.equal(inferCategory("Microsoft Azure outage hits Europe", ""), "Cloud");
    assert.equal(inferCategory("Power outages reported in Pamlico County", "WCTI"), "Power");
    assert.equal(inferCategory("Comcast internet outage spans the county", ""), "Internet");
    assert.equal(inferCategory("Allstate website is down for claims", ""), "Service");
  });

  test("major vs degraded", () => {
    assert.equal(isMajor("Widespread power outage affecting Hogansville"), true);
    assert.equal(isMajor("Power outages reported in Fairfield Harbour"), false);
    assert.equal(isMajor("Blackout leaves the grid offline"), true);
  });
});

describe("isRefreshHour gate", () => {
  // EST (UTC-5) after the 2026 fall-back, EDT (UTC-4) after the spring-forward.
  const cases = [
    ["9 AM EST is a slot", "2026-11-27T14:00:00Z", true, 9],
    ["9:59 AM EST is a slot", "2026-11-27T14:59:59Z", true, 9],
    ["10:00 AM EST is not", "2026-11-27T15:00:00Z", false, 10],
    ["12:00 PM EST is a slot", "2026-11-27T17:00:00Z", true, 12],
    ["5:00 PM EST is a slot", "2026-11-27T22:00:00Z", true, 17],
    ["9:00 PM EST is a slot", "2026-11-28T02:00:00Z", true, 21],
    ["8:59 AM EST is not", "2026-11-27T13:59:59Z", false, 8],
    ["9 AM EDT (spring-forward Sunday) is a slot", "2026-03-08T13:00:00Z", true, 9],
    ["9 AM EST on fall-back Sunday is a slot", "2026-11-01T14:00:00Z", true, 9],
    ["2:00 PM EST is not", "2026-11-27T19:00:00Z", false, 14],
  ];
  for (const [label, iso, expected, hour] of cases) {
    test(label, () => {
      const date = new Date(iso);
      assert.equal(easternHour(date), hour, "hour for " + iso);
      assert.equal(isRefreshHour(date), expected);
    });
  }

  test("SLOT_HOURS are 9, 12, 17, 21", () => {
    assert.deepEqual(SLOT_HOURS, [9, 12, 17, 21]);
  });
});

describe("live Google News RSS", () => {
  test("parseRss reads at least one real item from a live feed", async (t) => {
    const url = rssUrl(QUERIES[0]);
    let xml;
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": "OutageWire-test/1.0", Accept: "application/rss+xml, application/xml, text/xml" },
      });
      if (!res.ok) {
        t.skip("live feed HTTP " + res.status);
        return;
      }
      xml = await res.text();
    } catch (err) {
      t.skip("live feed unavailable: " + err.message);
      return;
    }
    const items = parseRss(xml);
    assert.ok(items.length > 0, "expected at least one <item> in live RSS");
    const first = items[0];
    assert.ok(first.title, "title");
    assert.ok(first.source, "source");
    assert.ok(/^https?:\/\//.test(first.url), "url");
    assert.ok(/^\d{4}-\d{2}-\d{2}T/.test(first.published), "published ISO");
    console.log("  live sample:", first.source, "—", first.title.slice(0, 80));
  });

  test("collectHeadlines returns a payload from live feeds", async (t) => {
    let payload;
    try {
      payload = await collectHeadlines();
    } catch (err) {
      t.skip("collectHeadlines failed: " + err.message);
      return;
    }
    assert.ok(payload.updated_at);
    assert.ok(Array.isArray(payload.items));
    assert.ok(payload.items.length > 0 && payload.items.length <= 30);
    const it = payload.items[0];
    for (const key of ["title", "source", "url", "published", "category", "major"]) {
      assert.ok(key in it, "missing " + key);
    }
    assert.ok(["Cloud", "Internet", "Power", "Service"].includes(it.category));
    assert.equal(typeof it.major, "boolean");
    console.log("  collected", payload.items.length, "items; updated_at", payload.updated_at);
  });
});
