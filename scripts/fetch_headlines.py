#!/usr/bin/env python3
"""Fetch recent outage headlines from public Google News RSS feeds.

Standard library only. Writes public/data/headlines.json as a seed file.
"""

from __future__ import annotations

import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT_PATH = ROOT / "public" / "data" / "headlines.json"

QUERIES = [
    "outage",
    "service outage OR down",
    "power outage",
    "internet outage OR AWS outage OR Azure outage",
]

# Keep a little more than 48h of raw items so clock skew and
# timezone-ambiguous pubDates do not drop a just-published story.
WINDOW = timedelta(hours=48)
MAX_ITEMS = 30
TIMEOUT_S = 20
RETRIES = 2

CATEGORY_RULES = [
    (
        "Cloud",
        re.compile(
            r"\b(aws|amazon web services|azure|microsoft azure|gcp|google cloud|"
            r"oracle cloud|ibm cloud|cloudflare|fastly|akamai|heroku|digitalocean|"
            r"ovh|linode|cloudfront|s3|ec2|cloud outage)\b",
            re.I,
        ),
    ),
    (
        "Power",
        re.compile(
            r"\b(power outages?|power cut|blackout|brownout|electricit|power grid|"
            r"utility|substation|transformer|pg&?e|con ?ed|national grid|duke energy|"
            r"dominion energy|without power|lost power|power is out|no power|"
            r"transmission line)\b",
            re.I,
        ),
    ),
    (
        "Internet",
        re.compile(
            r"\b(internet|isp|broadband|fiber|wifi|wi-fi|dns|comcast|xfinity|"
            r"spectrum|verizon fios|at&t internet|starlink|t-mobile home|optimum|"
            r"cox communicat|centurylink|lumen|frontier communicat)\b",
            re.I,
        ),
    ),
]

MAJOR_RE = re.compile(
    r"\b(major|widespread|nationwide|statewide|global|worldwide|massive|"
    r"catastrophic|millions|hundreds of thousands|complete outage|total outage|"
    r"entire (network|grid|region|service|system)|all services|blackout)\b",
    re.I,
)


def infer_category(title: str, source: str) -> str:
    hay = f"{title} {source}"
    for name, pattern in CATEGORY_RULES:
        if pattern.search(hay):
            return name
    return "Service"


def is_major(title: str) -> bool:
    return bool(MAJOR_RE.search(title))


UA = (
    "OutageWire/1.0 (+https://github.com/; headlines fetcher; "
    "compatible; public RSS only)"
)


def rss_url(query: str) -> str:
    params = {
        "q": query,
        "hl": "en-US",
        "gl": "US",
        "ceid": "US:en",
    }
    return "https://news.google.com/rss/search?" + urllib.parse.urlencode(params)


def fetch(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/rss+xml, application/xml, text/xml"})
    last_err: Exception | None = None
    for attempt in range(RETRIES + 1):
        try:
            with urllib.request.urlopen(req, timeout=TIMEOUT_S) as resp:
                return resp.read()
        except (urllib.error.URLError, TimeoutError) as err:
            last_err = err
            if attempt < RETRIES:
                time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f"Failed to fetch {url}: {last_err}") from last_err


def parse_pubdate(raw: str | None) -> datetime | None:
    if not raw:
        return None
    try:
        dt = parsedate_to_datetime(raw.strip())
    except (TypeError, ValueError, IndexError):
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def text(el: ET.Element | None) -> str:
    if el is None or el.text is None:
        return ""
    return " ".join(el.text.split()).strip()


def normalize_title(title: str) -> str:
    # Drop a trailing " - Source" suffix for deduping across feeds.
    trimmed = re.sub(r"\s+[-–—]\s+[^-–—]+$", "", title).strip()
    return re.sub(r"\s+", " ", trimmed).casefold()


def item_source(item: ET.Element, title: str) -> str:
    source_el = item.find("source")
    src = text(source_el)
    if src:
        return src
    # Google News titles are often "Headline - Source".
    parts = re.split(r"\s+[-–—]\s+", title)
    if len(parts) >= 2 and 1 < len(parts[-1]) < 60:
        return parts[-1].strip()
    return "Unknown"


def display_title(title: str, source: str) -> str:
    suffix = f" - {source}"
    if source and title.endswith(suffix):
        return title[: -len(suffix)].strip()
    # Em/en dash variants
    for dash in (" – ", " — "):
        suffix = f"{dash}{source}"
        if source and title.endswith(suffix):
            return title[: -len(suffix)].strip()
    return title


def parse_rss(payload: bytes) -> list[dict]:
    try:
        root = ET.fromstring(payload)
    except ET.ParseError as err:
        raise RuntimeError(f"Invalid RSS XML: {err}") from err

    items: list[dict] = []
    for item in root.findall(".//item"):
        title = text(item.find("title"))
        url = text(item.find("link"))
        published_dt = parse_pubdate(text(item.find("pubDate")))
        if not title or not url or published_dt is None:
            continue
        source = item_source(item, title)
        title = display_title(title, source)
        if not title:
            continue
        items.append(
            {
                "title": title,
                "source": source,
                "url": url,
                "published": published_dt.isoformat(timespec="seconds").replace("+00:00", "Z"),
                "_published": published_dt,
                "_key": normalize_title(title),
            }
        )
    return items


def collect() -> list[dict]:
    now = datetime.now(timezone.utc)
    cutoff = now - WINDOW
    seen: set[str] = set()
    collected: list[dict] = []
    errors: list[str] = []

    for query in QUERIES:
        url = rss_url(query)
        try:
            raw = fetch(url)
            batch = parse_rss(raw)
        except Exception as err:  # noqa: BLE001 — isolate one failed feed
            errors.append(f"{query}: {err}")
            print(f"warn: skipping query {query!r}: {err}", file=sys.stderr)
            continue
        for item in batch:
            if item["_published"] < cutoff:
                continue
            if item["_key"] in seen:
                continue
            seen.add(item["_key"])
            collected.append(item)

    collected.sort(key=lambda it: it["_published"], reverse=True)
    trimmed = collected[:MAX_ITEMS]
    if errors and not trimmed:
        raise RuntimeError("All RSS queries failed: " + "; ".join(errors))
    return trimmed


def write_json(items: list[dict]) -> None:
    payload = {
        "updated_at": datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
        "items": [
            {
                "title": it["title"],
                "source": it["source"],
                "url": it["url"],
                "published": it["published"],
                "category": infer_category(it["title"], it["source"]),
                "major": is_major(it["title"]),
            }
            for it in items
        ],
    }
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def main() -> int:
    items = collect()
    write_json(items)
    print(f"Wrote {len(items)} headlines to {OUT_PATH.relative_to(ROOT)}")
    sources = sorted({it["source"] for it in items})
    if sources:
        print("Sources: " + ", ".join(sources))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as err:  # noqa: BLE001
        print(f"error: {err}", file=sys.stderr)
        raise SystemExit(1)
