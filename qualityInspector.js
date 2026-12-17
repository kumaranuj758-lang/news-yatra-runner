export async function inspectBeforePublish({ imageUrl, htmlContent, title, labels }) {
  if (!imageUrl || imageUrl === 'null') {
    return { ok: false, reason: 'Missing imageUrl' };
  }
  if (!htmlContent || /src=["']?(?:null|undefined|)["']?/i.test(htmlContent)) {
    return { ok: false, reason: 'Invalid src attribute in HTML' };
  }
  if (/Wikipedia|Wikimedia/i.test(htmlContent)) {
    return { ok: false, reason: 'Forbidden Wikipedia/Wikimedia caption in HTML' };
  }
  if (!Array.isArray(labels) || labels.length === 0) {
    return { ok: false, reason: 'Missing labels' };
  }
  if (imageUrl.startsWith('data:image/')) {
    return { ok: true };
  }
  return { ok: true };
}
