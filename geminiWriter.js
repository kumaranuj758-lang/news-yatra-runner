import { CONFIG } from './config.js';

export const CANONICAL_CATEGORIES = [
  'धर्म',
  'खेल',
  'मनोरंजन',
  'बिज़नेस',
  'गैजेट्स',
  'नौकरी और रिजल्ट',
  'सरकारी योजनाएं',
  'राज्य',
  'देश',
  'विदेश'
];

/**
 * Enforce strictly 1 canonical category using AI suggestion + keyword boundary guard.
 */
export function enforceSingleCategory(title = '', bodyText = '', aiCategory = '') {
  const t = `${title}`.toLowerCase();
  const full = `${title} ${bodyText}`.toLowerCase();

  // High-precision keyword boundaries first
  if (/(admit card|result|vacancy|tgt|pgt|\btet\b|\bssc\b|\bgds\b|\bupsc\b|\bbpsc\b|एडमिट कार्ड|प्रवेश-पत्र|प्रवेश पत्र|परीक्षा|रिजल्ट|वैकेंसी|भर्ती|सरकारी नौकरी)/.test(t)) {
    return 'नौकरी और रिजल्ट';
  }
  if (/(yojana|kisan samman|awas yojana|ladli behna|maiya samman|farmer id|फार्मर आईडी|किसान सम्मान|आवास योजना|सरकारी योजना|सब्सिडी|राशन कार्ड|पेंशन योजना)/.test(t)) {
    return 'सरकारी योजनाएं';
  }
  if (/(cricket|ipl|odi|t20|bcci|team india|asia cup|test series|टीम इंडिया|क्रिकेट|वनडे|टेस्ट|एशिया कप|शतक|विकेट|रनों से|फुटबॉल|हॉकी|खेल|टूर्नामेंट|मैच)/.test(t)) {
    return 'खेल';
  }
  if (/(ott|netflix|jiohotstar|hotstar|prime video|bollywood|cinema|web series|theatre|थिएटर्स|थिएटर|ओटीटी|नेटफ्लिक्स|जियो हॉटस्टार|फिल्म|सीरीज|वेब सीरीज़|बॉलीवुड|सिनेमा|रिलीज)/.test(t)) {
    return 'मनोरंजन';
  }
  if (/(rashifal|horoscope|vrat|tyohar|mandir|temple|puja|vastu|राशिफल|व्रत|त्योहार|मंदिर|पूजा|वास्तु|पंचांग|आध्यात्म|धर्म-कर्म)/.test(t)) {
    return 'धर्म';
  }
  if (/(smartphone|laptop|ai tool|cyber|software|zoho|एआई|आर्टिफिशियल इंटेलिजेंस|साइबर सुरक्षा|सॉफ्टवेयर|स्मार्टफोन|लैपटॉप|गैजेट्स|टेक जगत)/.test(t)) {
    return 'गैजेट्स';
  }
  if (/(share market|sensex|nifty|gold rate|silver|ceo|business|economy|startup|जी-20 बिजनेस|बिजनेस|बिज़नेस|शेयर बाजार|अर्थव्यवस्था|सोना|चांदी|स्टार्टअप|वैश्वीकरण)/.test(t)) {
    return 'बिज़नेस';
  }

  if (CANONICAL_CATEGORIES.includes(aiCategory)) {
    return aiCategory;
  }

  if (/(बिहार|उत्तर प्रदेश|यूपी|झारखंड|मध्य प्रदेश|राजस्थान|महाराष्ट्र|दिल्ली|केरल|तमिलनाडु|bihar|uttar pradesh|jharkhand)/.test(full)) {
    return 'राज्य';
  }
  if (/(america|usa|china|pakistan|russia|ukraine|germany|global|विदेश|अमेरिका|वैश्विक|दुनिया)/.test(t)) {
    return 'विदेश';
  }
  return 'देश';
}

/**
 * Call Gemini API to write a 600-800 word human-journalist-style Hindi news article
 * with strict Google AdSense policy filtering.
 */
function parseModelJson(text) {
  const raw = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    const value = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    const start = raw.indexOf('{');
    if (start < 0) return null;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < raw.length; i += 1) {
      const char = raw[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (char === '\\') escaped = true;
        else if (char === '"') inString = false;
        continue;
      }
      if (char === '"') inString = true;
      else if (char === '{') depth += 1;
      else if (char === '}' && --depth === 0) {
        try {
          const value = JSON.parse(raw.slice(start, i + 1));
          return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
        } catch {
          return null;
        }
      }
    }
    return null;
  }
}

function cleanHindiTitle(value = '') {
  return String(value || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/(\p{L}[\p{L}\p{M}]*)(\s+\1)+/giu, '$1').trim();
}

function publicArticleIsHindi(article = {}) {
  const text = [
    article.headline, article.shortSummary, article.lead, article.ending,
    ...(article.keyTakeaways || []),
    ...(article.sections || []).flatMap((section) => [section.heading, section.body]),
    ...(article.faqs || []).flatMap((faq) => [faq.q, faq.a])
  ].filter(Boolean).join(' ').replace(/https?:\/\/\S+/gi, '').replace(/<[^>]*>/g, ' ');
  return Boolean(cleanHindiTitle(article.headline)) && !/[A-Za-z]/.test(text);
}

export async function generateHindiArticle(newsItem, factsText) {
  const verifiedSourceText = String(factsText || '').trim();
  if (verifiedSourceText.length < 30) {
    console.log('SKIPPED_NO_VERIFIED_SOURCE | title=' + String(newsItem?.title || '').replace(/\\s+/g, ' ').trim());
    return { skip: true, reason: 'No verified source article text.' };
  }
  const prompt = `आप दैनिक भास्कर और नवभारत टाइम्स के एक अनुभवी, सीनियर हिंदी पत्रकार हैं। नीचे दी गई खबर और तथ्यों के आधार पर 600 से 800 शब्दों का एक 100% ओरिजिनल, मानव-लिखित (human-style) और Google AdSense के नियमों के पूरी तरह अनुकूल हिंदी समाचार लेख लिखें।

मुख्य शीर्षक (Source): ${newsItem.title}
स्रोत: ${newsItem.source}
एकत्रित सत्यापित तथ्य (RSS स्रोतों से):
${factsText}\n\nGrounding lock: Write STRICTLY using ONLY facts explicitly present in the provided source text. Do NOT invent or assume dates, deaths, songs, films, awards, prices, or biographical details not stated in the source. If a detail is missing from the source, omit it.

### सख्त AdSense पॉलिसी फ़िल्टर (सबसे ज़रूरी):
अगर यह खबर खून-खराबा, हिंसा (violence), आत्महत्या (suicide), अश्लील/एडल्ट कंटेंट, फर्जी मेडिकल दावे, या किसी धर्म/जाति के खिलाफ भड़काऊ विषय से जुड़ी है, तो लेख न लिखें और केवल यह JSON लौटाएं:
{"skip": true, "reason": "AdSense policy unsafe topic"}

### लेखन शैली (Human Journalist Tone):
- सीधी, बोल-चाल की सहज हिंदी का उपयोग करें। छोटे और बड़े वाक्यों का प्राकृतिक मिश्रण रखें।
- शीर्षक, सारांश, पूरा लेख, सब-हेडिंग और सवाल-जवाब केवल देवनागरी में लिखें। अंग्रेजी/लैटिन शब्दों का हिंदी में स्वाभाविक अनुवाद या लिप्यंतरण करें।
- इन रोबोटिक/AI शब्दों का इस्तेमाल बिल्कुल न करें: "निष्कर्षतः", "महत्वपूर्ण भूमिका", "आइए जानते हैं", "इस लेख में हम बात करेंगे", "संक्षेप में", "यह ध्यान देने योग्य है"।
- हेडलाइन सीधी और दमदार हो (बिना "चौंक जाएंगे" जैसे सस्ते क्लिकबेट के)।
- अगर खबर Bigg Boss, Bollywood, OTT या Reality TV से जुड़ी हो, तो शीर्षक छोटा, punchy, curiosity-driven और Reel-friendly रखें; शो/कलाकार और खबर का असली मोड़ साफ लिखें, कोई अपुष्ट दावा या भ्रामक सनसनी न जोड़ें।
- हर खबर के पीछे का "क्यों" और "आम आदमी पर इसका क्या असर पड़ेगा" विस्तार से समझाएं।

### उच्च-पहुंच श्रेणियां और SEO नियम (Google Rank #1):
- यदि खबर **सरकारी योजनाएं** (PM Kisan, Awas Yojana, Ladli Behna, Maiya Samman Yojana, Ration Card, Mudra Loan आदि) से जुड़ी है, तो पात्रता (Eligibility), आवश्यक दस्तावेज़ (Documents), ऑनलाइन आवेदन प्रक्रिया (Online Apply Process) और लाभ (Benefits) जरूर लिखें।
- यदि खबर **सरकारी नौकरी / एडमिट कार्ड / रिजल्ट** (SSC, Railway, India Post GDS, Banking, Police, Teaching) से जुड़ी है, तो पद का नाम, आयु सीमा, शैक्षणिक योग्यता, अंतिम तिथि और आधिकारिक वेबसाइट की जानकारी जरूर दें।
- हाई-वॉल्यूम Hindi + Hinglish सर्च कीवर्ड्स (जैसे "Kaise kare apply", "Last date", "Result kab aayega") को हेडलाइन, पहले 100 शब्दों, और सब-हेडिंग्स में स्वाभाविक रूप से शामिल करें।

### लेख की संरचना (न्यूनतम 550–750 शब्द — Google AdSense High-Value Original Journalism):
1. "lead": मजबूत Introduction (प्रस्तावना, 4-5 लाइन) — खबर की असली बात और उसका महत्व।
2. "keyTakeaways": 3 से 4 दमदार Key Highlights बुलेट पॉइंट्स।
3. "sections": 4 से 5 विस्तृत सब-हेडिंग्स (जिनमें स्पष्ट रूप से पृष्ठभूमि/संदर्भ (Background & Context), मुख्य घटनाक्रम, और आम जनता पर प्रभाव (Public Impact) शामिल हों — हर सब-हेडिंग के नीचे 120-160 शब्दों का ओरिजिनल विश्लेषण लिखें ताकि कुल लेख कम से कम 550+ शब्दों का हो)।
4. "faqs": 3 से 4 "अक्सर पूछे जाने वाले सवाल (FAQs)" जो Google के "People Also Ask" में रैंक करें।
5. "ending": व्यावहारिक समापन (Conclusion / आगे की राह)।

केवल वैध JSON फॉर्मेट में उत्तर दें:
{
  "skip": false,
  "headline": "सीधी, SEO-अनुकूल हिंदी हेडलाइन",
  "shortSummary": "60 से 80 शब्दों में पूरी खबर का क्रिस्प, सटीक हिंदी सारांश (कम समय में पढ़ने के लिए)",
  "lead": "मजबूत ओपनिंग पैराग्राफ (3-4 लाइन)",
  "keyTakeaways": ["खास बात 1", "खास बात 2", "खास बात 3"],
  "sections": [
    {"heading": "सब-हेडिंग 1", "body": "विस्तृत पैराग्राफ..."},
    {"heading": "सब-हेडिंग 2", "body": "विस्तृत पैराग्राफ..."},
    {"heading": "सब-हेडिंग 3", "body": "विस्तृत पैराग्राफ..."},
    {"heading": "सब-हेडिंग 4", "body": "विस्तृत पैराग्राफ..."}
  ],
  "faqs": [
    {"q": "सवाल 1?", "a": "सटीक जवाब 1"},
    {"q": "सवाल 2?", "a": "सटीक जवाब 2"},
    {"q": "सवाल 3?", "a": "सटीक जवाब 3"}
  ],
  "ending": "व्यावहारिक समापन पैराग्राफ",
  "primaryCategory": "इनमें से केवल एक सटीक मुख्य श्रेणी चुनें: धर्म | खेल | मनोरंजन | बिज़नेस | गैजेट्स | नौकरी और रिजल्ट | सरकारी योजनाएं | राज्य | देश | विदेश",
  "imageKeywords": "2-3 simple English keywords for Wikimedia Commons photo search",
  "verified_wikipedia_entity": "Exact English Wikipedia page title of main Indian leader/institution",
  "image_search_queries": ["3 specific English photo queries combining Subject + Exact Event/Context, e.g. 'Narendra Modi airplane airport' not just 'Narendra Modi', or 'cinema theatre movie screen' for OTT/film"],
  "entities": [
    {"name": "व्यक्ति या स्थान का हिंदी नाम", "wikiTitle": "Exact English Wikipedia/Wikimedia Title"}
  ]
}`;

  const models = Array.from(new Set([
    CONFIG.GEMINI_MODEL,
    ...CONFIG.GEMINI_FALLBACK_MODELS,
    'gemma-4-26b-a4b-it',
    'gemma-4-31b-it'
  ]));
  const keys = (process.env.GEMINI_API_KEYS || process.env.GEMINI_API_KEY || CONFIG.GEMINI_API_KEY || '').split(',').map((k) => k.trim()).filter(Boolean);
  global.__nyCooldown = global.__nyCooldown || new Map();
  let data = null;
  let lastErr = '';

  for (const model of models) {
    for (let ki = 0; ki < keys.length; ki++) {
      const ck = `${ki + 1}:${model}`;
      if (Date.now() < (global.__nyCooldown.get(ck) || 0)) continue;
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${keys[ki]}`;
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.75, responseMimeType: 'application/json' }
          })
        });
        if (res.ok) {
          const cand = await res.json();
          const rawCandidateText = cand?.candidates?.[0]?.content?.parts?.map((part) => part.text || '').join('\n').trim();
          const parsedCandidate = rawCandidateText ? parseModelJson(rawCandidateText) : null;
          if (parsedCandidate && (parsedCandidate.skip || publicArticleIsHindi(parsedCandidate))) {
            data = cand;
            console.log(`[AI_ROUTER] OK via key#${ki + 1} / ${model}`);
            break;
          }
          console.warn(`[AI_ROUTER_FAILOVER] key#${ki + 1} / ${model} -> ${parsedCandidate ? 'non-Devanagari public text' : 'invalid JSON response'}`);
          continue;
        }
        lastErr = `Gemini API error (${res.status}) on key#${ki + 1} / ${model}: ${await res.text()}`;
        console.warn(`[AI_ROUTER_FAILOVER] key#${ki + 1} / ${model} -> HTTP ${res.status}`);
        const cdMs = res.status === 404 ? 86400000 : (res.status === 429 ? 600000 : 60000);
        global.__nyCooldown.set(ck, Date.now() + cdMs);
      } catch (err) {
        lastErr = `Gemini network error on key#${ki + 1} / ${model}: ${err.message}`;
        global.__nyCooldown.set(ck, Date.now() + 60000);
      }
    }
    if (data) break;
  }

  if (!data && process.env.GROQ_API_KEY) {
    for (const gm of ['openai/gpt-oss-120b', 'openai/gpt-oss-20b']) {
      try {
        const gRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.GROQ_API_KEY}` },
          body: JSON.stringify({ model: gm, messages: [{ role: 'user', content: prompt }], response_format: { type: 'json_object' } })
        });
        if (gRes.ok) {
          const gJson = await gRes.json();
          const groqText = gJson.choices?.[0]?.message?.content || '';
          const parsedGroq = parseModelJson(groqText);
          if (!parsedGroq || (!parsedGroq.skip && !publicArticleIsHindi(parsedGroq))) {
            console.warn(`[AI_ROUTER_FAILOVER] Groq ${gm} -> invalid JSON or non-Devanagari public text`);
            continue;
          }
          console.log(`[AI_ROUTER] OK via GROQ_API_KEY (${gm})`);
          data = { candidates: [{ content: { parts: [{ text: groqText }] } }] };
          break;
        }
      } catch (gErr) {
        lastErr = `Groq fallback error (${gm}): ${gErr.message}`;
      }
    }
  }

  if (!data) {
    throw new Error(lastErr || 'Gemini API failed across all models');
  }

  const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) {
    throw new Error('Gemini API returned empty response');
  }

  const parsed = parseModelJson(rawText);
  if (!parsed) throw new Error('AI model output did not contain valid article JSON after failovers.');
  if (parsed.skip) {
    return { skip: true, reason: parsed.reason || 'AdSense policy filter' };
  }

  const primaryCategory = enforceSingleCategory(
    parsed.headline || newsItem.title,
    `${parsed.lead || ''} ${(parsed.sections || []).map((s) => `${s.heading} ${s.body}`).join(' ')}`,
    parsed.primaryCategory || parsed.categoryLabels?.[0]
  );

  return {
    skip: false,
    headline: cleanHindiTitle(parsed.headline),
    shortSummary: parsed.shortSummary || parsed.lead || '',
    lead: parsed.lead || '',
    keyTakeaways: Array.isArray(parsed.keyTakeaways) ? parsed.keyTakeaways : [],
    sections: Array.isArray(parsed.sections) ? parsed.sections : [],
    faqs: Array.isArray(parsed.faqs) ? parsed.faqs : [],
    ending: parsed.ending || '',
    primaryCategory,
    regionLabel: primaryCategory,
    stateName: '',
    categoryLabels: [primaryCategory],
    imageKeywords: parsed.imageKeywords || 'India news',
    verifiedWikipediaEntity: parsed.verified_wikipedia_entity || '',
    headlineScenePrompt: parsed.headline_scene_prompt || '',
    needsLiveScene: parsed.needs_live_scene !== false,
    secondaryEntitiesEn: Array.isArray(parsed.secondary_entities_en) ? parsed.secondary_entities_en : [],
    imageSearchQueries: Array.isArray(parsed.targeted_queries) ? parsed.targeted_queries : (Array.isArray(parsed.image_search_queries) ? parsed.image_search_queries : [parsed.imageKeywords || 'India']),
    entities: Array.isArray(parsed.entities) ? parsed.entities.slice(0, 3) : []
  };
}
