import sharp from 'sharp';
const UA='NewsYatra/1.0 (+https://newsyatraofficial.blogspot.com)';
const blocked=/shutterstock|istock|alamy|gettyimages|depositphotos|123rf|dreamstime/i;
export async function findWikimediaImage(query){
 const queries=[query,query.split(/\s+/).slice(-2).join(' ')+' India','India editorial news photography','Indian city street photography'];
 for(const term of queries){try{
  const u=new URL('https://commons.wikimedia.org/w/api.php');
  for(const [k,v] of Object.entries({action:'query',generator:'search',gsrnamespace:'6',gsrsearch:term,gsrlimit:'12',prop:'imageinfo',iiprop:'url|size',iiurlwidth:'1280',format:'json'}))u.searchParams.set(k,v);
  const r=await fetch(u,{headers:{'User-Agent':UA},signal:AbortSignal.timeout(18000)});
  if(!r.ok)continue;const j=await r.json();
  for(const p of Object.values(j.query?.pages||{})){const x=p.imageinfo?.[0],url=x?.thumburl||x?.url;if(url&&!blocked.test(url)&&(x.width||0)>=600&&(x.height||0)>=330&&x.width/x.height>=.4&&x.width/x.height<=2.6)return {url,width:x.width,height:x.height,source:'Wikimedia Commons'};}
 }catch{}}
 throw new Error('No suitable Wikimedia image found after broad fallback search');
}
export async function generateAiImage({title,location='',mood='editorial news'}){
 const key=process.env.GEMINI_IMAGE_API_KEY||process.env.GEMINI_API_KEY;
 if(key){try{
  const model=process.env.GEMINI_IMAGE_MODEL||'gemini-2.5-flash-image';
  const prompt='Create a photorealistic editorial news photograph for a Hindi news article. Topic: '+title+'. Location: '+location+'. Mood and lighting: '+mood+'. Landscape 16:9 documentary photography, natural detail. Absolutely no text, letters, logos, watermarks, captions, borders, collage, or illustration.';
  const r=await fetch('https://generativelanguage.googleapis.com/v1beta/models/'+encodeURIComponent(model)+':generateContent?key='+encodeURIComponent(key),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({contents:[{parts:[{text:prompt}]}],generationConfig:{responseModalities:['IMAGE'],imageConfig:{aspectRatio:'16:9'}}}),signal:AbortSignal.timeout(60000)});
  if(!r.ok)throw new Error('image API HTTP '+r.status);
  const j=await r.json();const p=j.candidates?.[0]?.content?.parts?.find(x=>x.inlineData?.data||x.inline_data?.data);const bytes=p?.inlineData?.data||p?.inline_data?.data;if(!bytes)throw new Error('image API returned no image bytes');
  return {buffer:await sharp(Buffer.from(bytes,'base64')).resize(1280,720,{fit:'cover'}).jpeg({quality:92}).toBuffer(),source:'Gemini image generation'};
 }catch(e){console.warn('[AI image] generation unavailable; using clean editorial fallback:',e.message);}}
 else console.warn('[AI image] GEMINI_IMAGE_API_KEY/GEMINI_API_KEY missing; using clean editorial fallback.');
 const hit=await findWikimediaImage(title+' '+location);
 const r=await fetch(hit.url,{headers:{'User-Agent':UA},signal:AbortSignal.timeout(25000)});
 if(!r.ok)throw new Error('Editorial fallback download HTTP '+r.status);
 return {buffer:await sharp(Buffer.from(await r.arrayBuffer())).resize(1280,720,{fit:'cover'}).jpeg({quality:92}).toBuffer(),source:hit.source,url:hit.url};
}
