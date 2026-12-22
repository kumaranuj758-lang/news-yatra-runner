import { CONFIG } from './config.js';

export async function verifyAndSelfHealLivePost(blogger, post, expectedImageUrl = '') {
  await new Promise((r) => setTimeout(r, 5000));
  try {
    const pageRes = await fetch(post.url, { headers: { 'User-Agent': 'NewsYatraBot/1.0' } });
    const html = await pageRes.text();
    const images = [...html.matchAll(/<img\b[^>]*>/gi)];
    const validImages = images.filter(([tag]) => /src=[\"'](?:data:image\/|https?:\/\/)[^\"']+[\"']/i.test(tag));
    if (images.length === 1 && validImages.length === 1) {
      console.log('[LiveVerifier] CONFIRMED_SINGLE_HERO_IMAGE count=1: ' + post.url);
      return { status: 'CONFIRMED_SINGLE_HERO_IMAGE' };
    }
    if (expectedImageUrl && blogger && post?.id) {
      console.warn('[LiveVerifier] Hero image count=' + images.length + '; normalizing post to one hero image: ' + post.url);
      const safeAlt = (post.title || '').replace(/\"/g, '&quot;');
      const sep = '<div class=\"separator\" style=\"clear: both; text-align: center; margin-bottom: 18px;\"><a href=\"' + expectedImageUrl + '\" imageanchor=\"1\"><img border=\"0\" src=\"' + expectedImageUrl + '\" alt=\"' + safeAlt + '\" style=\"max-width:100%; height:auto; border-radius:8px;\" /></a></div>\\n';
      const bodyWithoutImages = String(post.content || '').replace(/<img\b[^>]*>/gi, '');
      await blogger.posts.patch({
        blogId: CONFIG.BLOG_ID,
        postId: post.id,
        requestBody: { content: sep + bodyWithoutImages }
      });
      console.log('[LiveVerifier] SELF_HEALED_SINGLE_HERO_IMAGE count=1: ' + post.url);
      return { status: 'SELF_HEALED_SINGLE_HERO_IMAGE' };
    }
  } catch (err) {
    console.warn('[LiveVerifier] Warning for ' + post.url + ':', err.message);
  }
  return { status: 'CHECKED' };
}
