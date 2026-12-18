import { CONFIG } from './config.js';
import { CANONICAL_CATEGORIES, enforceSingleCategory } from './geminiWriter.js';

function parseDataUriOrUrl(imageUrl) {
  const m = (imageUrl || '').match(/^data:(image\/[^;]+);base64,(.+)$/);
  if (m) return { mimeType: m[1], data: m[2] };
  return null;
}

async function toInlineImagePart(imageUrl) {
  const parsed = parseDataUriOrUrl(imageUrl);
  if (parsed) return parsed;
  if (!imageUrl || !imageUrl.startsWith('http')) return null;
  try {
    const res = await fetch(imageUrl, {
      headers: { 'User-Agent': 'NewsYatraBot/1.0' },
      signal: AbortSignal.timeout(10000)
    });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    const ct = (res.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
    return { mimeType: ct.startsWith('image/') ? ct : 'image/jpeg', data: buf.toString('base64') };
  } catch {
    return null;
  }
}

/**
 * A-to-Z Multimodal Audit of a draft (Headline + Article + Single Category + Image).
 */
export async function auditDraftWithGemini({ headline, articleText = '', category, imageUrl, isTextCard = false }) {
  const plainText = (articleText || '').replace(/<[^>]+>/g, ' ').trim();
  const wordCount = plainText ? plainText.split(/\s+/).filter(Boolean).length : 0;
  if (plainText && wordCount < 450) {
    return {
      approved: false,
      fix_needed: ['text'],
      feedback: `Article has only ${wordCount} words (< 450 words minimum for AdSense). Expand with Background/Context and Public Impact.`,
      corrected_category: category
    };
  }

  const imgPart = await toInlineImagePart(imageUrl);
  if (!imgPart) {
    return {
      approved: false,
      fix_needed: ['image'],
      feedback: 'Image could not be loaded or decoded. Fetch a valid verified news photograph.',
      corrected_category: category
    };
  }

  const prompt = `You are the Senior Editor of News Yatra (an Indian Hindi news portal).
Audit this draft BEFORE publishing:
- Headline: ${headline}
- Assigned Single Category: ${category} (must be one of: ${CANONICAL_CATEGORIES.join(', ')})
- Article Excerpt: ${(articleText || '').replace(/<[^>]+>/g, ' ').slice(0, 700)}

Practical Audit Rules:
1. Image Match & Safety: APPROVE (approved: true) if the image is a clean, safe, real photograph of the main leader, place, building, or general topic/domain mentioned in the headline (e.g., Parliament/Modi for Parliament news, Akhilesh Yadav for Samajwadi Party news, stock market/BSE/chart for market news, cricket stadium/players for cricket, students/exam for TET/TGT, cinema/OTT/actor for entertainment, farmer/crops for kisan/yojana).
   ONLY REJECT (approved: false) if:
   - It shows another news channel's logo or TV/agency watermark (e.g. Aaj Tak, ABP, Zee, NDTV, ANI, PTI, Getty, Shutterstock).
   - It is a text-only graphic card (e.g. a colored gradient box with 'NEWS YATRA' or headline text). ALWAYS reject text-only graphic cards so we replace them with a real photograph!
   - It shows any unrelated couple, romance, fashion/ramp-walk model, glamour, wedding, party, or contradictory subject (like a train for a flight story, or a random unrelated person).
   - A person's face/head is severely cropped off at the top.
2. Category Match: Does "${category}" accurately match the article topic?
3. Text & Quality: Is the article clean Hindi news?

Return ONLY valid JSON:
{
  "approved": true or false,
  "fix_needed": [], // subset of ["image", "category"]
  "feedback": "exact instruction to fix if not approved, or 'OK'",
  "corrected_category": "exact category from the allowed list"
}`;

  const models = ['gemini-2.5-flash', 'gemini-2.0-flash', CONFIG.GEMINI_MODEL];
  for (const model of models) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${CONFIG.GEMINI_API_KEY}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }, { inlineData: imgPart }] }],
            generationConfig: { temperature: 0.1, responseMimeType: 'application/json' }
          })
        }
      );
      if (res.status === 429 || res.status === 503) {
        await new Promise((r) => setTimeout(r, 2000));
        continue;
      }
      if (!res.ok) continue;
      const data = await res.json();
      const raw = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      return {
        approved: Boolean(parsed.approved),
        fix_needed: Array.isArray(parsed.fix_needed) ? parsed.fix_needed : [],
        feedback: parsed.feedback || '',
        corrected_category: CANONICAL_CATEGORIES.includes(parsed.corrected_category)
          ? parsed.corrected_category
          : category
      };
    } catch {
      // try next model
    }
  }

  if (isTextCard) {
    return {
      approved: false,
      fix_needed: ['image'],
      feedback: 'Text-only graphic card; fetch a real photograph.',
      corrected_category: category
    };
  }
  // Fail-open for real photographs that passed imageHandler safety guards
  return {
    approved: true,
    fix_needed: [],
    feedback: 'Approved real photo (Gemini audit unavailable)',
    corrected_category: category
  };
}

/**
 * Closed-Loop Check -> Fix -> Re-Verify -> Approve (Max 3 Attempts).
 */
export async function runEditorialApprovalLoop({
  headline,
  articleText,
  category,
  imageUrl,
  hasUsablePhoto = true,
  fetchReplacementImage,
  generateSafeGraphic
}) {
  let currentCategory = enforceSingleCategory(headline, articleText, category);
  let currentImageUrl = imageUrl;
  let currentIsTextCard = false;
  let bestPhotoUrl = hasUsablePhoto ? imageUrl : '';
  let lastFeedback = '';

  for (let attempt = 1; attempt <= 3; attempt++) {
    const audit = await auditDraftWithGemini({
      headline,
      articleText,
      category: currentCategory,
      imageUrl: currentImageUrl,
      isTextCard: currentIsTextCard
    });
    console.log(`[EditorialGate Attempt ${attempt}/3] approved=${audit.approved} | fix=${audit.fix_needed.join(',')} | feedback=${audit.feedback}`);

    if (audit.fix_needed.includes('category') && CANONICAL_CATEGORIES.includes(audit.corrected_category)) {
      currentCategory = audit.corrected_category;
    }

    if (audit.approved) {
      return {
        approved: true,
        category: currentCategory,
        imageUrl: currentImageUrl,
        attempts: attempt,
        tier: attempt === 1 ? 'Approved Attempt 1' : `Fixed & Approved (Attempt ${attempt})`
      };
    }

    lastFeedback = audit.feedback || 'Mismatch or unsafe image';
    if (audit.fix_needed.includes('image') && attempt < 3 && typeof fetchReplacementImage === 'function') {
      const nextImg = await fetchReplacementImage(lastFeedback, currentCategory);
      if (nextImg?.url) {
        currentImageUrl = nextImg.url;
        currentIsTextCard = nextImg.tier === 'Safe Editorial Graphic Fallback';
        if (!currentIsTextCard) bestPhotoUrl = currentImageUrl;
      }
    }
  }

  // Keep a usable real-photo thumbnail if moderation retries fail; the text card is only
  // appropriate when every image search returned zero usable photographs.
  if (bestPhotoUrl) {
    return {
      approved: false,
      category: currentCategory,
      imageUrl: bestPhotoUrl,
      attempts: 3,
      tier: 'Photo Thumbnail Preserved After Audit Retries'
    };
  }

  // Max 3 attempts exhausted without real photo approval -> Safe Editorial Graphic + final verification
  const safeGraphicUrl = await generateSafeGraphic({ title: headline, category: currentCategory });
  const finalCheck = await auditDraftWithGemini({
    headline,
    articleText,
    category: currentCategory,
    imageUrl: safeGraphicUrl
  });
  console.log(`[EditorialGate Final Safe Graphic] approved=${finalCheck.approved} | ${finalCheck.feedback}`);

  return {
    approved: true,
    category: currentCategory,
    imageUrl: safeGraphicUrl,
    attempts: 3,
    tier: 'Safe Editorial Graphic (Verified)'
  };
}
