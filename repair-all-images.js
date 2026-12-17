import { CONFIG } from './config.js';
import { getBloggerClient } from './bloggerPublisher.js';
import { fetchContextMatchedRealPhoto, generateSafeEditorialGraphic } from './imageHandler.js';
import { loadUsedImageRegistry, computeBufferSha256, normalizeImageUrl, recordUsedImage } from './imageDeduplicator.js';
import { runEditorialApprovalLoop } from './editorialGate.js';
import { enforceSingleCategory } from './geminiWriter.js';

async function fetchAllPosts(blogger) {
  const all = [];
  let pageToken = undefined;
  do {
    const res = await blogger.posts.list({
      blogId: CONFIG.BLOG_ID,
      maxResults: 500,
      status: 'LIVE',
      pageToken
    });
    all.push(...(res.data.items || []));
    pageToken = res.data.nextPageToken;
  } while (pageToken);
  return all;
}

function getPostImgKey(content = '') {
  const m = content.match(/<img[^>]+src=["']([^"']+)["']/i);
  if (!m || !m[1]) return { src: '', key: 'MISSING' };
  const src = m[1];
  if (src.startsWith('data:')) {
    const b64 = src.split(',')[1] || '';
    return { src, key: b64 ? `SHA:${computeBufferSha256(Buffer.from(b64, 'base64'))}` : 'MISSING' };
  }
  return { src, key: `URL:${normalizeImageUrl(src)}` };
}

async function main() {
  const blogger = await getBloggerClient();
  const posts = await fetchAllPosts(blogger);
  const registry = await loadUsedImageRegistry(blogger);
  const seenKeys = new Set();

  console.log(`Auditing ${posts.length} LIVE posts for missing/duplicate/text-card images...`);

  for (let i = 0; i < posts.length; i++) {
    const post = posts[i];
    const { src, key } = getPostImgKey(post.content || '');
    const isDuplicate = key !== 'MISSING' && seenKeys.has(key);
    const isMissing = key === 'MISSING';
    const isTextCard = src.startsWith('data:image/jpeg;base64,') && src.length > 50000 && src.length < 68000;

    if (!isDuplicate && !isMissing && !isTextCard) {
      seenKeys.add(key);
      console.log(`${i + 1}/${posts.length} [KEEP_UNIQUE] ${post.title}`);
      continue;
    }

    try {
      const cat = enforceSingleCategory(post.title, post.content, post.labels?.[0] || '');
      const reason = isMissing ? 'MISSING' : isDuplicate ? 'DUPLICATE' : 'TEXT_CARD';
      console.log(`${i + 1}/${posts.length} [REPAIR:${reason}] ${post.title}`);

      const imgRes = await fetchContextMatchedRealPhoto({ title: post.title, category: cat }, registry);
      const gate = await runEditorialApprovalLoop({
        headline: post.title,
        articleText: post.content || '',
        category: cat,
        imageUrl: imgRes.url,
        fetchReplacementImage: async (feedbackHint, c) => fetchContextMatchedRealPhoto({
          title: post.title,
          category: c,
          feedbackHint
        }, registry),
        generateSafeGraphic: generateSafeEditorialGraphic
      });

      const newKey = getPostImgKey(`<img src="${gate.imageUrl}">`).key;
      seenKeys.add(newKey);
      recordUsedImage(registry, imgRes.sourceUrl || '', null, gate.imageUrl);

      const safeAlt = (post.title || '').replace(/"/g, '&quot;');
      const sep = `<div class="separator" style="clear: both; text-align: center; margin-bottom: 18px;"><a href="${post.url}" imageanchor="1"><img border="0" src="${gate.imageUrl}" alt="${safeAlt}" style="max-width:100%; height:auto; border-radius:8px;" /></a></div>\n`;
      const cleaned = (post.content || '')
        .replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>\s*/gi, '')
        .replace(/<figcaption[\s\S]*?<\/figcaption>/gi, '')
        .replace(/<(?:p|span|em)[^>]*>[^<]*(?:Wikipedia|Wikimedia|Source:|Photo:|Credit)[^<]*<\/(?:p|span|em)>/gi, '')
        .replace(/<div class="separator"[\s\S]*?<\/div>\s*/gi, '')
        .replace(/<div class="post-featured-image"[\s\S]*?<\/div>\s*/gi, '')
        .replace(/<img[^>]+>/gi, '');

      await blogger.posts.update({
        blogId: CONFIG.BLOG_ID,
        postId: post.id,
        requestBody: { title: post.title, labels: [gate.category], content: sep + cleaned }
      });
      console.log(`   -> UPDATED [${gate.tier}] [${gate.category}]`);
    } catch (err) {
      console.error(`   -> [FAILED] ${post.title}: ${err.message}`);
    }
  }
}

main().catch((err) => {
  console.error('[Fatal]', err.message);
  process.exit(1);
});
