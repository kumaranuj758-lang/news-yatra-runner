import sharp from 'sharp';
import crypto from 'crypto';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { CONFIG } from './config.js';
import { loadUsedImageRegistry, isImageDuplicate, recordUsedImage } from './imageDeduplicator.js';
import { normalizeImageUrl } from './imageUrlUtils.js';

const BOT_UA = 'NewsYatraBot/1.0 (https://newsyatraofficial.blogspot.com; contact: kumaranuj758@gmail.com)';
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const MEME_USER_UPLOAD_DOMAINS = /(^|\.)(pinterest|pinimg|imgflip|knowyourmeme|memegenerator|giphy|tenor|redd\.it|reddit|tumblr|wattpad|quora|memedroid|ifunny)(\.|$)/i;
const BLOCKED_DOMAINS = /(shutterstock|istockphoto|istock|getty(?:images)?|alamy|123rf|dreamstime|depositphotos|vecteezy|adobe\.com|stock\.adobe|canva\.com|gstatic\.com\/images|lh3\.googleusercontent\.com\/J6_coFbogxhRI9iM864NL_liGXvsQp2AupsKei7z0cNNfDvGUmWUy20nuUhkREQyrpY4bEeIBuc)/i;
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

const THUMBNAIL_WIDTH = 1280;
const THUMBNAIL_HEIGHT = 720;
const MAX_THUMBNAIL_BYTES = 250 * 1024;
const ASSET_REPOSITORY = 'kumaranuj758-lang/news-yatra-assets';

function configuredGeminiKeys() {
  return Array.from(new Set([
    ...(process.env.GEMINI_API_KEYS || '').split(/[\s,;]+/),
    process.env.GEMINI_API_KEY || CONFIG.GEMINI_API_KEY || ''
  ].map((key) => key.trim()).filter(Boolean)));
}

function escapeXml(value = '') {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function deriveHindiHook(title = '', category = '') {
  const text = String(title || '');
  if (/(aryan\s+khan|आर्यन\s+खान)/i.test(text)) return 'आर्यन खान की पहली सीरीज़';
  if (/(shah\s+rukh\s+khan|शाहरुख\s+खान|शाह\s+रुख\s+खान)/i.test(text)) return 'शाहरुख खान पर सबकी नज़र';
  if (/मोदी/.test(text) && /राहुल गांधी/.test(text)) return 'मोदी बनाम राहुल गांधी';
  if (/मोदी/.test(text) && /(ट्रेन|रेल|उद्घाटन)/.test(text)) return 'मोदी ने ट्रेन को हरी झंडी';
  if (/(virat|kohli|विराट|कोहली)/i.test(text) && /(cricket|odi|वनडे|क्रिकेट|भारत|india)/i.test(text)) return 'कोहली पर रहेंगी सबकी नज़रें';
  if (/(\bind\b|india|भारत).*(\bsl\b|sri lanka|श्रीलंका)|\bsl\b.*\bind\b/i.test(text)) return 'भारत श्रीलंका में होगी टक्कर';
  const words = (text.match(/[\u0900-\u097f]+/g) || []).slice(0, 6);
  const hook = words.join(' ');
  return isCompleteHindiHook(hook) ? hook : 'देश की बड़ी ख़बर आज';
}

function isCompleteHindiHook(value = '') {
  const words = String(value).trim().split(/\s+/).filter(Boolean);
  if (words.length < 3 || words.length > 6 || !/[\u0900-\u097f]/.test(value) || /[A-Za-z]/.test(value)) return false;
  return !/(?:\s|^)(?:के\s+लिए|के|का|की|में|पर|से|को|और|तथा|हेतु)$/u.test(value.trim());
}

function isBlockedImageUrl(value = '') {
  const url = String(value || '');
  if (BLOCKED_DOMAINS.test(url)) return true;
  try {
    return MEME_USER_UPLOAD_DOMAINS.test(new URL(url).hostname.toLowerCase());
  } catch {
    return MEME_USER_UPLOAD_DOMAINS.test(url);
  }
}

function safeImageHost(value = '') {
  try { return new URL(value).hostname.toLowerCase(); } catch { return 'invalid-url'; }
}

function fallbackSubjects(title = '', category = '') {
  const text = String(title).toLowerCase();
  if (/(aryan\s+khan|आर्यन\s+खान)/i.test(text)) return ['Aryan Khan', 'Shah Rukh Khan'];
  if (/(shah\s+rukh\s+khan|शाहरुख\s+खान|शाह\s+रुख\s+खान)/i.test(text)) return ['Shah Rukh Khan', 'Aryan Khan'];
  if (/(\bind\b|india|भारत)/i.test(text) && /(\bsl\b|sri lanka|श्रीलंका)/i.test(text) && /(odi|वनडे|क्रिकेट|cricket)/i.test(text)) {
    const subjects = [];
    if (/(virat|kohli|विराट|कोहली)/i.test(text)) subjects.push('Virat Kohli India cricket');
    if (/(ahmedabad|अहमदाबाद)/i.test(text) && /(airport|हवाई अड्ड|एयरपोर्ट)/i.test(text)) subjects.push('Ahmedabad airport Indian cricket team');
    else if (/(ahmedabad|अहमदाबाद)/i.test(text)) subjects.push('Virat Kohli Ahmedabad cricket stadium');
    subjects.push('India Sri Lanka ODI cricket team');
    return Array.from(new Set(subjects)).slice(0, 2);
  }
  if (/मोदी/.test(text) && /राहुल गांधी/.test(text)) return ['Narendra Modi portrait', 'Rahul Gandhi portrait'];
  if (/मोदी/.test(text) && /(ट्रेन|रेल|उद्घाटन)/.test(text)) return ['Modi train inauguration India', 'Narendra Modi railway event'];
  const entities = extractOfficialEntities(title, category).slice(0, 2);
  if (entities.length) return entities.map((entity) => `${entity} news photo`);
  return [];
}

function normalizeVisualPlan(plan = {}, { title = '', category = '' } = {}) {
  const isAryanKhanEntertainmentStory = /(aryan\s+khan|आर्यन\s+खान)/i.test(String(title))
    && !(/\bvs\b|बनाम|के बीच|मुकाबला|टक्कर|विवाद/i.test(String(title)));
  const mode = isAryanKhanEntertainmentStory
    ? 'topic'
    : ['versus', 'event_single', 'topic'].includes(plan.mode)
      ? plan.mode
    : (/\bvs\b|बनाम|के बीच|मुकाबला|टक्कर|विवाद|तीखी वार|तकरार/.test(String(title).toLowerCase())
      ? 'versus'
      : (/(करते हुए|उद्घाटन|शुरुआत|लॉन्च|लोकार्पण|inaugurat|launching|opening)/i.test(String(title)) ? 'event_single' : 'topic'));
  const rawSubjects = Array.isArray(plan.subjects) ? plan.subjects : [];
  let subjects = rawSubjects.map((x) => {
    const query = String(x || '').trim();
    if (/\b(Narendra Modi|Rahul Gandhi)\b/i.test(query) && !/(portrait|headshot|photo|image|inaugurat|train|rally|speech|meeting)/i.test(query)) return `${query} portrait photo`;
    return query;
  }).filter(Boolean).slice(0, 2);
  if (!subjects.length) subjects = fallbackSubjects(title, category);
  if (mode === 'versus' && subjects.length < 2) {
    const fallbacks = fallbackSubjects(title, category);
    subjects = [...subjects, ...fallbacks.filter((x) => !subjects.includes(x))].slice(0, 2);
  }
  const hook = String(plan.shortHeadline || '').trim();
  const shortHeadline = isCompleteHindiHook(hook) ? hook : deriveHindiHook(title, category);
  const accentColor = /^#[0-9a-f]{6}$/i.test(String(plan.accentColor || '')) ? plan.accentColor : '#e11d48';
  return {
    mode,
    subjects,
    shortHeadline,
    badge: String(plan.badge || (mode === 'versus' ? 'VS' : 'बड़ी ख़बर')).trim().slice(0, 20),
    accentColor
  };
}

function parseModelJson(raw = '') {
  const clean = String(raw).replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  const start = clean.indexOf('{');
  const end = clean.lastIndexOf('}');
  if (start < 0 || end < start) return null;
  try { return JSON.parse(clean.slice(start, end + 1)); } catch { return null; }
}

/** Plan a visual using Gemini first and Groq as provider fallback. */
export async function planThumbnailVisual({ title = '', summary = '', category = '' }) {
  const instruction = `Plan a realistic editorial news thumbnail from this Hindi article. Return JSON only with: mode ("versus" for two people/sides clashing, "event_single" for one person doing a specific action/event, otherwise "topic"), subjects (1 or 2 exact visual search queries in English built from proper nouns/entities in the title or summary; never use generic mood, meme, quote, reaction, or stock phrases), shortHeadline (a complete, punchy 3-6 word Devanagari Hindi phrase that makes sense by itself; never output a fragment and never end with "के लिए", "का", "की", "के", "में", "पर", "से", or "को"), badge (optional short tag), accentColor (hex). Prefer the named people, teams, venue, location, or specific product/event. Do not invent visual facts.\nTitle: ${String(title).slice(0, 500)}\nSummary: ${String(summary).slice(0, 1800)}\nCategory: ${String(category).slice(0, 100)}`;
  const geminiKeys = configuredGeminiKeys();
  if (geminiKeys.length) {
    for (const geminiKey of geminiKeys) {
      for (const model of [CONFIG.GEMINI_MODEL, ...CONFIG.GEMINI_FALLBACK_MODELS]) {
        try {
          const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${geminiKey}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ contents: [{ parts: [{ text: instruction }] }], generationConfig: { temperature: 0.2, responseMimeType: 'application/json' } }),
            signal: AbortSignal.timeout(12000)
          });
          if (!res.ok) continue;
          const data = await res.json();
          const parsed = parseModelJson(data.candidates?.[0]?.content?.parts?.[0]?.text);
          if (parsed) return normalizeVisualPlan(parsed, { title, category });
        } catch { /* Try the next Gemini model without logging request data. */ }
      }
    }
  }

  const groqKey = process.env.GROQ_API_KEY || '';
  if (groqKey) {
    try {
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${groqKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'llama-3.3-70b-versatile',
          messages: [
            { role: 'system', content: 'You create accurate Hindi news thumbnail visual plans. Return strict JSON only.' },
            { role: 'user', content: instruction }
          ],
          temperature: 0.2,
          response_format: { type: 'json_object' }
        }),
        signal: AbortSignal.timeout(12000)
      });
      if (res.ok) {
        const data = await res.json();
        const parsed = parseModelJson(data.choices?.[0]?.message?.content);
        if (parsed) return normalizeVisualPlan(parsed, { title, category });
      }
    } catch { /* Use deterministic fallback if Groq is unavailable. */ }
  }
  return normalizeVisualPlan({}, { title, category });
}

function wrapHeadline(text, maxChars = 22) {
  const words = String(text || 'ताज़ा ख़बर').split(/\s+/);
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

async function encodeBroadcastJpeg(imageBuffers, plan, category, mode) {
  const normalized = normalizeVisualPlan(plan, { title: plan?.shortHeadline, category });
  const accent = normalized.accentColor;
  const cat = escapeXml(category || 'देश');
  const badge = escapeXml(normalized.badge || (mode === 'versus' ? 'VS' : 'बड़ी ख़बर'));
  const lines = wrapHeadline(normalized.shortHeadline, 25).slice(0, 3);
  const headlineSvg = lines.map((line, index) =>
    `<text x="54" y="${535 + index * 67}" font-family="Noto Sans Devanagari, Lohit Devanagari, Nirmala UI, sans-serif" font-size="60" font-weight="900" fill="#fff" stroke="#090d16" stroke-width="2" paint-order="stroke" style="text-shadow:0 3px 8px #000">${escapeXml(line)}</text>`
  ).join('');
  const pillWidth = Math.max(142, Math.min(310, [...(category || 'देश')].length * 24 + 48));
  const badgeWidth = Math.min(190, Math.max(118, [...badge].length * 19 + 34));
  const badgeX = THUMBNAIL_WIDTH - 40 - badgeWidth;
  const commonOverlay = `
    <defs>
      <linearGradient id="bottomScrim" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#090d16" stop-opacity="0"/><stop offset="0.36" stop-color="#090d16" stop-opacity="0.35"/><stop offset="1" stop-color="#090d16" stop-opacity="0.97"/></linearGradient>
      <linearGradient id="pill" x1="0" x2="1"><stop stop-color="#e11d48"/><stop offset="1" stop-color="#9f1239"/></linearGradient>
      <filter id="softGlow" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="12"/></filter>
      <filter id="badgeShadow" x="-80%" y="-80%" width="260%" height="260%"><feGaussianBlur in="SourceAlpha" stdDeviation="8" result="blur"/><feFlood flood-color="${accent}" flood-opacity="0.8"/><feComposite in2="blur" operator="in"/><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>
    </defs>
    <rect width="1280" height="720" fill="url(#bottomScrim)"/>
    <rect x="40" y="34" width="250" height="56" rx="12" fill="url(#pill)"/>
    <path d="M52 34h9v56h-9z" fill="#fff" fill-opacity=".82"/>
    <text x="76" y="71" font-family="Arial, sans-serif" font-size="27" font-weight="900" letter-spacing="1.2" fill="#fff">NEWS YATRA</text>
    <rect x="${300}" y="34" width="${pillWidth}" height="56" rx="12" fill="#0b1220" fill-opacity=".88" stroke="#fff" stroke-opacity=".25"/>
    <text x="${300 + pillWidth / 2}" y="70" text-anchor="middle" font-family="Noto Sans Devanagari, Lohit Devanagari, sans-serif" font-size="24" font-weight="800" fill="#fff">${cat}</text>
    <rect x="${badgeX}" y="40" width="${badgeWidth}" height="44" rx="22" fill="${accent}" fill-opacity=".92"/>
    <text x="${badgeX + badgeWidth / 2}" y="69" text-anchor="middle" font-family="Noto Sans Devanagari, Arial, sans-serif" font-size="21" font-weight="900" fill="#fff">${badge}</text>
    ${headlineSvg}
    <text x="54" y="700" font-family="Arial, sans-serif" font-size="15" font-weight="700" letter-spacing=".8" fill="#dbe4f0" fill-opacity=".8">newsyatraofficial.blogspot.com</text>`;

  let overlays = [];
  if (mode === 'versus' && imageBuffers.length >= 2) {
    const leftMask = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><polygon points="0,0 770,0 505,720 0,720" fill="#fff"/></svg>');
    const rightMask = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><polygon points="770,0 1280,0 1280,720 505,720" fill="#fff"/></svg>');
    const leftImage = await prepareBroadcastPhoto(imageBuffers[0]);
    const rightImage = await prepareBroadcastPhoto(imageBuffers[1]);
    const leftPanel = await sharp(leftImage).composite([{ input: leftMask, blend: 'dest-in' }]).png().toBuffer();
    const rightPanel = await sharp(rightImage).composite([{ input: rightMask, blend: 'dest-in' }]).png().toBuffer();
    const seam = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><path d="M770 0L505 720" stroke="${accent}" stroke-width="32" opacity=".7" filter="url(#glow)"/><path d="M770 0L505 720" stroke="#090d16" stroke-width="16" opacity=".92"/><path d="M770 0L505 720" stroke="#dbe4f0" stroke-width="3" opacity=".95"/><defs><filter id="glow"><feGaussianBlur stdDeviation="12"/></filter></defs></svg>`);
    const versusBadge = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><g filter="url(#badgeShadow)"><circle cx="637" cy="360" r="72" fill="#111827" stroke="#e2e8f0" stroke-width="5"/><circle cx="637" cy="360" r="61" fill="#1f2937" stroke="${accent}" stroke-width="4"/><text x="637" y="375" text-anchor="middle" font-family="Arial, sans-serif" font-size="43" font-weight="1000" fill="#fff">VS</text></g><defs><filter id="badgeShadow" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur in="SourceAlpha" stdDeviation="9" result="blur"/><feFlood flood-color="${accent}" flood-opacity=".85"/><feComposite in2="blur" operator="in"/><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs></svg>`);
    overlays = [{ input: leftPanel }, { input: rightPanel }, { input: seam }, { input: versusBadge }, { input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720">${commonOverlay}</svg>`) }];
  } else {
    const photo = imageBuffers[0];
    if (!photo) throw new Error('Cannot composite a thumbnail without a usable photograph');
    const background = await prepareBroadcastPhoto(photo);
    overlays = [{ input: background }, { input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720">${commonOverlay}</svg>`) }];
  }

  const base = sharp({ create: { width: 1280, height: 720, channels: 3, background: '#090d16' } }).composite(overlays);
  for (const quality of [84, 78, 72, 66, 60, 54, 48, 42, 36, 30]) {
    const jpeg = await base.clone().jpeg({ quality, mozjpeg: true, progressive: true, chromaSubsampling: '4:2:0' }).toBuffer();
    const meta = await sharp(jpeg).metadata();
    if (jpeg.length < MAX_THUMBNAIL_BYTES && meta.width === 1280 && meta.height === 720) return jpeg;
  }
  throw new Error('Broadcast thumbnail could not be compressed below 250 KB');
}

async function prepareBroadcastPhoto(photoBuffer) {
  const oriented = await sharp(photoBuffer).rotate().toBuffer();
  const { width, height } = await sharp(oriented).metadata();
  if (!width || !height) throw new Error('Image dimensions unavailable for thumbnail crop');
  const targetRatio = THUMBNAIL_WIDTH / THUMBNAIL_HEIGHT;
  const sourceRatio = width / height;
  let crop;
  if (sourceRatio > targetRatio) {
    const cropWidth = Math.max(1, Math.round(height * targetRatio));
    crop = { left: Math.max(0, Math.round((width - cropWidth) / 2)), top: 0, width: cropWidth, height };
  } else {
    const cropHeight = Math.max(1, Math.round(width / targetRatio));
    const top = Math.max(0, Math.min(height - cropHeight, Math.round((height - cropHeight) * 0.15)));
    crop = { left: 0, top, width, height: cropHeight };
  }
  return sharp(oriented).extract(crop).resize(1280, 720, { fit: 'fill' }).modulate({ saturation: 1.12 }).linear(1.08, -7).png().toBuffer();
}

export async function compositeEditorialBanner(photoBuf, { title = '', category = '', visualPlan = {}, secondPhotoBuf = null } = {}) {
  const photos = Array.isArray(photoBuf) ? photoBuf : [photoBuf, secondPhotoBuf].filter(Boolean);
  const plan = normalizeVisualPlan(visualPlan, { title, category });
  const mode = plan.mode === 'versus' && photos.length >= 2 ? 'versus' : plan.mode;
  return encodeBroadcastJpeg(photos, plan, category, mode);
}

export async function generateSafeEditorialGraphic({ title, category = '' }) {
  const low = category.toLowerCase();
  const theme = CATEGORY_THEMES.find((t) => t.match.some((m) => low.includes(m)))
    || { c1: '#0F172A', c2: '#B71C1C', pill: 'ताज़ा ख़बर' };
  const lines = wrapHeadline(title, 22);
  const textEls = lines
    .map((l, idx) => `<text x="140" y="${285 + idx * 78}" font-family="Noto Sans Devanagari, Lohit Devanagari, sans-serif" font-size="48" font-weight="bold" fill="#FFFFFF">${escapeXml(l)}</text>`)
    .join('\n  ');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${theme.c1}"/>
      <stop offset="100%" stop-color="${theme.c2}"/>
    </linearGradient>
  </defs>
  <rect width="1280" height="720" fill="url(#bg)"/>
  <rect x="24" y="24" width="1232" height="672" rx="18" fill="none" stroke="rgba(255,255,255,0.18)" stroke-width="3"/>
  <rect x="140" y="72" width="230" height="54" rx="8" fill="#C62828"/>
  <text x="255" y="108" font-family="sans-serif" font-size="26" font-weight="bold" fill="#FFFFFF" text-anchor="middle">NEWS YATRA</text>
  <rect x="388" y="72" width="270" height="54" rx="8" fill="#FACC15"/>
  <text x="523" y="108" font-family="Noto Sans Devanagari, sans-serif" font-size="24" font-weight="bold" fill="#111827" text-anchor="middle">${theme.pill}</text>
  ${textEls}
  <text x="140" y="650" font-family="Noto Sans Devanagari, sans-serif" font-size="22" fill="#E2E8F0">newsyatraofficial.blogspot.com • देश-दुनिया की हर बड़ी ख़बर</text>
</svg>`;
  const jpegBuf = await sharp(Buffer.from(svg)).jpeg({ quality: 78, mozjpeg: true, progressive: true }).toBuffer();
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

async function rejectTextHeavyImage(buf, host) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'news-yatra-image-check-'));
  const imagePath = path.join(directory, 'candidate-image.jpg');
  try {
    await writeFile(imagePath, buf);
    const result = spawnSync('python3', ['scripts/blur_overlays.py', 'inspect', '--input', imagePath], {
      encoding: 'utf8',
      timeout: 15000,
      maxBuffer: 1024 * 1024
    });
    const statusLine = String(result.stdout || '').split(String.fromCharCode(10)).find((line) => line.startsWith('TEXT_HEAVY_CHECK:')) || '';
    if (statusLine) console.info(`[Thumbnail][OCR] host=${host} ${statusLine}`);
    if (result.error || result.status === 1 || result.status === null) {
      console.warn(`[Thumbnail][OCR] candidate rejected host=${host} reason=text-check-unavailable.`);
      return true;
    }
    return result.status === 2;
  } catch (error) {
    console.warn(`[Thumbnail][OCR] candidate rejected host=${host} reason=text-check-${error?.name || 'Error'}.`);
    return true;
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}

async function downloadValidImageBuffer(url, ua = BROWSER_UA, metaTitle = '', registry = null) {
  url = normalizeImageUrl(url);
  const host = safeImageHost(url);
  if (!url) {
    console.info('[Thumbnail][Image] download=rejected reason=empty-url.');
    return null;
  }
  if (isBlockedImageUrl(url)) {
    console.info(`[Thumbnail][Image] download=rejected host=${host} reason=blocked-domain.`);
    return null;
  }
  if (BAD_IMG_URL.test(url) || NEGATIVE_BLOCKLIST.test(url) || NEGATIVE_BLOCKLIST.test(metaTitle)) {
    console.info(`[Thumbnail][Image] download=rejected host=${host} reason=blocked-image-marker.`);
    return null;
  }
  if (registry && isImageDuplicate(registry, url)) {
    console.info(`[Thumbnail][Image] download=rejected host=${host} reason=already-used.`);
    return null;
  }

  for (let attempt = 0; attempt < 3; attempt++) {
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
      if ((res.status === 429 || res.status === 503) && attempt < 2) {
        console.info(`[Thumbnail][Image] retry host=${host} status=${res.status} attempt=${attempt + 1}/3.`);
        await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
        continue;
      }
      if (!res.ok) {
        console.info(`[Thumbnail][Image] download=failed host=${host} status=${res.status}; trying next candidate.`);
        return null;
      }
      if (isBlockedImageUrl(res.url)) {
        console.info(`[Thumbnail][Image] download=rejected host=${safeImageHost(res.url)} reason=blocked-redirect.`);
        return null;
      }
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (ct && !ct.includes('image/') && !ct.includes('octet-stream')) {
        console.info(`[Thumbnail][Image] download=rejected host=${host} reason=content-type-${ct.split(';')[0]}.`);
        return null;
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (!isValidImageMagicBytes(buf)) {
        console.info(`[Thumbnail][Image] download=rejected host=${host} reason=invalid-image-bytes.`);
        return null;
      }
      if (registry && isImageDuplicate(registry, url, buf)) {
        console.info(`[Thumbnail][Image] download=rejected host=${host} reason=duplicate-image.`);
        return null;
      }

      const meta = await sharp(buf).metadata().catch(() => null);
      const aspectRatio = meta?.width && meta?.height ? meta.width / meta.height : 0;
      if (!meta?.width || !meta?.height || meta.width < 600 || meta.height < 330 || aspectRatio > 2.6 || aspectRatio < 0.4) {
        console.info(`[Thumbnail][Image] download=rejected host=${host} reason=invalid-editorial-dimensions size=${meta?.width || 0}x${meta?.height || 0} aspect=${aspectRatio.toFixed(2)}.`);
        return null;
      }
      if (await rejectTextHeavyImage(buf, host)) {
        console.info(`[Thumbnail][Image] download=rejected host=${host} reason=text-heavy-promotional-thumbnail.`);
        return null;
      }
      console.info(`[Thumbnail][Image] download=ok host=${host} size=${meta.width}x${meta.height}.`);
      return { buf, mime: detectMime(buf) };
    } catch (error) {
      if (attempt < 2 && error?.name === 'TimeoutError') {
        console.info(`[Thumbnail][Image] retry host=${host} error=${error.name} attempt=${attempt + 1}/3.`);
        continue;
      }
      console.info(`[Thumbnail][Image] download=failed host=${host} error=${error?.name || 'Error'}; trying next candidate.`);
      return null;
    }
  }
  console.info(`[Thumbnail][Image] download=failed host=${host}; exhausted transient retries.`);
  return null;
}

/**
 * Layer 1 Helper: Extract only canonical metadata and NewsArticle JSON-LD images.
 */
async function extractArticleImages(articleUrl) {
  if (!articleUrl) return [];
  try {
    const host = new URL(articleUrl).hostname.toLowerCase();
    if (host === 'news.google.com' || host.endsWith('.news.google.com')) {
      console.info('[Thumbnail][Source] article_html_skipped reason=Google News redirect; direct publisher RSS is required.');
      return [];
    }
    const res = await fetch(articleUrl, {
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: 'text/html,application/xhtml+xml,application/ld+json,image/webp,*/*;q=0.8',
        Referer: 'https://news.google.com/',
        'Accept-Language': 'hi-IN,hi;q=0.9,en-US;q=0.8,en;q=0.7'
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(15000)
    });
    if (!res.ok) {
      console.info(`[Thumbnail][Source] article_html_status=${res.status} host=${safeImageHost(res.url || articleUrl)}.`);
      return [];
    }
    const html = await res.text();
    const pageUrl = res.url || articleUrl;
    const priorities = [[], [], [], []];
    const parseAttributes = (tag) => {
      const attrs = Object.create(null);
      for (const match of tag.matchAll(/([:\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
        attrs[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? '';
      }
      return attrs;
    };
    for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
      const attrs = parseAttributes(match[0]);
      const key = String(attrs.property || attrs.name || '').toLowerCase();
      const value = attrs.content;
      if (!value) continue;
      if (key === 'og:image' || key === 'og:image:url') priorities[0].push(value);
      else if (key === 'og:image:secure_url') priorities[1].push(value);
      else if (key === 'twitter:image' || key === 'twitter:image:src') priorities[2].push(value);
    }
    for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
      const attrs = parseAttributes(match[0]);
      if (String(attrs.rel || '').toLowerCase().split(/\s+/).includes('image_src') && attrs.href) {
        priorities[2].push(attrs.href);
      }
    }

    const collectNewsArticleImages = (node) => {
      if (!node) return;
      if (Array.isArray(node)) {
        node.forEach(collectNewsArticleImages);
        return;
      }
      if (typeof node !== 'object') return;
      const types = Array.isArray(node['@type']) ? node['@type'] : [node['@type']];
      if (types.some((type) => /newsarticle|article/i.test(String(type || '')))) {
        const images = Array.isArray(node.image) ? node.image : [node.image];
        for (const image of images) {
          const value = typeof image === 'string' ? image : image?.url || image?.contentUrl;
          if (value) priorities[3].push(value);
        }
      }
      Object.values(node).forEach((value) => {
        if (value && typeof value === 'object') collectNewsArticleImages(value);
      });
    };
    for (const match of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
      try { collectNewsArticleImages(JSON.parse(match[1].trim())); } catch { /* ignore malformed page JSON-LD */ }
    }

    const candidates = [];
    for (const group of priorities) candidates.push(...group);
    return Array.from(new Set(candidates.map((value) => normalizeImageUrl(value, pageUrl)).filter(Boolean)))
      .filter((url) => !isBlockedImageUrl(url) && !BAD_IMG_URL.test(url));
  } catch (error) {
    console.info(`[Thumbnail][Source] article_html_fetch_failed host=${safeImageHost(articleUrl)} reason=${error?.name || 'Error'}.`);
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
    if (!res.ok) {
      console.warn(`[Thumbnail][Search] provider=bing status=${res.status} query="${query}".`);
      return [];
    }
    const html = await res.text();
    const results = [];
    const murlRe = /murl&quot;:&quot;(https?:\/\/[^&]+?)&quot;/gi;
    let m;
    while ((m = murlRe.exec(html)) !== null && results.length < max) {
      const imgUrl = m[1].replace(/\\u0026/g, '&');
      if (!isBlockedImageUrl(imgUrl) && !BAD_IMG_URL.test(imgUrl) && !NEGATIVE_BLOCKLIST.test(imgUrl)) {
        results.push({ url: imgUrl, title: `Bing: ${query}` });
      }
    }
    console.info(`[Thumbnail][Search] provider=bing query="${query}" candidates=${results.length}.`);
    return results;
  } catch (error) {
    console.warn(`[Thumbnail][Search] provider=bing query="${query}" error=${error?.name || 'Error'}.`);
    return [];
  }
}

async function searchWikimediaCommons(query, maxPerQuery = 15) {
  const apiUrl = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(query)}&gsrlimit=${maxPerQuery}&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=1600&format=json`;
  try {
    const res = await fetch(apiUrl, { headers: { 'User-Agent': BOT_UA }, signal: AbortSignal.timeout(9000) });
    if (!res.ok) {
      console.warn(`[Thumbnail][Search] provider=wikimedia status=${res.status} query="${query}"; continuing with Wikipedia and web-image fallbacks.`);
      return [];
    }
    const json = await res.json();
    const pages = Object.values(json.query?.pages || {});
    const results = [];
    for (const p of pages) {
      const info = p.imageinfo?.[0];
      if (!info) continue;
      const titleLow = (p.title || '').toLowerCase();
      const mime = (info.mime || '').toLowerCase();
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(mime)) continue;
       if (isBlockedImageUrl(info.thumburl || info.url) || /(svg|map|diagram|chart|logo|icon|flag|emblem|coat_of_arms|signature|seal|meme|quote|reaction|funny|joke|comic|cartoon|gif)/.test(titleLow) || NEGATIVE_BLOCKLIST.test(titleLow)) continue;
       if (info.size && info.size < 20000) continue;
       const aspectRatio = info.width && info.height ? info.width / info.height : 0;
        if ((info.width && info.width < 600) || (info.height && info.height < 330) || (aspectRatio && (aspectRatio > 2.6 || aspectRatio < 0.4))) continue;
       const candidateUrl = normalizeImageUrl(info.thumburl || info.url, 'https://commons.wikimedia.org/');
       if (candidateUrl) results.push({ url: candidateUrl, title: p.title });
    }
    console.info(`[Thumbnail][Search] provider=wikimedia query="${query}" candidates=${results.length}.`);
    return results;
  } catch (error) {
    console.warn(`[Thumbnail][Search] provider=wikimedia query="${query}" error=${error?.name || 'Error'}.`);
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

async function verifyImageWithGeminiVision(buf, mime, headline, { allowOnApiError = false } = {}) {
  const prompt = `Is this a real news/editorial photograph relevant to these subjects and this headline: ${headline}? Reply YES only if the image visibly depicts the named person, team, venue, location, or event in the headline. Reply NO if it is a meme, quote graphic, text poster, cartoon, illustration, screenshot, reaction image, unrelated animal/object/person, or unrelated cricket image. Reply with exactly YES or NO and no explanation.`;
  const visionKeys = configuredGeminiKeys();
  if (!visionKeys.length) {
    console.warn(`[Thumbnail][Vision] API unavailable; ${allowOnApiError ? 'allowing trusted editorial candidate' : 'rejecting unverified web candidate'}.`);
    return { approved: allowOnApiError, reason: 'Gemini Vision unavailable' };
  }
  const models = Array.from(new Set([CONFIG.GEMINI_MODEL, ...CONFIG.GEMINI_FALLBACK_MODELS]));
  const b64 = buf.toString('base64');

  for (const visionKey of visionKeys) for (const model of models) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${visionKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }, { inlineData: { mimeType: mime, data: b64 } }] }],
            generationConfig: { temperature: 0.1 }
          }),
          signal: AbortSignal.timeout(8000)
        }
      );
      if (res.status === 429 || res.status === 503) {
        console.warn(`[Thumbnail][Vision] rate_limit_or_unavailable status=${res.status} model=${model}; trying fallback model.`);
        await new Promise((r) => setTimeout(r, 1500));
        continue;
      }
      if (!res.ok) {
        console.warn(`[Thumbnail][Vision] api_error status=${res.status} model=${model}; trying fallback model.`);
        continue;
      }
      const data = await res.json();
      const reply = (data.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
      if (/^\s*yes\b/i.test(reply)) {
        console.info(`[Thumbnail][Vision] verdict=YES model=${model}.`);
        return { approved: true, reason: 'Gemini Vision approved relevant editorial photo' };
      }
      if (/^\s*no\b/i.test(reply)) {
        console.info(`[Thumbnail][Vision] verdict=NO model=${model}.`);
        return { approved: false, reason: 'Gemini Vision rejected candidate' };
      }
      console.warn(`[Thumbnail][Vision] invalid_response model=${model}; trying fallback model.`);
    } catch (error) {
      console.warn(`[Thumbnail][Vision] request_error model=${model} type=${error?.name || 'Error'}; trying fallback model.`);
    }
  }
  console.warn(`[Thumbnail][Vision] no_valid_verdict; ${allowOnApiError ? 'allowing trusted editorial candidate' : 'rejecting unverified web candidate'}.`);
  return { approved: allowOnApiError, reason: 'Gemini Vision did not return a clear verdict' };
}

async function imageFingerprint(buf) {
  const { data } = await sharp(buf).rotate().resize(16, 16, { fit: 'fill' }).greyscale().raw().toBuffer({ resolveWithObject: true });
  const average = data.reduce((sum, value) => sum + value, 0) / data.length;
  return Array.from(data, (value) => value >= average ? '1' : '0').join('');
}

function fingerprintsMatch(left, right) {
  if (!left || !right || left.length !== right.length) return false;
  let distance = 0;
  for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) distance++;
  return distance <= 8;
}

function searchTitleMatchesSubject(label = '', query = '') {
  const nameRules = [
    { query: /rahul\s+gandhi/i, result: /rahul.{0,30}gandhi|gandhi.{0,30}rahul/i, conflict: /narendra.{0,20}modi|modi.{0,20}narendra/i },
    { query: /narendra\s+modi/i, result: /narendra.{0,20}modi|modi.{0,20}narendra/i, conflict: /rahul.{0,30}gandhi|gandhi.{0,30}rahul/i },
    { query: /virat\s+kohli/i, result: /virat.{0,20}kohli|kohli.{0,20}virat|\bkohli\b/i, conflict: /meme|quote|reaction|funny|joke/i }
  ];
  for (const rule of nameRules) {
    if (rule.query.test(query) && (!rule.result.test(label) || rule.conflict.test(label))) return false;
  }
  return true;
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
  if (/(विराट|कोहली|virat|kohli)/.test(t)) entities.push('Virat Kohli');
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
  const models = [CONFIG.GEMINI_MODEL, ...CONFIG.GEMINI_FALLBACK_MODELS];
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
  { sourceUrl = '', sourceImageUrl = '', sourceImageUrls = [], requireArticleImage = false, title, summary = '', category = '', verifiedWikipediaEntity = '', imageSearchQueries = [], feedbackHint = '', visualPlan: suppliedPlan = null },
  registry = null
) {
  const plan = normalizeVisualPlan(suppliedPlan || await planThumbnailVisual({ title, summary, category }), { title, category });
  const targetCount = plan.mode === 'versus' ? 2 : 1;
  const photos = [];
  const seenUrls = new Set();
  const downloadedImages = new Map();
  const maxVisionChecks = 8;
  const maxSourceVisionChecks = 2;
  let visionChecks = 0;
  let sourceVisionChecks = 0;

  const tryImage = async (url, label, query = '') => {
    url = normalizeImageUrl(url);
    if (!url) {
      console.info(`[Thumbnail][Candidate] rejected source=${label} reason=invalid-image-url.`);
      return;
    }
    const host = safeImageHost(url);
    if (!url || photos.length >= targetCount || visionChecks >= maxVisionChecks || seenUrls.has(url)) return;
    if (isBlockedImageUrl(url)) {
      console.info(`[Thumbnail][Candidate] rejected source=${label} host=${host} reason=blocked-domain.`);
      return;
    }
    if (BAD_IMG_URL.test(url)) {
      console.info(`[Thumbnail][Candidate] rejected source=${label} host=${host} reason=bad-image-marker.`);
      return;
    }
    seenUrls.add(url);
    const isSourceImage = label === 'Article OG/RSS image';
    if (!isSourceImage && !searchTitleMatchesSubject(label, query)) {
      console.info(`[Thumbnail][Candidate] rejected source=${label} host=${host} reason=search-title-mismatch query="${query}".`);
      return;
    }
    let dl = downloadedImages.get(url);
    if (dl === undefined) {
      dl = await downloadValidImageBuffer(url, BROWSER_UA, label, registry);
      downloadedImages.set(url, dl || null);
    }
    if (!dl) {
      console.info(`[Thumbnail][Candidate] rejected source=${label} host=${host} reason=download-filter.`);
      return;
    }
    visionChecks++;
    if (isSourceImage) sourceVisionChecks++;
    const visionTarget = [title, query].filter(Boolean).join(' | ');
    const isWikimediaEditorial = /(^|\.)wikimedia\.org$/i.test(host);
    const verdict = await verifyImageWithGeminiVision(dl.buf, dl.mime, visionTarget, {
      allowOnApiError: isSourceImage || isWikimediaEditorial
    });
    if (!verdict.approved) {
      console.info(`[Thumbnail][Candidate] rejected source=${label} host=${host} reason=${verdict.reason}.`);
      return;
    }
    const fingerprint = await imageFingerprint(dl.buf);
    if (photos.some((photo) => fingerprintsMatch(photo.fingerprint, fingerprint))) {
      console.info(`[Thumbnail][Candidate] rejected source=${label} host=${host} reason=duplicate-image.`);
      return;
    }
    photos.push({ buf: dl.buf, url, label, fingerprint });
    console.info(`[Thumbnail][Candidate] accepted source=${label} host=${host} vision=${verdict.reason}.`);
  };

  // Prefer direct image URLs carried by the publisher RSS item. Fetch article HTML only when RSS has no image.
  const articleImages = [];
  articleImages.push(...(Array.isArray(sourceImageUrls) ? sourceImageUrls : []));
  if (sourceImageUrl) articleImages.push(sourceImageUrl);
  const uniqueRssImages = Array.from(new Set(articleImages.filter(Boolean)));
  if (!uniqueRssImages.length && sourceUrl) articleImages.push(...await extractArticleImages(sourceUrl));
  console.info(`[Thumbnail][Source] article_image_candidates=${new Set(articleImages).size} rss_candidates=${uniqueRssImages.length}.`);
  for (const url of Array.from(new Set(articleImages))) {
    if (sourceVisionChecks >= maxSourceVisionChecks) break;
    const query = plan.subjects[photos.length] || plan.subjects[0] || '';
    await tryImage(url, 'Article OG/RSS image', query);
    if (photos.length >= targetCount || visionChecks >= maxVisionChecks || sourceVisionChecks >= maxSourceVisionChecks) break;
  }

  // Google News RSS publisher links are a second source-article image path, before image search.
  if (!requireArticleImage && photos.length < targetCount && visionChecks < maxVisionChecks) {
    for (const hit of await searchGoogleNewsArticleImages(title)) {
      if (sourceVisionChecks >= maxSourceVisionChecks) break;
      await tryImage(hit.url, 'Google News search image', plan.subjects[photos.length] || plan.subjects[0] || '');
      if (photos.length >= targetCount || visionChecks >= maxVisionChecks || sourceVisionChecks >= maxSourceVisionChecks) break;
    }
  }
  if (requireArticleImage && !photos.some((photo) => photo.label === 'Article OG/RSS image')) {
    console.warn('[Thumbnail] SKIPPED_NO_ARTICLE_IMAGE: no validated RSS/HTML image belonged to this exact article.');
    return { url: null, tier: 'No verified article image', visualPlan: plan, sourceUrls: [], articleSourceUrls: [] };
  }

  // Keep the IND/SL case anchored to named entities from the headline and summary.
  // Generic category queries are deliberately omitted to avoid meme-heavy results.
  const targetText = `${title} ${summary}`;
  const deterministicSubjects = fallbackSubjects(targetText, category);
  const isIndiaSriLankaOdi = /(\bind\b|india|भारत)/i.test(targetText) && /(\bsl\b|sri lanka|श्रीलंका)/i.test(targetText) && /(odi|वनडे|क्रिकेट|cricket)/i.test(targetText);
  const isAryanKhanStory = /(aryan\s+khan|आर्यन\s+खान)/i.test(targetText);
  const subjects = Array.from(new Set(isIndiaSriLankaOdi || isAryanKhanStory
    ? deterministicSubjects
    : [...plan.subjects, ...deterministicSubjects]));
  for (const subject of subjects) {
    if (photos.length >= targetCount || visionChecks >= maxVisionChecks) break;
    const subjectChecksStart = visionChecks;
    for (let attempt = 0; attempt < 2 && photos.length < targetCount && visionChecks - subjectChecksStart < 3; attempt++) {
      if (attempt) await new Promise((resolve) => setTimeout(resolve, 350));
      const commons = await searchWikimediaCommons(subject, 12);
      for (const hit of commons) {
        await tryImage(hit.url, hit.title, subject);
        if (photos.length >= targetCount || visionChecks >= maxVisionChecks || visionChecks - subjectChecksStart >= 3) break;
      }
      if (photos.length >= targetCount || visionChecks >= maxVisionChecks || visionChecks - subjectChecksStart >= 3) break;
      const wikipediaImage = await fetchWikipediaPageImage(subject);
      if (wikipediaImage) {
        console.info(`[Thumbnail][Search] provider=wikipedia-entity query="${subject}" candidate=1.`);
        await tryImage(wikipediaImage, `Wikipedia: ${subject}`, subject);
      } else {
        console.info(`[Thumbnail][Search] provider=wikipedia-entity query="${subject}" candidates=0.`);
      }
      if (photos.length >= targetCount || visionChecks >= maxVisionChecks || visionChecks - subjectChecksStart >= 3) break;
      if (!SENSITIVE_NATIONAL_RE.test(`${title} ${subject}`)) {
        const webHits = await searchBingImages(subject, 8);
        for (const hit of webHits) {
          await tryImage(hit.url, hit.title, subject);
          if (photos.length >= targetCount || visionChecks >= maxVisionChecks || visionChecks - subjectChecksStart >= 3) break;
        }
      }
    }
  }

  if (!photos.length) {
    console.warn(`[Thumbnail] no_verified_photo_candidates checks=${visionChecks}; using safe editorial graphic fallback.`);
    return {
      url: await generateSafeEditorialGraphic({ title, category }),
      tier: 'Safe Editorial Graphic Fallback',
      visualPlan: plan,
      sourceUrls: []
    };
  }

  const imageBuffers = photos.map((photo) => photo.buf);
  const thumbnail = await compositeEditorialBanner(imageBuffers, { title, category, visualPlan: plan });
  const dataUri = `data:image/jpeg;base64,${thumbnail.toString('base64')}`;
  for (const photo of photos) recordUsedImage(registry, photo.url, photo.buf, dataUri);
  return {
    url: dataUri,
    tier: plan.mode === 'versus' && photos.length < 2 ? 'Broadcast Photo Thumbnail (single-image versus fallback)' : 'Broadcast Photo Thumbnail',
    visualPlan: plan,
    sourceUrls: photos.map((photo) => photo.url),
    articleSourceUrls: photos.filter((photo) => photo.label === 'Article OG/RSS image').map((photo) => photo.url)
  };
}

/** Uploads an optimized thumbnail to the public assets repository when configured. */
export async function uploadThumbnailToAssets(imageUrl, title = '') {
  const token = process.env.GH_ASSETS_TOKEN || '';
  if (!token) return {
    url: imageUrl,
    uploaded: false,
    reason: 'GH_ASSETS_TOKEN is missing; add that repository secret with Contents: Read and write access to news-yatra-assets'
  };
  const match = String(imageUrl || '').match(/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/);
  if (!match) return { url: imageUrl, uploaded: false, reason: 'Thumbnail is not a JPEG data URI' };
  const buffer = Buffer.from(match[1], 'base64');
  if (buffer.length >= MAX_THUMBNAIL_BYTES) throw new Error('Thumbnail exceeds the 250 KB upload limit');
  const metadata = await sharp(buffer).metadata();
  if (metadata.width !== 1280 || metadata.height !== 720) throw new Error('Thumbnail must be exactly 1280x720 before upload');

  const digest = crypto.createHash('sha256').update(title).update(buffer).digest('hex').slice(0, 12);
  const filename = `${Date.now()}-${digest}.jpg`;
  const path = `thumbnails/${filename}`;
  const apiUrl = `https://api.github.com/repos/${ASSET_REPOSITORY}/contents/${path.split('/').map(encodeURIComponent).join('/')}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(apiUrl, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'NewsYatra-Thumbnail-Engine'
        },
        body: JSON.stringify({ message: `Add news thumbnail ${digest}`, content: buffer.toString('base64') }),
        signal: AbortSignal.timeout(20000)
      });
      if (response.ok) {
        const data = await response.json();
        const publicUrl = data.content?.download_url || `https://raw.githubusercontent.com/${ASSET_REPOSITORY}/main/${path}`;
        return { url: publicUrl, uploaded: true, size: buffer.length, path };
      }
      if (response.status !== 429 && response.status < 500) {
        const reason = response.status === 401 || response.status === 403
          ? `GitHub Assets API returned HTTP ${response.status}; GH_ASSETS_TOKEN needs Contents: Read and write access to news-yatra-assets`
          : `GitHub Assets API returned HTTP ${response.status}`;
        return { url: imageUrl, uploaded: false, reason };
      }
    } catch { /* Retry without logging headers or request secrets. */ }
    await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
  }
  return { url: imageUrl, uploaded: false, reason: 'GitHub Assets upload failed after retries' };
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
