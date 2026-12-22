"""Refresh the News Yatra live headline feed with current IST update timestamps."""
from __future__ import annotations

import datetime
import email.utils
import json
import pathlib
import re
import urllib.request
import xml.etree.ElementTree as ET
from zoneinfo import ZoneInfo

RSS_URL = "https://news.google.com/rss?hl=hi&gl=IN&ceid=IN:hi"
OUT_FILE = pathlib.Path(__file__).resolve().parent / "live_updates.json"
IST = ZoneInfo("Asia/Kolkata")


def _norm(text: str) -> str:
    return "".join(ch for ch in (text or "").casefold() if ch.isalnum())


def main() -> None:
    now_ist = datetime.datetime.now(IST).replace(microsecond=0)
    now_utc = now_ist.astimezone(datetime.timezone.utc)
    request = urllib.request.Request(
        RSS_URL,
        headers={"User-Agent": "Mozilla/5.0 (compatible; NewsYatraLiveTicker/1.0)"},
    )
    with urllib.request.urlopen(request, timeout=15) as response:
        root = ET.fromstring(response.read())

    rows = []
    seen = set()
    for item in root.findall(".//item"):
        title = re.sub(r"\\s+-\\s+[^-]+$", "", (item.findtext("title") or "").strip()).strip()
        url = (item.findtext("link") or "").strip()
        pub = (item.findtext("pubDate") or "").strip()
        if not title or not url or re.search(r"notice|admit card|notification|disclaimer", title, re.I):
            continue
        try:
            published = email.utils.parsedate_to_datetime(pub)
            if published.tzinfo is None:
                published = published.replace(tzinfo=datetime.timezone.utc)
            published_utc = published.astimezone(datetime.timezone.utc)
        except (TypeError, ValueError, OverflowError):
            continue
        age_seconds = (now_utc - published_utc).total_seconds()
        if age_seconds < 0 or age_seconds > 3 * 3600:
            continue
        normalized = _norm(title)
        if not normalized or normalized in seen:
            continue
        seen.add(normalized)
        rows.append({
            "title": title,
            "url": url,
            "publishedAt": published_utc.isoformat(timespec="seconds").replace("+00:00", "Z"),
            "timestamp": now_ist.isoformat(timespec="seconds"),
        })
        if len(rows) >= 20:
            break

    merged = rows[:10]
    serialized = json.dumps(merged, indent=2, ensure_ascii=False) + "\\n"
    if not OUT_FILE.is_file() or OUT_FILE.read_text(encoding="utf-8") != serialized:
        OUT_FILE.write_text(serialized, encoding="utf-8")
    print(f"[LIVE_TICKER] Updated at {now_ist.strftime('%Y-%m-%d %H:%M:%S IST')} with {len(merged)} fresh headlines.")


if __name__ == "__main__":
    main()
