import sharp from 'sharp';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const GRAPH_API_VERSION = 'v27.0';
const USER_AGENT = 'NewsYatra/1.0 (https://newsyatraofficial.blogspot.com)';
const DEVANAGARI_FONT = '/usr/share/fonts/truetype/noto/NotoSansDevanagari-Regular.ttf';

function captionFor(article, bloggerUrl) {
  const parts = [article.headline];
  if (article.lead) parts.push(article.lead);
  else if (article.sections?.[0]?.body) parts.push(article.sections[0].body);
  const summary = parts.join(' ').split(/\s+/).slice(0, 85).join(' ');
  const linkLine = bloggerUrl ? `पूरी खबर पढ़ें: ${bloggerUrl}` : '';
  return [summary, '#NewsYatra #HindiNews #IndiaNews #Reels', linkLine].filter(Boolean).join('\n\n');
}

function reelHeadline(value, maxLines = 4, maxChars = 23) {
  const words = String(value || 'ताजा बड़ी खबर').replace(/[\r\n\t]+/g, ' ').split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if ([...next].length <= maxChars || !line) line = next;
    else {
      lines.push(line);
      line = word;
      if (lines.length === maxLines - 1) break;
    }
  }
  if (line && lines.length < maxLines) lines.push(line);
  if (lines.length === maxLines && words.join(' ') !== lines.join(' ')) {
    lines[maxLines - 1] = `${[...lines[maxLines - 1]].slice(0, maxChars - 1).join('')}…`;
  }
  return lines.join('\n');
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
  const zoneWidth = Math.max(24, Math.round(width * 0.12));
  const zoneHeight = Math.max(20, Math.round(height * 0.10));
  const tickerHeight = Math.max(32, Math.round(height * 0.16));
  const maskSvg = Buffer.from(
    `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg"><g fill="white">
      <rect x="0" y="0" width="${zoneWidth}" height="${zoneHeight}"/>
      <rect x="${width - zoneWidth}" y="0" width="${zoneWidth}" height="${zoneHeight}"/>
      <rect x="0" y="${height - zoneHeight}" width="${zoneWidth}" height="${zoneHeight}"/>
      <rect x="${width - zoneWidth}" y="${height - zoneHeight}" width="${zoneWidth}" height="${zoneHeight}"/>
      <rect x="0" y="${height - tickerHeight}" width="${width}" height="${tickerHeight}"/>
    </g></svg>`
  );
  const blurred = await sharp(normalized).blur(22).png().toBuffer();
  const mask = await sharp(maskSvg).blur(10).png().toBuffer();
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
    console.log(`MEDIA_CLEANED: source=image, pass=ocr-boxes+corner-zones+bottom-ticker, output_path=${outputPath}`);
    return await readFile(outputPath);
  } catch (error) {
    console.warn(`[Media cleaner] WARNING: Python cleaner failed; applying guaranteed sharp corner and ticker blur. Reason: ${error.message}`);
    const fallbackBuffer = await emergencyBlurZones(await readFile(inputPath));
    await writeFile(outputPath, fallbackBuffer);
    console.log(`BLUR_APPLIED: detected_boxes=0, fallback_zones=ON, output_path=${outputPath}`);
    console.log(`MEDIA_CLEANED: source=image, pass=emergency-corner-zones+bottom-ticker, output_path=${outputPath}`);
    return fallbackBuffer;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function createReelVideo(imageBuffer, headline) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'news-yatra-reel-'));
  const imagePath = path.join(directory, 'image.jpg');
  const headlinePath = path.join(directory, 'headline.txt');
  const videoPath = path.join(directory, 'news-yatra-reel.mp4');
  try {
    await sharp(imageBuffer, { failOn: 'none' }).rotate().jpeg({ quality: 90 }).toFile(imagePath);
    await writeFile(headlinePath, reelHeadline(headline), 'utf8');
    const filters = [
      'scale=1080:1920:force_original_aspect_ratio=increase',
      'crop=1080:1920',
      "zoompan=z='min(zoom+0.0008,1.08)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=300:s=1080x1920:fps=25",
      'drawbox=x=0:y=ih-470:w=iw:h=470:color=black@0.62:t=fill',
      `drawtext=fontfile=${DEVANAGARI_FONT}:textfile=${headlinePath}:fontcolor=white:fontsize=54:line_spacing=16:x=(w-text_w)/2:y=h-400`
    ].join(',');
    await execFileAsync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-loop', '1', '-framerate', '25', '-i', imagePath,
      '-vf', filters, '-frames:v', '300',
      '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23',
      '-pix_fmt', 'yuv420p', '-movflags', '+faststart', videoPath
    ], { timeout: 120000, maxBuffer: 1024 * 1024 });
    const details = await stat(videoPath);
    if (!details.size) throw new Error('FFmpeg produced an empty MP4.');
    console.log(`[Facebook Reel] MP4 generated: 1080x1920, 12 seconds, ${details.size} bytes.`);
    return { directory, videoPath };
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

async function publishPhotoFallback(pageId, accessToken, imageBuffer, caption) {
  const form = new FormData();
  form.append('source', new Blob([imageBuffer], { type: 'image/jpeg' }), 'news.jpg');
  form.append('caption', caption);
  form.append('access_token', accessToken);
  const response = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/${pageId}/photos`, {
    method: 'POST',
    body: form
  });
  const result = await readApiJson(response, 'photo fallback', accessToken);
  if (!result.id && !result.post_id) throw new Error('[Facebook] Photo fallback returned no post ID.');
  return { type: 'photo', id: result.post_id || result.id };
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
    description: `${caption}\n\n#NewsYatra #HindiNews #IndiaNews #Reels`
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

export async function publishToFacebookFeed(article, imageUrl, bloggerUrl) {
  const pageId = process.env.FB_PAGE_ID;
  const accessToken = process.env.FB_PAGE_ACCESS_TOKEN;
  if (!pageId || !accessToken) throw new Error('[Facebook Feed] FB_PAGE_ID or FB_PAGE_ACCESS_TOKEN is not configured.');
  const response = await fetch(imageUrl, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(30000)
  });
  if (!response.ok) throw new Error(`[Facebook Feed] Image download failed HTTP ${response.status}.`);
  const rawImage = Buffer.from(await response.arrayBuffer());
  const cleanedImageBuffer = await cleanExternalImage(rawImage);
  const directory = await mkdtemp(path.join(os.tmpdir(), 'news-yatra-post-'));
  const bannerPath = path.join(directory, 'post-banner.jpg');
  try {
    const bullets = (article.sections || [])
      .map((section) => section.heading || section.body || '')
      .filter(Boolean)
      .slice(0, 3);
    while (bullets.length < 2) bullets.push(article.lead || 'पूरी खबर और अहम अपडेट पढ़ें');
    const clean = (value) => String(value || '').replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]));
    const wrap = (value, limit, maxLines = 2) => {
      const words = String(value || '').replace(/\s+/g, ' ').trim().split(' ');
      const lines = [];
      let line = '';
      for (const word of words) {
        const next = line ? `${line} ${word}` : word;
        if ([...next].length <= limit || !line) line = next;
        else { lines.push(line); line = word; if (lines.length >= maxLines - 1) break; }
      }
      if (line && lines.length < maxLines) lines.push(line);
      return lines;
    };
    const headlineLines = wrap(article.headline, 28, 3);
    const headlineSvg = headlineLines.map((line, i) => `<text x="58" y="${798 + i * 78}" font-family="Noto Sans Devanagari, sans-serif" font-size="58" font-weight="900" fill="#fff">${clean(line)}</text>`).join('');
    const bulletSvg = bullets.map((bullet, i) => {
      const line = wrap(bullet, 53, 1)[0] || '';
      return `<text x="68" y="${1040 + i * 74}" font-family="Noto Sans Devanagari, sans-serif" font-size="30" font-weight="700" fill="#e5e7eb">• ${clean(line)}</text>`;
    }).join('');
    const category = clean(article.primaryCategory || article.category || 'देश');
    const categoryTag = String(article.primaryCategory || article.category || 'IndiaNews').replace(/[^A-Za-z0-9\\u0900-\\u097F_]+/g, '') || 'IndiaNews';
    const overlay = Buffer.from(`<svg width="1080" height="1350" xmlns="http://www.w3.org/2000/svg">
      <defs><linearGradient id="panel" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#111827" stop-opacity=".74"/><stop offset="1" stop-color="#070b14"/></linearGradient></defs>
      <rect x="0" y="645" width="1080" height="705" fill="url(#panel)"/>
      <rect x="52" y="52" width="270" height="62" rx="14" fill="#be123c"/>
      <text x="187" y="93" text-anchor="middle" font-family="Arial" font-size="27" font-weight="900" fill="#fff">NEWS YATRA</text>
      <text x="58" y="725" font-family="Noto Sans Devanagari, sans-serif" font-size="27" font-weight="800" fill="#fda4af">${category}</text>
      ${headlineSvg}${bulletSvg}
      <text x="58" y="1262" font-family="Arial" font-size="24" font-weight="800" fill="#fda4af">#NewsYatra #${clean(categoryTag)} #HindiNews</text>
      <text x="58" y="1310" font-family="Arial" font-size="21" font-weight="700" fill="#cbd5e1">newsyatraofficial.blogspot.com</text>
    </svg>`);
    await sharp(cleanedImageBuffer, { failOn: 'none' })
      .rotate().resize(1080, 1350, { fit: 'cover', position: 'attention' })
      .composite([{ input: overlay }]).jpeg({ quality: 90, mozjpeg: true }).toFile(bannerPath);
    console.log(`[Facebook Feed] Banner generated: 1080x1350, ${bannerPath}`);
    const bannerBuffer = await readFile(bannerPath);
    const caption = [
      article.headline,
      article.lead ? String(article.lead).split(/\s+/).slice(0, 35).join(' ') : '',
      `#NewsYatra #${categoryTag} #HindiNews`,
      bloggerUrl ? `पूरी खबर पढ़ें: ${bloggerUrl}` : ''
    ].filter(Boolean).join('\n\n');
    const form = new FormData();
    form.append('source', new Blob([bannerBuffer], { type: 'image/jpeg' }), 'post-banner.jpg');
    form.append('caption', caption);
    form.append('access_token', accessToken);
    const postResponse = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/${pageId}/photos`, { method: 'POST', body: form });
    const result = await readApiJson(postResponse, 'feed banner publish', accessToken);
    if (!result.id && !result.post_id) throw new Error('[Facebook Feed] Banner upload returned no post ID.');
    return { type: 'feed-post', id: result.post_id || result.id };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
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

  let video;
  try {
    video = await createReelVideo(cleanedImageBuffer, article.headline);
  } catch (error) {
    console.warn(`[Facebook Reel] Video generation failed; using photo fallback. Reason: ${error.message}`);
    return publishPhotoFallback(pageId, accessToken, cleanedImageBuffer, caption);
  }

  try {
    return await publishReel(pageId, accessToken, video.videoPath, article, caption);
  } finally {
    await rm(video.directory, { recursive: true, force: true });
  }
}
