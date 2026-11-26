(function () {
  "use strict";

  const FEED_URL = "data/headlines.json";
  const TZ = "America/New_York";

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
    // Short, editorial labels: "2h ago" rather than "2 hours ago".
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

  function formatParts(date, options) {
    const map = {};
    for (const part of new Intl.DateTimeFormat("en-US", options).formatToParts(date)) {
      if (part.type !== "literal") map[part.type] = part.value;
    }
    return map;
  }

  function formatUpdated(iso) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) {
      return {
        full: "UPDATED · 2:00 PM ET",
        short: "UPDATED · 2:00 PM ET",
      };
    }
    const p = formatParts(date, {
      timeZone: TZ,
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    });
    const month = (p.month || "").toUpperCase();
    const day = p.day || "";
    const hour = p.hour || "";
    const minute = p.minute || "00";
    const dayPeriod = (p.dayPeriod || "").toUpperCase().replace(/\./g, "");
    const time = hour + ":" + minute + " " + dayPeriod + " ET";
    return {
      full: "UPDATED " + month + " " + day + " · " + time + " · NEXT 2:00 PM ET",
      short: month + " " + day + " · " + time,
    };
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

  async function load() {
    feedEl.innerHTML = '<p class="state">Loading headlines…</p>';
    const url = FEED_URL + "?t=" + Date.now();
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      const raw = Array.isArray(data.items) ? data.items : [];
      items = raw
        .filter((it) => it && it.title && it.url)
        .map((it) => ({
          title: it.title,
          source: it.source || "Unknown",
          url: it.url,
          published: it.published || "",
          category: inferCategory(it.title, it.source || ""),
          major: isMajor(it.title),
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
})();
