import sharp from 'sharp';
const UA='NewsYatra/1.0 (+https://newsyatraofficial.blogspot.com)';
const blocked=/shutterstock|istock|alamy|gettyimages|depositphotos|123rf|dreamstime/i;
const rejectEditorial=/newspaper|cutting|paper|document|scan|page|book|plaque|pdf|archive|poster|flyer|text|signboard|map/i;
function safeReason(error){const message=String(error?.message||'');const status=message.match(/HTTP\\s*\\d{3}/i);if(status)return status[0].toUpperCase().replace(/\\s+/g,' ');if(/timeout|timed out|abort/i.test(message))return 'request timeout';return 'request failed';}
function imageDescription(page,info){const fields=info?.extmetadata||{};return [page?.title,info?.url,info?.thumburl,...Object.values(fields).map(v=>typeof v==='string'?v:v?.value||'')].filter(Boolean).join(' ').replace(/<[^>]*>/g,' ');}
export async function findWikimediaImage(query){
 const queries=[query,'Indian couple candid lifestyle photography','foggy Indian street editorial photography','Indian family everyday life photography','Indian student working candid photography'];
 let reason='no safe image matched the story';
 for(const term of queries){try{
  const u=new URL('https://commons.wikimedia.org/w/api.php');
  for(const [k,v] of Object.entries({action:'query',generator:'search',gsrnamespace:'6',gsrsearch:term,gsrlimit:'20',prop:'imageinfo',iiprop:'url|size|extmetadata',iiurlwidth:'1280',format:'json'}))u.searchParams.set(k,v);
  const r=await fetch(u,{headers:{'User-Agent':UA},signal:AbortSignal.timeout(18000)});
  if(!r.ok){reason='HTTP '+r.status;continue;}const j=await r.json();
  for(const page of Object.values(j.query?.pages||{})){
   const info=page.imageinfo?.[0],url=info?.thumburl||info?.url;
   const metadata=imageDescription(page,info);
   const mediaType=String(info?.mime||'').toLowerCase();
   const candidateText=[metadata,info?.url,info?.thumburl].filter(Boolean).join(' ').toLowerCase();
   const cleanUrl=String(info?.url||'').split(/[?#]/,1)[0].toLowerCase();
   if(mediaType.includes('pdf')||['.pdf','.djvu','.ps'].some(ext=>cleanUrl.endsWith(ext)))continue;
   if(!url||blocked.test(url)||rejectEditorial.test(candidateText))continue;
   if((info.width||0)<600||(info.height||0)<330||info.width/info.height<.4||info.width/info.height>2.6)continue;
   return {url,width:info.width,height:info.height,source:'Wikimedia Commons',description:metadata.slice(0,240)};
  }
 }catch(e){reason=safeReason(e);}}
 throw new Error('No safe Wikimedia image: '+reason);
}
export async function generateAiImage({title,location='',mood='editorial news'}){
 let fallbackReason='AI image unavailable';
 const key=process.env.GEMINI_IMAGE_API_KEY||process.env.GEMINI_API_KEY;
 if(key){try{
  const model=process.env.GEMINI_IMAGE_MODEL||'gemini-2.5-flash-image';
  const prompt='Create a photorealistic editorial photograph that directly illustrates this Hindi story. Story: '+title+'. Location: '+location+'. Subject and scene: '+mood+' Authentic Indian people and setting, candid everyday moment, landscape 16:9 documentary photography, natural detail. Absolutely no text, letters, logos, watermarks, captions, borders, posters, paperwork, newspaper, collage, or illustration.';
  const r=await fetch('https://generativelanguage.googleapis.com/v1beta/models/'+encodeURIComponent(model)+':generateContent?key='+encodeURIComponent(key),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({contents:[{parts:[{text:prompt}]}],generationConfig:{responseModalities:['IMAGE'],imageConfig:{aspectRatio:'16:9'}}}),signal:AbortSignal.timeout(60000)});
  if(!r.ok)throw new Error('HTTP '+r.status);
  const j=await r.json();const part=j.candidates?.[0]?.content?.parts?.find(x=>x.inlineData?.data||x.inline_data?.data);const bytes=part?.inlineData?.data||part?.inline_data?.data;if(!bytes)throw new Error('image bytes missing');
  return {buffer:await sharp(Buffer.from(bytes,'base64')).resize(1280,720,{fit:'cover'}).jpeg({quality:92}).toBuffer(),source:'Gemini image generation',width:1280,height:720};
 }catch(e){fallbackReason=safeReason(e);console.warn('[AI image] generation fallback reason='+fallbackReason);}}
 else {fallbackReason='image credential not configured';console.warn('[AI image] generation fallback reason='+fallbackReason);}
 let hit;try{hit=await findWikimediaImage(title+' '+location+' '+mood);}catch(e){fallbackReason=safeReason(e);}
 if(hit){try{
  const response=await fetch(hit.url,{headers:{'User-Agent':UA,'Accept':'image/avif,image/webp,image/*'},signal:AbortSignal.timeout(25000)});
  if(!response.ok)throw new Error('HTTP '+response.status);
  const buffer=Buffer.from(await response.arrayBuffer());const meta=await sharp(buffer).metadata();
  if((meta.width||0)<600||(meta.height||0)<330)throw new Error('invalid image dimensions');
  console.log('FALLBACK_IMAGE_SOURCE=Wikimedia Commons | reason='+fallbackReason+' | subject-filter=passed');
  return {buffer:await sharp(buffer).resize(1280,720,{fit:'cover'}).jpeg({quality:92}).toBuffer(),source:'Wikimedia Commons',url:hit.url,width:meta.width,height:meta.height,description:hit.description};
 }catch(e){fallbackReason=safeReason(e);}}
 const text=(title+' '+mood).toLowerCase();
 const id=/emotional|family|परिवार|माँ|मां|पिता|बेटी|बेटा|mother|father/.test(text)?'photo-1511895426328-dc8714191300':/love|romantic|प्रेम|रिश्त/.test(text)?'photo-1522673607200-164d1b6ce486':/horror|misty|shadow|रहस्य|डरावनी/.test(text)?'photo-1509248961158-e54f6934749c':/suspense|mystery|rain-wet|सस्पेंस|रहस्य/.test(text)?'photo-1519608487953-e999c86e7455':/inspirational|student|work|प्रेरणा/.test(text)?'photo-1454165804606-c3d57bc86b40':/phone|mobile|gadget/.test(text)?'photo-1511707171634-5f897ff02aa9':/car|auto|vehicle|गाड़ी/.test(text)?'photo-1492144534655-ae79c964c9d7':'photo-1519608487953-e999c86e7455';
 const url='https://images.unsplash.com/'+id+'?auto=format&fit=crop&w=1280&h=720&q=88';
 const response=await fetch(url,{headers:{'User-Agent':UA,'Accept':'image/avif,image/webp,image/*'},signal:AbortSignal.timeout(25000)});
 if(!response.ok)throw new Error('Editorial stock fallback HTTP '+response.status);
 const buffer=Buffer.from(await response.arrayBuffer());const meta=await sharp(buffer).metadata();
 if((meta.width||0)<600||(meta.height||0)<330)throw new Error('Editorial fallback image dimensions invalid');
 console.log('FALLBACK_IMAGE_SOURCE=Unsplash editorial stock | reason='+fallbackReason+' | subject-filter=curated-photo');
 return {buffer:await sharp(buffer).resize(1280,720,{fit:'cover'}).jpeg({quality:92}).toBuffer(),source:'Unsplash editorial stock',url:response.url,width:meta.width,height:meta.height};
}
