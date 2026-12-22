import sharp from 'sharp';
import { renderFeedBannerJpeg, renderReelTextOverlay } from './mediaRenderer.js';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const GRAPH_API_VERSION = 'v27.0';
const USER_AGENT = 'NewsYatra/1.0 (https://newsyatraofficial.blogspot.com)';

function cleanCaptionText(value) {
  return String(value || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/[*#_~`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isHindiCaptionText(value) {
  const text = cleanCaptionText(value);
  const devanagari = (text.match(/[\u0900-\u097F]/g) || []).length;
  const latin = (text.match(/[A-Za-z]/g) || []).length;
  return devanagari >= 8 && devanagari >= latin * 0.7;
}

function normalizedCaptionText(value) {
  return cleanCaptionText(value).toLocaleLowerCase('hi-IN').replace(/[^\p{L}\p{N}]+/gu, '');
}

function relevantHashtags(article) {
  const context = [article.primaryCategory, article.headline, article.lead].map(cleanCaptionText).join(' ');
  let topicTag = '#देशखबर';
  if (/बिग\s*बॉस|bigg\s*boss|बॉलीवुड|फिल्म|ओटीटी|मनोरंजन|reality/i.test(context)) {
    topicTag = /बिग\s*बॉस|bigg\s*boss/i.test(context) ? '#बिगबॉस' : /बॉलीवुड|फिल्म|ओटीटी/i.test(context) ? '#बॉलीवुड' : '#मनोरंजन';
  } else if (/क्रिकेट|t20|वनडे|मैच|खेल/i.test(context)) {
    topicTag = /क्रिकेट|t20|वनडे/i.test(context) ? '#क्रिकेट' : '#खेल';
  } else if (/नौकरी|रोजगार|भर्ती|रिजल्ट/i.test(context)) {
    topicTag = '#नौकरी';
  } else if (/गैजेट|स्मार्टफोन|फोन|तकनीक|टेक/i.test(context)) {
    topicTag = '#गैजेट्स';
  } else if (/ऑटो|कार|बाइक|गाड़ी|वाहन/i.test(context)) {
    topicTag = '#ऑटो';
  } else if (/योजना|सरकार|मंत्रालय|नीति/i.test(context)) {
    topicTag = '#सरकारीयोजना';
  } else if (/कहानी|प्रेम|परिवार|रहस्य/i.test(context)) {
    topicTag = '#कहानी';
  } else if (/वायरल|ट्रेंड|सोशल मीडिया/i.test(context)) {
    topicTag = '#वायरलखबर';
  }
  return [...new Set(['#NewsYatra', '#हिंदीखबर', '#भारत', topicTag, '#ताज़ाखबर'])].slice(0, 6);
}

function captionFor(article, bloggerUrl) {
  const headline = cleanCaptionText(article.headline);
  const lead = cleanCaptionText(article.lead);
  const section = cleanCaptionText(article.sections?.[0]?.body);
  const usableHeadline = isHindiCaptionText(headline) ? headline : '';
  const usableLead = isHindiCaptionText(lead) ? lead : '';
  const usableSection = isHindiCaptionText(section) ? section : '';

  const hookSource = usableHeadline || usableLead || usableSection;
  const firstClause = hookSource.split(/[।!?;:—|]/)[0].trim();
  const hookWords = firstClause.split(/\s+/).filter(Boolean);
  const hook = hookWords.length > 0 && hookWords.length <= 9
    ? `बड़ी खबर: ${firstClause}`
    : 'आज की बड़ी खबर';

  const headlineKey = normalizedCaptionText(headline);
  const bodyCandidates = [usableLead, usableSection]
    .filter((text) => text && normalizedCaptionText(text) !== headlineKey);
  const body = [];
  const seen = new Set();
  for (const candidate of bodyCandidates) {
    const sentence = candidate.split(/(?<=[।!?])\s+/)[0].trim();
    const key = normalizedCaptionText(sentence);
    if (!sentence || !key || seen.has(key) || key === headlineKey) continue;
    seen.add(key);
    body.push(sentence);
    if (body.length === 2) break;
  }
  if (!body.length) body.push('इस खबर की पूरी जानकारी नीचे दिए गए लिंक पर पढ़ें।');

  const linkLine = bloggerUrl ? `पूरी खबर पढ़ें: ${bloggerUrl}` : '';
  const question = 'आपकी इस पर क्या राय है? कमेंट में बताएं।';
  return [hook, body.join(' '), linkLine, relevantHashtags(article).join(' '), question]
    .filter(Boolean)
    .join('\n\n');
}

function reelDurationSeconds(article) {
  const script = [article.headline, article.lead, ...(article.sections || []).map((section) => section.body)]
    .map(cleanCaptionText)
    .join(' ');
  const wordCount = script.split(/\s+/).filter(Boolean).length;
  const estimatedSeconds = Math.ceil(wordCount / 2.4);
  return Math.min(45, Math.max(12, estimatedSeconds));
}

function safeErrorText(text, token) {
  const value = String(text || '').slice(0, 1000);
  return token ? value.split(token).join('[REDACTED]') : value;
}

async function readApiJson(response, phase, token) {
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`[Facebook Reel] ${phase} HTTP ${response.status}: ${safeErrorText(text, token)}`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`[Facebook Reel] ${phase} returned invalid JSON.`);
  }
}

async function emergencyBlurZones(imageBuffer) {
  const normalized = await sharp(imageBuffer, { failOn: 'none' }).rotate().jpeg({ quality: 94 }).toBuffer();
  const { width, height } = await sharp(normalized).metadata();
  if (!width || !height) throw new Error('Could not size source image for emergency blur.');
  const zoneWidth = Math.max(24, Math.round(width * 0.14));
  const zoneHeight = Math.max(20, Math.round(height * 0.10));
  const maskSvg = Buffer.from(
    '<svg width="' + width + '" height="' + height + '" xmlns="http://www.w3.org/2000/svg"><g fill="white">' +
      '<rect x="0" y="0" width="' + zoneWidth + '" height="' + zoneHeight + '"/>' +
      '<rect x="' + (width - zoneWidth) + '" y="0" width="' + zoneWidth + '" height="' + zoneHeight + '"/>' +
      '<rect x="0" y="' + (height - zoneHeight) + '" width="' + zoneWidth + '" height="' + zoneHeight + '"/>' +
      '<rect x="' + (width - zoneWidth) + '" y="' + (height - zoneHeight) + '" width="' + zoneWidth + '" height="' + zoneHeight + '"/>' +
    '</g></svg>'
  );
  const blurred = await sharp(normalized).blur(8).png().toBuffer();
  const mask = await sharp(maskSvg).blur(12).png().toBuffer();
  const overlay = await sharp(blurred).composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer();
  return sharp(normalized).composite([{ input: overlay }]).jpeg({ quality: 94 }).toBuffer();
}

async function cleanExternalImage(imageBuffer) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'news-yatra-clean-'));
  const inputPath = path.join(directory, 'source.jpg');
  const outputPath = path.join(directory, 'source-clean.jpg');
  try {
    await sharp(imageBuffer, { failOn: 'none' }).rotate().jpeg({ quality: 94 }).toFile(inputPath);
    const { stdout } = await execFileAsync('python3', [
      'scripts/blur_overlays.py', 'image', '--input', inputPath, '--output', outputPath
    ], { timeout: 60000, maxBuffer: 1024 * 1024 });
    if (!stdout.includes('BLUR_APPLIED:')) throw new Error('Cleaner did not confirm a blur pass.');
    console.log(stdout.trim());
    const details = await stat(outputPath);
    if (!details.size) throw new Error('Cleaner produced an empty image.');
    console.log('[Media cleaner] Using cleaned source image before Reel framing and headline overlay.');
    console.log(`MEDIA_CLEANED: source=image, pass=ocr-boxes+corner-badges, output_path=${outputPath}`);
    return await readFile(outputPath);
  } catch (error) {
    console.warn(`[Media cleaner] WARNING: Python cleaner failed; applying localized corner-badge blur. Reason: ${error.message}`);
    const fallbackBuffer = await emergencyBlurZones(await readFile(inputPath));
    await writeFile(outputPath, fallbackBuffer);
    console.log(`BLUR_APPLIED: detected_boxes=0, fallback_zones=ON, output_path=${outputPath}`);
    console.log(`MEDIA_CLEANED: source=image, pass=emergency-corner-badges, output_path=${outputPath}`);
    return fallbackBuffer;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function createReelVideo(imageBuffer, article) {
  const headline = article.headline;
  const durationSeconds = reelDurationSeconds(article);
  const directory = await mkdtemp(path.join(os.tmpdir(), 'news-yatra-reel-'));
  const imagePath = path.join(directory, 'image.jpg');
  const overlayPath = path.join(directory, 'headline-overlay.png');
  const videoPath = path.join(directory, 'news-yatra-reel.mp4');
  try {
    await sharp(imageBuffer, { failOn: 'none' }).rotate().jpeg({ quality: 90 }).toFile(imagePath);
    const overlayBuffer = await renderReelTextOverlay(headline);
    await writeFile(overlayPath, overlayBuffer);
    console.log(`[Facebook Reel] HTML/CSS transparent PNG overlay generated: ${overlayPath}`);
    const filter = '[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,zoompan=z=\'min(zoom+0.0008,1.08)\':x=\'iw/2-(iw/zoom/2)\':y=\'ih/2-(ih/zoom/2)\':d=300:s=1080x1920:fps=25[bg];[1:v]format=rgba[ov];[bg][ov]overlay=0:0:format=auto,format=yuv420p[outv]';
    await execFileAsync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-loop', '1', '-framerate', '25', '-i', imagePath,
      '-loop', '1', '-framerate', '25', '-i', overlayPath,
      '-filter_complex', filter, '-map', '[outv]', '-frames:v', String(durationSeconds * 25),
      '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23',
      '-pix_fmt', 'yuv420p', '-movflags', '+faststart', videoPath
    ], { timeout: 120000, maxBuffer: 1024 * 1024 });
    const details = await stat(videoPath);
    if (!details.size) throw new Error('FFmpeg produced an empty MP4.');
    console.log(`[Facebook Reel] MP4 generated: 1080x1920, ${durationSeconds} seconds (script estimate), ${details.size} bytes.`);
    return { directory, videoPath };
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

async function publishReel(pageId, accessToken, videoPath, article, caption) {
  const startForm = new URLSearchParams({ upload_phase: 'start', access_token: accessToken });
  const startResponse = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/${pageId}/video_reels`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: startForm
  });
  const start = await readApiJson(startResponse, 'upload start', accessToken);
  const videoId = String(start.video_id || '');
  if (!videoId) throw new Error('[Facebook Reel] Upload start returned no video_id.');

  const uploadUrl = start.upload_url || `https://rupload.facebook.com/video-upload/${GRAPH_API_VERSION}/${videoId}`;
  const parsedUploadUrl = new URL(uploadUrl);
  if (parsedUploadUrl.protocol !== 'https:' || parsedUploadUrl.hostname !== 'rupload.facebook.com') {
    throw new Error('[Facebook Reel] Upload start returned an unexpected upload host.');
  }
  const videoBuffer = await readFile(videoPath);
  const uploadResponse = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      Authorization: `OAuth ${accessToken}`,
      offset: '0',
      file_size: String(videoBuffer.length),
      'Content-Type': 'application/octet-stream'
    },
    body: videoBuffer
  });
  if (!uploadResponse.ok) {
    const details = await uploadResponse.text();
    throw new Error(`[Facebook Reel] binary upload HTTP ${uploadResponse.status}: ${safeErrorText(details, accessToken)}`);
  }

  const finishForm = new URLSearchParams({
    access_token: accessToken,
    video_id: videoId,
    upload_phase: 'finish',
    video_state: 'PUBLISHED',
    description: caption
  });
  const finishResponse = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/${pageId}/video_reels`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: finishForm
  });
  const finished = await readApiJson(finishResponse, 'publish finish', accessToken);
  if (finished.success !== true) {
    throw new Error(`[Facebook Reel] Publish finish did not return success=true (video_id=${videoId}).`);
  }
  return { type: 'reel', videoId, success: true, videoState: 'PUBLISHED' };
}

export async function prepareFacebookFeedBanner(article, imageUrl, bucket) {
  if (!imageUrl) throw new Error('[Facebook Feed] No validated article-owned image is available.');
  const response = await fetch(imageUrl, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'image/avif,image/webp,image/*,*/*;q=0.8', Referer: 'https://news.google.com/' },
    signal: AbortSignal.timeout(30000)
  });
  if (!response.ok) throw new Error(`[Facebook Feed] Article image download failed HTTP ${response.status}.`);
  const rawImage = Buffer.from(await response.arrayBuffer());
  const sourceMeta = await sharp(rawImage, { failOn: 'none' }).metadata();
  const aspectRatio = sourceMeta.width && sourceMeta.height ? sourceMeta.width / sourceMeta.height : 0;
  if (!sourceMeta.width || !sourceMeta.height || sourceMeta.width < 600 || sourceMeta.height < 330 || aspectRatio > 2.6 || aspectRatio < 0.4) {
    throw new Error(`[Facebook Feed] Article image rejected: ${sourceMeta.width || 0}x${sourceMeta.height || 0}, aspect=${aspectRatio.toFixed(2)}.`);
  }
  console.log(`SOURCE_IMAGE_URL=${response.url || imageUrl} | WIDTH=${sourceMeta.width} | HEIGHT=${sourceMeta.height}`);
  const cleanedImageBuffer = await cleanExternalImage(rawImage);
  const rendered = await renderFeedBannerJpeg(cleanedImageBuffer, article, bucket);
  console.log(`[Facebook Feed] Banner prepared before Blogger publication: 1080x1350, ${rendered.bannerPath}`);
  return { rendered, sourceUrl: response.url || imageUrl, width: sourceMeta.width, height: sourceMeta.height };
}

export async function cleanupPreparedFacebookFeedBanner(prepared) {
  if (prepared?.rendered?.directory) await rm(prepared.rendered.directory, { recursive: true, force: true });
}

export async function publishToFacebookFeed(prepared, article, bloggerUrl) {
  const pageId = process.env.FB_PAGE_ID;
  const accessToken = process.env.FB_PAGE_ACCESS_TOKEN;
  if (!pageId || !accessToken) throw new Error('[Facebook Feed] FB_PAGE_ID or FB_PAGE_ACCESS_TOKEN is not configured.');
  if (!prepared?.rendered?.bannerPath) throw new Error('[Facebook Feed] Banner was not prepared before Blogger publication.');
  const bannerBuffer = await readFile(prepared.rendered.bannerPath);
  const caption = captionFor(article, bloggerUrl);
  const form = new FormData();
  form.append('source', new Blob([bannerBuffer], { type: 'image/jpeg' }), 'post-banner.jpg');
  form.append('caption', caption);
  form.append('access_token', accessToken);
  form.append('published', 'true');
  console.log('[Facebook Feed] endpoint=/{page-id}/photos published=true; no video endpoint is used in post mode.');
  const postResponse = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/${pageId}/photos`, { method: 'POST', body: form });
  const result = await readApiJson(postResponse, 'feed banner publish', accessToken);
  if (!result.id && !result.post_id) throw new Error('[Facebook Feed] Banner upload returned no post ID.');
  const postId = result.post_id || result.id;
  try {
    const permalinkRequest = new URL(`https://graph.facebook.com/${GRAPH_API_VERSION}/${encodeURIComponent(postId)}`);
    permalinkRequest.searchParams.set('fields', 'permalink_url');
    permalinkRequest.searchParams.set('access_token', accessToken);
    const permalinkResponse = await fetch(permalinkRequest, { signal: AbortSignal.timeout(15000) });
    const permalink = await readApiJson(permalinkResponse, 'feed permalink lookup', accessToken);
    if (permalink.permalink_url) console.log(`[Facebook Feed] Live post URL: ${permalink.permalink_url}`);
  } catch (error) {
    console.warn(`[Facebook Feed] Banner published; permalink lookup unavailable: ${error.message}`);
  }
  return { type: 'feed-post', id: postId };
}

export async function publishToFacebook(article, imageUrl, bloggerUrl) {
  const pageId = process.env.FB_PAGE_ID;
  const accessToken = process.env.FB_PAGE_ACCESS_TOKEN;
  if (!pageId || !accessToken) {
    throw new Error('[Facebook] FB_PAGE_ID or FB_PAGE_ACCESS_TOKEN is not configured.');
  }

  const imageResponse = await fetch(imageUrl, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(30000)
  });
  if (!imageResponse.ok) throw new Error(`[Facebook] Image download failed HTTP ${imageResponse.status}.`);
  const imageBuffer = Buffer.from(await imageResponse.arrayBuffer());
  const cleanedImageBuffer = await cleanExternalImage(imageBuffer);
  const caption = captionFor(article, bloggerUrl);

  const video = await createReelVideo(cleanedImageBuffer, article);

  try {
    return await publishReel(pageId, accessToken, video.videoPath, article, caption);
  } finally {
    await rm(video.directory, { recursive: true, force: true });
  }
}
