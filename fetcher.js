import Parser from 'rss-parser';
import { CONFIG } from './config.js';

const parser = new Parser({
  customFields: {
    item: [
      ['media:group', 'mediaGroup'],
      ['media:content', 'mediaContent', { keepArray: true }],
      ['media:thumbnail', 'mediaThumbnail', { keepArray: true }],
      ['enclosure', 'rssEnclosure', { keepArray: true }],
      ['content:encoded', 'contentEncoded'],
      ['yt:videoId', 'videoId']
    ]
  }
});

function extractRssImageCandidates(entry) {
  const candidates = [];
  const values = Array.isArray(entry.mediaContent) ? entry.mediaContent : entry.mediaContent ? [entry.mediaContent] : [];
  for (const value of values) {
    const url = value?.$?.url || value?.url || value?.['@_url'];
    if (url) candidates.push(url);
  }
  const enclosures = entry.rssEnclosure || entry.enclosure || [];
  for (const enclosure of (Array.isArray(enclosures) ? enclosures : [enclosures])) {
    const url = enclosure?.url || enclosure?.$?.url;
    const type = enclosure?.type || enclosure?.$?.type || '';
    const imageType = String(type).toLowerCase().startsWith('image/');
    const cleanPath = String(url || '').toLowerCase().split(/[?#]/, 1)[0];
    const imageExtension = ['.jpg', '.jpeg', '.png', '.webp'].some((extension) => cleanPath.endsWith(extension));
    if (url && (imageType || imageExtension)) candidates.push(url);
  }
  return Array.from(new Set(candidates));
}
function extractRssImage(entry) {
  return extractRssImageCandidates(entry)[0] || null;
}

/**
 * Extract view count from YouTube RSS media:group -> media:community -> media:statistics
 */
function extractViews(item) {
  try {
    const stats = item.mediaGroup?.['media:community']?.[0]?.['media:statistics']?.[0]?.['$'];
    return stats?.views ? parseInt(stats.views, 10) : 0;
  } catch {
    return 0;
  }
}

/**
 * Calculate viral velocity (views per minute since publication)
 */
function calculateVelocity(views, pubDateStr) {
  const pubTime = new Date(pubDateStr).getTime();
  const ageMinutes = Math.max(1, (Date.now() - pubTime) / 60000);
  return views / ageMinutes;
}

/**
 * Fetch trending videos from YouTube channel Uploads Playlist RSS feeds
 */
async function fetchYouTubeTrending(cutoffTime) {
  const items = [];
  for (const ch of CONFIG.YOUTUBE_PLAYLISTS) {
    const url = `https://www.youtube.com/feeds/videos.xml?playlist_id=${ch.playlistId}`;
    try {
      const feed = await parser.parseURL(url);
      for (const entry of feed.items || []) {
        const pubTime = new Date(entry.pubDate || entry.isoDate).getTime();
        if (pubTime >= cutoffTime) {
          const views = extractViews(entry);
          items.push({
            source: ch.name,
            type: 'youtube',
            title: entry.title,
            link: entry.link,
            pubDate: entry.pubDate || entry.isoDate,
            views,
            velocity: calculateVelocity(views, entry.pubDate || entry.isoDate),
            thumbnail: entry.videoId
              ? `https://i.ytimg.com/vi/${entry.videoId}/maxresdefault.jpg`
              : null
          });
        }
      }
    } catch (err) {
      console.warn(`[YouTube] Failed to fetch ${ch.name}:`, err.message);
    }
  }
  return items;
}

/**
 * Fetch recent headlines from Google News Hindi RSS
 */
async function fetchGoogleNewsTrending(cutoffTime) {
  const items = [];
  try {
    const feed = await parser.parseURL(CONFIG.GOOGLE_NEWS_RSS);
    for (const entry of feed.items || []) {
      const pubTime = new Date(entry.pubDate || entry.isoDate).getTime();
      if (pubTime >= cutoffTime) {
        items.push({
          source: 'Google News',
          type: 'rss',
          title: entry.title,
          link: entry.link,
          pubDate: entry.pubDate || entry.isoDate,
          views: 0,
          velocity: 100, // baseline priority for fresh Google News items
          snippet: entry.contentSnippet || entry.content || '',
          sourceImageUrl: extractRssImage(entry),
          sourceImageUrls: extractRssImageCandidates(entry),
          sourceImageUrls: extractRssImageCandidates(entry)
        });
      }
    }
  } catch (err) {
    console.warn('[Google News] Failed to fetch RSS:', err.message);
  }
  return items;
}

/**
 * Search Google News RSS for a specific keyword/headline to gather facts
 */
export async function gatherFactsFromGoogleNews(query) {
  const cleanQuery = String(query || '').replace(/[^\\p{L}\\p{N}\\s]/gu, ' ').trim().split(/\\s+/).slice(0, 8).join(' ');
  if (!cleanQuery) return '';
  const searchUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(cleanQuery)}&hl=hi&gl=IN&ceid=IN:hi`;
  try {
    const feed = await parser.parseURL(searchUrl);
    const facts = (feed.items || []).map((item) => {
      const title = String(item.title || '').replace(/<[^>]*>/g, ' ').trim();
      const snippet = String(item.contentSnippet || item.content || item.description || '').replace(/<[^>]*>/g, ' ').replace(/\\s+/g, ' ').trim();
      if (!title || snippet.length < 30) return '';
      return `Publisher report: ${title} (${item.pubDate || ''})\\nVerified source text: ${snippet.slice(0, 1200)}`;
    }).filter(Boolean).slice(0, 2);
    return facts.join('\\n\\n');
  } catch (err) {
    const status = String(err?.statusCode || err?.status || '').match(/\\d{3}/)?.[0];
    console.warn('[Facts] Google News RSS unavailable; reason=' + (status ? 'HTTP ' + status : err?.name || 'request failed'));
    return '';
  }
}

/**
 * Get top viral news candidates from the last N hours
 */
export async function getTrendingNews() {
  const cutoffTime = Date.now() - CONFIG.LOOKBACK_HOURS * 3600 * 1000;
  const [ytItems, gnItems] = await Promise.all([
    fetchYouTubeTrending(cutoffTime),
    fetchGoogleNewsTrending(cutoffTime)
  ]);

  const combined = [...ytItems, ...gnItems];
  return prioritizeNewsStories(combined);
}

const ENTERTAINMENT_QUERIES = [
  '"Bigg Boss" OR "बिग बॉस" OR बिगबॉस OR eviction OR "Weekend Ka Vaar"',
  'Bollywood OR बॉलीवुड OR OTT OR "box office" OR "बॉक्स ऑफिस" OR "web series" OR casting',
  '"Rise and Fall" OR "Khatron Ke Khiladi" OR "Indian Idol" OR "खतरों के खिलाड़ी" OR "इंडियन आइडल" OR "reality show"'
];

const HIGH_TRP_PATTERNS = [
  { name: 'Bigg Boss', score: 140, pattern: /bigg\s*boss|बिग\s*बॉस|बिगबॉस|weekend\s*ka\s*vaar|वीकेंड\s*का\s*वार|wild\s*card|evict/i },
  { name: 'Reality TV', score: 110, pattern: /rise\s*and\s*fall|khatron\s*ke\s*khiladi|indian\s*idol|reality\s*show|खतरों\s*के\s*खिलाड़ी|इंडियन\s*आइडल|रियलिटी\s*शो/i },
  { name: 'Bollywood / OTT', score: 85, pattern: /bollywood|बॉलीवुड|ott|box\s*office|बॉक्स\s*ऑफिस|web\s*series|वेब\s*सीरीज़|casting|कास्टिंग|actor|अभिनेता|actress|अभिनेत्री/i }
];

const DRY_NEWS_PATTERN = /psu|quarterly\s*results?|share\s*market|corporate\s*earnings|सेबी|निफ्टी|सेंसेक्स|तिमाही\s*नतीजे|सरकारी\s*टेंडर/i;

export function newsPriorityScore(item) {
  const text = `${item.title || ''} ${item.snippet || ''}`;
  let score = 0;
  for (const topic of HIGH_TRP_PATTERNS) {
    if (topic.pattern.test(text)) score += topic.score;
  }
  if (item.category === 'मनोरंजन') score += 25;
  if (DRY_NEWS_PATTERN.test(text) && score < 50) score -= 60;
  return score;
}

export function prioritizeNewsStories(items) {
  return [...items]
    .map((item) => ({ ...item, priorityScore: newsPriorityScore(item) }))
    .sort((a, b) => b.priorityScore - a.priorityScore || (b.velocity || 0) - (a.velocity || 0));
}

export const CATEGORY_FEEDS = {
  'खेल': 'https://news.google.com/rss/search?q=Cricket+OR+IPL+OR+Team+India+OR+Sports&hl=hi&gl=IN&ceid=IN:hi',
  'मनोरंजन': 'https://news.google.com/rss/search?q=Bollywood+OR+OTT+OR+Cinema+OR+Entertainment&hl=hi&gl=IN&ceid=IN:hi',
  'गैजेट्स': 'https://news.google.com/rss/search?q=Smartphone+OR+Laptop+OR+Gadgets+OR+AI+Tools&hl=hi&gl=IN&ceid=IN:hi',
  'बिज़नेस': 'https://news.google.com/rss/search?q=Business+OR+Economy+OR+Share+Market+OR+Startup&hl=hi&gl=IN&ceid=IN:hi',
  'सरकारी योजनाएं': 'https://news.google.com/rss/search?q=Sarkari+Yojana+OR+PM+Kisan+OR+Awas+Yojana&hl=hi&gl=IN&ceid=IN:hi',
  'नौकरी और रिजल्ट': 'https://news.google.com/rss/search?q=Sarkari+Naukri+OR+Admit+Card+OR+Result+OR+Vacancy&hl=hi&gl=IN&ceid=IN:hi',
  'राज्य': 'https://news.google.com/rss/search?q=Jharkhand+OR+Bihar+OR+UP+OR+Rajasthan+News&hl=hi&gl=IN&ceid=IN:hi',
  'देश': 'https://news.google.com/rss/search?q=India+National+News+OR+Parliament+OR+Supreme+Court&hl=hi&gl=IN&ceid=IN:hi',
  'विदेश': 'https://news.google.com/rss/search?q=World+News+OR+International+News+India&hl=hi&gl=IN&ceid=IN:hi',
  'धर्म': 'https://news.google.com/rss/search?q=Rashifal+OR+Dharm+OR+Festival+OR+Mandir+OR+Vastu&hl=hi&gl=IN&ceid=IN:hi'
};

export async function fetchTrendingByCategory(category) {
  const urls = category === 'मनोरंजन'
    ? ENTERTAINMENT_QUERIES.map((query) => `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=hi&gl=IN&ceid=IN:hi`)
    : [CATEGORY_FEEDS[category] || CONFIG.GOOGLE_NEWS_RSS];
  const feeds = await Promise.all(urls.map(async (url) => {
    try {
      return await parser.parseURL(url);
    } catch (err) {
      console.warn(`[Category Fetch] Failed for ${category}:`, err.message);
      return { items: [] };
    }
  }));
  const seen = new Set();
  const items = feeds.flatMap((feed) => feed.items || []).filter((entry) => {
    if (!entry.link || seen.has(entry.link)) return false;
    seen.add(entry.link);
    return true;
  }).map((entry) => ({
    source: `Google News (${category})`,
    type: 'rss',
    category,
    title: entry.title,
    link: entry.link,
    pubDate: entry.pubDate || entry.isoDate,
    views: 0,
    velocity: 100,
    snippet: entry.contentSnippet || entry.content || '',
    sourceImageUrl: extractRssImage(entry),
          sourceImageUrls: extractRssImageCandidates(entry)
  }));
  return prioritizeNewsStories(items);
}

// Balanced publication rotation buckets. All candidates come from Google News
// publisher RSS feeds; the YouTube creator-channel RSS source is intentionally
// excluded from publication selection.
export const MAX_AGE_HOURS = 5;
export const PREFERRED_MAX_AGE_HOURS = 4;

export function articleAgeMinutes(item, now = Date.now()) {
  const rawTimestamp = item?.pubDate || item?.isoDate || item?.publishedAt || item?.date;
  const publishedAt = Date.parse(rawTimestamp || '');
  if (!Number.isFinite(publishedAt)) return null;
  const ageMinutes = Math.floor((now - publishedAt) / 60000);
  if (ageMinutes < 0 || ageMinutes > MAX_AGE_HOURS * 60) return null;
  return ageMinutes;
}

function decodeTrendXml(value = '') {
  return String(value).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, ' ')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16))).trim();
}

function trendTag(block, tag) {
  const lower = block.toLowerCase();
  const open = '<' + tag.toLowerCase();
  const close = '</' + tag.toLowerCase() + '>';
  const startAt = lower.indexOf(open);
  if (startAt < 0) return '';
  const contentAt = block.indexOf('>', startAt) + 1;
  const endAt = lower.indexOf(close, contentAt);
  return endAt < 0 ? '' : decodeTrendXml(block.slice(contentAt, endAt));
}

export async function fetchGoogleTrendsIndia(publishedTrendKeys = new Set()) {
  const endpoint = 'https://trends.google.com/trending/rss?geo=IN';
  try {
    const response = await fetch(endpoint, {
      headers: { 'User-Agent': DIRECT_FEED_UA, Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8' },
      signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) {
      console.warn('[Google Trends India] status=' + response.status + '; skipping trends fallback.');
      return [];
    }
    const xml = await response.text();
    const parsed = await parser.parseString(xml);
    const blocks = [...xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)].map((match) => match[1]);
    const candidates = [];
    for (let index = 0; index < (parsed.items || []).length; index += 1) {
      const entry = parsed.items[index];
      const trendTopic = String(entry.title || '').trim();
      const trendTopicKey = trendTopic.toLocaleLowerCase('en-IN').normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '');
      const ageMinutes = articleAgeMinutes({ pubDate: entry.pubDate || entry.isoDate });
      if (!trendTopic || !trendTopicKey || publishedTrendKeys.has(trendTopicKey) || ageMinutes === null) continue;
      const block = blocks[index] || '';
      const newsBlocks = [...block.matchAll(/<ht:news_item\b[^>]*>([\s\S]*?)<\/ht:news_item>/gi)].map((match) => match[1]);
      const news = newsBlocks.map((newsBlock) => ({
        title: trendTag(newsBlock, 'ht:news_item_title'),
        url: trendTag(newsBlock, 'ht:news_item_url'),
        source: trendTag(newsBlock, 'ht:news_item_source')
      })).find((item) => /^https?:\/\//i.test(item.url) && !/news\.google\.com|trends\.google\.com/i.test(item.url));
      if (!news) continue;
      const traffic = Number(String(trendTag(block, 'ht:approx_traffic') || '').replace(/[^\d]/g, '')) || 0;
      candidates.push({
        source: news.source || 'Google Trends India',
        type: 'rss',
        category: 'राज्य',
        rotationBucket: 'Viral & Trending India',
        title: trendTopic,
        trendTopic,
        trendTopicKey,
        link: news.url,
        pubDate: entry.pubDate || entry.isoDate,
        ageMinutes,
        views: 0,
        velocity: traffic,
        snippet: 'Google Trends India topic: ' + trendTopic + '. Related report: ' + news.title + '.',
        sourceImageUrl: null,
        sourceImageUrls: []
      });
    }
    const ranked = candidates.sort((a, b) => (b.velocity || 0) - (a.velocity || 0) || a.ageMinutes - b.ageMinutes);
    console.info('[Google Trends India] fresh_topics=' + ranked.length + '.');
    return ranked;
  } catch (err) {
    console.warn('[Google Trends India] unavailable; reason=' + (err?.name || 'Error') + '.');
    return [];
  }
}

export const ROTATION_BUCKETS = [
  'Entertainment & High-TRP',
  'Viral & Trending India',
  'National / Breaking & Utility',
  'Sports / Tech / Auto / Business'
];

const ROTATION_BUCKET_QUERIES = {
  'Viral & Trending India': [
    '"viral India" OR "trending India" OR "वायरल खबर" OR "वायरल वीडियो"',
    '"India viral news" OR "सोशल मीडिया पर वायरल" OR "देश में ट्रेंड"'
  ],
  'National / Breaking & Utility': [
    '"India breaking news" OR "national news India" OR "भारत की बड़ी खबर"',
    'Parliament OR Supreme Court India OR policy change India OR public utility India OR "सरकारी नियम"'
  ],
  'Sports / Tech / Auto / Business': [
    'India cricket OR "Team India" OR major sports India OR क्रिकेट',
    'India technology OR smartphone OR gadgets OR electric vehicle OR auto India',
    'India business OR economy OR startup OR market OR कारोबार'
  ]
};

const ROTATION_BUCKET_CATEGORY = {
  'Viral & Trending India': 'राज्य',
  'National / Breaking & Utility': 'देश',
  'Sports / Tech / Auto / Business': 'बिज़नेस'
};

const DIRECT_ROTATION_FEEDS = {
  'Entertainment & High-TRP': [
    { name: 'ABP Live Bollywood', url: 'https://www.abplive.com/entertainment/bollywood/feed' },
    { name: 'ABP Live Television', url: 'https://www.abplive.com/entertainment/television/feed' },
    { name: 'ABP Live OTT', url: 'https://www.abplive.com/entertainment/ott/feed' },
    { name: 'Aaj Tak Hindi', url: 'https://www.aajtak.in/rssfeeds?id=home' }
  ],
  'Viral & Trending India': [
    { name: 'ABP Live Trending', url: 'https://www.abplive.com/trending/feed' },
    { name: 'Aaj Tak Hindi', url: 'https://www.aajtak.in/rssfeeds?id=home' },
    { name: 'Amar Ujala Breaking', url: 'https://www.amarujala.com/rss/breaking-news.xml' }
  ],
  'National / Breaking & Utility': [
    { name: 'BBC Hindi', url: 'https://feeds.bbci.co.uk/hindi/rss.xml' },
    { name: 'ABP Live India', url: 'https://www.abplive.com/news/india/feed' },
    { name: 'Aaj Tak Hindi', url: 'https://www.aajtak.in/rssfeeds?id=home' }
  ],
  'Sports / Tech / Auto / Business': [
    { name: 'ABP Live Sports', url: 'https://www.abplive.com/sports/feed' },
    { name: 'ABP Live Technology', url: 'https://www.abplive.com/technology/feed' },
    { name: 'ABP Live Business', url: 'https://www.abplive.com/business/feed' },
    { name: 'ABP Live Auto', url: 'https://www.abplive.com/auto/feed' }
  ]
};

const DIRECT_FEED_UA = 'Mozilla/5.0 (compatible; NewsYatraBot/1.0; +https://newsyatraofficial.blogspot.com/)';

async function parseEditorialFeed(feed) {
  try {
    const response = await fetch(feed.url, {
      headers: {
        'User-Agent': DIRECT_FEED_UA,
        Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8'
      },
      signal: AbortSignal.timeout(12000)
    });
    if (!response.ok) {
      console.warn(`[Direct RSS] publisher=${feed.name} status=${response.status}; skipping feed.`);
      return [];
    }
    const xml = await response.text();
    const parsed = await parser.parseString(xml);
    return (parsed.items || []).map((entry) => {
      const sourceImageUrls = extractRssImageCandidates(entry);
      return {
        source: feed.name,
        type: 'rss',
        title: entry.title,
        link: entry.link,
        pubDate: entry.pubDate || entry.isoDate,
        views: 0,
        velocity: 100,
        snippet: entry.contentSnippet || entry.contentEncoded || entry.description || entry.content || '',
        sourceImageUrl: sourceImageUrls[0] || null,
        sourceImageUrls
      };
    });
  } catch (err) {
    console.warn(`[Direct RSS] publisher=${feed.name} error=${err?.name || 'Error'}; skipping feed.`);
    return [];
  }
}

export async function fetchStoriesByRotationBucket(bucket) {
  const directFeeds = DIRECT_ROTATION_FEEDS[bucket] || [];
  const directGroups = await Promise.all(directFeeds.map(parseEditorialFeed));
  const directItems = directGroups.flat().map((item) => ({
    ...item,
    category: ROTATION_BUCKET_CATEGORY[bucket] || (bucket === 'Entertainment & High-TRP' ? 'मनोरंजन' : 'देश'),
    rotationBucket: bucket
  }));
  const freshDirect = directItems.filter((item) => articleAgeMinutes(item) !== null);
  if (freshDirect.length) {
    const unique = new Map();
    for (const item of freshDirect) if (item.link && !unique.has(item.link)) unique.set(item.link, item);
    console.info(`[Direct RSS] bucket=${bucket} fresh=${unique.size}; Google News fallback not needed.`);
    return prioritizeNewsStories([...unique.values()]);
  }

  console.warn(`[Direct RSS] bucket=${bucket} has no fresh items; using Google News as secondary fallback.`);
  const queries = bucket === 'Entertainment & High-TRP'
    ? ENTERTAINMENT_QUERIES
    : ROTATION_BUCKET_QUERIES[bucket];
  if (!queries) return [];
  const feeds = await Promise.all(queries.map(async (query) => {
    const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=hi&gl=IN&ceid=IN:hi`;
    try {
      const response = await fetch(url, {
        headers: { 'User-Agent': DIRECT_FEED_UA, Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8' },
        signal: AbortSignal.timeout(10000)
      });
      if (!response.ok) {
        console.warn(`[Google News RSS fallback] bucket=${bucket} status=${response.status}; skipping.`);
        return { items: [] };
      }
      return parser.parseString(await response.text());
    } catch (err) {
      console.warn(`[Google News RSS fallback] bucket=${bucket} error=${err?.name || 'Error'}; skipping.`);
      return { items: [] };
    }
  }));
  const unique = new Map();
  for (const entry of feeds.flatMap((feed) => feed.items || [])) {
    const sourceImageUrls = extractRssImageCandidates(entry);
    if (!entry.link || unique.has(entry.link)) continue;
    unique.set(entry.link, {
      source: 'Google News RSS (secondary fallback)',
      type: 'rss',
      category: ROTATION_BUCKET_CATEGORY[bucket] || (bucket === 'Entertainment & High-TRP' ? 'मनोरंजन' : 'देश'),
      rotationBucket: bucket,
      title: entry.title,
      link: entry.link,
      pubDate: entry.pubDate || entry.isoDate,
      views: 0,
      velocity: 100,
      snippet: entry.contentSnippet || entry.contentEncoded || entry.description || entry.content || '',
      sourceImageUrl: sourceImageUrls[0] || null,
      sourceImageUrls
    });
  }
  return prioritizeNewsStories([...unique.values()].filter((item) => articleAgeMinutes(item) !== null));
}
