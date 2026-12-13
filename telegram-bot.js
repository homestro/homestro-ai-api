'use strict';

const MAX_MESSAGE_LENGTH=3900;
const clean=value=>String(value||'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();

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
  ].join('\n');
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
  ].join('\\n');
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
    const text=[intro,item.body,'Einsatzgebiet: '+(item.zip==='87435'?'Kempten 87435 und Umgebung':item.zip==='87437'?'Kempten 87437 und Umgebung':'Kempten 87439 und Umgebung')+'.','MS Handwerk & Service','Saubere und zuverlässige Arbeit · faire Preise · kostenlose Besichtigung nach Absprache.','Kontakt: 0176 36336476 (Telefon / WhatsApp).','Bitte senden Sie Ihre Anfrage mit Ort, kurzer Beschreibung und – wenn möglich – Fotos.'].join('\n\n');
    return 'ANZEIGE '+(index+1)+' · '+item.service+'\nTitel: '+title+'\n\n'+text;
  });
}

function buildKleinanzeigenDrafts() {
  const variants = [
    {
      zip: '87435',
      service: 'Küchenmontage & Möbelaufbau',
      title: 'Küchenmontage und Möbelaufbau in Kempten – zuverlässig & sauber',
      body: 'Sie benötigen Unterstützung beim Aufbau Ihrer Möbel oder bei der Montage Ihrer Küche? MS Handwerk & Service unterstützt Sie in Kempten (87435) und Umgebung. Sorgfältiger Möbelaufbau, Montagearbeiten und praktische Hilfe rund um Küche und Haushalt.\n\nZuverlässige Ausführung, faire Preise und kostenlose Besichtigung nach Absprache.\n\nJetzt unverbindlich anfragen: 0176 36336476 – gerne auch per WhatsApp.'
    },
    {
      zip: '87437',
      service: 'Hausmeisterservice & Kleinreparaturen',
      title: 'Hausmeisterservice und Kleinreparaturen – Kempten 87437',
      body: 'Kleine Reparatur offen oder Hilfe rund um Haus und Wohnung gesucht? MS Handwerk & Service ist in Kempten (87437) und im Allgäu für Sie da. Wir übernehmen ausgewählte Kleinreparaturen, Ausbesserungen, Silikonfugen sowie praktische Arbeiten im und am Haus.\n\nSaubere Arbeit, faire Preise und eine kostenlose Besichtigung nach Absprache.\n\nKontakt: 0176 36336476 (Telefon / WhatsApp).'
    },
    {
      zip: '87439',
      service: 'Renovierung & Bodenverlegen',
      title: 'Renovierung, Laminat und Vinyl verlegen in Kempten (87439)',
      body: 'Sie möchten einen Raum auffrischen oder einen neuen Boden verlegen lassen? MS Handwerk & Service hilft in Kempten (87439) und Umgebung bei Renovierungen, Laminat- und Vinylverlegung, Sockelleisten und Ausbesserungen.\n\nPersönliche Absprache, zuverlässige Ausführung und faire Preise. Kostenlose Besichtigung nach Absprache.\n\nRufen Sie an oder schreiben Sie per WhatsApp: 0176 36336476.'
    }
  ];
  return ['MS HANDWERK & SERVICE · KLEINANZEIGEN · ENTWÜRFE', 'Erst den alten Eintrag manuell löschen, dann einen passenden neuen Eintrag einstellen. Keine automatische Anmeldung oder Veröffentlichung.', ...variants.flatMap((v,i)=>[
    '', (i+1)+'. '+v.service+' · PLZ '+v.zip, 'TITEL: '+v.title, 'TEXT:', v.body
  ])].join('\\n');
}

async function startKleinanzeigenReminder({env,send,chatId}) {
  if(!String(env.DATABASE_URL||'').trim() || !chatId) {
    console.log('[telegram] KLEINANZEIGEN_REMINDER_DISABLED '+JSON.stringify({databaseConfigured:Boolean(env.DATABASE_URL),chatConfigured:Boolean(chatId)}));
    return null;
  }
  let pool;
  try {
    const {Pool}=require('pg');
    pool=new Pool({connectionString:env.DATABASE_URL,max:1,connectionTimeoutMillis:5000,query_timeout:10000});
    await pool.query("CREATE TABLE IF NOT EXISTS ms_handwerk_kleinanzeigen_reminder (id smallint PRIMARY KEY CHECK(id=1), next_due_at timestamptz NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())");
  } catch(error) {
    console.warn('[telegram] KLEINANZEIGEN_REMINDER_DB_UNAVAILABLE '+String(error?.message||'DB_ERROR'));
    try{await pool?.end();}catch{}
    return null;
  }
  const check=async()=>{
    const client=await pool.connect();
    try {
      await client.query('BEGIN');
      const lock=await client.query("SELECT pg_try_advisory_xact_lock(741903140214) AS locked");
      if(!lock.rows[0]?.locked){await client.query('ROLLBACK');return;}
      await client.query("INSERT INTO ms_handwerk_kleinanzeigen_reminder(id,next_due_at) VALUES(1,now()+interval '14 days') ON CONFLICT(id) DO NOTHING");
      const due=await client.query("SELECT next_due_at<=now() AS due FROM ms_handwerk_kleinanzeigen_reminder WHERE id=1 FOR UPDATE");
      if(!due.rows[0]?.due){await client.query('COMMIT');return;}
      await client.query('COMMIT');
      await telegramApi(String(env.TELEGRAM_BOT_TOKEN),'sendMessage',{
        chat_id:String(chatId),text:'ERINNERUNG · KLEINANZEIGEN\nEs ist Zeit, alte MS-Handwerk-Inserate manuell zu entfernen und mit frischen Texten neu einzustellen. Bitte keine identischen Doppelanzeigen veröffentlichen.\n\n'+buildKleinanzeigenDrafts(),
        disable_web_page_preview:true
      });
      await pool.query("UPDATE ms_handwerk_kleinanzeigen_reminder SET next_due_at=now()+interval '14 days',updated_at=now() WHERE id=1");
      console.log('[telegram] KLEINANZEIGEN_REMINDER_SENT');
    } catch(error) {
      try{await client.query('ROLLBACK');}catch{}
      console.warn('[telegram] KLEINANZEIGEN_REMINDER_FAILED '+String(error?.message||'SEND_FAILED'));
    } finally {client.release();}
  };
  const timer=setInterval(()=>void check(),60000);
  timer.unref?.();
  void check();
  return {timer,pool};
}

function adDraft(product) {
  const title=clean(product.title).slice(0,140);
  const url=product.onlineStoreUrl||('https://homestro.de/products/'+product.handle);
  const variant=(product.variants?.nodes||[]).find(v=>Number(v.inventoryQuantity)>0)||
    (product.variants?.nodes||[]).find(v=>Number(v.price)>0);
  const price=variant?.price?Number(variant.price).toLocaleString('de-DE',{style:'currency',currency:'EUR'}):'';
  const priceLine=price?' Ab '+price+'.':'';
  const fb='Neu bei Homestro: '+title+'.'+priceLine+'\nJetzt im Shop ansehen: '+url;
  const googleHeadline=title.length<=30?title:title.slice(0,27).replace(/\s+\S*$/,'')+'…';
  const googleDescription=('Entdecke '+title+' bei Homestro. Details und Verfügbarkeit im Shop.').slice(0,90);
  const tiktok='Schon entdeckt? '+title+'.'+priceLine+'\nMehr erfahren: '+url;
  return [
    'WERBUNG-ENTWÜRFE · NICHT VERÖFFENTLICHT',
    '',
    'Facebook',
    fb,
    '',
    'Google Ads',
    'Headline: '+googleHeadline,
    'Description: '+googleDescription,
    'Final URL: '+url,
    '',
    'TikTok',
    tiktok,
    '',
    'Alle drei Texte sind Entwürfe. Keine Anzeige und kein Budget wurde aktiviert.'
  ].join('\n');
}

function registerTelegramBot(app,{env=process.env,getStatus,findProduct,generateBanner,publishBanner}={}) {
  const pendingBanners=new Map();
  const token=String(env.TELEGRAM_BOT_TOKEN||'').trim();
  const secret=String(env.TELEGRAM_WEBHOOK_SECRET||'').trim();
  const configuredChat=String(env.TELEGRAM_CHAT_ID||'').trim();
  const host=String(env.RAILWAY_PUBLIC_DOMAIN||'homestro-ai-api-fixed-current-production.up.railway.app')
    .replace(/^https?:\/\//,'').replace(/\/$/,'');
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
  const send=async(chatId,text)=>{
    const value=String(text||'').slice(0,MAX_MESSAGE_LENGTH);
    try{await telegramApi(token,'sendMessage',{chat_id:String(chatId),text:value,disable_web_page_preview:true});
      console.log('[telegram] SEND_OK '+JSON.stringify({length:value.length}));
    }
    catch(error){console.warn('[telegram] SEND_FAILED '+String(error?.message||'SEND_FAILED'));}
  };
  app.post('/webhooks/telegram',async(req,res)=>{
    if(req.get('x-telegram-bot-api-secret-token')!==secret)return res.sendStatus(401);
    const message=req.body?.message;
    res.sendStatus(200);
    const callback=req.body?.callback_query;
    if(callback?.message?.chat?.id&&typeof callback.data==='string'){
      const callbackChatId=String(callback.message.chat.id),data=callback.data;
      void (async()=>{
        if(configuredChat&&callbackChatId!==configuredChat)return;
        await telegramApi(token,'answerCallbackQuery',{callback_query_id:callback.id});
        const [action,id]=data.split(':');
        const item=pendingBanners.get(id);
        if(!item){await send(callbackChatId,'Dieser Banner-Entwurf ist abgelaufen. Bitte /banner erneut senden.');return;}
        if(action==='banner_publish'){
          if(item.publishing){await send(callbackChatId,'Dieser Banner wird bereits veröffentlicht.');return;}
          item.publishing=true;
          if(typeof publishBanner!=='function'){await send(callbackChatId,'Meta-Bildveröffentlichung ist in diesem Deployment nicht verfügbar.');return;}
          try{
          const result=await publishBanner({assetUrl:item.assetUrl,caption:item.caption,product:item.product});
          await send(callbackChatId,'Meta-Veröffentlichung: '+JSON.stringify(result));
            pendingBanners.delete(id);return;
          }catch(error){item.publishing=false;throw error;}
        }
        if(action==='banner_retry'){
          item.createdAt=Date.now();
          const tariff='Eine erneute Bildgenerierung verursacht zusätzliche OpenAI-Kosten. GPT-Image-2.5-Sunburst: $4 je 1 Mio. Bild-Eingabetokens, $15 je 1 Mio. Bild-Ausgabetokens, $2,50 je 1 Mio. Texteingabetokens. Gesamtpreis variabel.';
          await send(callbackChatId,tariff+' Bestätige mit /banner_confirm '+id);return;
        }
      })().catch(error=>console.warn('[telegram] BANNER_CALLBACK_FAILED '+String(error?.message||'FAILED')));
      return;
    }
    if(!message?.chat?.id||typeof message.text!=='string') {
      console.log('[telegram] UPDATE_IGNORED '+JSON.stringify({hasMessage:Boolean(message),hasText:typeof message?.text==='string'}));
      return;
    }
    const chatId=String(message.chat.id),text=message.text.trim();
    const commandForLog=text.split(/\s+/)[0].split('@')[0].toLowerCase();
    const chatAuthorized=!configuredChat||chatId===configuredChat;
    console.log('[telegram] MESSAGE_RECEIVED '+JSON.stringify({command:commandForLog,chatAuthorized,textLength:text.length}));
    void (async()=>{
      if(configuredChat&&chatId!==configuredChat){await send(chatId,'Kein Zugriff auf diesen Homestro-Bot.');return;}
      if(!configuredChat) {
        if(/^\/(start|whoami)(?:\s|$)/i.test(text)) {
          await send(chatId,'Telegram-Webhook funktioniert. Deine Chat-ID lautet: '+chatId+
            '\nTrage diese Zahl als TELEGRAM_CHAT_ID in Railway ein und starte den Dienst neu.');
        }
        return;
      }
      const command=text.split(/\s+/)[0].split('@')[0].toLowerCase();
      const splitAt=text.indexOf(' '),argument=splitAt<0?'':text.slice(splitAt+1).trim();
      if(['/start','/help'].includes(command)) {
        await send(chatId,'Homestro + MS Handwerk Steuerung\n/report – Status Homestro und MS Handwerk\n/reklama Thema oder Produkt – Werbeentwürfe Facebook, Google und TikTok\n/inzerat – 3 Kleinanzeigen-Texte für MS Handwerk\n/werbung Produktname oder Shopify-URL – Homestro-Produktentwürfe\n/banner Produktname oder Shopify-URL – Banner mit Kostenfreigabe\n/banner_confirm ID – kostenpflichtige Bildgenerierung starten\n/inzerat – 3 neue Kleinanzeigen-Entwürfe\n/status – Pilotstatus\n\nNormale Nachrichten kannst du auf Deutsch oder Tschechisch schreiben. Bezahlte Anzeigen bleiben gesperrt.');
        return;
      }
      if(command==='/inzerat') {
        const drafts=kleinanzeigenDrafts();
        await send(chatId,'MS HANDWERK & SERVICE · KLEINANZEIGEN\n\nAlte Anzeigen bitte nach deiner Prüfung selbst entfernen und diese Texte anschließend neu einstellen. Es wird nichts automatisch gelöscht oder veröffentlicht.\n\n'+drafts.join('\n\n━━━━━━━━━━━━━━━━\n\n'));
        return;
      }
      if(command==='/inzerat') {\n        await send(chatId,buildKleinanzeigenDrafts());\n        return;\n      }\n      if(command==='/status'||command==='/report') {
        const status=await getStatus?.()||{};
        await send(chatId,statusText(status));
        return;
      }
      if(command==='/banner') {
        if(!argument){await send(chatId,'Verwendung: /banner Produktname oder Shopify-URL');return;}
        if(typeof generateBanner!=='function'){await send(chatId,'Banner-Generator ist in diesem Deployment nicht verfügbar.');return;}
        const product=await findProduct?.(argument);
        if(!product){await send(chatId,'Kein aktives, verfügbares Shopify-Produkt mit Hauptbild gefunden. Bitte genauen Titel oder homestro.de/products/... senden.');return;}
        if(!product.featuredImage?.url){await send(chatId,'Für dieses Produkt fehlt ein Shopify-Hauptbild. Keine Generierung gestartet.');return;}
        const id=require('node:crypto').randomUUID().replace(/-/g,'').slice(0,12);
        pendingBanners.set(id,{product,createdAt:Date.now(),confirmed:false});
        const tariff='OpenAI GPT-Image-2.5-Sunburst: $4 je 1 Mio. Bild-Eingabetokens und $15 je 1 Mio. Bild-Ausgabetokens; Texteingabe $2,50 je 1 Mio. Tokens. Der exakte Gesamtpreis ist variabel und hängt von der tatsächlichen Tokenmenge ab.';
        await send(chatId,'BANNER-VORSCHAU / KOSTENFREIGABE\nProdukt: '+product.title+'\nPreis im Shop: ab '+Number(product.variants.nodes.find(v=>Number(v.price)>0)?.price||0).toLocaleString('de-DE',{style:'currency',currency:'EUR'})+'\nHauptbild: vorhanden\n\n'+tariff+'\n\nEs wird noch kein Bild generiert. Wenn du die variablen API-Kosten akzeptierst, sende: /banner_confirm '+id);
        return;
      }
      if(command==='/banner_confirm') {
        const id=argument.trim(),item=pendingBanners.get(id);
        if(!item||Date.now()-item.createdAt>30*60*1000){pendingBanners.delete(id);await send(chatId,'Banner-Freigabe nicht gefunden oder abgelaufen. Bitte /banner erneut senden.');return;}
        if(item.generating){await send(chatId,'Die Bildgenerierung läuft bereits.');return;}
        item.generating=true;
        try{
          const result=await generateBanner({product:item.product});
          item.generating=false;item.confirmed=true;item.assetUrl=result.assetUrl;item.buffer=result.buffer;
          item.caption=result.headline+'\n'+result.subtitle+'\nab '+result.price+' € | homestro.de';
          await sendPhoto(chatId,result.buffer,item.caption,{inline_keyboard:[[
            {text:'Schváleno – publikovat na FB/IG',callback_data:'banner_publish:'+id},
            {text:'Vygenerovat znovu',callback_data:'banner_retry:'+id}
          ]]});
        }catch(error){item.generating=false;console.warn('[telegram] BANNER_GENERATION_FAILED '+String(error?.message||'FAILED'));await send(chatId,'Banner se nepodařilo vytvořit: '+String(error?.message||'IMAGE_GENERATION_FAILED')+'. Žádný příspěvek nebyl publikován.');}
        return;
      }
      let aiPrompt=text.slice(0,3000);
      if(command==='/reklama') {
        if(!argument){await send(chatId,'Verwendung: /reklama <Produkt oder Dienstleistung>. Beispiel: /reklama Lenovo Erazer XP6 oder /reklama Möbelmontage in Kempten');return;}
        const product=await findProduct?.(argument).catch(()=>null);
        if(product) { await send(chatId,adDraft(product)); return; }
        aiPrompt='Erstelle vollständige deutsche Werbeentwürfe für Facebook, Google Unternehmensprofil/Google Ads und TikTok. Thema: '+argument+'. Wenn es um MS Handwerk & Service geht: Kempten und Umgebung, Kontakt 0176 36336476, Leistungen ausschließlich: Streicharbeiten, Türen und Rahmen lackieren, Spachtelarbeiten, Schleifen und Vorbereitung, Verputzarbeiten, Ausbesserungen, Tapezierarbeiten, Kleinreparaturen, Laminat/Vinyl, Sockelleisten, Boden- und Fliesenreparaturen, Silikonfugen, Möbelaufbau, Terrassenreinigung/-verlegung, Haus- und Wohnungsrenovierungen. Verwende niemals den Begriff Malerarbeiten. Keine erfundenen Bewertungen, Preise oder Garantien. Je Kanal Hook, Haupttext, CTA; bei TikTok zusätzlich kurze Videoidee. Nur Entwürfe, nichts veröffentlichen und keine bezahlte Kampagne aktivieren.';
      }
      if(command==='/werbung'||command==='/facebook'||command==='/google'||command==='/tiktok') {
        if(!argument){await send(chatId,'Bitte Produktnamen oder Shopify-URL ergänzen. Beispiel: /werbung Lenovo Erazer XP6');return;}
        const product=await findProduct?.(argument);
        if(!product){await send(chatId,'Kein eindeutiges aktives Shopify-Produkt gefunden. Sende den genauen Produkttitel oder die URL von homestro.de/products/...');return;}
        const draft=adDraft(product);
        if(command==='/facebook')await send(chatId,draft.split('Google Ads')[0].trim());
        else if(command==='/google')await send(chatId,('GOOGLE ADS · ENTWURF · NICHT VERÖFFENTLICHT\n'+draft.split('Google Ads\n')[1].split('\n\nTikTok')[0]).trim());
        else if(command==='/tiktok')await send(chatId,('TIKTOK · ENTWURF · NICHT VERÖFFENTLICHT\n'+draft.split('TikTok\n')[1].split('\n\nAlle drei')[0]).trim());
        else await send(chatId,draft);
        return;
      }
      const apiKey=String(env.OPENAI_API_KEY||'').trim();
      if(apiKey) {
        try {
          const response=await fetch('https://api.openai.com/v1/chat/completions',{
            method:'POST',
            headers:{'Authorization':'Bearer '+apiKey,'Content-Type':'application/json'},
            body:JSON.stringify({
              model:String(env.OPENAI_MODEL||'gpt-4o-mini'),
              temperature:0.3,
              max_tokens:500,
              messages:[
                {role:'system',content:'Du bist der persönliche Marketing-Assistent für Homestro und MS Handwerk & Service. Antworte natürlich, knapp und in der Sprache der Nachricht (Deutsch oder Tschechisch). Gewöhnliche Nachrichten sind Fragen/Aufgaben, keine unbekannten Befehle. Erstelle konkrete Texte und Briefings für Facebook, Google und TikTok. Bei MS Handwerk & Service: Kempten und Umgebung, Telefon 0176 36336476; erlaubte Leistungen: Streicharbeiten, Türen und Rahmen lackieren, Spachtelarbeiten, Schleifen und Vorbereitung, Verputzarbeiten, Ausbesserungen, Tapezierarbeiten, Kleinreparaturen, Laminat/Vinyl, Sockelleisten, Boden- und Fliesenreparaturen, Silikonfugen, Möbelaufbau, Terrassenreinigung/-verlegung, Haus- und Wohnungsrenovierungen. Verwende niemals den Begriff Malerarbeiten. Keine erfundenen Preise, Bewertungen, Verkäufe oder Resultate. Bezahlte Werbung bleibt gesperrt. Nur Entwürfe erstellen, niemals veröffentlichen oder Budget aktivieren. Aktuelle Geschäftszahlen nur nennen, wenn sie im Bericht geliefert werden.'},
                {role:'user',content:aiPrompt}
              ]
            }),
            signal:AbortSignal.timeout(20000)
          });
          const payload=await response.json();
          const answer=payload?.choices?.[0]?.message?.content;
          if(!response.ok||!answer)throw new Error('OPENAI_REPLY_UNAVAILABLE');
          await send(chatId,String(answer).slice(0,MAX_MESSAGE_LENGTH));
        } catch(error) {
          console.warn('[telegram] AI_REPLY_FAILED '+String(error?.message||'AI_REPLY_FAILED'));
          if(command==='/reklama') {
            await send(chatId,msHandwerkAdDraft(argument)+'\\n\\nOpenAI momentálně vrací HTTP 401; tento bezpečný šablonový návrh je záložní režim. Po opravě OPENAI_API_KEY bude /reklama používat AI.');
          } else {
            await send(chatId,'Zprávu jsem přijal, ale OpenAI ověření selhalo (HTTP 401). Volné konverzační odpovědi vyžadují platný OPENAI_API_KEY. /report funguje nezávisle na OpenAI.');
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
            const message='ERINNERUNG · KLEINANZEIGEN · MS HANDWERK & SERVICE\nEs ist Zeit, deine alten Anzeigen zu prüfen, selbst zu löschen und die folgenden frischen Varianten neu einzustellen. Der Bot löscht und veröffentlicht nichts automatisch.\n\n'+drafts.join('\n\n━━━━━━━━━━━━━━━━\n\n');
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
  const kleinanzeigenReminder=startKleinanzeigenReminder({env,send,chatId:configuredChat});\n  void telegramApi(token,'setWebhook',{url:webhookUrl,secret_token:secret,allowed_updates:['message','callback_query']})
    .then(()=>console.log('[telegram] WEBHOOK_REGISTERED '+JSON.stringify({url:webhookUrl,chatRestrictionConfigured:Boolean(configuredChat)})))
    .catch(error=>console.warn('[telegram] WEBHOOK_SETUP_FAILED '+String(error?.message||'SET_WEBHOOK_FAILED')));
  return true;
}

module.exports={registerTelegramBot,buildKleinanzeigenDrafts};
