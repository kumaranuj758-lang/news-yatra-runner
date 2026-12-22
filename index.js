import fs from 'fs';
import { CONFIG } from './config.js';
import { articleAgeMinutes, gatherFactsFromGoogleNews, fetchStoriesByRotationBucket, prioritizeNewsStories, ROTATION_BUCKETS, PREFERRED_MAX_AGE_HOURS, MAX_AGE_HOURS, fetchGoogleTrendsIndia } from './fetcher.js';
import { generateHindiArticle, enforceSingleCategory } from './geminiWriter.js';
import { getBloggerClient, publishToBlogger, buildArticleHtml } from './bloggerPublisher.js';
import { fetchRecentUsedImages, fetchFourTierImage, fetchEntityPhoto, generateSafeEditorialGraphic, uploadThumbnailToAssets } from './imageHandler.js';
import { runEditorialApprovalLoop } from './editorialGate.js';
import { inspectBeforePublish } from './qualityInspector.js';
import { verifyAndSelfHealLivePost } from './liveVerifier.js';
import { publishToFacebook, prepareFacebookFeedBanner, cleanupPreparedFacebookFeedBanner, publishToFacebookFeed } from './facebookPublisher.js';
import { updateMarketJson } from './marketUpdater.js';

function readLogFile(filePath) {
  if (!fs.existsSync(filePath)) return [];
  try {
    const value = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(value) ? value : [];
  } catch {
    console.warn(`[History] Could not read ${filePath}; treating it as empty.`);
    return [];
  }
}

function loadPublishedLog() {
  return [
    ...readLogFile(CONFIG.PUBLISHED_LOG_PATH),
    ...readLogFile('published_posts.json'),
    ...readLogFile('published_reels.json')
  ].sort((a, b) => Date.parse(a.publishedAt || 0) - Date.parse(b.publishedAt || 0));
}

function loadModeLog(mode) {
  return readLogFile(mode === 'post' ? 'published_posts.json' : 'published_reels.json');
}

function saveModeLog(mode, log) {
  const filePath = mode === 'post' ? 'published_posts.json' : 'published_reels.json';
  fs.writeFileSync(filePath, JSON.stringify(log.slice(-500), null, 2));
}

function belongsToPublishMode(link, mode) {
  let hash = 2166136261;
  for (const char of String(link || '')) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash % 2 === (mode === 'post' ? 0 : 1);
}

const SOURCE_TITLE_STOPWORDS = new Set([
  'और', 'या', 'का', 'की', 'के', 'में', 'से', 'पर', 'को', 'है', 'हैं', 'था', 'थी', 'थे',
  'यह', 'वह', 'इस', 'उस', 'अब', 'भी', 'तो', 'ने', 'एक', 'क्या', 'क्यों', 'कैसे', 'कब',
  'बड़ा', 'बड़ी', 'बड़े', 'जानें', 'जानिए', 'देखें', 'बारे', 'लिए', 'साथ', 'बाद', 'पहले',
  'ताज़ा', 'खबर', 'ख़बर', 'खबरें', 'ख़बरें', 'अपडेट'
]);

function sourceHeadlineCheck(sourceTitle, article) {
  const source = String(sourceTitle || '').normalize('NFKC').toLocaleLowerCase('hi-IN');
  // Cross-script transliteration is not reliably comparable; enforce anchors on Hindi source titles.
  if (!/[\u0900-\u097f]/u.test(source)) return { ok: true, shared: [] };
  const tokens = (value) => new Set(
    String(value || '').normalize('NFKC').toLocaleLowerCase('hi-IN')
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim().split(/\s+/u)
      .filter((word) => word.length >= 3 && !SOURCE_TITLE_STOPWORDS.has(word))
  );
  const sourceTokens = tokens(source);
  const articleTokens = tokens([article?.headline, article?.lead, article?.shortSummary].filter(Boolean).join(' '));
  const shared = [...sourceTokens].filter((word) => articleTokens.has(word));
  return { ok: sourceTokens.size < 2 || shared.length > 0, shared };
}

async function main() {
  const authOnly = process.argv.includes('--auth-only');
  console.log(`[${new Date().toLocaleString()}] Starting Hindi Viral News Portal...`);

  const blogger = await getBloggerClient();
  if (authOnly) {
    console.log('[Auth] Authentication complete. Exiting (--auth-only).');
    return;
  }

  await updateMarketJson();

  const publishMode = process.env.PUBLISH_MODE === 'post' ? 'post' : 'reel';
  console.log(`PUBLISH_MODE=${publishMode}`);
  const publishedLog = loadPublishedLog();
  const modeLog = loadModeLog(publishMode);
  const publishedLinks = new Set(publishedLog.map((x) => x.link));

  const lastRotationBucket = publishedLog[publishedLog.length - 1]?.rotationBucket;
  const lastBucketIndex = ROTATION_BUCKETS.indexOf(lastRotationBucket);
  const startBucketIndex = lastBucketIndex >= 0
    ? (lastBucketIndex + 1) % ROTATION_BUCKETS.length
    : publishedLog.length % ROTATION_BUCKETS.length;
  let selectedBucket = null;
  const freshCandidates = [];

  const trendsOnly = process.env.TREND_MODE === 'only';
  let trendFallbackUsed = trendsOnly;
  const normalizedTopic = (value = '') => String(value).toLocaleLowerCase('en-IN').normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '');
  const publishedTrendKeys = new Set(publishedLog.flatMap((row) => [row.trendTopicKey, normalizedTopic(row.title)]).filter(Boolean));

  if (!trendsOnly) {
    for (let offset = 0; offset < ROTATION_BUCKETS.length; offset += 1) {
      const bucket = ROTATION_BUCKETS[(startBucketIndex + offset) % ROTATION_BUCKETS.length];
      const bucketLinks = new Set();
      const bucketItems = await fetchStoriesByRotationBucket(bucket);
      const bucketFresh = bucketItems.filter((item) => {
        if (!item.link || publishedLinks.has(item.link) || bucketLinks.has(item.link)) return false;
        bucketLinks.add(item.link);
        const ageMinutes = articleAgeMinutes(item);
        return ageMinutes !== null && belongsToPublishMode(item.link, publishMode);
      }).map((item) => ({ ...item, ageMinutes: articleAgeMinutes(item) }));
      if (bucketFresh.length) {
        if (!selectedBucket) selectedBucket = bucket;
        const preferredFresh = bucketFresh.filter((item) => item.ageMinutes <= PREFERRED_MAX_AGE_HOURS * 60);
        const ranked = prioritizeNewsStories(preferredFresh.length ? preferredFresh : bucketFresh);
        freshCandidates.push(...ranked.map((item) => ({ ...item, rotationBucket: bucket })));
      } else {
        console.log(`[Rotation] No fresh unseen RSS articles within ${MAX_AGE_HOURS} hours for bucket: ${bucket}`);
      }
    }
  }

  if (trendsOnly || !freshCandidates.length) {
    const trendCandidates = (await fetchGoogleTrendsIndia(publishedTrendKeys))
      .filter((item) => item.link && !publishedLinks.has(item.link) && (trendsOnly || belongsToPublishMode(item.link, publishMode)));
    if (trendCandidates.length) {
      trendFallbackUsed = true;
      freshCandidates.push(...trendCandidates);
      selectedBucket = 'Viral & Trending India';
      console.log('[GOOGLE_TRENDS_SELECTED] source=Google Trends India | topic=' + trendCandidates[0].trendTopic);
    } else if (trendsOnly) {
      console.log('[GOOGLE_TRENDS_SKIPPED] no fresh unpublished India trend with a linked publisher report.');
    }
  }

  if (!freshCandidates.length) {
    console.log('SELECTED_CATEGORY=NONE | SELECTED_AGE_MINUTES=NONE | SELECTED_TITLE=NONE');
    console.log(`SKIPPED_STALE_FEED: no articles within ${MAX_AGE_HOURS} hours`);
    console.log('[Done] Run completed without publishing stale content.');
    return;
  }

  const selected = freshCandidates[0];
  console.log(`SELECTED_CATEGORY=${selected.rotationBucket} | SELECTED_AGE_MINUTES=${selected.ageMinutes} | SELECTED_TITLE=${String(selected.title || '').replace(/\s+/g, ' ').trim()}`);
  console.log(`[Fetch] Found ${freshCandidates.length} fresh trending stories in selected bucket (max age ${MAX_AGE_HOURS}h).`);
  console.log(`[Priority] #1 score=${selected.priorityScore} title="${selected.title}" category=${selected.category || 'general'}`);
  let publishedCount = 0;
  let facebookFailure = null;

  const candidateQueue = trendFallbackUsed ? freshCandidates.slice(0, 4) : freshCandidates;
  for (const item of candidateQueue) {
    if (publishedCount >= CONFIG.MAX_POSTS_PER_RUN) break;
    let preparedFeedBanner = null;
    const itemBucket = item.rotationBucket || selectedBucket;
    try {
      console.log(`SELECTED_CATEGORY=${itemBucket} | SELECTED_AGE_MINUTES=${item.ageMinutes} | SELECTED_TITLE=${String(item.title || '').replace(/\s+/g, ' ').trim()}`);
      console.log(`\n[Process] "${item.title}" (${item.source}, priority=${item.priorityScore}, velocity: ${Math.round(item.velocity)}/min)`);
      const facts = await gatherFactsFromGoogleNews(item.trendTopic || item.title);
      const rssSourceText = item.trendTopic ? '' : String(item.contentSnippet || item.content || item.description || item.snippet || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
      const verifiedFacts = facts.trim() || (rssSourceText.length >= 30 ? 'Verified publisher RSS source text:\n' + rssSourceText.slice(0, 5000) : '');
      if (!verifiedFacts) {
        console.log('SKIPPED_NO_VERIFIED_SOURCE | title=' + String(item.title || '').replace(/\s+/g, ' ').trim());
        continue;
      }
      const article = await generateHindiArticle(item, verifiedFacts);
      if (!article.skip) {
        const bindingCheck = sourceHeadlineCheck(item.title, article);
        if (!bindingCheck.ok) {
          console.warn(`[Skipped - Source/title mismatch] RSS title and generated article do not share a Hindi topic anchor; source=\"${String(item.title || '').replace(/\\s+/g, ' ').trim()}\" generated=\"${String(article.headline || '').replace(/\\s+/g, ' ').trim()}\".`);
          continue;
        }
      }
      if (article.skip) {
        console.log(`[Skipped - AdSense Policy] "${item.title}" (${article.reason})`);
        continue;
      }
      const verifiedCat = enforceSingleCategory(article.headline, article.lead, article.primaryCategory || item.category || 'देश');
      const imageSummary = [item.snippet, article.lead, ...(article.sections || []).map((section) => `${section.heading || ''} ${section.body || ''}`)]
        .filter(Boolean).join(' ').slice(0, 1800);
      const history = await fetchRecentUsedImages(blogger);
      let imgResult = await fetchFourTierImage({
        sourceUrl: item.link,
        sourceImageUrl: item.sourceImageUrl || item.thumbnail || '',
        sourceImageUrls: item.sourceImageUrls || [],
        requireArticleImage: publishMode === 'post',
        title: article.headline,
        summary: imageSummary,
        verifiedWikipediaEntity: article.verifiedWikipediaEntity,
        imageSearchQueries: article.imageSearchQueries,
        category: verifiedCat
      }, history, 'ny');
      let imageUrl = imgResult.url;
      const articleSourceImageUrl = imgResult.articleSourceUrls?.[0] || null;
      if (publishMode === 'post' && !articleSourceImageUrl) {
        console.warn(`[Skipped - No article image] No validated image for exact article; trying next fresh item: "${item.title}".`);
        continue;
      }
      if (articleSourceImageUrl) console.log(`[Feed image] Selected validated article-owned image: ${articleSourceImageUrl}`);

      const entityPhotos = [];
      for (const ent of article.entities || []) {
        const ep = await fetchEntityPhoto(ent, history);
        if (ep) entityPhotos.push(ep);
      }

      // Closed-Loop Auto-Correction & Gemini Approval Pipeline
      const gateResult = await runEditorialApprovalLoop({
        headline: article.headline,
        articleText: `${article.lead} ${(article.sections || []).map((s) => `${s.heading} ${s.body}`).join(' ')}`,
        category: verifiedCat,
        imageUrl,
        hasUsablePhoto: imgResult.tier !== 'Safe Editorial Graphic Fallback',
        fetchReplacementImage: async (feedbackHint, cat) => fetchFourTierImage({
          sourceUrl: item.link,
          sourceImageUrl: item.sourceImageUrl || item.thumbnail || '',
          title: article.headline,
          summary: imageSummary,
          verifiedWikipediaEntity: article.verifiedWikipediaEntity,
          imageSearchQueries: article.imageSearchQueries,
          category: cat,
          feedbackHint
        }, history),
        generateSafeGraphic: generateSafeEditorialGraphic
      });

      article.source = item.source || 'Google News';
      imageUrl = gateResult.imageUrl;
      article.primaryCategory = gateResult.category;
      article.regionLabel = gateResult.category;
      article.categoryLabels = [gateResult.category];

      const previewHtml = buildArticleHtml(article, imageUrl, entityPhotos);
      const check = await inspectBeforePublish({
        imageUrl,
        htmlContent: previewHtml,
        title: article.headline,
        labels: [gateResult.category]
      });
      if (!check.ok) {
        if (imgResult.tier === 'Safe Editorial Graphic Fallback' || gateResult.tier === 'Safe Editorial Graphic (Verified)') {
          console.warn(`[Inspector] Rejected (${check.reason}). No usable source photo existed; retaining the safe graphic fallback.`);
          imageUrl = await generateSafeEditorialGraphic({ title: article.headline, category: gateResult.category });
        } else {
          console.warn(`[Inspector] ${check.reason}; preserving the usable broadcast photo thumbnail.`);
        }
      }

      const assetUpload = await uploadThumbnailToAssets(imageUrl, article.headline);
      imageUrl = assetUpload.url;
      if (assetUpload.uploaded) console.log(`[Thumbnail] Uploaded 1280x720 JPEG (${assetUpload.size} bytes) to ${assetUpload.path}`);
      else console.warn(`[Thumbnail] Assets upload skipped: ${assetUpload.reason}`);

      const publishAgeMinutes = articleAgeMinutes(item);
      if (publishAgeMinutes === null) {
        console.warn(`[Skipped - Stale] Article exceeded ${MAX_AGE_HOURS} hours or has no valid publish timestamp: "${item.title}"`);
        continue;
      }
      if (publishMode === 'post') {
        preparedFeedBanner = await prepareFacebookFeedBanner(article, articleSourceImageUrl, itemBucket);
      }
      const post = await publishToBlogger(blogger, article, imageUrl, entityPhotos);
      console.log(`[Published] ${post.url} | Single Category: ${gateResult.category} | Gate: ${gateResult.tier} (${gateResult.attempts} attempts)`);
      await verifyAndSelfHealLivePost(blogger, post, imageUrl);

      try {
        const fbRes = publishMode === 'post'
          ? await publishToFacebookFeed(preparedFeedBanner, article, post.url)
          : await publishToFacebook(article, imageUrl, post.url);
        if (fbRes?.type === 'reel') {
          console.log(`[Facebook Reel] published: video_id=${fbRes.videoId} video_state=PUBLISHED success=true`);
        } else if (fbRes?.type === 'feed-post') {
          console.log(`[Facebook Feed] Banner published: post_id=${fbRes.id} image=1080x1350 post-banner.jpg`);
        } else if (fbRes?.type === 'photo') {
          console.warn(`[Facebook] Reel generation failed; published photo fallback post ID: ${fbRes.id}`);
        }
      } catch (fbErr) {
        console.error(`[Facebook] Publishing failed:`, fbErr.message);
        facebookFailure = fbErr;
      }
      modeLog.push({
        link: item.link,
        sourceUrl: item.link,
        sourceTitle: item.title || null,
        title: article.headline,
        verifiedImageUrl: articleSourceImageUrl,
        publishedImageUrl: imageUrl,
        trendTopicKey: item.trendTopicKey || null,
        rotationBucket: itemBucket,
        postUrl: post.url,
        publishMode,
        publishedAt: new Date().toISOString()
      });
      saveModeLog(publishMode, modeLog);
      publishedCount += 1;
    } catch (err) {
      console.error(`[Error] Failed processing "${item.title}":`, err.message);
    } finally {
      if (preparedFeedBanner) {
        try { await cleanupPreparedFacebookFeedBanner(preparedFeedBanner); }
        catch (cleanupError) { console.warn(`[Facebook Feed] Prepared banner cleanup failed: ${cleanupError.message}`); }
      }
    }
  }

  console.log('\n[Done] Run completed.');
  if (facebookFailure) {
    throw new Error(`Facebook publishing failed after Blogger publication: ${facebookFailure.message}`);
  }
}

main().catch((err) => {
  console.error('[Fatal]', err.message);
  process.exit(1);
});
