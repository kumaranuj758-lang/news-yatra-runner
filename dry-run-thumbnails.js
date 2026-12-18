import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { fetchContextMatchedRealPhoto, planThumbnailVisual } from './imageHandler.js';

const outputDir = path.join(os.tmpdir(), 'news-yatra-thumbnail-dry-run');
await fs.mkdir(outputDir, { recursive: true });

const samples = [
  {
    name: 'versus',
    title: 'नरेंद्र मोदी और राहुल गांधी के बीच तीखी वार',
    summary: 'राजनीतिक मुद्दे पर प्रधानमंत्री नरेंद्र मोदी और कांग्रेस नेता राहुल गांधी के बीच तीखी बयानबाज़ी हुई।',
    category: 'राजनीति'
  },
  {
    name: 'event-single',
    title: 'नरेंद्र मोदी ट्रेन का उद्घाटन करते हुए',
    summary: 'प्रधानमंत्री नरेंद्र मोदी नई ट्रेन सेवा का उद्घाटन कर रहे हैं। दृश्य में नेता और ट्रेन को प्रमुखता दें।',
    category: 'देश'
  },
  {
    name: 'ind-vs-sl-3rd-odi',
    title: 'IND vs SL 3rd ODI: Virat Kohli in Ahmedabad',
    summary: 'Virat Kohli और भारतीय क्रिकेट टीम अहमदाबाद में तीसरे ODI के लिए पहुंची।',
    category: 'खेल'
  }
];

for (const sample of samples) {
  const visualPlan = await planThumbnailVisual(sample);
  const hookWords = visualPlan.shortHeadline.trim().split(/\s+/).filter(Boolean);
  if (sample.name === 'ind-vs-sl-3rd-odi' && (hookWords.length < 3 || hookWords.length > 6 || !/[\u0900-\u097f]/.test(visualPlan.shortHeadline) || /(?:के\s+लिए|के|का|की|में|पर|से|को|और|तथा|हेतु)$/u.test(visualPlan.shortHeadline.trim()))) {
    throw new Error(`${sample.name}: generated Hindi headline is incomplete`);
  }
  const result = await fetchContextMatchedRealPhoto({ ...sample, visualPlan });
  if (result.tier === 'Safe Editorial Graphic Fallback') {
    throw new Error(`${sample.name}: no usable real image found after the search retries`);
  }
  const match = result.url.match(/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/);
  if (!match) throw new Error(`${sample.name}: renderer did not return a JPEG data URI`);
  const bytes = Buffer.from(match[1], 'base64');
  const meta = await sharp(bytes).metadata();
  if (meta.format !== 'jpeg' || meta.width !== 1280 || meta.height !== 720 || bytes.length >= 250 * 1024) {
    throw new Error(`${sample.name}: invalid output ${meta.format} ${meta.width}x${meta.height}, ${bytes.length} bytes`);
  }
  const outputPath = path.join(outputDir, `${sample.name}.jpg`);
  await fs.writeFile(outputPath, bytes);
  console.log(JSON.stringify({
    sample: sample.name,
    mode: visualPlan.mode,
    subjects: visualPlan.subjects,
    hook: visualPlan.shortHeadline,
    imageCount: result.sourceUrls.length,
    imageHosts: result.sourceUrls.map((sourceUrl) => new URL(sourceUrl).hostname),
    layout: visualPlan.mode === 'versus' && result.sourceUrls.length >= 2 ? 'diagonal-versus' : 'single-photo',
    width: meta.width,
    height: meta.height,
    bytes: bytes.length,
    file: outputPath,
    bloggerPostCreated: false,
    assetsUpload: false
  }));
}
