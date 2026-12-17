import { CONFIG } from './config.js';

export async function verifyAndSelfHealLivePost(blogger, post, expectedImageUrl = '') {
  await new Promise((r) => setTimeout(r, 5000));
  try {
    const pageRes = await fetch(post.url, { headers: { 'User-Agent': 'NewsYatraBot/1.0' } });
    const html = await pageRes.text();
    const hasImg = /<img[^>]+src=["'](?:data:image\/|https?:\/\/)[^"']+["']/i.test(html);
    if (hasImg) {
      console.log(`[LiveVerifier] CONFIRMED_OK: ${post.url}`);
      return { status: 'CONFIRMED_OK' };
    }
    if (expectedImageUrl && blogger && post?.id) {
      console.warn(`[LiveVerifier] Missing <img> on ${post.url}. Auto-patching via posts.patch...`);
      const safeAlt = (post.title || '').replace(/"/g, '&quot;');
      const sep = `<div class="separator" style="clear: both; text-align: center; margin-bottom: 18px;"><a href="${post.url}" imageanchor="1"><img border="0" src="${expectedImageUrl}" alt="${safeAlt}" style="max-width:100%; height:auto; border-radius:8px;" /></a></div>\n`;
      await blogger.posts.patch({
        blogId: CONFIG.BLOG_ID,
        postId: post.id,
        requestBody: { content: sep + (post.content || '') }
      });
      console.log(`[LiveVerifier] SELF_HEALED: ${post.url}`);
      return { status: 'SELF_HEALED' };
    }
  } catch (err) {
    console.warn(`[LiveVerifier] Warning for ${post.url}:`, err.message);
  }
  return { status: 'CHECKED' };
}
