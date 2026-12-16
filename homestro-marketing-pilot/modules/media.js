import {assertOpenAiHealth,recordOpenAiFailure} from './openai-health.js';
import {storyAss} from './video-story.js';
import {mkdir,mkdtemp,readFile,writeFile,rename,rm,stat,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawn} from 'node:child_process';
import {hash,fail,log,codeOf} from './core.js';

export function extractMedia(nodes=[]) {
  const videos=nodes.filter(n=>n.mediaContentType==='VIDEO' && n.status==='READY')
    .flatMap(n=>[n.originalSource,...(n.sources||[])].filter(Boolean))
    .filter(s=>s.mimeType==='video/mp4' || String(s.format).toLowerCase()==='mp4')
    .sort((a,b)=>(b.width||0)*(b.height||0)-(a.width||0)*(a.height||0));
  const images=[...new Set(nodes.filter(n=>n.mediaContentType==='IMAGE' && n.status==='READY').map(n=>n.image?.url).filter(Boolean))];
  return {videoURL:videos[0]?.url||null,images};
}
export const carouselAssetKey=image=>hash({image,imageRendererVersion:3});
export function shopifyJpegUrl(raw) {
  const u=new URL(raw);
  if(u.hostname!=='cdn.shopify.com'&&!(u.hostname==='homestro.de'&&u.pathname.startsWith('/cdn/shop/')))return raw;
  u.searchParams.set('format','jpg');u.searchParams.set('width','1080');
  return u.href;
}
// Prefer product photographs with little embedded copy. OCR is a local heuristic,
// not a language translation or a guarantee that a picture has no text.
export function selectPhotos(photos,limit=4) {
  const mediaPath=raw=>{try{return new URL(raw).pathname;}catch{return String(raw||'').split(/[?#]/)[0];}};
  const supplierComparison=p=>{
    let name=mediaPath(p?.url).split('/').pop()||'';
    try{name=decodeURIComponent(name);}catch{}
    return /srovn[-_]?\\d*/i.test(name);
  };
  const englishPromo=p=>/\\b(?:boxed|finger\\s+toothbrush|toothbrush|before|after|before\\s+and\\s+after|gently\\s+scrub|learning\\s+machine|buy\\s+now|free\\s+shipping|best\\s+seller|limited\\s+offer|sale|off\\s+today|portable|waterproof|adjustable|wireless|easy\\s+to\\s+use)\\b/i.test(String(p.text||''));
  const clean=photos.filter(p=>p?.url&&(p.words===null||p.words===undefined||p.words<=40)&&!supplierComparison(p)&&!englishPromo(p));
  const preferred=clean.filter(p=>p.words===null||p.words<=8);
  const byClarity=(a,b)=>(a.words??0)-(b.words??0);
  const ranked=preferred.length?preferred.sort(byClarity):[...clean].sort(byClarity);
  return [...new Map(ranked.map(p=>[mediaPath(p.url),p])).values()].slice(0,Math.min(4,limit)).map(p=>p.url);
}
function run(bin,args,timeout=120000,cwd) {
  return new Promise((resolve,reject)=>{
    const c=spawn(bin,args,{cwd,stdio:['ignore','pipe','pipe']});let out='',done=false;
    const timer=setTimeout(()=>{c.kill('SIGKILL');finish(new Error('MEDIA_TIMEOUT'));},timeout);
    function finish(e){if(done)return;done=true;clearTimeout(timer);e?reject(e):resolve(out);}
    c.stdout.on('data',b=>{out+=b;if(out.length>1000000)c.kill('SIGKILL');});
    c.stderr.on('data',()=>{}); // Never log ffmpeg input URLs.
    c.once('error',()=>finish(new Error('MEDIA_BINARY_MISSING')));
    c.once('close',code=>finish(code===0?null:new Error('MEDIA_ENCODING_FAILED')));
  });
}
export async function downloadMedia(url,path,allowedHosts,fetchImpl=fetch,maxBytes=150*1024*1024,{shopifyJpeg=false}={}) {
  let u;
  try {u=new URL(url);} catch {fail('INVALID_MEDIA_URL');}
  // Exact trusted CDN host allowlist, no redirects or arbitrary user origins (SSRF).
  if(u.protocol!=='https:' || u.username || u.password || u.port || !allowedHosts.includes(u.hostname)) fail('MEDIA_HOST_NOT_ALLOWED');
  const requestUrl=shopifyJpeg?shopifyJpegUrl(u.href):u.href;
  const requestOptions={headers:shopifyJpeg?{Accept:'image/jpeg'}:undefined,redirect:'error',signal:AbortSignal.timeout(60000)};
  let r=null;
  for(let attempt=0;attempt<(shopifyJpeg?3:1);attempt++){
    try{
      r=await fetchImpl(requestUrl,requestOptions);
      if(r.ok&&r.body)break;
      if(r.status<500&&r.status!==429)break;
      await r.body?.cancel().catch(()=>{});
    }catch(error){if(attempt>=(shopifyJpeg?2:0))throw error;}
    if(attempt<(shopifyJpeg?2:0))await new Promise(resolve=>setTimeout(resolve,250*(attempt+1)));
  }
  if(!r?.ok || !r.body) fail('MEDIA_DOWNLOAD_FAILED');
  if(shopifyJpeg&&(r.status!==200||String(r.headers.get('content-type')||'').split(';')[0].trim().toLowerCase()!=='image/jpeg'))fail('SHOPIFY_JPEG_HTTP_VERIFICATION_FAILED');
  if(Number(r.headers.get('content-length'))>maxBytes) fail('MEDIA_TOO_LARGE');
  const chunks=[];let size=0,signature=Buffer.alloc(0);
  for await(const raw of r.body){
    const chunk=Buffer.from(raw);size+=chunk.length;if(size>maxBytes){fail('MEDIA_TOO_LARGE');}
    if(shopifyJpeg&&signature.length<3)signature=Buffer.concat([signature,chunk.subarray(0,3-signature.length)]);
    chunks.push(chunk);
  }
  if(shopifyJpeg&&(signature.length<3||signature[0]!==0xff||signature[1]!==0xd8||signature[2]!==0xff))fail('SHOPIFY_JPEG_SIGNATURE_INVALID');
  await writeFile(path,Buffer.concat(chunks));
}
function plain(value,max=1800) {
  return String(value||'').replace(/<[^>]*>/g,' ').replace(/&nbsp;/gi,' ')
    .replace(/&amp;/gi,'&').replace(/\bklarna\b/gi,'').replace(/\s+/g,' ').trim().slice(0,max);
}
function safeScript(value) {
  const s=plain(value,360).replace(/[\r\n]+/g,' ').replace(/-->/g,'—').trim();
  const words=s.split(/\s+/).filter(Boolean);
  if(words.length<6 || words.length>28 || /was\s+macht\s+.{1,120}\s+im\s+alltag\s+leichter|gate\s*b14|\bklarna\b|du\s+suchst\s+eine\s+praktische\s+lösung\s+rund\s+um/i.test(s))fail('VIDEO_SCRIPT_INVALID');
  return s;
}
function productStory(product) {
  const c=product.localized||{}, title=plain(c.title||product.title||'',120), details=plain(c.description||'',700);
  const evidence=(title+' '+details+' '+plain(c.productType||product.productType||'',100)).toLowerCase();
  const seed=parseInt(hash(product.id||title).slice(0,8),16)||0;
  const cases=[
    {test:/satin.?haube|schlaf.?haube|duschhaube|bonnet/i, hooks:['Nächtliches Haar-Chaos bei langem Haar?','Bleibt langes Haar nachts oft hängen?','Suchst du nachts mehr Schutz fürs Haar?'], benefits:['Satinfutter für die Nachtroutine','Für langes Haar und zum Duschen']},
    {test:/kopfband für hunde|hund.*(beruhig|angst)|calming.*dog/i, hooks:['Bad, Reise oder Lärm – wird dein Hund unruhig?','Ist dein Hund bei Lärm schnell unruhig?','Ungewohnte Situationen stressen deinen Hund?'], benefits:['Wasserfestes Nylon laut Produktangabe','Für Alltag und Ausflüge mit Hund']},
    {test:/schlafmaske|sleep mask/i, hooks:['Stört Licht deine Ruhepause?','Du möchtest es beim Ausruhen dunkler?','Licht im Zimmer hält dich wach?'], benefits:['3D-Form und verstellbarer Sitz','Lichtblockierend laut Produkttitel']},
    {test:/kabel.*organizer|elektronik.?organizer|usb.*aufbewahrung/i, hooks:['Kabel und Ladegeräte lose in der Tasche?','Suchst du Ordnung für dein Zubehör?','Kleine Kabel – immer schwer zu finden?'], benefits:['Etui für Kabel und Ladezubehör','Kompakt für unterwegs']},
    {test:/erazer|übersetz(?:er|ungs)|sprachübersetz|dolmetsch|translation earbuds|translator earbuds/i, hooks:['Im Ausland sprachlos? Verständigung wird leichter.','Das passende Wort fehlt im Gespräch?','Reisen und Gespräche – fühlst du dich manchmal unsicher?'], benefits:['Übersetzer-Ohrhörer laut Produkttitel','Kabellose Ohrhörer für unterwegs']},
    {test:/küche|kueche|kochen|backen|schneid|küchen|kuechen/i, hooks:['Beim Kochen fehlt dir oft eine freie Hand?','Küchenarbeit – wo fehlt dir gerade ein Helfer?','Suchst du eine praktische Ergänzung für deine Küche?'], benefits:['Für die tägliche Arbeit in der Küche','Praktische Ergänzung für den Haushalt']},
    {test:/aufbewahr|organizer|ordnung|stauraum|tasche|rucksack|reise/i, hooks:['Kleine Dinge verschwinden ständig in deiner Tasche?','Unterwegs fehlt dir schnell die Ordnung?','Suchst du einen festen Platz für deine Alltagsdinge?'], benefits:['Für mehr Ordnung im Alltag','Praktisch für Zuhause oder unterwegs']},
    {test:/garten|pflanze|bewässer|terrasse/i, hooks:['Deine Pflanzen brauchen regelmäßig Aufmerksamkeit?','Gartenarbeit – welcher Handgriff kostet dich Zeit?','Suchst du praktische Unterstützung für draußen?'], benefits:['Für die tägliche Arbeit im Garten','Praktische Ergänzung für draußen']},
    {test:/fitness|massage|haltung|faszien|sport|yoga/i, hooks:['Nach langem Sitzen fehlt dir Bewegung?','Suchst du eine Ergänzung für dein Training?','Dein Alltag lässt wenig Zeit für Bewegung?'], benefits:['Für Bewegung im Alltag','Praktische Ergänzung für dein Training']},
    {test:/beauty|pflege|haare|haut|kosmetik|bürste|buerste/i, hooks:['Deine Pflegeroutine soll morgens einfacher starten?','Wenig Zeit für die tägliche Pflegeroutine?','Suchst du Ordnung für deine Pflegeprodukte?'], benefits:['Für die tägliche Pflegeroutine','Praktische Ergänzung für deine Pflege']},
    {test:/baby|kind|spielzeug|spiel/i, hooks:['Die Kleinen brauchen eine neue Beschäftigungsidee?','Suchst du etwas für gemeinsame Spielmomente?','Ein Regentag und die Kinder langweilen sich?'], benefits:['Für gemeinsame Spielmomente','Idee für die Beschäftigung zuhause']},
    {test:/licht|lampe|wohnen|möbel|moebel|deko|haushalt/i, hooks:['Ein kleiner Alltagsgriff kostet dich täglich Zeit?','Suchst du eine praktische Ergänzung für zuhause?','Mehr Ordnung zuhause – was fehlt dir gerade?'], benefits:['Praktische Ergänzung für den Alltag','Für den Einsatz zuhause']},    {test:/auto.?handyhalter|magsafe|lüftungs.?clip/i, hooks:['Das Navi rutscht während der Fahrt?','Wohin mit dem Smartphone im Auto?','Du willst dein Handy im Auto griffbereit?'], benefits:['Halterung für den Fahrzeugeinsatz','Für kompatible Smartphones']},
    {test:/handyhalter|smartphone.?ständer|telefonhalter|faltbar.*smartphone/i, hooks:['Willst du dein Handy beim Video stabil abstellen?','Du brauchst einen verstellbaren Platz fürs Handy?','Wohin mit dem Smartphone beim Kochen?'], benefits:['Faltbares Design laut Produkttitel','Verstellbarer Silikonhalter laut Produkttitel']},
    {test:/waschhandschuh|mikrofaser.*chenille/i, hooks:['Schonende Autopflege ist dir wichtig?','Staub und Schmutz am Auto?','Du möchtest dein Fahrzeug selbst reinigen?'], benefits:['Chenille-Mikrofaser laut Produkttitel','Doppelseitiger Waschhandschuh']},
    {test:/katzen.*spielzeug|katzenspiel|cat toy/i, hooks:['Deine Katze braucht Abwechslung?','Suchst du Beschäftigung für deine Katze?','Wenn die Katze spielen möchte – was dann?'], benefits:['Interaktives Spielzeug in Fischform','Mit Futterspender laut Produkttitel']},
    {test:/reisetasche|duffel|reise.*tasche/i, hooks:['Zu wenig Platz für den nächsten Ausflug?','Brauchst du eine Tasche für unterwegs?','Reisegepäck soll sich einfach verstauen lassen?'], benefits:['Faltbares Design laut Produkttitel','Für Reisen und Tagesausflüge']},
    {test:/nachtlicht|led.*licht|pilz/i, hooks:['Der Weg durchs Zimmer ist nachts dunkel?','Ein sanftes Licht fürs Schlafzimmer gesucht?','Möchtest du nachts schnell Licht im Raum?'], benefits:['LED-Nachtlicht mit Lichtsensor','Mehrfarbig laut Produkttitel']},
    {test:/seifenblasen.*(?:pistole|handgerät|gerät|maschine)|bubble.?gun/i, hooks:['Kleine Gäste suchen noch eine Spielidee?','Wenig Bewegung beim Kinderfest?','Du suchst draußen nach buntem Spielspaß?'], benefits:['10-Loch-Handgerät laut Produkttitel','Für Seifenblasenspaß beim Spielen']},
    {test:/zahn.?bürste|zahnpflege.*hund|fingerzahnbürste/i, hooks:['Die Zahnpflege beim Haustier ist schwierig?','Möchtest du die Zahnpflege vereinfachen?','Sanfte Zahnpflege für Hund und Katze?'], benefits:['Sanfte Zahnpflege für Hund & Katze','Flexible Silikon-Fingerzahnbürste']},
  ];
  const match=cases.find(row=>row.test.test(evidence));
  if(!match)fail('VIDEO_HOOK_UNGROUNDED');
  const benefits=(c.benefits||[]).map(x=>plain(x?.text||x,160)).filter(Boolean);
  const selectedBenefits=benefits.length>=2?benefits.slice(0,2):match.benefits;
  const hook=match.hooks[seed%match.hooks.length];
  const bounded=selectedBenefits.map(x=>x.length<=84?x:x.slice(0,81).replace(/\s+\S*$/,'')+'…');
  return {hook,benefits:bounded,script:safeScript([hook,...bounded].join(' '))};
}
function fallbackScript(product) { return productStory(product).script; }
function excludedProduct(product) {
  const id=String(product?.id||'').split('/').pop();
  const tags=new Set((product?.tags||[]).map(x=>String(x).trim().toLowerCase()));
  return id==='16104461336958'||String(product?.status||'ACTIVE').toUpperCase()==='DRAFT'||
    ['no-ads','banned','skip-marketing','homestro-ai-rejected'].some(tag=>tags.has(tag))||
    /badebürste|hundebürste|katzenbürste|fellbürste|grooming\s+brush/i.test(String(product?.title||''));
}
async function responseOrFail(response,cfg,operation) {
  if(response.ok)return response;
  if([401,403,429].includes(response.status))fail(await recordOpenAiFailure(response,cfg,operation));
  fail('OPENAI_API_FAILED');
}
async function generateScript(product,cfg,fetchImpl) {
  if(typeof cfg.generateScript==='function')return safeScript(await cfg.generateScript(product));
  if(!cfg.openaiApiKey)return fallbackScript(product);
  await assertOpenAiHealth(cfg);
  const copy=product.localized||{};
  const source={
    title:plain(copy.title||product.title,180),
    description:plain(copy.description,1000),
    hook:plain(copy.hook,120),
    verifiedBenefits:(copy.benefits||[]).map(x=>plain(x?.text,160)).filter(Boolean).slice(0,3)
  };
  try {
    const response=await fetchImpl('https://api.openai.com/v1/chat/completions',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(30000),
      headers:{Authorization:'Bearer '+cfg.openaiApiKey,'Content-Type':'application/json'},
      body:JSON.stringify({model:cfg.videoScriptModel||'gpt-4o-mini',temperature:0.4,max_tokens:110,
        messages:[
          {role:'system',content:'Write a fresh, punchy German product voiceover in 16–22 words. The first sentence is a curiosity hook for the first 2 seconds; follow it with two short, distinct benefits from the supplied copy. Never use “Was macht [Produkt] im Alltag leichter?” or any variation, and never mention Gate B14. Do not begin with a catalogue title. Use ONLY facts explicitly present in the product copy; invent no price, performance, rating, discount, guarantee, health effect, delivery promise, or scarcity. Natural spoken German, not robotic. Return only the German text.'},
          {role:'user',content:JSON.stringify(source)}
        ]})
    });
    await responseOrFail(response,cfg,'script');
    const data=await response.json();
    const text=data.choices?.[0]?.message?.content;
    if(!text)fail('OPENAI_EMPTY_SCRIPT');
    return safeScript(text);
  } catch(e) {
    // A provider outage may use reviewed German copy; auth failures must stay visible.
    if(e?.code==='OPENAI_AUTH_FAILED'||e?.code==='OPENAI_RATE_LIMIT')throw e;
    return fallbackScript(product);
  }
}
async function getSpeech(script,cfg,fetchImpl) {
  if(typeof cfg.synthesizeSpeech==='function')return Buffer.from(await cfg.synthesizeSpeech(script));
  if(!cfg.openaiApiKey)fail('OPENAI_API_KEY_REQUIRED');
  await assertOpenAiHealth(cfg);
  const response=await fetchImpl('https://api.openai.com/v1/audio/speech',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(60000),
    headers:{Authorization:'Bearer '+cfg.openaiApiKey,'Content-Type':'application/json'},
    body:JSON.stringify({model:cfg.videoTtsModel||'gpt-4o-mini-tts',voice:cfg.videoTtsVoice||'coral',
      input:script,instructions:'Speak in natural conversational German with a lively, confident but friendly tone. Make the opening question engaging, keep a brisk clear pace, and avoid a robotic catalogue or exaggerated sales announcer voice. Do not add words.',
      response_format:'mp3'})
  });
  await responseOrFail(response,cfg,'speech');
  const bytes=Buffer.from(await response.arrayBuffer());
  if(!bytes.length||bytes.length>15*1024*1024)fail('OPENAI_AUDIO_INVALID');
  return bytes;
}
function timecode(seconds,srt=false) {
  const ms=Math.max(0,Math.round(seconds*1000)),h=Math.floor(ms/3600000),
    m=Math.floor(ms%3600000/60000),s=Math.floor(ms%60000/1000),r=ms%1000;
  const sep=srt?',':'.';
  return [String(h).padStart(2,'0'),String(m).padStart(2,'0'),String(s).padStart(2,'0')].join(':')+sep+String(r).padStart(3,'0');
}
function makeCaptions(script,duration) {
  const words=script.split(/\s+/).filter(Boolean),groups=[];
  for(let i=0;i<words.length;i+=5)groups.push(words.slice(i,i+5).join(' '));
  const total=groups.reduce((n,x)=>n+x.length,0)||1;let passed=0;
  return groups.map((text,i)=>{
    const start=duration*passed/total;passed+=text.length;
    const end=i===groups.length-1?duration:duration*passed/total;
    return String(i+1)+'\n'+timecode(start,true)+' --> '+timecode(end,true)+'\n'+text+'\n';
  }).join('\n');
}
async function dailyVideoCount(dir) {
  const now=new Date(),year=now.getUTCFullYear(),month=now.getUTCMonth(),day=now.getUTCDate();
  let count=0;
  for(const name of await readdir(dir).catch(()=>[])) {
    if(!name.endsWith('.speech.mp3'))continue;
    try{const info=await stat(join(dir,name)),d=new Date(info.mtimeMs);
      if(d.getUTCFullYear()===year&&d.getUTCMonth()===month&&d.getUTCDate()===day)count++;
    }catch{}
  }
  return count;
}
async function encode(args,cwd,timeout=180000) {
  return run('/usr/bin/ffmpeg',args,timeout,cwd);
}
async function assertMetaReelSpec(file) {
  const result=JSON.parse(await run('/usr/bin/ffprobe',['-v','error','-show_streams','-of','json',file]));
  const video=(result.streams||[]).find(stream=>stream.codec_type==='video');
  const audio=(result.streams||[]).find(stream=>stream.codec_type==='audio');
  const size=(await stat(file)).size;
  if(!video||video.codec_name!=='h264'||video.width!==1080||video.height!==1920||
     video.pix_fmt!=='yuv420p'||video.r_frame_rate!=='30/1'||
     !audio||audio.codec_name!=='aac'||Number(audio.sample_rate)!==44100||audio.channels!==2||size<=10000)
    fail('META_REEL_SPEC_INVALID');
  return {width:video.width,height:video.height,fps:video.r_frame_rate,pixelFormat:video.pix_fmt,
    audioCodec:audio.codec_name,audioSampleRate:Number(audio.sample_rate),audioChannels:audio.channels,size};
}
export class MediaRenderer {
  constructor(cfg) {this.cfg=cfg;}
  async render(product) {
    if(excludedProduct(product))fail('PRODUCT_EXCLUDED_FROM_SOCIAL');
    const selected=extractMedia(product.media);
    if(!selected.videoURL && !selected.images.length) fail('NO_MARKETING_MEDIA');
    // Reuse a verified Shopify video before considering AI generation. Never
    // synthesize replacement narration or create a duplicate video for an asset
    // that already exists in the product catalog.
    if(selected.videoURL) return this.renderExistingVideo(product,selected);
    // Optional narration/video is attempted first. Provider/quota failures must
    // not disable an already usable organic photo post; real media faults remain visible.
    if(this.cfg.aiVideoEnabled) {
      try { return await this.aiReel(product,selected); }
      catch(error) {
        const code=codeOf(error);
        if(!['AI_VIDEO_DAILY_LIMIT','OPENAI_RATE_LIMIT','OPENAI_QUOTA_EXCEEDED','OPENAI_AUTH_FAILED','OPENAI_API_KEY_REQUIRED'].includes(code)) throw error;
        log('OPTIONAL_VIDEO_UNAVAILABLE',{productId:product.id,reason:code});
      }
    }
    // Photo-only products stay photo-only: two or more verified images
    // produce a carousel. Reels are reserved for an existing Shopify video
    // or the explicitly enabled AI-video path above.
    if(selected.images.length>=2) return this.carousel(selected.images);
    if(selected.images.length===1) return this.carousel(selected.images,1);
    return {format:'skipped',videoURL:null,imageURLs:[],reason:'NO_VERIFIED_IMAGE_FALLBACK'};
  }
  async renderExistingVideo(product,selected) {
    const dir=join(this.cfg.dataDir,'assets');await mkdir(dir,{recursive:true});
    const key=hash({videoEngine:11,id:product.id,revision:product.revision||null,source:selected.videoURL,
      frame:'blur-bg-full-uncropped-existing-shopify-video-v1'});
    const output=join(dir,key+'.mp4');
    try {await stat(output);await assertMetaReelSpec(output);return {format:'reels',videoURL:this.url(key),imageURLs:[],source:'shopify-video',voiceover:false,cached:true};} catch {}
    const tmp=await mkdtemp(join(dir,'existing-video-'));
    try {
      const input=join(tmp,'source.mp4');
      await downloadMedia(selected.videoURL,input,this.cfg.mediaHosts,this.cfg.fetchImpl||fetch);
      const probe=JSON.parse(await run('/usr/bin/ffprobe',['-v','error','-show_streams','-show_format','-of','json',input]));
      const video=probe.streams?.find(stream=>stream.codec_type==='video');
      const duration=Number(probe.format?.duration);
      if(!video||!Number.isFinite(duration)||duration<2||duration>180)fail('EXISTING_VIDEO_INVALID');
      const hasAudio=probe.streams.some(stream=>stream.codec_type==='audio');
      const args=['-hide_banner','-loglevel','error','-y','-i',input];
      if(!hasAudio)args.push('-f','lavfi','-t',String(duration),'-i','anullsrc=channel_layout=stereo:sample_rate=44100');
      args.push('-filter_complex',
        '[0:v]split=2[bgsrc][fgsrc];'+
        '[bgsrc]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=20:5[bg];'+
        '[fgsrc]scale=960:1440:force_original_aspect_ratio=decrease,pad=960:1440:(ow-iw)/2:(oh-ih)/2:color=black@0[fg];'+
        '[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1,fps=30,format=yuv420p[v]',
        '-map','[v]','-map',hasAudio?'0:a:0':'1:a:0','-t',String(duration),
        '-threads','1','-filter_threads','1','-filter_complex_threads','1',
        '-c:v','libx264','-preset','fast','-crf','24','-pix_fmt','yuv420p','-color_range','tv',
        '-c:a','aac','-ar','44100','-ac','2','-b:a','128k','-movflags','+faststart',join(tmp,'out.mp4'));
      await encode(args,tmp,180000);
      await assertMetaReelSpec(join(tmp,'out.mp4'));
      await rename(join(tmp,'out.mp4'),output);
      log('SHOPIFY_VIDEO_REUSED',{productId:product.id,videoURL:this.url(key),voiceover:false,duration});
      return {format:'reels',videoURL:this.url(key),imageURLs:[],source:'shopify-video',voiceover:false,cached:false};
    } finally {await rm(tmp,{recursive:true,force:true});}
  }
  async renderImageReel(product,selected) {
    const gallery=await this.carousel(selected.images,12);
    const photos=gallery.imageURLs.slice(0,4);
    if(photos.length<2) {
      log('REEL_SKIPPED',{productId:product.id,reason:'FEWER_THAN_TWO_VERIFIED_HTTP_200_PRODUCT_IMAGES',verifiedAngles:photos.length});
      return {format:'skipped',videoURL:null,imageURLs:[],reason:'FEWER_THAN_TWO_VERIFIED_HTTP_200_PRODUCT_IMAGES'};
    }
    const story=productStory(product),c={...(product.localized||{}),hook:story.hook,benefits:story.benefits.map(text=>({text}))},script=story.script;
    const key=hash({videoEngine:10,id:product.id,revision:product.revision||null,script,shots:photos,cutSeconds:1.8,frame:'blur-bg-full-uncropped-product-gentle-zoom-v2'});
    const dir=join(this.cfg.dataDir,'assets');await mkdir(dir,{recursive:true});
    const output=join(dir,key+'.mp4');
    try {await stat(output);await assertMetaReelSpec(output);return {format:'reels',videoURL:this.url(key),imageURLs:[],hook:story.hook};} catch {}
    const files=photos.map(url=>join(dir,new URL(url).pathname.split('/').pop()));
    const uniqueFiles=[...new Set(files)].slice(0,4);
    const shots=uniqueFiles.slice(0,4);
    const segment=1.8,duration=shots.length*segment,filters=[];
    const tmp=await mkdtemp(join(dir,'reel-'));
    try {
      await writeFile(join(tmp,'story.ass'),storyAss(c,script,duration),'utf8');
      const args=['-hide_banner','-loglevel','error','-y'];
      for(const file of shots)args.push('-loop','1','-t',segment.toFixed(3),'-i',file);
      const panX=[20,-24,28,-18],panY=[25,-20,-16,22];
      shots.forEach((_,i)=>filters.push('['+i+':v]fps=30,split=2[bgsrc'+i+'][fgsrc'+i+'];'+
        '[bgsrc'+i+']scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=20:5,'+
        "zoompan=z='min(zoom+0.00035,1.025)':x='(iw-iw/zoom)/2+"+panX[i%4]+"*sin(on/60)':y='(ih-ih/zoom)/2+"+panY[i%4]+"*cos(on/64)':d=1:s=1080x1920:fps=30,trim=duration="+segment.toFixed(3)+",setpts=PTS-STARTPTS,setsar=1[bg"+i+'];'+
        '[fgsrc'+i+']scale=880:1320:force_original_aspect_ratio=decrease,format=rgba,pad=960:1440:(ow-iw)/2:(oh-ih)/2:color=black@0,'+
        "zoompan=z='min(zoom+0.00035,1.025)':x='(iw-iw/zoom)/2':y='(ih-ih/zoom)/2':d=1:s=960x1440:fps=30,setsar=1[fg"+i+"];"+
        '[bg'+i+'][fg'+i+']overlay=(W-w)/2:(H-h)/2:shortest=1,format=yuv420p,fps=30,settb=AVTB,setpts=N/(30*TB),trim=duration='+segment.toFixed(3)+'[v'+i+']'));
      filters.push(shots.map((_,i)=>'[v'+i+']').join('')+'concat=n='+shots.length+':v=1:a=0[v]');
      let current='v';
      args.push('-f','lavfi','-t',String(duration),'-i',`aevalsrc=0.035*sin(2*PI*220*t)+0.024*sin(2*PI*277.18*t)+0.018*sin(2*PI*329.63*t):s=44100:d=${duration},lowpass=f=1600,afade=t=in:st=0:d=0.35,afade=t=out:st=${Math.max(0,duration-0.5)}:d=0.5`);
      filters.push('['+current+']ass=story.ass,format=yuv420p,fps=30,settb=AVTB,setpts=N/(30*TB)[vout]');
      args.push('-filter_complex',filters.join(';'),'-map','[vout]','-map',String(shots.length)+':a:0','-t',String(duration),
        '-threads','1','-filter_threads','1','-filter_complex_threads','1',
        '-c:v','libx264','-preset','fast','-crf','24','-pix_fmt','yuv420p','-color_range','tv',
        '-c:a','aac','-ar','44100','-ac','2','-b:a','128k','-shortest','-movflags','+faststart',join(tmp,'out.mp4'));
      await encode(args,tmp,180000);
      await assertMetaReelSpec(join(tmp,'out.mp4'));
      await rename(join(tmp,'out.mp4'),output);
      log('ORGANIC_REEL_READY',{productId:product.id,angles:shots.length,cutSeconds:1.8,render:'ffmpeg_zoompan_story_overlay',paidGeneration:false});
      return {format:'reels',videoURL:this.url(key),imageURLs:[],angles:shots.length,cutSeconds:1.8,hook:story.hook};
    } finally {await rm(tmp,{recursive:true,force:true});}
  }
  async aiReel(product,selected) {
    if(!this.cfg.openaiApiKey&&!this.cfg.synthesizeSpeech)fail('OPENAI_API_KEY_REQUIRED');
    const dir=join(this.cfg.dataDir,'assets');await mkdir(dir,{recursive:true});
    const source=selected.videoURL?{video:selected.videoURL}:{image:selected.images[0]};
    const c=product.localized||{};
    const version={videoEngine:5,source,id:product.id,title:c.title,description:c.description,hook:c.hook,benefits:c.benefits,
      scriptModel:this.cfg.videoScriptModel||'gpt-4o-mini',ttsModel:this.cfg.videoTtsModel||'gpt-4o-mini-tts',voice:this.cfg.videoTtsVoice||'coral'};
    const audioKey=hash(version),key=hash({...version,videoEngine:6,shots:selected.images.slice(0,4)}),output=join(dir,key+'.mp4'),scriptPath=join(dir,audioKey+'.script.txt'),speechPath=join(dir,audioKey+'.speech.mp3');
    let script,speech;
    try{script=(await readFile(scriptPath,'utf8')).trim();}catch{}
    try{speech=await readFile(speechPath);}catch{}
    try{await stat(output);await assertMetaReelSpec(output);log('AI_VIDEO_READY',{productId:product.id,videoURL:this.url(key),voiceover:true,cached:true});return {format:'reels',videoURL:this.url(key),imageURLs:[],videoScript:script||null,voiceover:true};}catch{}
    const tmp=await mkdtemp(join(dir,'render-'));
    try{
      // Check the daily voice quota before spending tokens on either a script or speech.
      const cap=Number(this.cfg.videoDailyLimit||2);
      if(!speech && await dailyVideoCount(dir)>=cap)fail('AI_VIDEO_DAILY_LIMIT');
      script=script||await generateScript(product,this.cfg,this.cfg.fetchImpl||fetch);
      await writeFile(scriptPath,script,'utf8');
      if(!speech) {
        speech=await getSpeech(script,this.cfg,this.cfg.fetchImpl||fetch);
        await writeFile(join(tmp,'voice.mp3'),speech);
        await rename(join(tmp,'voice.mp3'),speechPath);
      }
      if(!speech.length)fail('OPENAI_AUDIO_INVALID');
      const probe=JSON.parse(await run('/usr/bin/ffprobe',['-v','error','-show_format','-of','json',speechPath]));
      const voiceDuration=Number(probe.format?.duration);
      if(!Number.isFinite(voiceDuration)||voiceDuration<2)fail('VIDEO_AUDIO_TOO_SHORT');
      const duration=Math.max(8,Math.min(10,Number(this.cfg.videoMaxDurationSec||20),voiceDuration+0.25));
      await writeFile(join(tmp,'story.ass'),storyAss(c,script,duration),'utf8');
      const args=['-hide_banner','-loglevel','error','-y'];
      if(selected.videoURL) {
        await downloadMedia(selected.videoURL,join(tmp,'source.mp4'),this.cfg.mediaHosts,this.cfg.fetchImpl||fetch);
        const info=JSON.parse(await run('/usr/bin/ffprobe',['-v','error','-show_format','-of','json',join(tmp,'source.mp4')]));
        if(Number(info.format?.duration)<2||!Number.isFinite(Number(info.format?.duration)))fail('VIDEO_TOO_SHORT');
        args.push('-stream_loop','-1','-i',join(tmp,'source.mp4'),'-i',speechPath,'-map','0:v:0','-map','1:a:0','-t',String(duration),
          '-vf',"scale=1020:1020:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:410:color=0xf4f4ef,setsar=1,fps=30,format=yuv420p,ass=story.ass");
      } else {
        // OCR-rank distinct product angles, then animate each scene with Ken Burns motion.
        const photos=await this.carousel(selected.images);
        const files=photos.imageURLs.slice(0,4).map(url=>join(dir,new URL(url).pathname.split('/').pop()));
        if(!files.length)fail('NO_MARKETING_MEDIA');
        const shots=[...new Set(files)].slice(0,4);
        for(const file of shots)args.push('-loop','1','-i',file);
        args.push('-i',speechPath);
        const fade=0.25,segment=(duration+fade*(shots.length-1))/shots.length,filters=[];
        shots.forEach((_,i)=>filters.push('['+i+':v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,'+
          "zoompan=z='min(zoom+0.0012,1.08)':x='(iw-iw/zoom)/2+sin(on/48)*20':y='(ih-ih/zoom)/2+cos(on/52)*25':d=1:s=1080x1920:fps=30,trim=duration="+segment.toFixed(3)+",setpts=PTS-STARTPTS,setsar=1,format=yuv420p[v"+i+']'));
        let current='v0';
        for(let i=1;i<shots.length;i++){
          const next='x'+i,offset=(i*(segment-fade)).toFixed(3);
          filters.push('['+current+'][v'+i+']xfade=transition=fade:duration='+fade+':offset='+offset+'['+next+']');
          current=next;
        }
        filters.push('['+current+']ass=story.ass,format=yuv420p,fps=30,settb=AVTB,setpts=N/(30*TB)[vout]');
        args.push('-filter_complex',filters.join(';'),'-map','[vout]','-map',shots.length+':a:0','-t',String(duration));
      }
      args.push('-threads','1','-filter_threads','1','-filter_complex_threads','1',
        '-c:v','libx264','-preset','fast','-crf','24','-pix_fmt','yuv420p','-color_range','tv',
        '-af','loudnorm=I=-16:TP=-1.5:LRA=11','-c:a','aac','-ar','44100','-ac','2','-b:a','128k','-movflags','+faststart',join(tmp,'out.mp4'));
      await encode(args,tmp,180000);
      await assertMetaReelSpec(join(tmp,'out.mp4'));
      await rename(join(tmp,'out.mp4'),output);
      log('AI_VIDEO_READY',{productId:product.id,videoURL:this.url(key),voiceover:true,cached:false,duration});
      return {format:'reels',videoURL:this.url(key),imageURLs:[],videoScript:script,voiceover:true};
    } finally {await rm(tmp,{recursive:true,force:true});}
  }
  async carousel(images,maxImages=12) {
    const dir=join(this.cfg.dataDir,'assets');await mkdir(dir,{recursive:true});
    const balanced=this.cfg.organicPolicy==='balanced-v1',photos=[];
    const unique=[...new Map([...new Set(images)].map(image=>{try{return [new URL(image).pathname,image];}catch{return [image,image];}})).values()];
    const imageLimit=Math.max(3,Math.min(Number(maxImages)||12,balanced?12:16));
    for(const image of unique.slice(0,imageLimit)) {
      const key=carouselAssetKey(image);const dest=join(dir,key+'.jpg');
      try {await stat(dest);} catch {
        const tmp=await mkdtemp(join(dir,'photo-'));
        try {
          try{
            await downloadMedia(image,join(tmp,'input'),this.cfg.mediaHosts,this.cfg.fetchImpl||fetch,15*1024*1024,{shopifyJpeg:true});
            await run('/usr/bin/ffmpeg',['-hide_banner','-loglevel','error','-y','-i',join(tmp,'input'),
              '-vf','scale=1080:1350:force_original_aspect_ratio=decrease,pad=1080:1350:(ow-iw)/2:(oh-ih)/2:color=white,setsar=1',
              '-frames:v','1','-threads','1','-filter_threads','1','-q:v','3',join(tmp,'image.jpg')]);
            const info=await stat(join(tmp,'image.jpg'));if(info.size>8*1024*1024)fail('INSTAGRAM_IMAGE_TOO_LARGE');
            await rename(join(tmp,'image.jpg'),dest);
          }catch(error){
            log('PRODUCT_IMAGE_SKIPPED',{reason:codeOf(error)});
            continue;
          }
        } finally {await rm(tmp,{recursive:true,force:true});}
      }
      let words=null,text='';
      const assessment=join(dir,key+'.ocr-v2.json');
      try{const cached=JSON.parse(await readFile(assessment,'utf8'));words=cached.words;text=String(cached.text||'');}catch{
        try{
          const tsv=await run('/usr/bin/tesseract',[dest,'stdout','-l','eng','--psm','11','tsv'],15000);
          const recognized=tsv.split('\n').slice(1).map(line=>line.split('\t')).filter(cells=>
            cells[0]==='5'&&Number(cells[10])>=40&&/[\p{L}\p{N}]/u.test(cells[11]||''));
          words=recognized.length;text=recognized.map(cells=>cells[11].trim()).filter(Boolean).join(' ');
          await writeFile(assessment,JSON.stringify({words,text}),'utf8');
        }catch{ /* OCR failure never blocks otherwise usable photos. */ }
      }
      photos.push({url:`${this.cfg.publicOrigin}/marketing-assets/${key}.jpg`,words,text});
    }
    const urls=selectPhotos(photos,balanced?6:10);
    if(!urls.length)fail('NO_MARKETING_MEDIA');
    return {format:urls.length>1?'carousel':'image',videoURL:null,imageURLs:urls};
  }
  url(key){return `${this.cfg.publicOrigin}/marketing-assets/${key}.mp4`;}
}

export async function runPilotFfmpegSmokeTest() {
  const root=await mkdtemp(join(tmpdir(),'homestro-pilot-ffmpeg-smoke-'));
  const dataDir=join(root,'data');
  try {
    await mkdir(join(dataDir,'assets'),{recursive:true});
    const probeFile=join(root,'fixture.mp4');
    await run('/usr/bin/ffmpeg',['-hide_banner','-loglevel','error','-y','-f','lavfi','-i',
      'color=c=black:s=640x360:r=30','-t','15','-an','-threads','1','-c:v','libx264',
      '-pix_fmt','yuv420p',probeFile],60000,root);
    const fixture=await readFile(probeFile);
    const renderer=new MediaRenderer({dataDir,publicOrigin:'https://homestro.de',
      mediaHosts:['fixture.homestro.invalid'],
      fetchImpl:async()=>new Response(fixture,{status:200,headers:{'content-type':'video/mp4','content-length':String(fixture.length)}})});
    const product={id:'ffmpeg-smoke-fixture',revision:'smoke-v1',title:'FFmpeg smoke fixture',
      media:[{mediaContentType:'VIDEO',status:'READY',
        originalSource:{url:'https://fixture.homestro.invalid/source.mp4',mimeType:'video/mp4',format:'mp4'}}]};
    const rendered=await renderer.render(product);
    if(rendered.format!=='reels'||rendered.source!=='shopify-video'||!rendered.videoURL)
      fail('FFMPEG_SMOKE_RENDER_NOT_REUSED');
    const output=join(dataDir,'assets',new URL(rendered.videoURL).pathname.split('/').pop());
    const spec=await assertMetaReelSpec(output);
    const metadata=JSON.parse(await run('/usr/bin/ffprobe',['-v','error','-show_format','-of','json',output]));
    const duration=Number(metadata.format?.duration);
    if(!Number.isFinite(duration)||Math.abs(duration-15)>0.15)fail('FFMPEG_SMOKE_DURATION_INVALID');
    log('FFMPEG_SMOKE_TEST_SUCCESS',{renderer:'MediaRenderer.renderExistingVideo',durationSeconds:duration,
      bytes:spec.size,width:spec.width,height:spec.height,videoCodec:'h264',pixelFormat:spec.pixelFormat,
      audioCodec:spec.audioCodec,paidGeneration:false,imported:false,published:false});
    return {status:'success',durationSeconds:duration,bytes:spec.size};
  } finally {
    await rm(root,{recursive:true,force:true});
  }
}
