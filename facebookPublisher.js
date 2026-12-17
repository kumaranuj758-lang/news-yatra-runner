/**
 * Publish a 120-150 word Hindi news summary with photo (no website link) to Facebook Page
 * Downloads the image and uploads it as multipart/form-data so Wikimedia URLs work reliably.
 */
export async function publishToFacebook(article, imageUrl) {
  const pageId = process.env.FB_PAGE_ID;
  const accessToken = process.env.FB_PAGE_ACCESS_TOKEN;

  if (!pageId || !accessToken) {
    console.log('[Facebook] Skipping: FB_PAGE_ID or FB_PAGE_ACCESS_TOKEN not set.');
    return null;
  }

  const summaryParts = [article.headline];
  if (article.lead) summaryParts.push(article.lead);
  else if (article.sections?.[0]?.body) summaryParts.push(article.sections[0].body);

  const caption = summaryParts.join('\n\n').split(/\s+/).slice(0, 145).join(' ');

  const imgRes = await fetch(imageUrl, {
    headers: { 'User-Agent': 'HindiViralNewsPortal/1.0 (https://newsyatraofficial.blogspot.com)' }
  });
  if (!imgRes.ok) {
    throw new Error(`Failed to download image (${imgRes.status}) from ${imageUrl}`);
  }
  const imgBuffer = await imgRes.arrayBuffer();
  const contentType = imgRes.headers.get('content-type') || 'image/jpeg';
  const blob = new Blob([imgBuffer], { type: contentType });

  const form = new FormData();
  form.append('source', blob, 'news.jpg');
  form.append('caption', caption);
  form.append('access_token', accessToken);

  const res = await fetch(`https://graph.facebook.com/v21.0/${pageId}/photos`, {
    method: 'POST',
    body: form
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Facebook Graph API error (${res.status}): ${errText}`);
  }

  return await res.json();
}
