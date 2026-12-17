import fs from 'fs';
import crypto from 'crypto';
import { CONFIG } from './config.js';

const REGISTRY_PATH = './used-images.json';

export function normalizeImageUrl(url = '') {
  return url.split('?')[0].trim();
}

export function computeBufferSha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function computeStringSha256(str) {
  return crypto.createHash('sha256').update(str).digest('hex');
}

/**
 * Load persistent used-images.json + dynamically scan recent 60 LIVE Blogger posts
 * so no image URL or SHA-256 hash can ever be repeated.
 */
export async function loadUsedImageRegistry(blogger) {
  const usedUrls = new Set();
  const usedHashes = new Set();

  if (fs.existsSync(REGISTRY_PATH)) {
    try {
      const saved = JSON.parse(fs.readFileSync(REGISTRY_PATH, 'utf8'));
      (saved.usedUrls || []).forEach((u) => usedUrls.add(normalizeImageUrl(u)));
      (saved.usedHashes || []).forEach((h) => usedHashes.add(h));
    } catch {
      // ignore corrupt registry
    }
  }

  if (blogger) {
    try {
      const res = await blogger.posts.list({
        blogId: CONFIG.BLOG_ID,
        maxResults: 60,
        status: 'LIVE'
      });
      for (const p of res.data.items || []) {
        const m = (p.content || '').match(/<img[^>]+src=["']([^"']+)["']/i);
        if (!m || !m[1]) continue;
        const src = m[1];
        if (src.startsWith('data:')) {
          const b64 = src.split(',')[1] || '';
          if (b64) {
            usedHashes.add(computeBufferSha256(Buffer.from(b64, 'base64')));
            usedHashes.add(computeStringSha256(src));
          }
        } else {
          usedUrls.add(normalizeImageUrl(src));
        }
      }
    } catch (err) {
      console.warn('[Deduplicator] Failed to scan Blogger posts:', err.message);
    }
  }

  return {
    usedUrls,
    usedBasenames: new Set(),
    usedHashes,
    save() {
      const data = {
        updatedAt: new Date().toISOString(),
        usedUrls: Array.from(usedUrls).slice(-500),
        usedHashes: Array.from(usedHashes).slice(-500)
      };
      fs.writeFileSync(REGISTRY_PATH, JSON.stringify(data, null, 2));
    }
  };
}

export function isImageDuplicate(registry, url, buf = null) {
  if (!registry) return false;
  if (url && !url.startsWith('data:')) {
    if (registry.usedUrls?.has(normalizeImageUrl(url))) return true;
  }
  if (buf) {
    const hash = computeBufferSha256(buf);
    if (registry.usedHashes?.has(hash)) return true;
  }
  return false;
}

export function recordUsedImage(registry, url, buf = null, dataUri = '') {
  if (!registry) return;
  if (url && !url.startsWith('data:')) {
    registry.usedUrls?.add(normalizeImageUrl(url));
  }
  if (buf) {
    registry.usedHashes?.add(computeBufferSha256(buf));
  }
  if (dataUri && dataUri.startsWith('data:')) {
    const b64 = dataUri.split(',')[1] || '';
    if (b64) registry.usedHashes?.add(computeBufferSha256(Buffer.from(b64, 'base64')));
  }
  registry.save?.();
}
