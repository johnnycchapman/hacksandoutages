(function (root) {
  "use strict";

  var TZ = "America/New_York";
  var SLOTS = [9, 12, 17, 21];

  function formatParts(date, options) {
    var map = {};
    var parts = new Intl.DateTimeFormat("en-US", options).formatToParts(date);
    for (var i = 0; i < parts.length; i++) {
      if (parts[i].type !== "literal") map[parts[i].type] = parts[i].value;
    }
    return map;
  }

  function partsInZone(date, timeZone) {
    var p = formatParts(date, {
      timeZone: timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
      hourCycle: "h23",
    });
    var hour = parseInt(p.hour, 10);
    if (hour === 24) hour = 0;
    return {
      year: parseInt(p.year, 10),
      month: parseInt(p.month, 10),
      day: parseInt(p.day, 10),
      hour: hour,
      minute: parseInt(p.minute, 10),
      second: parseInt(p.second, 10),
    };
  }

  // Wall-clock time in America/New_York as a Date (UTC instant).
  function zonedDate(year, month, day, hour, minute, second) {
    if (second === undefined) second = 0;
    var utc = Date.UTC(year, month - 1, day, hour, minute, second);
    for (var i = 0; i < 2; i++) {
      var got = partsInZone(new Date(utc), TZ);
      var gotMs = Date.UTC(got.year, got.month - 1, got.day, got.hour, got.minute, got.second);
      var wantMs = Date.UTC(year, month - 1, day, hour, minute, second);
      utc += wantMs - gotMs;
      if (wantMs === gotMs) break;
    }
    return new Date(utc);
  }

  function addDays(year, month, day, days) {
    var dt = new Date(Date.UTC(year, month - 1, day + days));
    return {
      year: dt.getUTCFullYear(),
      month: dt.getUTCMonth() + 1,
      day: dt.getUTCDate(),
    };
  }

  function dayPeriod(p) {
    return (p.dayPeriod || "").toUpperCase().replace(/\./g, "");
  }

  function formatClock(date) {
    var p = formatParts(date, {
      timeZone: TZ,
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    });
    return p.hour + ":" + p.minute + " " + dayPeriod(p) + " ET";
  }

  function formatClockShort(date) {
    var p = formatParts(date, {
      timeZone: TZ,
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    });
    var label = p.minute === "00" ? p.hour + " " + dayPeriod(p) : p.hour + ":" + p.minute + " " + dayPeriod(p);
    return label;
  }

  function nextSlot(from) {
    if (!from) from = new Date();
    var p = partsInZone(from, TZ);
    var candidates = [];
    for (var i = 0; i < SLOTS.length; i++) {
      candidates.push(zonedDate(p.year, p.month, p.day, SLOTS[i], 0, 0));
    }
    var tmr = addDays(p.year, p.month, p.day, 1);
    candidates.push(zonedDate(tmr.year, tmr.month, tmr.day, SLOTS[0], 0, 0));
    for (var j = 0; j < candidates.length; j++) {
      if (candidates[j].getTime() > from.getTime()) return candidates[j];
    }
    return candidates[candidates.length - 1];
  }

  var SCHEDULE_FULL = "UPDATED 9 AM · 12 PM · 5 PM · 9 PM ET";
  var SCHEDULE_SHORT = "9 AM · 12 PM · 5 PM · 9 PM ET";

  function formatUpdated(iso, now) {
    var date = new Date(iso);
    if (Number.isNaN(date.getTime())) {
      return { full: SCHEDULE_FULL, short: SCHEDULE_SHORT };
    }
    if (!now) now = new Date();
    var p = formatParts(date, {
      timeZone: TZ,
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    });
    var month = (p.month || "").toUpperCase();
    var time = p.hour + ":" + p.minute + " " + dayPeriod(p) + " ET";
    var timeShort = p.hour + ":" + p.minute + " " + dayPeriod(p);
    var next = nextSlot(now);
    return {
      full: "UPDATED " + month + " " + p.day + " · " + time + " · NEXT " + formatClock(next),
      short: month + " " + p.day + " · " + timeShort + " · NEXT " + formatClockShort(next),
    };
  }

  root.OutageSchedule = {
    TZ: TZ,
    SLOTS: SLOTS,
    partsInZone: partsInZone,
    zonedDate: zonedDate,
    nextSlot: nextSlot,
    formatUpdated: formatUpdated,
    formatClock: formatClock,
    SCHEDULE_FULL: SCHEDULE_FULL,
    SCHEDULE_SHORT: SCHEDULE_SHORT,
  };

  if (typeof document === "undefined") return;

  const API_URL = "/api/headlines";
  const SEED_URL = "data/headlines.json";

  const CATEGORY_RULES = [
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

  const MAJOR_RE =
    /\b(major|widespread|nationwide|statewide|global|worldwide|massive|catastrophic|millions|hundreds of thousands|complete outage|total outage|entire (network|grid|region|service|system)|all services|blackout)\b/i;

  const filtersEl = document.getElementById("filters");
  const feedEl = document.getElementById("feed");
  const updatedEl = document.getElementById("updated");

  let items = [];
  let activeFilter = "All";

  function inferCategory(title, source) {
    const hay = title + " " + source;
    for (const rule of CATEGORY_RULES) {
      if (rule.re.test(hay)) return rule.cat;
    }
    return "Service";
  }

  function isMajor(title) {
    return MAJOR_RE.test(title);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function relativeTime(iso) {
    const then = new Date(iso);
    if (Number.isNaN(then.getTime())) return "";
    const diffS = Math.round((Date.now() - then.getTime()) / 1000);
    const abs = Math.abs(diffS);
    const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
    if (abs < 45) return "just\u00a0now";
    if (abs < 3600) {
      const m = Math.round(abs / 60);
      return diffS >= 0 ? m + "m\u00a0ago" : "in\u00a0" + m + "m";
    }
    if (abs < 86400) {
      const h = Math.round(abs / 3600);
      return diffS >= 0 ? h + "h\u00a0ago" : "in\u00a0" + h + "h";
    }
    const d = Math.round(abs / 86400);
    if (d <= 7) return diffS >= 0 ? d + "d\u00a0ago" : "in\u00a0" + d + "d";
    return rtf.format(-Math.sign(diffS) * d, "day");
  }

  function setUpdated(iso) {
    const { full, short } = formatUpdated(iso);
    updatedEl.innerHTML =
      '<span class="updated-full">' +
      escapeHtml(full) +
      '</span><span class="updated-short">' +
      escapeHtml(short) +
      "</span>";
    try {
      updatedEl.setAttribute("datetime", iso);
    } catch (_) {
      /* not a <time>, attribute is still useful for tests */
    }
    updatedEl.title = full;
  }

  function render() {
    const visible =
      activeFilter === "All"
        ? items
        : items.filter((it) => it.category === activeFilter);

    if (!visible.length) {
      const label =
        activeFilter === "All"
          ? "No recent outage headlines in the last 48 hours."
          : "No " + activeFilter.toLowerCase() + " outage headlines right now.";
      feedEl.innerHTML = '<p class="state">' + escapeHtml(label) + "</p>";
      return;
    }

    const html = visible
      .map((it) => {
        const major = it.major;
        const pill = major
          ? '<span class="pill pill--major">MAJOR</span>'
          : '<span class="pill pill--degraded">DEGRADED</span>';
        const meta =
          escapeHtml(it.source.toUpperCase()) +
          " · " +
          escapeHtml(it.category.toUpperCase()) +
          " · " +
          escapeHtml(relativeTime(it.published));
        const cls = "card" + (major ? " card--major" : " card--degraded");
        return (
          '<a class="' +
          cls +
          '" href="' +
          escapeHtml(it.url) +
          '" target="_blank" rel="noopener noreferrer">' +
          '<div class="card-meta">' +
          '<span class="card-meta-line">' +
          meta +
          "</span>" +
          pill +
          "</div>" +
          '<h2 class="card-title">' +
          escapeHtml(it.title) +
          "</h2>" +
          "</a>"
        );
      })
      .join("");

    feedEl.innerHTML = html;
  }

  function showError(message) {
    feedEl.innerHTML =
      '<div class="state state-error"><p>' +
      escapeHtml(message) +
      '</p><button type="button" class="retry" id="retry">Try again</button></div>';
    const btn = document.getElementById("retry");
    if (btn) btn.addEventListener("click", load);
  }

  function setFilter(next) {
    activeFilter = next;
    for (const btn of filtersEl.querySelectorAll(".chip")) {
      const on = btn.getAttribute("data-filter") === next;
      btn.classList.toggle("is-active", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    }
    render();
  }

  filtersEl.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-filter]");
    if (!btn) return;
    setFilter(btn.getAttribute("data-filter"));
  });

  async function fetchJson(url) {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res.json();
  }

  async function loadFeed() {
    try {
      return await fetchJson(API_URL + "?t=" + Date.now());
    } catch (err) {
      console.warn("API unavailable, falling back to seed file", err);
      return fetchJson(SEED_URL + "?t=" + Date.now());
    }
  }

  async function load() {
    feedEl.innerHTML = '<p class="state">Loading headlines…</p>';
    try {
      const data = await loadFeed();
      const raw = Array.isArray(data.items) ? data.items : [];
      items = raw
        .filter((it) => it && it.title && it.url)
        .map((it) => ({
          title: it.title,
          source: it.source || "Unknown",
          url: it.url,
          published: it.published || "",
          category: it.category || inferCategory(it.title, it.source || ""),
          major: typeof it.major === "boolean" ? it.major : isMajor(it.title),
        }));
      if (data.updated_at) setUpdated(data.updated_at);
      if (!items.length) {
        feedEl.innerHTML =
          '<p class="state">No recent outage headlines in the last 48 hours.</p>';
        return;
      }
      render();
    } catch (err) {
      console.error(err);
      showError("Couldn’t load headlines. Try refreshing the page.");
    }
  }

  load();
})(typeof globalThis !== "undefined" ? globalThis : this);

if (typeof module !== "undefined" && module.exports) {
  module.exports = globalThis.OutageSchedule;
}
