import sharp from 'sharp';
import { readFile, rm } from 'node:fs/promises';
import { renderFeedBannerJpeg } from '../mediaRenderer.js';

const title = 'बिग बॉस 20: वीकेंड का वार में बड़ा उलटफेर';
const bullets = [
  'सलमान ख़ान ने घरवालों को चौंकाया',
  'टास्क के बाद बदला पूरा समीकरण',
  'वीकेंड का वार में होगा बड़ा फैसला'
];
if (/[□]/u.test(title + bullets.join(' '))) throw new Error('Smoke text contains a missing-glyph marker.');
const source = await sharp({ create: { width: 1200, height: 900, channels: 3, background: '#31435a' } }).jpeg().toBuffer();
const rendered = await renderFeedBannerJpeg(source, {
  headline: title,
  primaryCategory: 'मनोरंजन',
  lead: 'वीकेंड का वार में घर के अंदर बड़ा उलटफेर देखने को मिल सकता है।',
  sections: bullets.map((heading) => ({ heading, body: heading }))
}, 'Entertainment & High-TRP');
try {
  const metadata = await sharp(await readFile(rendered.bannerPath)).metadata();
  if (metadata.width !== 1080 || metadata.height !== 1350) {
    throw new Error(`Unexpected smoke render size: ${metadata.width}x${metadata.height}`);
  }
  console.log('BANNER_SMOKE_OK: 1080x1350, Hindi sample headline, 3 bullets, no missing-glyph marker.');
} finally {
  await rm(rendered.directory, { recursive: true, force: true });
}
