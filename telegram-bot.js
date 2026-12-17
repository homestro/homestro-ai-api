'use strict';

const MAX_MESSAGE_LENGTH=3900;
const clean=value=>String(value||'').replace(/<[^>]*>/g,' ').replace(/\\s+/g,' ').trim();

async function telegramApi(token,method,payload) {
  const body=new URLSearchParams(Object.entries(payload||{}).map(([k,v])=>[k,typeof v==='string'?v:JSON.stringify(v)]));
  let lastError;
  for(let attempt=1;attempt<=3;attempt++) {
    try {
      const response=await fetch('https://api.telegram.org/bot'+token+'/'+method,{
        method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},
        body,signal:AbortSignal.timeout(15000),redirect:'error'
      });
      let data;try{data=await response.json();}catch{throw new Error('TELEGRAM_INVALID_RESPONSE');}
      if(!response.ok||data.ok!==true)throw new Error('TELEGRAM_API_REJECTED');
      return data.result;
    } catch(error) {
      lastError=error;
      if(attempt<3) await new Promise(resolve=>setTimeout(resolve,350*attempt));
    }
  }
  throw new Error(String(lastError?.message||'TELEGRAM_API_UNAVAILABLE').includes('fetch')?'TELEGRAM_NETWORK_UNAVAILABLE':String(lastError?.message||'TELEGRAM_API_FAILED'));
}

async function fetchTelegramPhotoDataUrl(botToken,photoList) {
  if(!Array.isArray(photoList)||photoList.length===0)throw new Error('TELEGRAM_PHOTO_MISSING');
  const bestPhoto=photoList[photoList.length-1];
  const fileMeta=await telegramApi(botToken,'getFile',{file_id:bestPhoto.file_id});
  if(!fileMeta?.file_path)throw new Error('TELEGRAM_FILE_PATH_MISSING');
  const filePath=String(fileMeta.file_path);
  const fileUrl='https://api.telegram.org/file/bot'+botToken+'/'+filePath;
  const response=await fetch(fileUrl,{signal:AbortSignal.timeout(30000),redirect:'error'});
  if(!response.ok)throw new Error('TELEGRAM_FILE_DOWNLOAD_HTTP_'+response.status);
  const bytes=Buffer.from(await response.arrayBuffer());
  if(!bytes.length||bytes.length>20*1024*1024)throw new Error('TELEGRAM_PHOTO_SIZE_INVALID');

  // Trust Telegram's file_path extension; its response content-type may be missing or generic.
  const mime=filePath.toLowerCase().endsWith('.png')?'image/png':
    filePath.toLowerCase().endsWith('.webp')?'image/webp':'image/jpeg';
  const base64=bytes.toString('base64');
  return `data:${mime};base64,${base64}`;
}

function statusText(status={}) {
  const locked=status.paidAdsLocked===true;
  return [
    'HOMESTRO PILOT',
    'Service: '+(status.service||'homestro-ai-api-fixed-current'),
    'Worker: '+(status.workerEnabled?'ON':'OFF'),
    'Organisches Publishing: '+(status.publishingEnabled?'ON':'OFF'),
    'Letzter Zyklus: '+(status.lastCycleStatus||'unbekannt'),
    'Zeitpunkt: '+(status.lastCycleAt||'unbekannt'),
    'Letztes Produkt: '+(status.lastPublishedProduct||'keine bestätigte Angabe'),
    '',
    'MS HANDWERK & SERVICE',
    'Tagespipeline: '+(status.msHandwerk?.enabled?'AKTIV':'DEAKTIVIERT'),
    'Letzter Lauf: '+(status.msHandwerk?.lastCycle?.cycleStatus||status.msHandwerk?.lastCycle?.status||'kein bestätigter Lauf'),
    'Social Publishing: '+(status.msHandwerk?.lastCycle?.social?.published?'verifiziert veröffentlicht':'nicht als veröffentlicht bestätigt'),
    'Fehlende Voraussetzungen: '+((status.msHandwerk?.social?.blockers||[]).join(', ')||'keine gemeldeten Blocker'),
    '',
    'Bezahlte Werbung: '+(locked?'GESPERRT · 0 €':'NICHT FREIGEGEBEN'),
    'Hinweis: Dieser Bot erstellt Vorschläge. Er aktiviert keine bezahlten Kampagnen.'
  ].join('\\n');
}

function msHandwerkAdDraft(topic) {
  const subject=clean(topic).slice(0,180)||'Haus- und Wohnungsservice';
  const base='MS Handwerk & Service in Kempten und Umgebung: '+subject+'. Saubere und zuverlässige Arbeit, faire Preise und kostenlose Besichtigung. Kontakt: 0176 36336476.';
  return [
    'WERBUNG · ENTWÜRFE · NICHT VERÖFFENTLICHT',
    '',
    'Facebook',
    'Sie suchen Unterstützung in Kempten und Umgebung? MS Handwerk & Service hilft bei '+subject+'. Saubere und zuverlässige Arbeit, faire Preise und kostenlose Besichtigung. Jetzt unverbindlich anfragen: 0176 36336476.',
    '',
    'Google Unternehmensprofil',
    'MS Handwerk & Service – '+subject+' in Kempten und Umgebung. Zuverlässige Ausführung, faire Preise und kostenlose Besichtigung. Kontaktieren Sie uns telefonisch oder per WhatsApp unter 0176 36336476.',
    '',
    'TikTok · Kurzvideo',
    'Hook: Sie brauchen Hilfe rund ums Haus in Kempten?',
    'Szenen: Problem kurz zeigen → saubere Arbeitsvorbereitung → Ergebnis zeigen.',
    'Voice-over: '+base,
    'CTA: Jetzt unverbindlich anfragen – 0176 36336476.',
    '',
    'Hinweis: Entwürfe, nicht veröffentlicht. Keine bezahlte Anzeige aktiviert.'
  ].join('\\\\n');
}

const KLEINANZEIGEN_CYCLE_MS=14*24*60*60*1000;
function kleinanzeigenDrafts(cycle=Math.floor(Date.now()/KLEINANZEIGEN_CYCLE_MS)) {
  const v=cycle%3;
  const items=[
    {
      zip:'87435',service:'Küchenmontage & Möbelaufbau',
      titles:['Küchenmontage und Möbelaufbau in Kempten – zuverlässig','Möbelmontage & Küchenaufbau | Kempten 87435','Küche montieren lassen – Möbelaufbau in Kempten'],
      intros:['Neue Küche oder Möbel zu montieren? Ich unterstütze Sie in Kempten und Umgebung.','Sie benötigen Hilfe beim Aufbau Ihrer Möbel oder bei der Küchenmontage?','Für Küchenmontage und Möbelaufbau im Raum Kempten: sorgfältig und zuverlässig.'],
      body:'Ich übernehme den fachgerechten Aufbau von Schränken, Regalen, Betten und weiteren Möbeln sowie Montagearbeiten rund um Ihre Küche. Bitte senden Sie mir kurz Fotos und den gewünschten Termin – ich melde mich mit einer Einschätzung.'
    },
    {
      zip:'87437',service:'Hausmeisterservice & Kleinreparaturen',
      titles:['Hausmeisterservice und Kleinreparaturen – Kempten','Hilfe rund ums Haus | Hausmeisterservice 87437','Kleinreparaturen & Wohnungsservice in Kempten'],
      intros:['Sie suchen zuverlässige Unterstützung rund um Haus oder Wohnung?','Kleine Reparatur offen oder Hilfe bei der laufenden Objektpflege nötig?','Praktische Hilfe für Haus, Wohnung und Immobilie im Raum Kempten.'],
      body:'Ich unterstütze bei Kleinreparaturen, Ausbesserungen, Silikonfugen, Sockelleisten, Türen und allgemeinen Arbeiten rund um Haus und Wohnung. Beschreiben Sie kurz, was erledigt werden soll.'
    },
    {
      zip:'87439',service:'Renovierung & Bodenverlegen',
      titles:['Renovierung und Vinylboden verlegen – Kempten','Laminat & Vinyl verlegen | Renovierung 87439','Bodenverlegung und Wohnungsrenovierung in Kempten'],
      intros:['Sie möchten einen Raum auffrischen oder einen neuen Boden verlegen lassen?','Für Renovierungsarbeiten und Bodenverlegung im Raum Kempten bin ich Ihr Ansprechpartner.','Neuer Vinyl- oder Laminatboden geplant? Ich unterstütze bei der Umsetzung.'],
      body:'Angebotene Arbeiten nach Absprache: Laminat und Vinyl verlegen, Sockelleisten montieren, kleinere Boden- und Fliesenreparaturen, Spachtel- und Ausbesserungsarbeiten sowie weitere Renovierungsarbeiten.'
    }
  ];
  return items.map((item,index)=>{
    const title=item.titles[(v+index)%item.titles.length]+' · '+item.zip;
    const intro=item.intros[(v+index)%item.intros.length];
    const text=[intro,item.body,'Einsatzgebiet: '+(item.zip==='87435'?'Kempten 87435 und Umgebung':item.zip==='87437'?'Kempten 87437 und Umgebung':'Kempten 87439 und Umgebung')+'.','MS Handwerk & Service','Saubere und zuverlässige Arbeit · faire Preise · kostenlose Besichtigung nach Absprache.','Kontakt: 0176 36336476 (Telefon / WhatsApp).','Bitte senden Sie Ihre Anfrage mit Ort, kurzer Beschreibung und – wenn möglich – Fotos.'].join('\\n\\n');
    return 'ANZEIGE '+(index+1)+' · '+item.service+'\\nTitel: '+title+'\\n\\n'+text;
  });
}

function registerTelegramBot(app,{env=process.env,getStatus,createLocalTestVideo}={}) {  let memoryPool=null;
  let memoryReady=Promise.resolve(false);
  if(env.DATABASE_URL) {
    try {
      const { Pool } = require('pg');
      memoryPool=new Pool({connectionString:env.DATABASE_URL,max:2,connectionTimeoutMillis:10000,query_timeout:15000});
      memoryPool.on('error',()=>console.warn('[telegram] MEMORY_DATABASE_CONNECTION_ERROR'));
      memoryReady=memoryPool.query("CREATE TABLE IF NOT EXISTS telegram_chat_memory (id bigserial PRIMARY KEY, chat_id text NOT NULL, role text NOT NULL CHECK(role IN ('user','assistant')), content text NOT NULL, created_at timestamptz NOT NULL DEFAULT now())")
        .then(()=>{console.log('[telegram] DURABLE_CHAT_MEMORY_ENABLED');return true;})
        .catch(error=>{console.warn('[telegram] MEMORY_SCHEMA_FAILED '+String(error?.message||'DATABASE_ERROR'));return false;});
    } catch(error) {
      console.warn('[telegram] MEMORY_DATABASE_UNAVAILABLE '+String(error?.message||'PG_MODULE_UNAVAILABLE'));
    }
  } else {
    console.warn('[telegram] DURABLE_CHAT_MEMORY_DISABLED DATABASE_URL_MISSING');
  }
  let testVideoRunning=false;\n  const pendingPosts=new Map();
  const postKeyboard=id=>({inline_keyboard:[
    [{text:'🚀 Schválit a zveřejnit VŠE (FB + IG + Google + TikTok)',callback_data:'publish_all:'+id}],
    [{text:'📘 Zveřejnit na Meta (FB + IG)',callback_data:'publish_meta:'+id}],
    [{text:'📍 Zveřejnit na Google profil',callback_data:'publish_google:'+id}],
    [{text:'🎵 Zveřejnit na TikTok (Video)',callback_data:'publish_tiktok:'+id}],
    [{text:'🔄 Přegenerovat text',callback_data:'regen_post:'+id},{text:'❌ Zahodit',callback_data:'discard_post:'+id}]
  ]});
  const savePending=(chatId,body,photoBuffer=null,source='user',photoFileId=null)=>{
    const id=Date.now().toString(36)+Math.random().toString(36).slice(2,7);
    pendingPosts.set(id,{chatId:String(chatId),body:String(body),photoBuffer:photoBuffer?Buffer.from(photoBuffer):null,photoFileId,source,createdAt:Date.now()});
    while(pendingPosts.size>30)pendingPosts.delete(pendingPosts.keys().next().value);
    return id;
  };
  const publishMeta=async post=>{
    const results=[];
    const page=String(env.META_PAGE_ID||'').trim(),token=String(env.META_PAGE_ACCESS_TOKEN||'').trim();
    if(!page)results.push('⚠️ Facebook: Chybí META_PAGE_ID v Railway');
    else if(!token)results.push('⚠️ Facebook: Chybí META_PAGE_ACCESS_TOKEN v Railway');
    else if(!post.photoBuffer)results.push('⚠️ Facebook: K publikaci je potřeba fotografie');
    else try{
      const meta=await telegramApi(String(env.TELEGRAM_BOT_TOKEN),'getFile',{file_id:post.photoFileId});
      const dl=await fetch('https://api.telegram.org/file/bot'+String(env.TELEGRAM_BOT_TOKEN)+'/'+meta.file_path);
      if(!dl.ok)throw new Error('Telegram photo download HTTP '+dl.status);
      const form=new FormData();form.append('caption',post.body);form.append('access_token',token);
      form.append('source',new Blob([post.photoBuffer],{type:'image/jpeg'}),'ms-handwerk.jpg');
      const resp=await fetch('https://graph.facebook.com/v21.0/'+page+'/photos',{method:'POST',body:form});
      const data=await resp.json();if(!resp.ok||data.error)throw new Error(data.error?.message||'Meta API error');
      results.push('✅ Facebook: Zveřejněno ('+(data.id||data.post_id||'OK')+')');
    }catch(e){results.push('❌ Facebook: '+String(e.message||'API chyba').slice(0,250));}
    const ig=String(env.META_IG_USER_ID||'').trim();
    if(!ig)results.push('⚠️ Instagram: Chybí META_IG_USER_ID v Railway');
    else if(!token)results.push('⚠️ Instagram: Chybí META_PAGE_ACCESS_TOKEN v Railway');
    else if(!post.photoBuffer)results.push('⚠️ Instagram: K publikaci je potřeba fotografie');
    else try{
      const meta=await telegramApi(String(env.TELEGRAM_BOT_TOKEN),'getFile',{file_id:post.photoFileId});
      const dl=await fetch('https://api.telegram.org/file/bot'+String(env.TELEGRAM_BOT_TOKEN)+'/'+meta.file_path);
      if(!dl.ok)throw new Error('Photo download HTTP '+dl.status);
      const bytes=Buffer.from(await dl.arrayBuffer());
      const upload=await fetch('https://graph.facebook.com/v21.0/'+ig+'/media',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({caption:post.body,image_url:'https://api.telegram.org/file/bot'+String(env.TELEGRAM_BOT_TOKEN)+'/'+meta.file_path,access_token:token})});
      const u=await upload.json();if(!upload.ok||u.error||!u.id)throw new Error(u.error?.message||'IG media create failed');
      const pub=await fetch('https://graph.facebook.com/v21.0/'+ig+'/media_publish',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({creation_id:u.id,access_token:token})});
      const p=await pub.json();if(!pub.ok||p.error)throw new Error(p.error?.message||'IG publish failed');
      results.push('✅ Instagram: Zveřejněno ('+(p.id||'OK')+')');
    }catch(e){results.push('❌ Instagram: '+String(e.message||'API chyba').slice(0,250));}
    return results;
  };
  const publishGoogle=async post=>{
    const results=[],account=String(env.GOOGLE_BUSINESS_ACCOUNT_ID||'').trim(),location=String(env.GOOGLE_LOCATION_ID||'').trim();
    for(const [key,val] of [['GOOGLE_BUSINESS_ACCOUNT_ID',account],['GOOGLE_LOCATION_ID',location],['GOOGLE_REFRESH_TOKEN',env.GOOGLE_REFRESH_TOKEN],['GOOGLE_CLIENT_ID',env.GOOGLE_CLIENT_ID],['GOOGLE_CLIENT_SECRET',env.GOOGLE_CLIENT_SECRET]])if(!String(val||'').trim())return ['⚠️ Google: Chybí '+key+' v Railway'];
    try{
      const tokenResp=await fetch('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:env.GOOGLE_CLIENT_ID,client_secret:env.GOOGLE_CLIENT_SECRET,refresh_token:env.GOOGLE_REFRESH_TOKEN,grant_type:'refresh_token'})});
      const td=await tokenResp.json();if(!tokenResp.ok||!td.access_token)throw new Error(td.error_description||td.error||'OAuth refresh failed');
      const url='https://mybusiness.googleapis.com/v4/accounts/'+account+'/locations/'+location+'/localPosts';
      const resp=await fetch(url,{method:'POST',headers:{Authorization:'Bearer '+td.access_token,'Content-Type':'application/json'},body:JSON.stringify({languageCode:'de',summary:post.body,callToAction:{actionType:'CALL',url:'tel:+4917636336476'},topicType:'STANDARD'})});
      const data=await resp.json();if(!resp.ok)throw new Error(data.error?.message||'Google Local Post API error');
      results.push('✅ Google Profil: Zveřejněno');
    }catch(e){results.push('❌ Google: '+String(e.message||'API chyba').slice(0,250));}
    return results;
  };
  const publishTikTok=async post=>{
    if(!env.TIKTOK_ACCESS_TOKEN)return ['⚠️ TikTok: Chybí TIKTOK_ACCESS_TOKEN v Railway'];
    if(!post.photoBuffer)return ['⚠️ TikTok: K vytvoření videa je potřeba fotografie'];
    try{
      const {spawn}=require('child_process'),fs=require('fs'),os=require('os'),path=require('path');
      const meta=await telegramApi(String(env.TELEGRAM_BOT_TOKEN),'getFile',{file_id:post.photoFileId});
      const dl=await fetch('https://api.telegram.org/file/bot'+String(env.TELEGRAM_BOT_TOKEN)+'/'+meta.file_path);
      if(!dl.ok)throw new Error('Photo download HTTP '+dl.status);
      const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ms-tiktok-')),img=path.join(dir,'source.jpg'),mp4=path.join(dir,'clip.mp4');
      fs.writeFileSync(img,post.photoBuffer);
      await new Promise((resolve,reject)=>{const ff=spawn('ffmpeg',['-y','-loop','1','-i',img,'-t','10','-vf','scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920','-r','30','-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart',mp4]);let err='';ff.stderr.on('data',d=>err+=d);ff.on('error',reject);ff.on('close',code=>code===0?resolve():reject(new Error('FFmpeg failed: '+err.slice(-300))));});
      const video=fs.readFileSync(mp4),init=await fetch('https://open.tiktokapis.com/v2/post/publish/video/init/',{method:'POST',headers:{Authorization:'Bearer '+env.TIKTOK_ACCESS_TOKEN,'Content-Type':'application/json; charset=UTF-8'},body:JSON.stringify({post_info:{title:post.body.slice(0,150),privacy_level:'PUBLIC_TO_EVERYONE',disable_duet:true,disable_comment:false,disable_stitch:true,video_cover_timestamp_ms:1000},source_info:{source:'FILE_UPLOAD',video_size:video.length,chunk_size:video.length,total_chunk_count:1}})});
      const idata=await init.json();if(!init.ok||idata.error?.code!=='ok'||!idata.data?.upload_url)throw new Error(idata.error?.message||idata.error?.code||'TikTok init failed');
      const put=await fetch(idata.data.upload_url,{method:'PUT',headers:{'Content-Type':'video/mp4','Content-Range':'bytes 0-'+(video.length-1)+'/'+video.length,'Content-Length':String(video.length)},body:video});
      if(!put.ok)throw new Error('TikTok upload HTTP '+put.status);
      fs.rmSync(dir,{recursive:true,force:true});return ['✅ TikTok: Video odesláno k publikaci (TikTok může provést moderaci)'];
    }catch(e){return ['❌ TikTok: '+String(e.message||'API chyba').slice(0,250)];}
  };
  const publishTargets=async(id,target)=>{
    const post=pendingPosts.get(id);if(!post)return '⚠️ Návrh už není v dočasné frontě (restart bota/fronta vypršela).';
    let results=[];
    if(target==='publish_all'||target==='publish_meta')results.push(...await publishMeta(post));
    if(target==='publish_all'||target==='publish_google')results.push(...await publishGoogle(post));
    if(target==='publish_all'||target==='publish_tiktok')results.push(...await publishTikTok(post));
    return 'VÝSLEDEK PUBLIKOVÁNÍ · MS HANDWERK & SERVICE\n'+results.join('\n');
  };
  const approvalKeyboard=postKeyboard;

  const token=String(env.TELEGRAM_BOT_TOKEN||'').trim();
  const secret=String(env.TELEGRAM_WEBHOOK_SECRET||'').trim();
  const configuredChat=String(env.TELEGRAM_CHAT_ID||'').trim();
  const host=String(env.RAILWAY_PUBLIC_DOMAIN||'homestro-ai-api-fixed-current-production.up.railway.app')
    .replace(/^https?:\\/\\//,'').replace(/\\/$/,'');
  if(!token||!secret) {
    console.log('[telegram] DISABLED '+JSON.stringify({tokenConfigured:Boolean(token),webhookSecretConfigured:Boolean(secret)}));
    return false;
  }
  const webhookUrl='https://'+host+'/webhooks/telegram';
  const sendPhoto=async(chatId,photo,caption,replyMarkup)=>{
    const form=new FormData();
    form.append('chat_id',String(chatId));
    form.append('photo',new Blob([photo],{type:'image/png'}),'homestro-banner.png');
    form.append('caption',String(caption||'').slice(0,1000));
    if(replyMarkup)form.append('reply_markup',JSON.stringify(replyMarkup));
    const response=await fetch('https://api.telegram.org/bot'+token+'/sendPhoto',{method:'POST',body:form,signal:AbortSignal.timeout(60000)});
    const data=await response.json();
    if(!response.ok||data.ok!==true)throw new Error('TELEGRAM_SEND_PHOTO_FAILED');
    return data.result;
  };
  const sendVideo=async(chatId,video,caption,replyMarkup)=>{
    const form=new FormData();
    form.append('chat_id',String(chatId));
    form.append('video',new Blob([video],{type:'video/mp4'}),'homestro-story-15s.mp4');
    form.append('caption',String(caption||'').slice(0,1000));
    form.append('supports_streaming','true');
    if(replyMarkup)form.append('reply_markup',JSON.stringify(replyMarkup));
    const response=await fetch('https://api.telegram.org/bot'+token+'/sendVideo',{method:'POST',body:form,signal:AbortSignal.timeout(90000)});
    const data=await response.json();
    if(!response.ok||data.ok!==true)throw new Error('TELEGRAM_SEND_VIDEO_FAILED');
    return data.result;
  };
  const send=async(chatId,text,replyMarkup)=>{
    const value=String(text||'').slice(0,MAX_MESSAGE_LENGTH);
    try{
      await telegramApi(token,'sendMessage',{chat_id:String(chatId),text:value,disable_web_page_preview:true,...(replyMarkup?{reply_markup:replyMarkup}:{})});
      console.log('[telegram] SEND_OK '+JSON.stringify({length:value.length,keyboard:Boolean(replyMarkup)}));
      return true;
    } catch(error) {
      console.warn('[telegram] SEND_FAILED '+String(error?.message||'SEND_FAILED'));
      return false;
    }
  };
  app.post('/webhooks/telegram',async(req,res)=>{
    if(req.get('x-telegram-bot-api-secret-token')!==secret)return res.sendStatus(401);
    const message=req.body?.message;
    res.sendStatus(200);
    const callback=req.body?.callback_query;
    if(callback?.message?.chat?.id&&typeof callback.data==='string') {
      const callbackChatId=String(callback.message.chat.id),data=callback.data;
      void (async()=>{
        if(configuredChat&&callbackChatId!==configuredChat){await telegramApi(token,'answerCallbackQuery',{callback_query_id:callback.id,text:'Kein Zugriff',show_alert:true});return;}
        await telegramApi(token,'answerCallbackQuery',{callback_query_id:callback.id,text:'Verarbeite…'});
        const match=data.match(/^(publish_all|publish_meta|publish_google|publish_tiktok|discard_post|regen_post):([a-z0-9]+)$/i);
        if(!match){await send(callbackChatId,'Unbekannte Aktion.');return;}
        const action=match[1],id=match[2],post=pendingPosts.get(id);
        if(action==='discard_post'){pendingPosts.delete(id);await send(callbackChatId,'❌ Návrh byl zahozen.');return;}
        if(!post){await send(callbackChatId,'⚠️ Návrh už není v dočasné frontě. Pošli fotku nebo popis znovu.');return;}
        if(action==='regen_post'){
          const apiKey=String(env.OPENAI_API_KEY||'').trim();
          if(!apiKey){await send(callbackChatId,'⚠️ Chybí OPENAI_API_KEY v Railway; text nelze přegenerovat.');return;}
          const response=await fetch('https://api.openai.com/v1/chat/completions',{method:'POST',headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json'},body:JSON.stringify({model:'gpt-4o-mini',temperature:0.55,max_tokens:900,messages:[
            {role:'system',content:'Schreibe einen neuen, aufmerksamkeitsstarken deutschen Social-Media-Beitrag für MS Handwerk & Service in Kempten (Allgäu). Erlaubte Leistungen: Dachreinigung, Terrassenverlegung, Haus- und Gartenservice. Keine Malerarbeiten, keine erfundenen Projektangaben, Preise oder Garantien. Nenne Kontakt 0176 36336476 und lokale Hashtags. Gib nur den fertigen Beitrag zurück.'},
            {role:'user',content:'Formuliere diesen Beitrag neu, ohne Fakten hinzuzufügen:\\n\\n'+post.body}
          ]}),signal:AbortSignal.timeout(25000)});
          const result=await response.json();
          if(!response.ok||!result.choices?.[0]?.message?.content)throw new Error(result.error?.message||'OpenAI Regenerierung fehlgeschlagen');
          post.body=String(result.choices[0].message.content).slice(0,MAX_MESSAGE_LENGTH);
          pendingPosts.set(id,post);
          await send(callbackChatId,'🔄 NEUER ENTWURF · MS HANDWERK & SERVICE\\n\\n'+post.body,postKeyboard(id));
          return;
        }
        const result=await publishTargets(id,action);
        await send(callbackChatId,result);
      })().catch(error=>{console.warn('[telegram] CALLBACK_IGNORED '+String(error?.message||'FAILED'));void send(callbackChatId,'❌ Aktion fehlgeschlagen: '+String(error?.message||'unbekannter Fehler').slice(0,300));});
      return;
    }
    const hasText=typeof message?.text==='string'&&message.text.trim().length>0;
    const hasPhoto=Array.isArray(message?.photo)&&message.photo.length>0;
    if(!message?.chat?.id||(!hasText&&!hasPhoto)) {
      console.log('[telegram] UPDATE_IGNORED '+JSON.stringify({hasMessage:Boolean(message),hasText,hasPhoto}));
      return;
    }
    const chatId=String(message.chat.id),text=(hasText?message.text:(message.caption||'')).trim();
    const commandForLog=text.split(/\\s+/)[0].split('@')[0].toLowerCase();
    const chatAuthorized=!configuredChat||chatId===configuredChat;
    console.log('[telegram] MESSAGE_RECEIVED '+JSON.stringify({command:commandForLog,chatAuthorized,textLength:text.length}));
    void (async()=>{
      if(configuredChat&&chatId!==configuredChat){await send(chatId,'Kein Zugriff auf diesen Homestro-Bot.');return;}
      if(!configuredChat) {
        if(/^\\/(start|whoami)(?:\\s|$)/i.test(text)) {
          await send(chatId,'Telegram-Webhook funktioniert. Deine Chat-ID lautet: '+chatId+
            '\\nTrage diese Zahl als TELEGRAM_CHAT_ID in Railway ein und starte den Dienst neu.');
        }
        return;
      }
      const command=text.split(/\\s+/)[0].split('@')[0].toLowerCase();
      const splitAt=text.indexOf(' '),argument=splitAt<0?'':text.slice(splitAt+1).trim();
      if(['/start','/help'].includes(command)) {
        await send(chatId,'MS Handwerk & Service · Marketing-Assistent\\nSende ein Foto von einer Baustelle (mit oder ohne Text) oder beschreibe kurz die ausgeführte Arbeit. Ich analysiere das Bild und erstelle einen fertigen deutschen Facebook-/Instagram-Beitrag.\\n/reklama <Thema> – Werbetext\\n/report – Pilotstatus\\n/inzerat – Kleinanzeigen-Entwürfe');
        return;
      }
      if(command==='/inzerat') {
        await send(chatId,'MS HANDWERK & SERVICE · KLEINANZEIGEN\\n\\nAlte Anzeigen bitte nach deiner Prüfung selbst entfernen und diese Texte anschließend neu einstellen. Es wird nichts automatisch gelöscht oder veröffentlicht.\\n\\n'+buildKleinanzeigenDrafts());
        return;
      }
      if(command==='/test_video') {
        if(typeof createLocalTestVideo!=='function') {
          await send(chatId,'Lokální video test není v tomto nasazení dostupný.');
          return;
        }
        if(testVideoRunning) {
          await send(chatId,'Testovací video se již vytváří. Počkej na dokončení.');
          return;
        }
        testVideoRunning=true;
        try {
          await send(chatId,'Spouštím bezplatný lokální test: 6 testovacích PNG → FFmpeg → vertikální MP4. Bez OpenAI, Shopify a publikování.');
          const result=await createLocalTestVideo();
          await sendVideo(chatId,result.video,'HOMESTRO · LOKÁLNÍ TEST · 9:16 · 15 SEKUND');
          const s=result.stats||{};
          await send(chatId,[
            'FFMPEG TEST · TECHNICKÝ VÝSLEDEK',
            'Lokální obrázky: '+(s.imagesGenerated??6)+'/6',
            'Zápis do temp složky: '+(s.writable?'OK':'NEOVĚŘENO'),
            'Soubor: '+(s.sizeBytes??0)+' B',
            'Délka: '+(s.durationSeconds??'n/a')+' s',
            'Rozlišení: '+(s.width??'n/a')+' × '+(s.height??'n/a'),
            'Kodek: '+(s.codec??'n/a'),
            'Pixel format: '+(s.pixelFormat??'n/a'),
            'Placená generace: NE · 0 USD',
            'Shopify import / publikování: NE'
          ].join('\\n'));
          console.log('[telegram] TEST_VIDEO_SUCCESS '+JSON.stringify(s));
        } catch(error) {
          console.warn('[telegram] TEST_VIDEO_FAILED '+String(error?.message||'FAILED'));
          await send(chatId,'Lokální testovací video selhalo: '+String(error?.message||'TEST_VIDEO_FAILED'));
        } finally {
          testVideoRunning=false;
        }
        return;
      }
      if(command==='/status'||command==='/report') {
        const status=await getStatus?.()||{};
        await send(chatId,statusText(status));
        return;
      }
      if(['/banner','/banner_confirm','/werbung','/facebook','/google','/tiktok'].includes(command)) {
        await send(chatId,'Shopify-Produktmarketing ist deaktiviert. Sende ein Foto oder beschreibe eine Arbeit von MS Handwerk & Service; ich erstelle den passenden Social-Media-Beitrag.');
        return;
      }
      let aiPrompt=text.slice(0,3000);
      if(command==='/reklama') {
        if(!argument){await send(chatId,'Verwendung: /reklama <Dienstleistung oder Arbeitsbeschreibung>, z. B. /reklama Dachreinigung in Kempten');return;}
        aiPrompt='Erstelle einen fertigen deutschen Facebook- und Instagram-Werbebeitrag für MS Handwerk & Service zum Thema: '+argument+'. Hauptleistungen: Dachreinigung, Terrassenverlegung sowie Haus- und Gartenservice. Standort Kempten und Allgäu. Keine erfundenen Preise, Bewertungen oder Garantien. CTA: Kostenlose Besichtigung anfragen – Telefon/WhatsApp 0176 36336476. Hashtags #Kempten #Allgäu #Handwerk #Dachreinigung #Terrassenbau #Gartenservice. Gib nur den fertigen Beitrag aus.';
      }
      const apiKey=String(env.OPENAI_API_KEY||'').trim();
      if(apiKey) {
        try {
          const photoDataUrl=hasPhoto?await fetchTelegramPhotoDataUrl(token,message.photo):null;\n          const photoBuffer=photoDataUrl?Buffer.from(photoDataUrl.split(',')[1],'base64'):null;
          const userContent=[{type:'text',text:aiPrompt||'Erstelle einen passenden Social-Media-Beitrag zu diesem Baustellenfoto.'}];
          if(photoDataUrl)userContent.push({type:'image_url',image_url:{url:photoDataUrl}});
          if(memoryPool&&await memoryReady) {
            try { await memoryPool.query("INSERT INTO telegram_chat_memory(chat_id,role,content) VALUES($1,'user',$2)",[chatId,(hasPhoto?'[Baustellenfoto] ':'')+aiPrompt.slice(0,3000)]); }
            catch(memoryError) { console.warn('[telegram] MEMORY_WRITE_FAILED '+String(memoryError?.message||'DATABASE_ERROR')); }
          }
          const response=await fetch('https://api.openai.com/v1/chat/completions',{
            method:'POST',
            headers:{'Authorization':'Bearer '+apiKey,'Content-Type':'application/json'},
            body:JSON.stringify({
              model:'gpt-4o-mini',
              temperature:0.3,
              max_tokens:900,
              messages:[
                {role:'system',content:'Du bist ein erfahrener Marketing-Spezialist für MS Handwerk & Service in Kempten (Allgäu), Deutschland. Unsere Hauptleistungen sind Dachreinigung, Terrassenverlegung sowie Haus- und Gartenservice. Wenn der Nutzer ein Arbeitsfoto (mit oder ohne Bildunterschrift) oder eine kurze Beschreibung einer erledigten Arbeit sendet, analysiere das Foto und erstelle sofort einen fertigen, aufmerksamkeitsstarken Werbebeitrag für Facebook und Instagram auf Deutsch. Nur wenn ausdrücklich darum gebeten wird, schreibe auf Tschechisch. Der Beitrag enthält immer: eine überzeugende Überschrift für Hausbesitzer im Allgäu; einen kurzen, bildbezogenen Text über Qualität, Zuverlässigkeit und saubere Arbeit, ohne Details zu erfinden, die auf dem Foto oder in der Beschreibung nicht erkennbar sind; eine klare CTA „Kostenlose Besichtigung anfragen“ mit Kontakt über WhatsApp/Telefon 0176 36336476 in Kempten und Umgebung; und die Hashtags #Kempten #Allgäu #Handwerk #Dachreinigung #Terrassenbau #Gartenservice. Gib ausschließlich den fertigen kopierbaren Beitrag aus, ohne Vorrede oder Erklärungen. Erfinde keine Preise, Garantien, Kundenbewertungen oder abgeschlossenen Arbeitsschritte. Wenn das Bild die Leistung nicht eindeutig zeigt, formuliere neutral und erfinde nichts. Shopify, Homestro und Produktsuche sind für diesen Bot nicht relevant.'},
                {role:'user',content:userContent}
              ]
            }),
            signal:AbortSignal.timeout(20000)
          });
          const payload=await response.json();
          const answer=payload?.choices?.[0]?.message?.content;
          if(!response.ok||!answer) {
            const providerError=payload?.error||{};
            const detail=String(providerError.message||'No response content').replace(/[\\r\\n]+/g,' ').slice(0,500);
            const code=String(providerError.code||providerError.type||'unknown').slice(0,100);
            const failure=new Error('OPENAI_HTTP_'+response.status+' '+code+': '+detail);
            failure.httpStatus=response.status; failure.providerCode=code;
            throw failure;
          }
          if(memoryPool&&await memoryReady) {
            try {
              await memoryPool.query("INSERT INTO telegram_chat_memory(chat_id,role,content) VALUES($1,'assistant',$2)",[chatId,String(answer).slice(0,MAX_MESSAGE_LENGTH)]);
              await memoryPool.query("DELETE FROM telegram_chat_memory WHERE chat_id=$1 AND id NOT IN (SELECT id FROM telegram_chat_memory WHERE chat_id=$1 ORDER BY id DESC LIMIT 80)",[chatId]);
            } catch(memoryError) { console.warn('[telegram] MEMORY_SAVE_FAILED '+String(memoryError?.message||'DATABASE_ERROR')); }
          }
          const postId=savePending(chatId,String(answer).slice(0,MAX_MESSAGE_LENGTH),photoBuffer,'user',hasPhoto?message.photo[message.photo.length-1].file_id:null);
          await send(chatId,'SCHVÁLIT PŘÍSPĚVEK · MS HANDWERK & SERVICE\\n\\n'+String(answer).slice(0,MAX_MESSAGE_LENGTH)+'\\n\\nNávrh je uložen do dočasné fronty. Vyber publikování:',postKeyboard(postId));
        } catch(error) {
          console.warn('[telegram] AI_REPLY_FAILED '+JSON.stringify({httpStatus:error?.httpStatus||null,providerCode:error?.providerCode||null,message:String(error?.message||'AI_REPLY_FAILED').slice(0,600)}));
          if(command==='/reklama') {
            await send(chatId,msHandwerkAdDraft(argument)+'\\\\n\\\\nOpenAI odpověď selhala: '+String(error?.message||'neznámá chyba')+'. Toto je bezpečný šablonový návrh.');
          } else {
            await send(chatId,'Zprávu jsem přijal, ale OpenAI API vrátilo chybu: '+String(error?.message||'neznámá chyba')+'. /report funguje nezávisle na OpenAI.');
          }
        }
      } else {
        await send(chatId,'AI odpovědi nejsou aktivní: v této službě chybí OPENAI_API_KEY.');
      }
    })().catch(error=>console.warn('[telegram] COMMAND_FAILED '+String(error?.message||'COMMAND_FAILED')));
  });
  // Daily German post draft at 16:30 Europe/Berlin; durable PostgreSQL day-lock prevents duplicate generation.
  if(configuredChat&&env.DATABASE_URL) {
    try {
      const {Pool}=require('pg');
      const dailyPool=new Pool({connectionString:env.DATABASE_URL,max:1,connectionTimeoutMillis:10000,query_timeout:15000});
      dailyPool.on('error',()=>console.warn('[telegram] DAILY_POST_DATABASE_CONNECTION_ERROR'));
      const dailyServices=['Dachreinigung','Terrassenverlegung','Haus- und Gartenservice'];
      const dailyTick=async()=>{
        try{
          const now=new Date(),parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now);
          const val=k=>parts.find(p=>p.type===k)?.value,day=val('year')+'-'+val('month')+'-'+val('day');
          if(val('hour')!=='16'||val('minute')!=='30')return;
          await dailyPool.query("CREATE TABLE IF NOT EXISTS telegram_daily_post_schedule (post_date date PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(), post_id text, status text NOT NULL DEFAULT 'generated')");
          const lock=await dailyPool.query("INSERT INTO telegram_daily_post_schedule(post_date,status) VALUES($1,'generating') ON CONFLICT(post_date) DO NOTHING RETURNING post_date",[day]);
          if(!lock.rowCount)return;
          const topic=dailyServices[Math.floor(Date.now()/86400000)%dailyServices.length];
          let body='Sie suchen zuverlässige Unterstützung in Kempten und Umgebung? MS Handwerk & Service übernimmt '+topic+'. Saubere Ausführung, sorgfältige Arbeit und persönliche Abstimmung. Jetzt kostenlose Besichtigung anfragen: 0176 36336476 (Telefon / WhatsApp). #Kempten #Allgäu #Handwerk #Renovierung #Hausservice';
          const key=String(env.OPENAI_API_KEY||'').trim();
          if(key)try{
            const ai=await fetch('https://api.openai.com/v1/chat/completions',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({model:'gpt-4o-mini',temperature:0.4,max_tokens:600,messages:[{role:'system',content:'Schreibe einen prägnanten, aufmerksamkeitsstarken deutschen Social-Media-Beitrag für MS Handwerk & Service in Kempten. Erlaubte Themen: Vinyl/Laminat, Küchen-/Möbelmontage, Reparaturen/Spachteln, Wohnungsrenovierung, Terrassen. Keine Malerarbeiten, keine erfundenen Details, Preise oder Garantien. CTA kostenlose Besichtigung, Telefon/WhatsApp 0176 36336476, lokale Hashtags. Nur fertiger Post.'},{role:'user',content:'Tagesbeitrag zum Thema '+topic}]}),signal:AbortSignal.timeout(20000)});
            const d=await ai.json();if(ai.ok&&d.choices?.[0]?.message?.content)body=d.choices[0].message.content;
          }catch(e){console.warn('[telegram] DAILY_OPENAI_FALLBACK '+String(e.message||'AI_ERROR'));}
          const id=savePending(configuredChat,body,null,'daily');
          const sent=await send(configuredChat,'📅 TAGESBEITRAG · '+day+' · MS HANDWERK & SERVICE\\n\\n'+body+'\\n\\nMit 1 Klick freigeben:',postKeyboard(id));
          await dailyPool.query("UPDATE telegram_daily_post_schedule SET post_id=$2,status=$3 WHERE post_date=$1",[day,id,sent?'pending_approval':'telegram_send_failed']);
          console.log('[telegram] DAILY_POST_CREATED '+JSON.stringify({day,postId:id,telegramSent:sent,topic}));
        }catch(e){console.warn('[telegram] DAILY_POST_TICK_FAILED '+String(e.message||'FAILED'));}
      };
      void dailyTick();const dailyTimer=setInterval(()=>void dailyTick(),60000);dailyTimer.unref?.();
      console.log('[telegram] DAILY_POST_SCHEDULE_ENABLED '+JSON.stringify({time:'16:30',timezone:'Europe/Berlin',database:true}));
    }catch(e){console.warn('[telegram] DAILY_POST_SCHEDULE_DISABLED '+String(e.message||'DATABASE_UNAVAILABLE'));}
  }
  // Durable 14-day reminder: PostgreSQL stores the due date so restarts do not reset the interval.
  if(configuredChat&&env.DATABASE_URL) {
    try {
      const {Pool}=require('pg');
      const reminderPool=new Pool({connectionString:env.DATABASE_URL,max:1,connectionTimeoutMillis:10000,query_timeout:15000});
      reminderPool.on('error',()=>console.warn('[telegram] REMINDER_DATABASE_CONNECTION_ERROR'));
      const key='ms_handwerk_kleinanzeigen_14d';
      const tick=async()=>{
        const client=await reminderPool.connect();
        try {
          await client.query('BEGIN');
          await client.query("CREATE TABLE IF NOT EXISTS telegram_reminder_schedule (reminder_key text PRIMARY KEY,next_due_at timestamptz NOT NULL,updated_at timestamptz NOT NULL DEFAULT now())");
          await client.query("INSERT INTO telegram_reminder_schedule(reminder_key,next_due_at) VALUES($1,now()+interval '14 days') ON CONFLICT(reminder_key) DO NOTHING",[key]);
          const due=await client.query("SELECT next_due_at FROM telegram_reminder_schedule WHERE reminder_key=$1 AND next_due_at<=now() FOR UPDATE SKIP LOCKED",[key]);
          if(due.rows.length) {
            const drafts=kleinanzeigenDrafts();
            const message='ERINNERUNG · KLEINANZEIGEN · MS HANDWERK & SERVICE\\nEs ist Zeit, deine alten Anzeigen zu prüfen, selbst zu löschen und die folgenden frischen Varianten neu einzustellen. Der Bot löscht und veröffentlicht nichts automatisch.\\n\\n'+drafts.join('\\n\\n━━━━━━━━━━━━━━━━\\n\\n');
            const sent=await send(configuredChat,message);
            if(sent)await client.query("UPDATE telegram_reminder_schedule SET next_due_at=GREATEST(next_due_at+interval '14 days',now()+interval '14 days'),updated_at=now() WHERE reminder_key=$1",[key]);
          }
          await client.query('COMMIT');
        } catch(error) {
          await client.query('ROLLBACK').catch(()=>{});
          console.warn('[telegram] REMINDER_TICK_FAILED '+String(error?.message||'DATABASE_OR_SEND_FAILED'));
        } finally {client.release();}
      };
      void tick();
      const reminderTimer=setInterval(()=>void tick(),5*60*1000);
      reminderTimer.unref?.();
      console.log('[telegram] KLEINANZEIGEN_REMINDER_ENABLED '+JSON.stringify({intervalDays:14,durable:true}));
    } catch(error) {console.warn('[telegram] KLEINANZEIGEN_REMINDER_DISABLED '+String(error?.message||'DATABASE_UNAVAILABLE'));}
  } else {
    console.log('[telegram] KLEINANZEIGEN_REMINDER_DISABLED '+JSON.stringify({chatConfigured:Boolean(configuredChat),databaseConfigured:Boolean(env.DATABASE_URL)}));
  }
  void telegramApi(token,'setWebhook',{url:webhookUrl,secret_token:secret,allowed_updates:['message','callback_query']})
    .then(()=>console.log('[telegram] WEBHOOK_REGISTERED '+JSON.stringify({url:webhookUrl,chatRestrictionConfigured:Boolean(configuredChat)})))
    .catch(error=>console.warn('[telegram] WEBHOOK_SETUP_FAILED '+String(error?.message||'SET_WEBHOOK_FAILED')));
  return true;
}

function buildKleinanzeigenDrafts(cycle){return kleinanzeigenDrafts(cycle).join('\\n\\n');}

module.exports={registerTelegramBot,buildKleinanzeigenDrafts,kleinanzeigenDrafts};
