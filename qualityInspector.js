import { extractImageElements, normalizeImageUrl } from './imageUrlUtils.js';

export async function inspectBeforePublish({ imageUrl, htmlContent, title, labels }) {
  const normalizedImageUrl = normalizeImageUrl(imageUrl);
  if (!normalizedImageUrl) {
    return { ok: false, reason: 'Missing imageUrl' };
  }
  if (!htmlContent) {
    return { ok: false, reason: 'Invalid src attribute in HTML' };
  }
  const imageElements = extractImageElements(htmlContent);
  if (!imageElements.length || imageElements.some((attributes) => {
    const src = attributes.src;
    return !src?.present || !normalizeImageUrl(src.value, normalizedImageUrl);
  })) {
    return { ok: false, reason: 'Invalid src attribute in HTML' };
  }
  if (/Wikipedia|Wikimedia/i.test(htmlContent)) {
    return { ok: false, reason: 'Forbidden Wikipedia/Wikimedia caption in HTML' };
  }
  if (!Array.isArray(labels) || labels.length === 0) {
    return { ok: false, reason: 'Missing labels' };
  }
  if (normalizedImageUrl.startsWith('data:image/')) {
    return { ok: true };
  }
  return { ok: true };
}
