"""Zero-API 5-minute Hindi breaking news ticker updater for News Yatra."""
from __future__ import annotations
import datetime
import email.utils
import json
import pathlib
import re
import urllib.request
import xml.etree.ElementTree as ET

RSS_URL = "https://news.google.com/rss?hl=hi&gl=IN&ceid=IN:hi"
OUT_FILE = pathlib.Path(__file__).resolve().parent / "live_updates.json"


def _norm(text: str) -> str:
    # Compare headline content only: case, whitespace, and punctuation do not
    # distinguish two entries. isalnum() keeps letters and digits across scripts.
    return "".join(ch for ch in (text or "").casefold() if ch.isalnum())


def main() -> None:
    req = urllib.request.Request(RSS_URL, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=15) as resp:
        xml_bytes = resp.read()
    root = ET.fromstring(xml_bytes)

    items = []
    for item in root.findall(".//item"):
        title = (item.findtext("title") or "").strip()
        url = (item.findtext("link") or "").strip()
        pub = (item.findtext("pubDate") or "").strip()
        if not title or not url or re.search(r"notice|admit card|notification|disclaimer", title, re.I):
            continue
        clean_title = re.sub(r"\s+-\s+[^-]+$", "", title).strip()
        now_utc = datetime.datetime.now(datetime.timezone.utc)
        try:
            dt = email.utils.parsedate_to_datetime(pub)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=datetime.timezone.utc)
            if (now_utc - dt.astimezone(datetime.timezone.utc)).total_seconds() > 10800:
                continue
        except Exception:
            pass
        ts = now_utc.isoformat().replace("+00:00", "Z")
        items.append({"title": clean_title, "url": url, "timestamp": ts})
        if len(items) >= 20:
            break

    existing = []
    if OUT_FILE.is_file():
        try:
            existing = json.loads(OUT_FILE.read_text(encoding="utf-8"))
        except Exception:
            existing = []

    seen_titles = {_norm(x.get("title", "")) for x in existing}
    fresh = [x for x in items if _norm(x["title"]) and _norm(x["title"]) not in seen_titles]
    raw_merged = sorted(fresh + existing, key=lambda x: x.get("timestamp", ""), reverse=True)
    deduped, seen_norm = [], set()
    for it in raw_merged:
        nt = _norm(it.get("title", ""))
        if nt and nt not in seen_norm:
            seen_norm.add(nt)
            deduped.append(it)
    merged = deduped[:10]
    serialized = json.dumps(merged, indent=2, ensure_ascii=False) + "\n"
    if not OUT_FILE.is_file() or OUT_FILE.read_text(encoding="utf-8") != serialized:
        OUT_FILE.write_text(serialized, encoding="utf-8")
    print(f"[LIVE_TICKER] Updated {OUT_FILE.name} with {len(fresh)} new headlines (total {len(merged)}).")


if __name__ == "__main__":
    main()
