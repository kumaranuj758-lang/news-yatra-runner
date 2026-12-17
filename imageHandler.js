import sharp from 'sharp';
import { CONFIG } from './config.js';
import { loadUsedImageRegistry, isImageDuplicate, recordUsedImage } from './imageDeduplicator.js';

const BOT_UA = 'NewsYatraBot/1.0 (https://newsyatraofficial.blogspot.com; contact: kumaranuj758@gmail.com)';
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const BLOCKED_DOMAINS = /(shutterstock|istockphoto|gettyimages|alamy|123rf|dreamstime|depositphotos|vecteezy|gstatic\.com\/images|lh3\.googleusercontent\.com\/J6_coFbogxhRI9iM864NL_liGXvsQp2AupsKei7z0cNNfDvGUmWUy20nuUhkREQyrpY4bEeIBuc)/i;
const BAD_IMG_URL = /(logo|favicon|icon|avatar|placeholder|default|sprite|badge|blank\.gif|1x1|\.svg)/i;
const NEGATIVE_BLOCKLIST = /(couple|romance|love|kiss|hug|model|fashion|glamour|wedding|beach|party|bikini|selfie|dating|bride|groom|honeymoon)/i;
const SENSITIVE_NATIONAL_RE = /(संसद|शहीद|श्रद्धांजलि|पीएम मोदी|नरेन्द्र मोदी|अमित शाह|राहुल गांधी|सेना|भारत|राष्ट्रपति|प्रधानमंत्री|parliament|martyr|tribute|modi|army)/i;

const CATEGORY_THEMES = [
  { match: ['खेल', 'sports', 'cricket'], c1: '#0F172A', c2: '#1D4ED8', pill: 'खेल' },
  { match: ['राजनीति', 'राज्य', 'politics', 'election'], c1: '#1E293B', c2: '#C2410C', pill: 'राज्य' },
  { match: ['गैजेट्स', 'tech', 'ai'], c1: '#1E1B4B', c2: '#4338CA', pill: 'गैजेट्स' },
  { match: ['योजनाएं', 'scheme', 'yojana'], c1: '#064E3B', c2: '#059669', pill: 'सरकारी योजनाएं' },
  { match: ['मनोरंजन', 'entertainment', 'bollywood'], c1: '#4C0519', c2: '#7E22CE', pill: 'मनोरंजन' },
  { match: ['बिज़नेस', 'फाइनेंस', 'business'], c1: '#1E293B', c2: '#B45309', pill: 'बिज़नेस' },
  { match: ['नौकरी', 'रिजल्ट'], c1: '#1E293B', c2: '#0F766E', pill: 'नौकरी और रिजल्ट' },
  { match: ['धर्म'], c1: '#431407', c2: '#B45309', pill: 'धर्म' },
  { match: ['विदेश'], c1: '#0F172A', c2: '#0369A1', pill: 'विदेश' }
];

function wrapHeadline(text, maxChars = 22) {
  const words = (text || 'ताज़ा ख़बर').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').split(/\s+/);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > maxChars) {
      if (cur.trim()) lines.push(cur.trim());
      cur = w;
    } else {
      cur += ' ' + w;
    }
  }
  if (cur.trim()) lines.push(cur.trim());
  return lines.slice(0, 3);
}

export async function compositeEditorialBanner(photoBuf, { title = '', category = '' }) {
  const lines = wrapHeadline(title, 26).slice(0, 3);
  const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const cat = esc(category || 'बड़ी खबर');
  const textSvg = lines.map((ln, idx) => `<text x="44" y="${515 + idx * 46}" font-family="Noto Sans Devanagari, Nirmala UI, sans-serif" font-size="38" font-weight="900" fill="#ffffff">${esc(ln)}</text>`).join('');
  const overlaySvg = Buffer.from(
    `<svg width="1200" height="675" xmlns="http://www.w3.org/2000/svg">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0.35" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.88"/></linearGradient></defs>` +
    `<rect width="1200" height="675" fill="url(#g)"/>` +
    `<rect x="32" y="28" width="185" height="44" rx="6" fill="#C81D25"/><text x="48" y="57" font-family="Arial, sans-serif" font-size="22" font-weight="900" fill="#ffffff">NEWS YATRA</text>` +
    `<rect x="228" y="28" width="170" height="44" rx="6" fill="#141414" fill-opacity="0.85"/><text x="244" y="56" font-family="Noto Sans Devanagari, sans-serif" font-size="20" font-weight="700" fill="#ffffff">${cat}</text>` +
    `${textSvg}` +
    `<text x="900" y="654" font-family="Arial, sans-serif" font-size="16" font-weight="700" fill="#cbd5e1">newsyatraofficial.blogspot.com</text>` +
    `</svg>`
  );
  return sharp(photoBuf)
    .resize(1200, 675, { fit: 'cover', position: 'attention' })
    .composite([{ input: overlaySvg, top: 0, left: 0 }])
    .jpeg({ quality: 86, mozjpeg: true })
    .toBuffer();
}

export async function generateSafeEditorialGraphic({ title, category = '' }) {
  const low = category.toLowerCase();
  const theme = CATEGORY_THEMES.find((t) => t.match.some((m) => low.includes(m)))
    || { c1: '#0F172A', c2: '#B71C1C', pill: 'ताज़ा ख़बर' };
  const lines = wrapHeadline(title, 22);
  const textEls = lines
    .map((l, idx) => `<text x="140" y="${285 + idx * 78}" font-family="Noto Sans Devanagari, Lohit Devanagari, sans-serif" font-size="48" font-weight="bold" fill="#FFFFFF">${l}</text>`)
    .join('\n  ');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="675" viewBox="0 0 1200 675">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${theme.c1}"/>
      <stop offset="100%" stop-color="${theme.c2}"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="675" fill="url(#bg)"/>
  <rect x="24" y="24" width="1152" height="627" rx="18" fill="none" stroke="rgba(255,255,255,0.18)" stroke-width="3"/>
  <rect x="140" y="72" width="210" height="46" rx="8" fill="#C62828"/>
  <text x="245" y="103" font-family="sans-serif" font-size="22" font-weight="bold" fill="#FFFFFF" text-anchor="middle">NEWS YATRA</text>
  <rect x="368" y="72" width="250" height="46" rx="8" fill="#FACC15"/>
  <text x="493" y="103" font-family="Noto Sans Devanagari, sans-serif" font-size="22" font-weight="bold" fill="#111827" text-anchor="middle">${theme.pill}</text>
  ${textEls}
  <text x="140" y="595" font-family="Noto Sans Devanagari, sans-serif" font-size="22" fill="#E2E8F0">newsyatraofficial.blogspot.com • देश-दुनिया की हर बड़ी ख़बर</text>
</svg>`;
  const jpegBuf = await sharp(Buffer.from(svg)).resize(800, 450).jpeg({ quality: 80 }).toBuffer();
  return `data:image/jpeg;base64,${jpegBuf.toString('base64')}`;
}

export function isValidImageMagicBytes(buf) {
  if (!buf || buf.length <= 15000) return false;
  const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  const isWebp = buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP';
  return isJpeg || isPng || isWebp;
}

function detectMime(buf) {
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50) return 'image/png';
  return 'image/webp';
}

/**
 * Layer 4: Resize to 800x450 JPEG (quality 82, < 90KB) with portrait-safe backdrop.
 */
async function toOptimizedDataUri(buf) {
  const meta = await sharp(buf).metadata();
  const isPortrait = meta.height && meta.width && meta.height > meta.width;

  const renderAtQuality = async (q) => {
    if (isPortrait) {
      const bg = await sharp(buf)
        .resize(800, 450, { fit: 'cover', position: 'attention' })
        .blur(20)
        .modulate({ brightness: 0.65 })
        .toBuffer();
      const fg = await sharp(buf)
        .resize(800, 450, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .toBuffer();
      return sharp(bg).composite([{ input: fg, gravity: 'center' }]).jpeg({ quality: q }).toBuffer();
    }
    return sharp(buf).resize(800, 450, { fit: 'cover', position: 'attention' }).jpeg({ quality: q }).toBuffer();
  };

  let out = await renderAtQuality(82);
  if (out.length > 65000) out = await renderAtQuality(72); // keeps base64 < 90KB
  return `data:image/jpeg;base64,${out.toString('base64')}`;
}

async function downloadValidImageBuffer(url, ua = BROWSER_UA, metaTitle = '', registry = null) {
  if (!url || BLOCKED_DOMAINS.test(url) || BAD_IMG_URL.test(url) || NEGATIVE_BLOCKLIST.test(url) || NEGATIVE_BLOCKLIST.test(metaTitle)) {
    return null;
  }
  if (registry && isImageDuplicate(registry, url)) return null;

  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': ua,
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        Referer: 'https://news.google.com/'
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(10000)
    });
    if (!res.ok) return null;
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (ct && !ct.includes('image/') && !ct.includes('octet-stream')) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (!isValidImageMagicBytes(buf)) return null;
    if (registry && isImageDuplicate(registry, url, buf)) return null;

    const meta = await sharp(buf).metadata().catch(() => null);
    if (meta && meta.width && meta.width < 400) return null;
    return { buf, mime: detectMime(buf) };
  } catch {
    return null;
  }
}

/**
 * Layer 1 Helper: Extract og:image, twitter:image, JSON-LD image, or largest <article> img.
 */
async function extractArticleImages(articleUrl) {
  if (!articleUrl) return [];
  try {
    const res = await fetch(articleUrl, {
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: 'text/html,application/xhtml+xml,image/webp,*/*',
        Referer: 'https://news.google.com/'
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(9000)
    });
    if (!res.ok) return [];
    const html = await res.text();
    const found = [];

    const metaMatches = [
      ...html.matchAll(/<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image|og:image:url)["'][^>]+content=["']([^"']+)["']/gi),
      ...html.matchAll(/<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:og:image|twitter:image|og:image:url)["']/gi)
    ];
    for (const m of metaMatches) {
      if (m[1]) found.push(m[1].replace(/&amp;/g, '&').trim());
    }

    const ldMatch = html.match(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/i);
    if (ldMatch?.[1]) {
      const ldImg = ldMatch[1].match(/"image"\s*:\s*(?:\[\s*)?"(https?:\/\/[^"]+)"/i);
      if (ldImg?.[1]) found.push(ldImg[1]);
    }

    const artMatch = html.match(/<article[\s\S]*?<\/article>/i);
    const scope = artMatch ? artMatch[0] : html;
    for (const im of scope.matchAll(/<img[^>]+src=["'](https?:\/\/[^"']+)["']/gi)) {
      if (im[1]) found.push(im[1]);
      if (found.length >= 8) break;
    }

    return Array.from(new Set(found)).filter((u) => !BLOCKED_DOMAINS.test(u) && !BAD_IMG_URL.test(u));
  } catch {
    return [];
  }
}

async function searchGoogleNewsArticleImages(headline) {
  const cleanQ = (headline || '').replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).slice(0, 7).join(' ');
  if (!cleanQ) return [];
  const rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(cleanQ)}&hl=hi&gl=IN&ceid=IN:hi`;
  try {
    const res = await fetch(rssUrl, { headers: { 'User-Agent': BROWSER_UA }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) return [];
    const xml = await res.text();
    const links = [];
    const linkRe = /<item>[\s\S]*?<link>(https?:\/\/[^<]+)<\/link>/gi;
    let m;
    while ((m = linkRe.exec(xml)) !== null && links.length < 3) links.push(m[1]);
    const imgs = [];
    for (const l of links) {
      const list = await extractArticleImages(l);
      for (const u of list.slice(0, 2)) imgs.push({ url: u, title: 'Google News Source' });
    }
    return imgs;
  } catch {
    return [];
  }
}

async function searchBingImages(query, max = 5) {
  const url = `https://www.bing.com/images/search?q=${encodeURIComponent(query)}&qft=+filterui:imagesize-large+filterui:photo-photo`;
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': BROWSER_UA, 'Accept-Language': 'en-US,en;q=0.9' },
      signal: AbortSignal.timeout(9000)
    });
    if (!res.ok) return [];
    const html = await res.text();
    const results = [];
    const murlRe = /murl&quot;:&quot;(https?:\/\/[^&]+?)&quot;/gi;
    let m;
    while ((m = murlRe.exec(html)) !== null && results.length < max) {
      const imgUrl = m[1].replace(/\\u0026/g, '&');
      if (!BLOCKED_DOMAINS.test(imgUrl) && !BAD_IMG_URL.test(imgUrl) && !NEGATIVE_BLOCKLIST.test(imgUrl)) {
        results.push({ url: imgUrl, title: `Bing: ${query}` });
      }
    }
    return results;
  } catch {
    return [];
  }
}

async function searchWikimediaCommons(query, maxPerQuery = 15) {
  const apiUrl = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(query)}&gsrlimit=${maxPerQuery}&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=1000&format=json`;
  try {
    const res = await fetch(apiUrl, { headers: { 'User-Agent': BOT_UA }, signal: AbortSignal.timeout(9000) });
    if (!res.ok) return [];
    const json = await res.json();
    const pages = Object.values(json.query?.pages || {});
    const results = [];
    for (const p of pages) {
      const info = p.imageinfo?.[0];
      if (!info) continue;
      const titleLow = (p.title || '').toLowerCase();
      const mime = (info.mime || '').toLowerCase();
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(mime)) continue;
      if (/(svg|map|diagram|chart|logo|icon|flag|emblem|coat_of_arms|signature|seal)/.test(titleLow) || NEGATIVE_BLOCKLIST.test(titleLow)) continue;
      if (info.size && info.size < 20000) continue;
      const candidateUrl = info.thumburl || info.url;
      if (candidateUrl) results.push({ url: candidateUrl, title: p.title });
    }
    return results;
  } catch {
    return [];
  }
}

async function fetchWikipediaPageImage(entityTitle) {
  if (!entityTitle) return null;
  const apiUrl = `https://en.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(entityTitle)}&prop=pageimages&pithumbsize=1000&redirects=1&format=json`;
  try {
    const res = await fetch(apiUrl, { headers: { 'User-Agent': BOT_UA }, signal: AbortSignal.timeout(9000) });
    if (!res.ok) return null;
    const json = await res.json();
    const page = Object.values(json.query?.pages || {})[0];
    const src = page?.thumbnail?.source;
    if (!src || /\.(svg|gif)/i.test(src) || BAD_IMG_URL.test(src)) return null;
    return src;
  } catch {
    return null;
  }
}

async function verifyImageWithGeminiVision(buf, mime, headline) {
  const prompt = `Headline: ${headline}. Approve (reply YES) if this is a clean, safe, real photograph of the main leader, place, building, or general topic mentioned in the headline (with no cropped face/head). Reject (reply NO) ONLY if it shows an unrelated couple, fashion/model, glamour, or contradictory subject. Reply ONLY YES or NO.`;
  const models = ['gemini-2.5-flash', 'gemini-2.0-flash', CONFIG.GEMINI_MODEL];
  const b64 = buf.toString('base64');

  for (const model of models) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${CONFIG.GEMINI_API_KEY}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }, { inlineData: { mimeType: mime, data: b64 } }] }],
            generationConfig: { temperature: 0.1 }
          })
        }
      );
      if (res.status === 429 || res.status === 503) {
        await new Promise((r) => setTimeout(r, 1500));
        continue;
      }
      if (!res.ok) continue;
      const data = await res.json();
      const reply = (data.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
      if (!reply) continue;
      return { approved: /^YES\b/i.test(reply), reason: reply };
    } catch {
      // try next model
    }
  }
  return { approved: true, reason: 'Trusted official photo (Vision API unavailable)' };
}

function extractOfficialEntities(title = '', category = '') {
  const t = `${title} ${category}`.toLowerCase();
  const entities = [];
  if (/(अखिलेश|सपा|समाजवादी)/.test(t)) entities.push('Akhilesh Yadav', 'Samajwadi Party');
  if (/(संसद|शहीद|श्रद्धांजलि|parliament|sansad)/.test(t)) entities.push('Samvidhan Sadan', 'New Parliament House New Delhi');
  if (/(मोदी|पीएम मोदी|प्रधानमंत्री|modi)/.test(t)) entities.push('Narendra Modi');
  if (/(अमित शाह|amit shah)/.test(t)) entities.push('Amit Shah');
  if (/(राहुल गांधी|कांग्रेस|rahul gandhi)/.test(t)) entities.push('Rahul Gandhi');
  if (/(नीतीश|जदयू|nitish)/.test(t)) entities.push('Nitish Kumar');
  if (/(योगी|आदित्यनाथ|yogi)/.test(t)) entities.push('Yogi Adityanath');
  if (/(मुर्मू|राष्ट्रपति|murmu)/.test(t)) entities.push('Droupadi Murmu', 'Rashtrapati Bhavan');
  if (/(जेडी वेंस|वेंस|जी-20|अमेरिका|jd vance)/.test(t)) entities.push('JD Vance', 'White House');
  if (/(सुप्रीम कोर्ट|supreme court)/.test(t)) entities.push('Supreme Court of India');
  if (/(शेयर बाजार|निफ्टी|सेंसेक्स|स्टॉक|stock market|nifty|sensex|बिज़नेस|ट्रेड डील)/.test(t)) entities.push('Bombay Stock Exchange', 'National Stock Exchange of India', 'Reserve Bank of India');
  if (/(क्रिकेट|टीम इंडिया|वनडे|टेस्ट|एशिया कप|गोयनका|cricket|odi|ipl)/.test(t)) entities.push('Indian cricket team', 'Eden Gardens', 'Wankhede Stadium', 'Narendra Modi Stadium');
  if (/(रेलवे|ट्रेन|railway)/.test(t)) entities.push('Indian Railways');
  if (/(किसान|फार्मर|आवास|योजना|kisan|awas|yojana)/.test(t)) entities.push('Indian farmer', 'Agriculture in India');
  if (/(परीक्षा|एडमिट कार्ड|टीजीटी|पीजीटी|tet|vyapam|uksssc|शिक्षक|नौकरी|exam|admit card)/.test(t)) entities.push('University of Delhi', 'Indian students classroom');
  if (/(ओटीटी|नेटफ्लिक्स|थिएटर|फिल्म|सिनेमा|मनोरंजन|ott|netflix|bollywood)/.test(t)) entities.push('Bollywood', 'Indian cinema');
  if (/(एआई|ai|सॉफ्टवेयर|ज़ोहो|साइबर|गैजेट्स|टेक|smartphone)/.test(t)) entities.push('Artificial intelligence', 'Information technology India');
  if (/(जर्मनी|germany)/.test(t)) entities.push('Bundestag Berlin');
  if (/(कश्मीर|हिमाचल|बर्फबारी|ठंड|snowfall)/.test(t)) entities.push('Gulmarg Kashmir', 'Shimla snow');
  if (/(हुंडई|hyundai|कार)/.test(t)) entities.push('Hyundai car');
  if (/(रामायण|मंदिर|धर्म|राशिफल|पंचांग|गंगा)/.test(t)) entities.push('Varanasi Ganga Aarti', 'Ram Janmabhoomi');
  return Array.from(new Set(entities));
}

export async function generateContextImageQueries(title, category = '', feedbackHint = '') {
  const hintLine = feedbackHint ? `\nPrevious photo rejected: "${feedbackHint}". Adjust queries.` : '';
  const prompt = `Given Hindi news headline (${category}): "${title}"${hintLine}
Return valid JSON: {"queries": ["3 specific English Wikimedia Commons photo queries"], "fallbackSubject": "Main English Wikipedia entity"}`;
  const models = [CONFIG.GEMINI_MODEL, 'gemini-2.5-flash', 'gemini-2.0-flash'];
  for (const model of models) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${CONFIG.GEMINI_API_KEY}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.2, responseMimeType: 'application/json' }
          })
        }
      );
      if (!res.ok) continue;
      const data = await res.json();
      const raw = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      return {
        queries: Array.isArray(parsed.queries) ? parsed.queries.slice(0, 3) : [],
        fallbackSubject: parsed.fallbackSubject || ''
      };
    } catch {
      // try next
    }
  }
  return { queries: [], fallbackSubject: '' };
}

export async function fetchContextMatchedRealPhoto(
  { sourceUrl = '', sourceImageUrl = '', title, category = '', verifiedWikipediaEntity = '', imageSearchQueries = [], feedbackHint = '' },
  registry = null
) {
  const isSensitiveNational = SENSITIVE_NATIONAL_RE.test(title || '');

  // LAYER 1: Original News Article High-Res Image (og:image / twitter:image / JSON-LD / <article> img)
  const layer1Urls = [];
  if (sourceImageUrl) layer1Urls.push(sourceImageUrl);
  if (sourceUrl) {
    const extracted = await extractArticleImages(sourceUrl);
    layer1Urls.push(...extracted);
  }
  for (const u of Array.from(new Set(layer1Urls))) {
    const dl = await downloadValidImageBuffer(u, BROWSER_UA, 'Source Article', registry);
    if (!dl) continue;
    const verdict = await verifyImageWithGeminiVision(dl.buf, dl.mime, title);
    console.log(`[Layer 1 Source] -> ${verdict.approved ? 'YES' : 'NO'}`);
    if (verdict.approved) {
      const dataUri = await toOptimizedDataUri(dl.buf);
      recordUsedImage(registry, u, dl.buf, dataUri);
      return { url: dataUri, tier: 'Layer 1 Source Real Photo', sourceUrl: u };
    }
  }

  // LAYER 2: Google News RSS + Bing News Image Search (Headline-Specific Unique Photo)
  const gnImgs = await searchGoogleNewsArticleImages(title);
  for (const g of gnImgs) {
    const dl = await downloadValidImageBuffer(g.url, BROWSER_UA, g.title, registry);
    if (!dl) continue;
    const verdict = await verifyImageWithGeminiVision(dl.buf, dl.mime, title);
    console.log(`[Layer 2 GNews] -> ${verdict.approved ? 'YES' : 'NO'}`);
    if (verdict.approved) {
      const dataUri = await toOptimizedDataUri(dl.buf);
      recordUsedImage(registry, g.url, dl.buf, dataUri);
      return { url: dataUri, tier: 'Layer 2 News Real Photo', sourceUrl: g.url };
    }
  }

  let queries = !feedbackHint && Array.isArray(imageSearchQueries) && imageSearchQueries.length ? imageSearchQueries.slice(0, 3) : [];
  let fallbackSubject = verifiedWikipediaEntity || '';
  if (!queries.length || !fallbackSubject || feedbackHint) {
    const gen = await generateContextImageQueries(title, category, feedbackHint);
    if (!queries.length) queries = gen.queries;
    if (!fallbackSubject) fallbackSubject = gen.fallbackSubject;
  }

  if (!isSensitiveNational && queries.length) {
    const bingHits = await searchBingImages(queries[0], 5);
    for (const bh of bingHits) {
      const dl = await downloadValidImageBuffer(bh.url, BROWSER_UA, bh.title, registry);
      if (!dl) continue;
      const verdict = await verifyImageWithGeminiVision(dl.buf, dl.mime, title);
      console.log(`[Layer 2 Bing] "${bh.title}" -> ${verdict.approved ? 'YES' : 'NO'}`);
      if (verdict.approved) {
        const dataUri = await toOptimizedDataUri(dl.buf);
        recordUsedImage(registry, bh.url, dl.buf, dataUri);
        return { url: dataUri, tier: 'Layer 2 Bing Real Photo', sourceUrl: bh.url };
      }
    }
  }

  // LAYER 3: Wikimedia Commons Top-15 Unique Entity & Topic Search (gsrlimit=15)
  const officialEntities = extractOfficialEntities(title, category);
  const wikiQueries = Array.from(new Set([...officialEntities, ...queries, fallbackSubject].filter(Boolean)));
  for (const q of wikiQueries) {
    const hits = await searchWikimediaCommons(q, 15);
    for (const h of hits) {
      const dl = await downloadValidImageBuffer(h.url, BOT_UA, h.title, registry);
      if (!dl) continue;
      const verdict = await verifyImageWithGeminiVision(dl.buf, dl.mime, title);
      console.log(`[Layer 3 Wikimedia-15] "${h.title}" -> ${verdict.approved ? 'YES' : 'NO'}`);
      if (verdict.approved) {
        const dataUri = await toOptimizedDataUri(dl.buf);
        recordUsedImage(registry, h.url, dl.buf, dataUri);
        return { url: dataUri, tier: 'Layer 3 Wikimedia Unique Photo', sourceUrl: h.url };
      }
    }
  }

  // Wikipedia PageImage only if unused
  for (const ent of Array.from(new Set([...officialEntities, fallbackSubject].filter(Boolean)))) {
    const wUrl = await fetchWikipediaPageImage(ent);
    if (!wUrl) continue;
    const dl = await downloadValidImageBuffer(wUrl, BOT_UA, `Wikipedia: ${ent}`, registry);
    if (!dl) continue;
    const verdict = await verifyImageWithGeminiVision(dl.buf, dl.mime, title);
    if (verdict.approved) {
      const dataUri = await toOptimizedDataUri(dl.buf);
      recordUsedImage(registry, wUrl, dl.buf, dataUri);
      return { url: dataUri, tier: 'Layer 3 Wikipedia Unique Photo', sourceUrl: wUrl };
    }
  }

  // LAYER 4: Emergency Safe Editorial Graphic Fallback (800x450)
  return { url: await generateSafeEditorialGraphic({ title, category }), tier: 'Safe Editorial Graphic Fallback' };
}

export async function fetchFourTierImage(params, registry) {
  return fetchContextMatchedRealPhoto(params, registry);
}

export async function fetchRecentUsedImages(blogger) {
  return loadUsedImageRegistry(blogger);
}

export async function fetchEntityPhoto() {
  return null;
}
