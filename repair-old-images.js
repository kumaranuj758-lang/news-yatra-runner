import fs from 'fs';
import path from 'path';
import { CONFIG } from './config.js';
import { getBloggerClient } from './bloggerPublisher.js';

const PUBLIC_REPO_ASSETS = '../news-yatra-assets/images';
const RAW_BASE = 'https://raw.githubusercontent.com/kumaranuj758-lang/news-yatra-assets/main/images';

const WIKI_TITLES = [
  'Akhilesh Yadav',
  'Uttar Pradesh Legislative Assembly',
  'India–Canada relations',
  'Nitish Kumar',
  'Narendra Modi',
  'Bundestag',
  'Shimla',
  'Mark Carney',
  'Hyundai Motor Company',
  'Droupadi Murmu',
  'Birsa Munda'
];

async function fetchWikiPageImage(wikiTitle) {
  const url = `https://en.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(wikiTitle)}&prop=pageimages&pithumbsize=1200&format=json&origin=*`;
  const res = await fetch(url, { headers: { 'User-Agent': 'NewsYatraBot/1.0' } });
  if (!res.ok) return null;
  const data = await res.json();
  const pages = Object.values(data?.query?.pages || {});
  return pages[0]?.thumbnail?.source || null;
}

async function downloadToV2(imgUrl, filename) {
  const res = await fetch(imgUrl, { headers: { 'User-Agent': 'NewsYatraBot/1.0' } });
  if (!res.ok) throw new Error(`Download failed (${res.status}) for ${imgUrl}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 20480) throw new Error(`File too small (${buf.length} bytes) for ${filename}`);
  fs.writeFileSync(path.join(PUBLIC_REPO_ASSETS, filename), buf);
  return `${RAW_BASE}/${filename}`;
}

async function main() {
  const blogger = await getBloggerClient();
  const res = await blogger.posts.list({ blogId: CONFIG.BLOG_ID, maxResults: 50, status: 'LIVE' });
  const posts = res.data.items || [];

  for (let i = 0; i < posts.length; i++) {
    const post = posts[i];
    const wikiTitle = WIKI_TITLES[i] || 'India';
    const filename = `v2_post_${i + 1}.jpg`;
    const imgUrl = await fetchWikiPageImage(wikiTitle);
    if (!imgUrl) {
      console.log(`[Skip] No Wiki image for ${wikiTitle}`);
      continue;
    }
    const newUrl = await downloadToV2(imgUrl, filename);
    const sepBlock = `<div class="separator" style="clear: both; text-align: center; margin-bottom: 18px;"><a href="${newUrl}" imageanchor="1"><img border="0" src="${newUrl}" alt="${post.title}" style="max-width:100%; height:auto; border-radius:8px;" /></a></div>\n`;
    const cleaned = (post.content || '')
      .replace(/<div class="separator"[\s\S]*?<\/div>\s*/gi, '')
      .replace(/<div class="post-featured-image"[\s\S]*?<\/div>\s*/gi, '');

    const upd = await blogger.posts.update({
      blogId: CONFIG.BLOG_ID,
      postId: post.id,
      requestBody: {
        title: post.title,
        labels: post.labels,
        content: sepBlock + cleaned
      }
    });
    console.log(`${i + 1}. HTTP ${upd.status} | updated: ${upd.data.updated} | ${wikiTitle} -> ${newUrl}`);
  }
}

main().catch((err) => {
  console.error('[Fatal]', err.message);
  process.exit(1);
});
