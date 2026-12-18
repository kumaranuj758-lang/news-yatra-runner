import fs from 'fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

async function fetchYahooPrice(symbol) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=1d`;
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Yahoo ${symbol} HTTP ${res.status}`);
  const json = await res.json();
  const price = json.chart?.result?.[0]?.meta?.regularMarketPrice;
  if (typeof price !== 'number' || Number.isNaN(price)) throw new Error(`Invalid price for ${symbol}`);
  return price;
}

export async function updateMarketJson() {
  try {
    const [sensexRaw, niftyRaw, goldOz, silvOz, usdInr] = await Promise.all([
      fetchYahooPrice('^BSESN'),
      fetchYahooPrice('^NSEI'),
      fetchYahooPrice('GC=F'),
      fetchYahooPrice('SI=F'),
      fetchYahooPrice('INR=X')
    ]);

    const payload = {
      updatedAt: new Date().toISOString(),
      sensex: Math.round(sensexRaw),
      nifty: Math.round(niftyRaw),
      gold24k10g: Math.round(((goldOz / 31.1034768) * 10 * usdInr * 1.06) / 10) * 10,
      silver1kg: Math.round(((silvOz / 31.1034768) * 1000 * usdInr * 1.06) / 100) * 100,
      usdInr: Number(usdInr.toFixed(2))
    };

    fs.mkdirSync('./data', { recursive: true });
    fs.writeFileSync('./data/market.json', JSON.stringify(payload, null, 2));

    const ghToken = process.env.GH_ASSETS_TOKEN || '';
    if (!ghToken) {
      console.warn('[Market] GH_ASSETS_TOKEN is missing; cross-repository market.json upload skipped. Set that secret with Contents: Read and write access to news-yatra-assets.');
    } else {
      const apiUrl = 'https://api.github.com/repos/kumaranuj758-lang/news-yatra-assets/contents/market.json';
      const ghHeaders = {
        Authorization: `Bearer ${ghToken}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'NewsYatraBot/1.0'
      };
      let sha = undefined;
      try {
        const cur = await fetch(apiUrl, { headers: ghHeaders });
        if (cur.ok) sha = (await cur.json()).sha;
      } catch {
        // create new file
      }
      const b64 = Buffer.from(JSON.stringify(payload)).toString('base64');
      const putRes = await fetch(apiUrl, {
        method: 'PUT',
        headers: { ...ghHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'Update live market.json', content: b64, branch: 'main', sha })
      });
      if (putRes.ok) {
        console.log(`[Market] Updated market.json: Sensex=${payload.sensex}, Nifty=${payload.nifty}, Gold=${payload.gold24k10g}`);
      } else {
        const permissionHint = putRes.status === 401 || putRes.status === 403
          ? ' GH_ASSETS_TOKEN needs Contents: Read and write access to news-yatra-assets.'
          : '';
        console.warn(`[Market] GitHub update skipped (${putRes.status}); previous market.json preserved.${permissionHint}`);
      }
    }
    return payload;
  } catch (err) {
    console.warn(`[Market] Live fetch failed (${err.message}); previous market.json preserved.`);
    return null;
  }
}
