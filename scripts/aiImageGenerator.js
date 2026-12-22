import sharp from 'sharp';

const UA = 'NewsYatra/1.0 (+https://newsyatraofficial.blogspot.com)';
const blocked = /shutterstock|istock|alamy|gettyimages|depositphotos|123rf|dreamstime/i;

export async function findWikimediaImage(query) {
  const u = new URL('https://commons.wikimedia.org/w/api.php');
  for (const [k,v] of Object.entries({action:'query',generator:'search',gsrnamespace:'6',gsrsearch:query,gsrlimit:'8',prop:'imageinfo',iiprop:'url|size',iiurlwidth:'1280',format:'json'})) u.searchParams.set(k,v);
  const r = await fetch(u, {headers:{'User-Agent':UA},signal:AbortSignal.timeout(18000)});
  if (!r.ok) throw new Error('Wikimedia image search HTTP '+r.status);
  const j = await r.json();
  const pages = Object.values(j.query?.pages || {});
  for (const p of pages) { const x=p.imageinfo?.[0]; const url=x?.thumburl || x?.url; if(url&&!blocked.test(url)&&x.width>=600&&x.height>=330&&x.width/x.height>=.4&&x.width/x.height<=2.6) return {url,width:x.width,height:x.height,source:'Wikimedia Commons'}; }
  throw new Error('No suitable Wikimedia image found');
}

export async function generateAiImage({title,location='',mood='editorial news'}) {
  const key=process.env.GEMINI_IMAGE_API_KEY||process.env.GEMINI_API_KEY;
  if(key){
    try {
      const model=process.env.GEMINI_IMAGE_MODEL||'imagen-4.0-generate-001';
      const r=await fetch('https://generativelanguage.googleapis.com/v1beta/models/'+encodeURIComponent(model)+':predict?key='+encodeURIComponent(key),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({instances:[{prompt:'Create a photorealistic editorial news photograph for a Hindi news article. Topic: '+title+'. Location: '+location+'. Mood and lighting: '+mood+'. Landscape 16:9 composition, documentary realism, natural details. Absolutely no text, letters, logos, watermarks, captions, borders, collage, or illustration.'}],parameters:{sampleCount:1,aspectRatio:'16:9',personGeneration:'dont_allow'}}),signal:AbortSignal.timeout(60000)});
      if(!r.ok) throw new Error('image API HTTP '+r.status);
      const j=await r.json(); const b=j.predictions?.[0]?.bytesBase64Encoded; if(!b) throw new Error('image API returned no image bytes');
      return {buffer:await sharp(Buffer.from(b,'base64')).resize(1280,720,{fit:'cover'}).jpeg({quality:92}).toBuffer(),source:'Gemini Imagen'};
    } catch(e){console.warn('[AI image] generation unavailable; using clean editorial fallback:',e.message);}
  } else console.warn('[AI image] GEMINI_IMAGE_API_KEY/GEMINI_API_KEY missing; using clean editorial fallback.');
  const hit=await findWikimediaImage(title+' '+location);
  const r=await fetch(hit.url,{headers:{'User-Agent':UA},signal:AbortSignal.timeout(25000)});
  if(!r.ok) throw new Error('Editorial fallback download HTTP '+r.status);
  return {buffer:await sharp(Buffer.from(await r.arrayBuffer())).resize(1280,720,{fit:'cover'}).jpeg({quality:92}).toBuffer(),source:hit.source,url:hit.url};
}
