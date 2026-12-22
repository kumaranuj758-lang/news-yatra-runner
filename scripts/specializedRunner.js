import fs from 'node:fs';
import Parser from 'rss-parser';
import sharp from 'sharp';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import os from 'node:os';
import path from 'node:path';
import {promises as fsp} from 'node:fs';
const execFileAsync=promisify(execFile);
import {CONFIG} from '../config.js';
import {getBloggerClient,publishToBlogger} from '../bloggerPublisher.js';
import {prepareFacebookFeedBanner,publishToFacebookFeed,cleanupPreparedFacebookFeedBanner} from '../facebookPublisher.js';
import {generateAiImage} from './aiImageGenerator.js';
import {fetchGadgetImage} from './gadgetImageFetcher.js';
import {chooseKahani,kahaniMood,kahaniHindiTitle,kahaniHindiGenre,kahaniSetting} from './kahaniRunner.js';
const parser=new Parser(); const MAX_AGE_HOURS=48; const kind=process.env.NEWS_YATRA_KIND||'utility';
const definitions={
gaming:{label:'Gaming',badge:'गेमिंग',feeds:['https://www.ign.com/rss/v2/articles/feed','https://www.pcgamer.com/feeds.xml','https://www.theverge.com/rss/games/index.xml'],terms:/gaming|game|bgmi|gta|minecraft|free fire|call of duty|गेम|गेमिंग|जीटीए/i},
kahani:{label:'Kahani',badge:'KAHANI',feeds:[],terms:null},
jobs:{label:'Jobs',badge:'नौकरी / नतीजे',feeds:['https://pib.gov.in/RssMain.aspx?lang=1&reg=3'],terms:/job|recruit|vacan|exam|result|admit|भर्ती|रिजल्ट|परीक्षा|नियुक्ति/i},
utility:{label:'Utility',badge:'काम की जानकारी',feeds:['https://feeds.bbci.co.uk/hindi/rss.xml','https://www.bbc.com/hindi/index.xml'],terms:/scheme|rule|license|insurance|tax|jharkhand|bihar|योजना|नियम|लाइसेंस|बीमा|झारखंड|बिहार/i},
gadgets:{label:'Gadgets',badge:'गैजेट्स / तकनीक',feeds:['https://www.gadgets360.com/rss/feeds','https://www.theverge.com/rss/index.xml','https://techcrunch.com/feed/','https://www.engadget.com/rss.xml'],terms:/phone|smartphone|mobile|laptop|gadget|फोन|स्मार्टफोन|मोबाइल/i},
auto:{label:'Auto',badge:'ऑटो / कारें',feeds:['https://www.autocarindia.com/rss/all','https://economictimes.indiatimes.com/auto-news/rssfeeds/64829342.cms','https://www.theverge.com/rss/cars/index.xml','https://www.carscoops.com/feed/'],terms:/car|suv|bike|scooter|electric|ev|कार|बाइक|स्कूटर|इलेक्ट्रिक/i}
};
const def=definitions[kind];if(!def)throw Error('Unsupported workflow kind');
function readJson(p,fallback){try{return JSON.parse(fs.readFileSync(p,'utf8'))}catch{return fallback}}
function clean(s=''){return String(s).replace(/<[^>]*>/g,' ').replace(/&nbsp;|&#160;/gi,' ').replace(/&amp;/gi,'&').replace(/\s+/g,' ').trim()}
function cleanTitle(value=''){return clean(value).replace(/(\p{L}[\p{L}\p{M}]*)(\s+\1)+/giu,'$1').replace(/\s+/g,' ').trim()}
function esc(s=''){return String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]))}
function age(item){const d=new Date(item.isoDate||item.pubDate||item.published||'');return Number.isFinite(d.getTime())?Math.floor((Date.now()-d.getTime())/60000):null}
async function parseFeed(url){const r=await fetch(url,{headers:{'User-Agent':'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 NewsYatra/1.0','Accept':'application/rss+xml, application/atom+xml, application/xml, text/xml, */*','Accept-Language':'hi-IN,hi;q=0.9,en-US;q=0.8'},signal:AbortSignal.timeout(18000)});if(!r.ok)throw new Error('HTTP '+r.status);return parser.parseString(await r.text())}
const evergreenTopics={gaming:['BGMI में शुरुआत करने वालों के लिए आसान कंट्रोल और टीम टिप्स','GTA 6 के लिए अब तक की पुष्टि वाली जानकारी और इंतजार की बातें','मोबाइल गेम खेलते समय फोन की बैटरी बचाने के आसान तरीके','ऑनलाइन गेम में सुरक्षित अकाउंट रखने के जरूरी उपाय'],gadgets:['₹10,000 के अंदर बेस्ट 5G स्मार्टफोन चुनने के आसान तरीके','नया फोन लेने से पहले बैटरी और अपडेट में क्या देखें','पुराने फोन को तेज रखने के रोजमर्रा के आसान उपाय','फोन की स्टोरेज खाली करने के सुरक्षित तरीके'],auto:['भारत में बेहतर माइलेज वाली कार चुनने से पहले ये बातें देखें','पहली कार खरीदने से पहले बजट और मेंटेनेंस कैसे जोड़ें','इलेक्ट्रिक स्कूटर लेने से पहले रेंज और चार्जिंग की जांच','कार के टायर और हवा की नियमित जांच क्यों जरूरी है']};
function evergreenCandidates(log){const queue=evergreenTopics[kind];if(!queue)return [];const count=log.filter(x=>x.rotationBucket===def.label&&String(x.link||'').startsWith('evergreen:'+kind+':')).length;const start=count%queue.length;const rotated=queue.map((title,i)=>({title,link:'evergreen:'+kind+':'+i,isoDate:new Date().toISOString(),ageMinutes:0,creator:'News Yatra Evergreen Editorial',contentSnippet:'रोजमर्रा के फैसलों के लिए आसान जानकारी। सटीक कीमत, फीचर, लॉन्च और उपलब्धता बदल सकती है; प्रकाशित करने से पहले संबंधित आधिकारिक स्रोत से पुष्टि करें.'}));return rotated.slice(start).concat(rotated.slice(0,start));}
const INDIA_RELEVANT=/(\bindia\b|\bindian\b|bharat|rupee|\brs\.?\s?\d|₹|maruti|suzuki|tata|mahindra|hyundai|kia|honda|hero|bajaj|tvs|royal enfield|ola|ather|realme|redmi|samsung|motorola|poco|vivo|iqoo|oneplus|oppo|भारत|भारतीय|रुपये|रु\.?)/i;
const US_ONLY=/(\bunited states\b|\bus-only\b|\bamerican\b|\bamerica\b|\bfcc\b|\busd\b|\bus\$|\bdollars?\b)/i;
function indiaScore(item){if(!['gadgets','auto'].includes(kind))return 0;const text=clean((item.title||'')+' '+(item.contentSnippet||item.content||''));const relevant=INDIA_RELEVANT.test(text);if(!relevant||US_ONLY.test(text)&&!relevant)return 0;let score=5;const source=String(item.feed||'');if(kind==='gadgets'&&source.includes('gadgets360.com'))score+=2;if(kind==='auto'&&(source.includes('autocarindia.com')||source.includes('economictimes.indiatimes.com/auto-news')))score+=2;return score}
async function candidates(){let out=[];for(const url of def.feeds){try{const f=await parseFeed(url);for(const item of f.items||[]){const mins=age(item);if(mins===null||mins<0||mins>MAX_AGE_HOURS*60)continue;if(def.terms&&!def.terms.test(item.title||''))continue;const candidate={...item,feed:url,ageMinutes:mins,indiaScore:indiaScore({...item,feed:url})};if(['gadgets','auto'].includes(kind)&&candidate.indiaScore<=0)continue;out.push(candidate);}}catch(e){console.warn('[RSS] unavailable:',url,e.message)}}return out.sort((a,b)=>(b.indiaScore||0)-(a.indiaScore||0)||a.ageMinutes-b.ageMinutes)}
function storyArticle(item,location,genre){const title=clean(item.title)||'आज की जरूरी जानकारी';return {headline:title.slice(0,140),lead:clean(item.contentSnippet||item.content||title).slice(0,700),shortSummary:clean(item.contentSnippet||title).slice(0,260),primaryCategory:def.label,categoryLabels:[def.label],source:item.creator||new URL(item.feed).hostname,sections:[{heading:'इस खबर की पूरी जानकारी',body:clean(item.content||item.contentSnippet||title)}],keyTakeaways:['मुख्य जानकारी को आधिकारिक स्रोत से जांचें।','तारीख और पात्रता की पुष्टि मूल नोटिस में करें।'],faqs:[{q:'अधिक जानकारी कहाँ मिलेगी?',a:'संबंधित आधिकारिक स्रोत पर नवीनतम विवरण देखें।'}],ending:'प्रकाशन से पहले आधिकारिक सूचना की पुष्टि करें।'};}
function internalLinks(rows){return rows.slice(-2).reverse().map(x=>x.url&&x.title?'<a href="'+esc(x.url)+'">'+esc(x.title)+'</a>':'').join('<br>')}
async function generateArticle(item, location, genre, title) {
 const prompt=kind==='kahani'
 ? 'Write an original fictional Hindi story in simple, natural everyday conversational Hindi (bolchal ki bhasha), 1500-2200 words. Use short realistic dialogues like ordinary people at home, in a market, or with friends. Avoid formal, textbook, or Sanskritized words. Setting: '+location.state+', '+location.city+', '+location.area+'. Local detail guidance: '+kahaniSetting(location)+'. Genre: '+genre+'. Keep every scene geographically plausible; do not add stereotypical landmarks or industries to residential areas. Use 4-5 short Hindi section headings, compact paragraphs, and a strong climax/twist. No real people or businesses accused of wrongdoing. Return JSON with headline, lead, sections array of heading/body, keyTakeaways array, faqs array of q/a, ending.'
 : 'Write the complete article in simple, natural Hindi using Devanagari script only. Grounding lock: Write STRICTLY using ONLY facts explicitly present in the provided source text. Do NOT invent or assume dates, deaths, songs, films, awards, prices, or biographical details not stated in the source. If a detail is missing from the source, omit it. Translate and rewrite the source headline and facts; never copy an English RSS headline. Do not use Latin/English words anywhere, including headings, model names or table cells; transliterate names into Devanagari. Keep the SEO headline concise and punchy in Hindi. Base every claim only on feed facts. Do not invent dates, fees, eligibility, prices, specs or claims. Where official details are absent explicitly say verify official source. '+(kind==='jobs'?'Include a compact table object with rows for post/exam name, important dates, fee, age, eligibility, official link; unknown facts say “आधिकारिक नोटिस देखें”. ':'')+(kind==='gadgets'?'Include a spec-comparison table object; unknown values say “आधिकारिक स्रोत से जांचें”. ':'')+(kind==='auto'?'Include a vehicle-comparison table object with price, engine/battery, mileage/range, features, pros/cons; unknown values say “आधिकारिक स्रोत से जांचें”. ':'')+(kind==='gaming'?'Include PC/mobile requirement or release-date table only when supported by source facts. ':'')+(kind==='utility'?'Use step-by-step numbered guidance and a short FAQ. ':'')+'Return JSON with headline, lead, shortSummary, sections array of heading/body (4 or more useful sections), optional table array of {heading,columns,rows}, keyTakeaways (3), faqs (3 q/a), ending. Topic: '+title+'; source facts: '+clean(item.content||item.contentSnippet||title).slice(0,6500);
 const keys=[...(process.env.GEMINI_API_KEYS||'').split(/[\s,;]+/),process.env.GEMINI_API_KEY||''].filter(Boolean);
 const models=[process.env.GEMINI_TEXT_MODEL,CONFIG.GEMINI_MODEL,...(CONFIG.GEMINI_FALLBACK_MODELS||[])].filter((x,i,a)=>x&&a.indexOf(x)===i);
 if(!keys.length)throw new Error('No Gemini text API key is configured');
 let lastError='all configured models unavailable';
 for(const model of models){for(const key of keys){for(let attempt=0;attempt<3;attempt++){try{
  const r=await fetch('https://generativelanguage.googleapis.com/v1beta/models/'+encodeURIComponent(model)+':generateContent?key='+encodeURIComponent(key),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({contents:[{parts:[{text:prompt}]}],generationConfig:{temperature:.55,maxOutputTokens:8192,responseMimeType:'application/json'}}),signal:AbortSignal.timeout(90000)});
  if(!r.ok){lastError='HTTP '+r.status+' from '+model;if([429,500,502,503,504].includes(r.status)&&attempt<2){await new Promise(resolve=>setTimeout(resolve,1500*(attempt+1)));continue;}break;}
  const j=await r.json();const raw=j.candidates?.[0]?.content?.parts?.map(x=>x.text||'').join('')||'';let a;
  try{a=JSON.parse(raw)}catch{lastError='invalid structured response from '+model;break;}
  const words=JSON.stringify(a).split(/\s+/).length;
  if(/[A-Za-z]/.test(JSON.stringify(a))){lastError='English/Latin text in generated Hindi response from '+model;if(attempt<2)continue;break;}
  if(kind!=='kahani'||words>=1100||attempt===2)return a;
  lastError='short Kahani response from '+model;
 }catch(e){lastError=e.name==='TimeoutError'?'request timed out for '+model:e.message;if(attempt<2)await new Promise(resolve=>setTimeout(resolve,1500*(attempt+1)));}}}}
 throw new Error('Gemini text generation exhausted retries and model fallbacks: '+lastError);
}
async function cleanAndHost(buffer,title){
 const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'ny-editorial-'));const input=path.join(dir,'source.jpg'),out=path.join(dir,'source-clean.jpg');
 try{
  await sharp(buffer).rotate().jpeg({quality:94}).toFile(input);
  const {stdout}=await execFileAsync('python3',['scripts/blur_overlays.py','image','--input',input,'--output',out],{timeout:60000,maxBuffer:1024*1024});
  if(!stdout.includes('BLUR_APPLIED:'))throw new Error('cleaner did not confirm');
  console.log(stdout.trim());buffer=await fsp.readFile(out);
 }catch(e){console.warn('[Media cleaner] fallback cleaner unavailable:',e.message);}
 finally{await fsp.rm(dir,{recursive:true,force:true});}
 const token=process.env.GITHUB_TOKEN;if(!token)throw new Error('GITHUB_TOKEN unavailable for image hosting');
 const digest=Buffer.from(title).toString('hex').slice(0,18)+'-'+Date.now();
 const p='generated-assets/'+kind+'-'+digest+'.jpg';
 const response=await fetch('https://api.github.com/repos/kumaranuj758-lang/news-yatra-runner/contents/'+p,{method:'PUT',headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','Content-Type':'application/json','X-GitHub-Api-Version':'2022-11-28'},body:JSON.stringify({message:'Add News Yatra editorial image [skip ci]',content:buffer.toString('base64'),branch:'main'})});
 if(!response.ok)throw new Error('GitHub image hosting HTTP '+response.status);
 const data=await response.json();return 'https://raw.githubusercontent.com/kumaranuj758-lang/news-yatra-runner/main/'+p+'?v='+data.content.sha;
}
async function enhanceBanner(rendered,label){const svg=Buffer.from('<svg width="420" height="72" xmlns="http://www.w3.org/2000/svg"><rect x="4" y="4" width="412" height="64" rx="12" fill="#e11d2e"/><text x="210" y="49" text-anchor="middle" font-family="sans-serif" font-weight="800" font-size="30" fill="#fff">'+esc(label)+'</text></svg>');const banner=await fsp.readFile(rendered.bannerPath);const output=await sharp(banner).composite([{input:svg,left:52,top:48}]).jpeg({quality:92}).toBuffer();await fsp.writeFile(rendered.bannerPath,output);return rendered}
function generationFailureReason(error){const status=String(error?.message||'').match(/HTTP\\s*\\d{3}/i);return status?status[0].toUpperCase().replace(/\\s+/g,' '):'request failed';}
function fallbackKahani(location,genre,title){
 const place=title.split(' की ')[0];
 const lead='यह काल्पनिक कहानी '+place+' के रोजमर्रा के माहौल से प्रेरित है। एक छोटी गलतफहमी ने दो दोस्तों को अपने रिश्ते और भरोसे पर फिर से सोचने पर मजबूर किया।';
 return {lead,shortSummary:lead,sections:[
  {heading:'एक साधारण शाम',body:'शाम को बाजार से लौटते वक्त नीलम ने देखा कि उसके दोस्त अमन का संदेश अब तक नहीं आया। उसने फोन मिलाया, मगर जवाब नहीं मिला। पास की चाय की दुकान पर बैठकर उसने कहा, “आज कुछ ठीक नहीं लग रहा।” उसकी सहेली बोली, “पहले आराम से बात कर, हो सकता है कोई जरूरी काम आ गया हो।”'},
  {heading:'बातों के बीच की दूरी',body:'अगली सुबह दोनों की मुलाकात रोज वाली गली में हुई। अमन ने नजरें चुराईं तो नीलम ने सीधे पूछा, “तुम मुझसे बात क्यों टाल रहे हो?” अमन कुछ पल चुप रहा। फिर बोला, “मैं नाराज नहीं था, बस तुम्हारी बात का गलत मतलब निकाल बैठा।” दोनों ने बिना ऊंची आवाज किए अपनी-अपनी बात रखी।'},
  {heading:'छोटा सा सुराग',body:'बातचीत के दौरान उन्हें पता चला कि एक अधूरा संदेश ही गलतफहमी की वजह बना था। नीलम हंसकर बोली, “एक बार पूछ लेते तो इतने दिन खराब नहीं होते।” अमन ने कहा, “अगली बार अंदाजा लगाने से पहले पूछूंगा।” आसपास की रोज की हलचल के बीच दोनों ने तय किया कि भरोसा बनाए रखने के लिए खुलकर बात करेंगे।'},
  {heading:'भरोसे का जवाब',body:'शाम तक मन की गांठ खुल चुकी थी। कोई बड़ा चमत्कार नहीं हुआ, बस दो लोगों ने ध्यान से एक-दूसरे को सुना। '+kahaniHindiGenre(genre)+' वाली यह काल्पनिक कहानी याद दिलाती है कि कई बार सबसे मुश्किल मोड़ का हल एक साफ बातचीत में मिल जाता है।'}
 ],keyTakeaways:['यह कहानी पूरी तरह काल्पनिक है।','गलतफहमी हो तो सीधे और शांति से बात करें।','रिश्तों में भरोसा रोज की छोटी बातों से बनता है।'],faqs:[{q:'क्या कहानी सच्ची घटना पर आधारित है?',a:'नहीं, यह पूरी तरह काल्पनिक है।'},{q:'कहानी की सीख क्या है?',a:'अनुमान लगाने के बजाय खुलकर बात करना।'}],ending:'कहानी के सभी पात्र और घटनाएं काल्पनिक हैं।'};
}
function fallbackEvergreen(item,title){
 const lead=clean(item.contentSnippet||'यह आसान जानकारी वाला संपादकीय लेख है। कीमत, फीचर, नियम और उपलब्धता समय के साथ बदल सकते हैं।');
 return {lead,shortSummary:lead,sections:[
  {heading:'पहले अपनी जरूरत समझें',body:'रोजमर्रा के इस्तेमाल, बजट और जरूरी सुविधाओं की सूची बनाएं। केवल विज्ञापन या एक फीचर देखकर फैसला न करें।'},
  {heading:'तुलना कैसे करें',body:'दो या तीन विकल्पों की कुल लागत, भरोसेमंद उपयोगकर्ता अनुभव, सेवा सुविधा और लंबे समय के खर्च को साथ रखकर देखें।'},
  {heading:'ताजा जानकारी की जांच',body:'कीमत, स्पेसिफिकेशन, माइलेज, रेंज, गेम अपडेट और उपलब्धता बदल सकती है। किसी भी खरीद या दावे से पहले कंपनी, निर्माता या आधिकारिक सूचना में मौजूदा विवरण जांचें।'},
  {heading:'आखिरी बात',body:'अपनी जरूरत के हिसाब से विकल्प चुनें और जल्दबाजी से बचें। यह लेख सामान्य मार्गदर्शन है; इसमें किसी खास मॉडल या फीचर का अपुष्ट दावा नहीं किया गया है।'}
 ],keyTakeaways:['अपनी जरूरत और कुल बजट पहले तय करें।','विकल्पों की जानकारी भरोसेमंद स्रोतों से मिलाएं।','ताजा कीमत और दावों की आधिकारिक पुष्टि करें।'],faqs:[{q:'क्या इसमें कीमत या फीचर की गारंटी है?',a:'नहीं, ताजा जानकारी आधिकारिक स्रोत से जांचें।'},{q:'कौन सा विकल्प बेहतर है?',a:'यह आपकी जरूरत, बजट और उपलब्धता पर निर्भर करता है।'}],ending:'फैसला करने से पहले मौजूदा आधिकारिक जानकारी जरूर देखें।'};
}
async function main(){
 const log=readJson('published_posts.json',[]); const used=new Set([...log,...readJson('published_reels.json',[]),...readJson('published_log.json',[])].map(x=>x.link).filter(Boolean));
 let location=null,genre=null,nextState=null,items=[];
 if(kind==='kahani'){const rows=readJson('data/kahaniLocations.json',[]);const selected=chooseKahani(rows,readJson('data/kahaniState.json',{usedIds:[]}));location=selected.location;genre=selected.genre;nextState=selected.nextState;items=[{title:'स्थानीय जीवन से प्रेरित नई कहानी',link:'kahani:'+location.id+':'+genre,isoDate:new Date().toISOString(),ageMinutes:0,contentSnippet:'स्थानीय परिवेश में जीवन, रिश्तों और उम्मीद की एक नई काल्पनिक कहानी।',creator:'News Yatra Editorial'}];}
 else {items=await candidates();if(!items.some(x=>!used.has(x.link))){const fallback=evergreenCandidates(log);if(fallback.length){console.log('EVERGREEN_FALLBACK='+kind+' | TOPIC='+fallback.find(x=>!used.has(x.link))?.title);items=fallback;}}}
 const item=items.find(x=>!used.has(x.link));
 if(!item){console.log('SKIPPED_STALE_FEED: no unseen RSS or evergreen item within 48 hours');return}
 if(kind!=='kahani'&&item.creator!=='News Yatra Evergreen Editorial'){const sourceText=clean(item.content||item.contentSnippet||item.description||'');if(sourceText.length<30||sourceText.toLowerCase()===clean(item.title).toLowerCase()){console.log('SKIPPED_NO_VERIFIED_SOURCE | category='+def.label+' | title='+clean(item.title));return;}}
 let title=clean(item.title);
 if(kind==='kahani') title=kahaniHindiTitle(location,genre);
 if(location)console.log('KAHANI_LOCATION='+location.state+' / '+location.city+' / '+location.area+' | GENRE='+genre);
 const article=storyArticle(item,location,genre);article.headline=title;article.primaryCategory=def.label;
 if(kind==='kahani'){article.lead='यह पूरी तरह काल्पनिक कहानी है, जो '+location.city+' के '+location.area+' जैसे परिवेश से प्रेरित है।';article.shortSummary=article.lead;article.sections=[{heading:'एक नई शुरुआत',body:article.lead},{heading:'रिश्तों की परीक्षा',body:'दिन बदलते गए और हर पात्र को एक कठिन फैसला लेना पड़ा। छोटे संवादों और रोजमर्रा की घटनाओं ने कहानी को आगे बढ़ाया।'},{heading:'रहस्य गहराया',body:'एक अनपेक्षित संकेत ने सबकी सोच बदल दी। परिवार ने धैर्य से सच्चाई समझने की कोशिश की।'},{heading:'आखिरी मोड़',body:'अंत में भरोसे और साहस ने मुश्किल का रास्ता खोला। कहानी के सभी पात्र काल्पनिक हैं।'}];}
let generated;if(item.creator==='News Yatra Evergreen Editorial'){generated=fallbackEvergreen(item,title);console.log('[Evergreen editorial] deterministic non-news guide; no unsupported product facts added.');}else{try{generated=await generateArticle(item,location,genre,title);}catch(e){if(kind!=='kahani')throw e;const reason=generationFailureReason(e);console.warn('[Text generation] deterministic editorial fallback reason='+reason+' | category='+def.label);generated=fallbackKahani(location,genre,title);}}
 title=cleanTitle(kind==='kahani'?title:(generated.headline||title));
 article.headline=title;article.lead=clean(generated.lead||article.lead);article.shortSummary=clean(generated.shortSummary||article.lead);
 console.log('SELECTED_CATEGORY='+def.label+' | SELECTED_AGE_MINUTES='+item.ageMinutes+' | SELECTED_TITLE='+title);
 article.sections=(generated.sections||article.sections).map(x=>({heading:clean(x.heading),body:clean(x.body)}));
 if(Array.isArray(generated.table)&&generated.table.length){for(const t of generated.table.slice(0,2)){const cols=(t.columns||[]).slice(0,6);const rows=(t.rows||[]).slice(0,10);const html='<table style="width:100%;border-collapse:collapse" border="1"><thead><tr>'+cols.map(x=>'<th>'+esc(clean(x))+'</th>').join('')+'</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.slice(0,cols.length).map(x=>'<td>'+esc(clean(x))+'</td>').join('')+'</tr>').join('')+'</tbody></table>';article.sections.push({heading:clean(t.heading||'जरूरी विवरण'),body:html});}}
 article.keyTakeaways=(generated.keyTakeaways||article.keyTakeaways).map(clean);article.faqs=generated.faqs||article.faqs;article.ending=clean(generated.ending||'');
 const linked=internalLinks(log);if(linked)article.sections.push({heading:'News Yatra पर यह भी पढ़ें',body:linked});
 const summary=clean(article.shortSummary||article.lead||title);
 let image;
 if(['gaming','gadgets','auto'].includes(kind)){try{image=await fetchGadgetImage({title,kind:kind[0].toUpperCase()+kind.slice(1),articleUrl:item.link,item,feeds:def.feeds});}catch(e){console.warn('[Editorial image] source lookup fallback reason='+generationFailureReason(e)+' | category='+def.label);const mood=kind==='gadgets'?'realistic Indian consumer technology product photography, no text':kind==='auto'?'realistic Indian automotive editorial photography, no text':'realistic Indian gaming setup editorial photography, no text';image=await generateAiImage({title,location:'India',mood});}}
 else {const mood=genre?kahaniMood(genre):'realistic editorial public-interest news';image=await generateAiImage({title,location:location?location.city+', '+location.area:'India',mood});console.log('IMAGE_SOURCE='+image.source+(image.url?' | IMAGE_URL='+image.url:'' )+' | IMAGE_DIMENSIONS=1280x720');}
 console.log('IMAGE_SOURCE='+image.source+(image.url?' | IMAGE_URL='+image.url:'' )+' | IMAGE_DIMENSIONS='+(image.width||1280)+'x'+(image.height||720));
 const cleanUrl=await cleanAndHost(image.buffer,title);
 const badgeLabel=kind==='kahani'?'कहानी · '+kahaniHindiGenre(genre):def.badge;
 const prepared=await prepareFacebookFeedBanner(article,cleanUrl,badgeLabel);
 try{
   prepared.rendered=await enhanceBanner(prepared.rendered,badgeLabel);
   const blogger=await getBloggerClient();
   const post=await publishToBlogger(blogger,article,cleanUrl);
   if(!post.url)throw new Error('Blogger response did not include a post URL');

   const fb=await publishToFacebookFeed(prepared,article,post.url);
   console.log('BLOGGER_URL='+post.url);
   console.log('FACEBOOK_PHOTO_POST_ID='+fb.id);
   const row={title,link:item.link,source:item.creator||new URL(item.feed||'https://newsyatraofficial.blogspot.com').hostname,rotationBucket:def.label,publishedAt:new Date().toISOString(),url:post.url,imageUrl:image.url||image.source,imageWidth:image.width||1280,imageHeight:image.height||720,facebookPostId:fb.id};
   log.push(row);fs.writeFileSync('published_posts.json',JSON.stringify(log.slice(-500),null,2));
   if(nextState)fs.writeFileSync('data/kahaniState.json',JSON.stringify(nextState,null,2));
 } finally {await cleanupPreparedFacebookFeedBanner(prepared);}
}
main().catch(e=>{console.error('[Specialized publisher] '+e.stack);process.exitCode=1});
