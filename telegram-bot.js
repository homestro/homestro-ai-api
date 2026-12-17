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

  // Telegram may return octet-stream or an inaccurate header. Prefer the actual file extension.
  const extension=filePath.toLowerCase().match(/\\.(jpg|jpeg|png|webp)$/)?.[1];
  const extensionMime=extension==='png'?'image/png':extension==='webp'?'image/webp':'image/jpeg';
  const headerMime=String(response.headers.get('content-type')||'').split(';')[0].trim().toLowerCase();
  const acceptedHeader=/^(image\\/(jpeg|png|webp)|application\\/octet-stream)$/i.test(headerMime);
  if(!acceptedHeader&&!extension)throw new Error('TELEGRAM_PHOTO_MIME_UNSUPPORTED');
  const mime=extensionMime;
  return 'data:'+mime+';base64,'+bytes.toString('base64');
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
      const {Pool}=require('pg');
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
  let testVideoRunning=false;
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
      const callbackChatId=String(callback.message.chat.id);
      void (async()=>{
        if(!configuredChat||callbackChatId===configuredChat)await send(callbackChatId,'Shopify-Funktionen sind deaktiviert. Sende ein Arbeitsfoto oder eine kurze Beschreibung für MS Handwerk & Service.');
        await telegramApi(token,'answerCallbackQuery',{callback_query_id:callback.id});
      })().catch(error=>console.warn('[telegram] CALLBACK_IGNORED '+String(error?.message||'FAILED')));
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
          const photoDataUrl=hasPhoto?await fetchTelegramPhotoDataUrl(token,message.photo):null;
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
              max_tokens:500,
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
          await send(chatId,String(answer).slice(0,MAX_MESSAGE_LENGTH));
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
