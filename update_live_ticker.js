import fs from 'fs';

const RSS_URL = 'https://news.google.com/rss?hl=hi&gl=IN&ceid=IN:hi';
const OUT_FILE = 'live_updates.json';

async function main() {
  const res = await fetch(RSS_URL, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!res.ok) throw new Error(`RSS HTTP ${res.status}`);
  const xml = await res.text();

  const items = [];
  const itemRe = /<item>([\s\S]*?)<\/item>/g;
  let m;
  while ((m = itemRe.exec(xml)) !== null) {
    const block = m[1];
    const title = (block.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/) || [])[1]?.trim() || '';
    const url = (block.match(/<link>([\s\S]*?)<\/link>/) || [])[1]?.trim() || '';
    const pub = (block.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1]?.trim() || '';
    if (!title || !url || /notice|admit card|notification/i.test(title)) continue;
    const ts = pub ? new Date(pub).toISOString() : new Date().toISOString();
    items.push({ title: title.replace(/\s+-\s+[^-]+$/, '').trim(), url, timestamp: ts });
    if (items.length >= 20) break;
  }

  let existing = [];
  if (fs.existsSync(OUT_FILE)) {
    try { existing = JSON.parse(fs.readFileSync(OUT_FILE, 'utf8')); } catch {}
  }

  const seen = new Set(existing.map((x) => x.title));
  const fresh = items.filter((x) => !seen.has(x.title));
  if (!fresh.length && existing.length) {
    console.log('[LIVE_TICKER] No new headlines.');
    return;
  }

  const merged = [...fresh, ...existing].slice(0, 10);
  fs.writeFileSync(OUT_FILE, JSON.stringify(merged, null, 2), 'utf8');
  console.log(`[LIVE_TICKER] Updated ${OUT_FILE} with ${fresh.length} new headlines (total ${merged.length}).`);
}

main().catch((e) => {
  console.error('[LIVE_TICKER_ERR]', e.message);
  process.exit(1);
});
