import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

async function chromiumInstance() {
  const { chromium } = await import('playwright');
  return chromium.launch({ headless: true, args: ['--no-sandbox'] });
}

function cleanWords(value, maxWords = 10) {
  const clean = String(value || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/(?:\*\*|__|~~|^\s{0,3}#{1,6}\s*)/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return '';
  const complete = (clean.match(/[^।.!?]+[।.!?]+|[^।.!?]+$/g) || []).map((part) => part.trim()).filter(Boolean)[0] || clean;
  const completeWords = complete.split(/\s+/).filter(Boolean);
  if (completeWords.length <= maxWords) return /[।.!?]$/.test(complete) ? complete : complete + '।';
  const pieces = complete.split(/[,;:]/).map((part) => part.trim()).filter(Boolean);
  const shortPiece = pieces.find((part) => part.split(/\s+/).filter(Boolean).length <= maxWords);
  if (shortPiece) return /[।.!?]$/.test(shortPiece) ? shortPiece : shortPiece + '।';
  const kept = completeWords.slice(0, maxWords);
  while (kept.length > 1 && /^(कई|और|लेकिन|जबकि|जो|कि|के|की|का|में|पर|से|को|है|थे|थी|रहा|रही|ने|भी)$/u.test(kept[kept.length - 1])) kept.pop();
  return kept.join(' ') + '।';
}

function baseStyles() {
  return 'html,body{margin:0;width:1080px;height:1350px;overflow:hidden;background:#0B1523;font-family:"Noto Sans Devanagari",sans-serif}*{box-sizing:border-box}';
}

export async function renderFeedBannerJpeg(cleanedImageBuffer, article, bucket) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'news-yatra-post-'));
  const sourceCleanPath = path.join(directory, 'source-clean.jpg');
  const bannerPath = path.join(directory, 'post-banner.jpg');
  await writeFile(sourceCleanPath, cleanedImageBuffer);
  const labels = {
    'Entertainment & High-TRP': 'ENTERTAINMENT',
    'Viral & Trending India': 'VIRAL NEWS',
    'National / Breaking & Utility': 'NATIONAL / BREAKING',
    'Sports / Tech / Auto / Business': 'SPORTS & TECH'
  };
  const label = labels[bucket] || 'BREAKING';
  const bullets = [...(article.keyTakeaways || []), ...(article.sections || []).map((section) => section.heading || section.body || '')].filter(Boolean);
  while (bullets.length < 3) bullets.push(article.lead || article.headline || 'पूरी खबर पढ़ें');
  const rawShortDetail = String(article.shortSummary || article.lead || article.sections?.[0]?.body || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/(?:\\*\\*|__|~~|^\\s{0,3}#{1,6}\\s*)/gm, '')
    .replace(/\\s+/g, ' ')
    .trim();
  const detailWords = rawShortDetail.split(' ').filter(Boolean);
  const completeSentences = rawShortDetail.match(/[^।.!?]+[।.!?]+|[^।.!?]+$/g) || [];
  let shortDetail = '';
  for (const sentence of completeSentences.map((part) => part.trim()).filter(Boolean)) {
    const candidate = shortDetail ? shortDetail + ' ' + sentence : sentence;
    if (candidate.split(/\\s+/).length > 30) break;
    shortDetail = candidate;
    if ((shortDetail.match(/।|[.!?]/g) || []).length >= 2) break;
  }
  if (!shortDetail) {
    const truncated = detailWords.length > 26;
    const safeWords = detailWords.slice(0, truncated ? 26 : 30);
    while (safeWords.length > 1 && /^(कई|और|लेकिन|जबकि|जो|कि|के|की|का|में|पर|से|को|है|थे|थी|रहा|रही|ने|भी)$/u.test(safeWords[safeWords.length - 1])) safeWords.pop();
    shortDetail = safeWords.join(' ') + (truncated ? '…' : '');
  }
  const css = baseStyles() + '.canvas{position:relative;width:1080px;height:1350px;overflow:hidden;background:#0c1726;color:#fff}.photo{position:absolute;inset:0 0 auto;height:760px;overflow:hidden}.photo img{width:100%;height:100%;object-fit:cover;object-position:top center;filter:contrast(1.04) saturate(1.06)}.fade{position:absolute;inset:0 0 auto;height:760px;background:linear-gradient(to bottom,rgba(11,21,35,0) 68%,rgba(11,21,35,.65) 88%,#0B1523 100%)}.category{position:absolute;z-index:3;top:132px;right:52px;border-radius:10px;padding:12px 26px;background:#e11d2e;color:#fff;font-weight:800;font-size:30px;letter-spacing:1px;text-transform:uppercase}.brand{position:absolute;z-index:3;top:44px;right:52px;display:flex;overflow:hidden;border-radius:8px;transform:skewX(-10deg);font-weight:900;font-size:32px;line-height:1.15}.brand span{padding:8px 16px}.brand .news{background:#fff;color:#0c1726}.brand .yatra{background:#f5c418;color:#0c1726}.card{position:absolute;top:720px;left:0;right:0;bottom:0;padding:0 64px;background:#0c1726}.headline{position:relative;margin-top:-40px;font-weight:800;line-height:1.22;letter-spacing:0}.headline-line{display:block;white-space:nowrap}.highlight{color:#f5c418}.summary{margin-top:20px;max-width:952px;color:#E2E8F0;font-size:30px;line-height:1.4;font-weight:500;overflow:hidden}.summary-line{display:block}.bullets{display:flex;flex-direction:column;gap:18px;margin-top:22px}.bullet{display:flex;align-items:flex-start;gap:18px;min-height:44px;color:#eef2f7;font-size:33px;font-weight:600;line-height:1.35;white-space:nowrap}.dot{color:#f5c418;font-size:34px;line-height:1.2}.footer{position:absolute;bottom:0;left:64px;right:64px;padding:24px 0 36px;border-top:1px solid rgba(255,255,255,.16);color:#9aa7b8;font-size:26px;letter-spacing:1px;font-weight:500}.';
  const html = '<!doctype html><html><head><meta charset="utf-8"><style>' + css + '</style></head><body><main class="canvas"><section class="photo"><img id="source" src="data:image/jpeg;base64,' + cleanedImageBuffer.toString('base64') + '"></section><div class="fade"></div><div class="category">' + label + '</div><div class="brand"><span class="news">NEWS</span><span class="yatra">YATRA</span></div><section class="card"><div class="headline" id="headline"></div><div class="summary" id="summary"></div><div class="bullets" id="bullets"></div><footer class="footer">NEWS YATRA&nbsp;&nbsp;|&nbsp;&nbsp;INDIA</footer></section></main></body></html>';
  const browser = await chromiumInstance();
  try {
    const page = await browser.newPage({ viewport: { width: 1080, height: 1350 }, deviceScaleFactor: 1 });
    await page.setContent(html, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    const layout = await page.evaluate(({ title, summary, points }) => {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      const head = document.getElementById('headline');
      const fontFamily = '"Noto Sans Devanagari", sans-serif';
      const words = String(title || '').replace(/(?:\.{3,}|…)/g, ' ').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
      let chosen = null;
      for (const size of [60, 58, 56, 54, 52, 50, 48, 46, 44]) {
        ctx.font = '800 ' + size + 'px ' + fontFamily;
        const lines = [];
        let line = [];
        for (const word of words) {
          const candidate = line.concat(word).join(' ');
          if (line.length && ctx.measureText(candidate).width > 952) {
            lines.push(line);
            line = [word];
          } else line.push(word);
        }
        if (line.length) lines.push(line);
        if (lines.length <= 3) { chosen = { size, lines }; break; }
        chosen = { size, lines };
      }
      if (!chosen) chosen = { size: 44, lines: [words] };
      const lines = chosen.lines;
      const headlineFits = lines.length >= 1 && lines.length <= 3;
      if (!headlineFits) {
        return { headlineLines: lines.length, fontSize: chosen.size, summaryText: '', headlineFits: false, fits: false, fontLoaded: document.fonts.check('800 44px "Noto Sans Devanagari"') };
      }
      const highlightFrom = Math.max(0, words.length - (words.length > 5 ? 3 : 2));
      let wordIndex = 0;
      for (const lineWords of lines) {
        const row = document.createElement('span');
        row.className = 'headline-line';
        for (let i = 0; i < lineWords.length; i += 1) {
          const word = lineWords[i];
          const span = document.createElement('span');
          if (wordIndex >= highlightFrom) span.className = 'highlight';
          span.textContent = (i ? ' ' : '') + word;
          row.appendChild(span);
          wordIndex += 1;
        }
        head.appendChild(row);
      }
      head.style.fontSize = chosen.size + 'px';
      const summaryRoot = document.getElementById('summary');
      const cleanSummary = String(summary || '').replace(/\s+/g, ' ').trim();
      ctx.font = '500 30px ' + fontFamily;
      const summaryWords = cleanSummary.split(' ').filter(Boolean);
      const summaryLines = [];
      let summaryLine = [];
      for (const word of summaryWords) {
        const next = summaryLine.concat(word);
        if (summaryLine.length && ctx.measureText(next.join(' ')).width > 952) {
          summaryLines.push(summaryLine);
          summaryLine = [word];
        } else summaryLine = next;
      }
      if (summaryLine.length) summaryLines.push(summaryLine);
      let visibleSummaryLines = summaryLines.slice(0, 2);
      if (summaryLines.length > 2 && visibleSummaryLines.length) {
        const last = visibleSummaryLines[1];
        while (last.length > 1 && ctx.measureText(last.join(' ') + '…').width > 952) last.pop();
        last[last.length - 1] = last[last.length - 1].replace(/[.,!?;:]*$/, '') + '…';
      }
      for (const lineWords of visibleSummaryLines) {
        const row = document.createElement('span');
        row.className = 'summary-line';
        row.textContent = lineWords.join(' ');
        summaryRoot.appendChild(row);
      }
      const renderedSummary = visibleSummaryLines.map((line) => line.join(' ')).join(' ').replace(/\s*…$/, '…');
      const bulletRoot = document.getElementById('bullets');
      ctx.font = '600 33px ' + fontFamily;
      for (const value of points.slice(0, 3)) {
        const pointText = String(value || '').replace(/\s+/g, ' ').trim();
        const row = document.createElement('div');
        row.className = 'bullet';
        const dot = document.createElement('span');
        dot.className = 'dot';
        dot.textContent = '•';
        const text = document.createElement('span');
        let pointSize = 33;
        while (pointSize > 24) {
          ctx.font = '600 ' + pointSize + 'px ' + fontFamily;
          if (ctx.measureText(pointText).width <= 910) break;
          pointSize -= 1;
        }
        row.style.fontSize = pointSize + 'px';
        text.textContent = pointText;
        row.append(dot, text);
        bulletRoot.appendChild(row);
      }
      const rect = bulletRoot.getBoundingClientRect();
      const footer = document.querySelector('.footer').getBoundingClientRect();
      return { headlineLines: lines.length, fontSize: chosen.size, headlineFits: true, summaryText: renderedSummary, fits: rect.bottom <= footer.top - 24, fontLoaded: document.fonts.check('800 72px "Noto Sans Devanagari"') };
    }, { title: article.headline || '', summary: shortDetail, points: bullets.slice(0, 3).map((point) => cleanWords(point, 12)) });
    if (!layout.headlineFits) throw new Error('Feed banner headline cannot fit fully within three lines at 44px.');
    if (!layout.fits) throw new Error('Feed banner text exceeds the card safe area.');
    await page.screenshot({ path: bannerPath, type: 'jpeg', quality: 92, fullPage: false });
    console.log('[Banner renderer] Chromium layout: 1080x1350, Noto Sans Devanagari ready=' + layout.fontLoaded + ', headline lines=' + layout.headlineLines + ', font=' + layout.fontSize + 'px.');
    console.log('[Banner renderer] Short detail: ' + layout.summaryText);
    return { directory, sourceCleanPath, bannerPath };
  } catch (error) {
    const { rm } = await import('node:fs/promises');
    await rm(directory, { recursive: true, force: true });
    throw error;
  } finally {
    await browser.close();
  }
}

export async function renderReelTextOverlay(headline) {
  const browser = await chromiumInstance();
  try {
    const html = '<!doctype html><html><head><meta charset="utf-8"><style>' +
      'html,body{margin:0;width:1080px;height:1920px;overflow:hidden;background:transparent;font-family:"Noto Sans Devanagari",sans-serif}*{box-sizing:border-box}.root{position:relative;width:1080px;height:1920px;background:transparent}.fade{position:absolute;inset:950px 0 0;background:linear-gradient(to bottom,rgba(12,23,38,0),rgba(12,23,38,.9))}.caption{position:absolute;left:70px;right:70px;bottom:190px;color:#fff;font-size:58px;font-weight:800;line-height:1.24;text-align:center;text-shadow:0 4px 12px rgba(0,0,0,.75)}.line{display:block}.highlight{color:#f5c418}</style></head><body><div class="root"><div class="fade"></div><div id="caption" class="caption"></div></div></body></html>';
    const page = await browser.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
    await page.setContent(html, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate((title) => {
      const caption = document.getElementById('caption');
      const words = String(title || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      let size = 58;
      let lines = [];
      for (; size >= 46; size -= 2) {
        ctx.font = '800 ' + size + 'px "Noto Sans Devanagari", sans-serif';
        lines = [];
        let line = [];
        for (const word of words) {
          if (line.length && ctx.measureText(line.concat(word).join(' ')).width > 940) { lines.push(line); line = [word]; }
          else line.push(word);
        }
        if (line.length) lines.push(line);
        if (lines.length <= 4) break;
      }
      const highlightFrom = Math.max(0, words.length - 3);
      let index = 0;
      for (const lineWords of lines.slice(0, 4)) {
        const row = document.createElement('span');
        row.className = 'line';
        lineWords.forEach((word, pos) => {
          const span = document.createElement('span');
          if (index >= highlightFrom) span.className = 'highlight';
          span.textContent = (pos ? ' ' : '') + word;
          row.appendChild(span);
          index += 1;
        });
        caption.appendChild(row);
      }
      caption.style.fontSize = size + 'px';
    }, headline);
    await page.evaluate(() => document.fonts.ready);
    return await page.screenshot({ type: 'png', omitBackground: true, fullPage: false });
  } finally {
    await browser.close();
  }
}
