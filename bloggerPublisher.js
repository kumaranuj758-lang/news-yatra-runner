import fs from 'fs';
import http from 'http';
import { exec } from 'child_process';
import { google } from 'googleapis';
import { CONFIG } from './config.js';

const SCOPES = ['https://www.googleapis.com/auth/blogger'];

/**
 * Authenticate with Google OAuth2 using credentials.json and save token.json
 */
export async function getBloggerClient() {
  if (process.env.BLOGGER_CLIENT_ID && process.env.BLOGGER_CLIENT_SECRET && process.env.BLOGGER_REFRESH_TOKEN) {
    const oAuth2Client = new google.auth.OAuth2(
      process.env.BLOGGER_CLIENT_ID,
      process.env.BLOGGER_CLIENT_SECRET,
      'http://localhost:3456/oauth2callback'
    );
    oAuth2Client.setCredentials({ refresh_token: process.env.BLOGGER_REFRESH_TOKEN });
    return google.blogger({ version: 'v3', auth: oAuth2Client });
  }

  if (!fs.existsSync(CONFIG.CREDENTIALS_PATH)) {
    throw new Error(
      `credentials.json not found at ${CONFIG.CREDENTIALS_PATH}. Please copy your credentials.json into this folder.`
    );
  }

  const credentials = JSON.parse(fs.readFileSync(CONFIG.CREDENTIALS_PATH, 'utf8'));
  const { client_secret, client_id, redirect_uris } = credentials.installed || credentials.web;
  const redirectUri = 'http://localhost:3456/oauth2callback';
  const oAuth2Client = new google.auth.OAuth2(client_id, client_secret, redirectUri);

  if (fs.existsSync(CONFIG.TOKEN_PATH)) {
    const token = JSON.parse(fs.readFileSync(CONFIG.TOKEN_PATH, 'utf8'));
    oAuth2Client.setCredentials(token);
    return google.blogger({ version: 'v3', auth: oAuth2Client });
  }

  // First-time browser authentication
  const authUrl = oAuth2Client.generateAuthUrl({
    access_type: 'offline',
    scope: SCOPES,
    prompt: 'consent'
  });

  console.log('\n[Auth] Opening browser for Google Blogger login...');
  console.log('[Auth] If browser does not open, visit:\n', authUrl, '\n');
  exec(`start "" "${authUrl}"`);

  const code = await new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      if (req.url?.startsWith('/oauth2callback')) {
        const urlObj = new URL(req.url, 'http://localhost:3456');
        const authCode = urlObj.searchParams.get('code');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<h2>Google Blogger Authentication Successful!</h2><p>You can close this tab now.</p>');
        server.close();
        if (authCode) resolve(authCode);
        else reject(new Error('No auth code received'));
      }
    });
    server.listen(3456);
  });

  const { tokens } = await oAuth2Client.getToken(code);
  oAuth2Client.setCredentials(tokens);
  fs.writeFileSync(CONFIG.TOKEN_PATH, JSON.stringify(tokens, null, 2));
  console.log('[Auth] token.json saved successfully!');

  return google.blogger({ version: 'v3', auth: oAuth2Client });
}

function getAdSenseBlock() {
  return `
<div class="adsense-slot" style="margin: 20px 0; text-align: center;">
  <ins class="adsbygoogle"
       style="display:block"
       data-ad-client="${CONFIG.ADSENSE_CLIENT}"
       data-ad-slot="${CONFIG.ADSENSE_SLOT}"
       data-ad-format="auto"
       data-full-width-responsive="true"></ins>
  <script>(adsbygoogle = window.adsbygoogle || []).push({});</script>
</div>`;
}

/**
 * Build full HTML article with featured image, Key Takeaways box, subheadings, and AdSense slots
 */
export function buildArticleHtml(article, imageUrl, entityPhotos = []) {
  const bannerHtml = `
<div class="separator" style="clear: both; text-align: center; margin-bottom: 18px;"><a href="${imageUrl}" imageanchor="1"><img border="0" src="${imageUrl}" alt="${article.headline}" loading="lazy" style="max-width:100%; height:auto; border-radius:8px;" /></a></div>`;

  const bodyParts = [];

  if (article.lead) {
    bodyParts.push(`<p style="font-size: 18px; line-height: 1.8; color: #111827; font-weight: 500; margin-bottom: 18px;">${article.lead}</p>`);
  }

  if (article.keyTakeaways?.length) {
    const bullets = article.keyTakeaways.map((t) => `<li style="margin-bottom: 6px;">${t}</li>`).join('');
    bodyParts.push(`
<div style="background: #fef2f2; border-left: 4px solid #b91c1c; padding: 14px 18px; margin: 18px 0; border-radius: 6px;">
  <strong style="color: #991b1b; font-size: 16px; display: block; margin-bottom: 8px;">खास बातें (Key Takeaways):</strong>
  <ul style="margin: 0; padding-left: 20px; color: #1f2937; font-size: 16px; line-height: 1.7;">${bullets}</ul>
</div>`);
  }

  article.sections.forEach((sec, idx) => {
    bodyParts.push(`<h2 style="font-size: 21px; color: #b91c1c; margin: 22px 0 10px 0; font-weight: 700;">${sec.heading}</h2>`);
    bodyParts.push(`<p style="font-size: 17px; line-height: 1.85; color: #1f2937; margin-bottom: 16px;">${sec.body}</p>`);
    if (entityPhotos[idx]) {
      const ep = entityPhotos[idx];
      bodyParts.push(`<figure style="margin:18px 0;text-align:center;"><img src="${ep.url}" alt="${ep.name}" loading="lazy" style="max-width:100%;height:auto;border-radius:8px;"/></figure>`);
    }
    if ((idx + 1) % 2 === 0 && idx < article.sections.length - 1) {
      bodyParts.push(getAdSenseBlock());
    }
  });

  if (article.faqs?.length) {
    const faqHtml = article.faqs.map((f) => `<div style="margin-bottom:12px;"><strong style="color:#111827;">प्र. ${f.q}</strong><p style="margin:4px 0 0 0;color:#374151;font-size:16px;">उ. ${f.a}</p></div>`).join('');
    bodyParts.push(`<div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:16px;margin:22px 0;"><h3 style="color:#b91c1c;margin:0 0 12px 0;font-size:19px;">अक्सर पूछे जाने वाले सवाल (FAQs)</h3>${faqHtml}</div>`);
  }

  if (article.ending) {
    bodyParts.push(`<p style="font-size: 17px; line-height: 1.85; color: #1f2937; margin-top: 18px; font-weight: 500;">${article.ending}</p>`);
  }

  const srcText = article.source ? `<strong>स्रोत (Source):</strong> ${article.source} &amp; News Yatra Research Desk` : '<strong>स्रोत:</strong> News Yatra Editorial Desk';
  bodyParts.push(`<div style="background:#f1f5f9;border:1px solid #cbd5e1;border-radius:8px;padding:12px 14px;margin:18px 0;font-size:13px;color:#334155;">${srcText} • <a href="mailto:kumaranuj758@gmail.com?subject=${encodeURIComponent('Correction Request: ' + (article.headline || ''))}" style="color:#b91c1c;font-weight:700;text-decoration:underline;">🚩 इस खबर में त्रुटि बताएं (Report Error)</a></div>`);

  const shortText = (article.shortSummary || article.lead || '').trim();
  const shortHtml = shortText
    ? `<div class="ny-short-news-content" style="display:none;"><p style="font-size:18px;line-height:1.8;font-weight:500;">${shortText}</p></div>`
    : '';
  const longHtml = `<div class="ny-long-news-content">\n${bodyParts.join('\n')}\n</div>`;

  const cleanShort = (shortHtml || '').replace(/<img[^>]*>/gi, '');
  const cleanLong = (longHtml || '').replace(/<img[^>]*>/gi, '');
  const html = `${bannerHtml}\\n${cleanShort}\\n${cleanLong}`.replace(/<img[^>]+src=[\"'](?:null|undefined|)[\"'][^>]*>/gi, '');
  const heroCount = (html.match(/<img\\b/gi) || []).length;
  if (heroCount !== 1) throw new Error(`Blogger HTML must contain exactly one hero image; found ${heroCount}.`);
  return html;
}

/**
 * Publish post to Google Blogger
 */
export async function publishToBlogger(blogger, article, imageUrl, entityPhotos = []) {
  const htmlContent = buildArticleHtml(article, imageUrl, entityPhotos);
  // Strict single-category lock: only 1 canonical primary category label per post
  const primaryLabel = article.primaryCategory || article.categoryLabels?.[0] || 'देश';
  const labels = [primaryLabel];

  const res = await blogger.posts.insert({
    blogId: CONFIG.BLOG_ID,
    requestBody: {
      title: article.headline,
      content: htmlContent,
      labels
    }
  });

  return res.data;
}
