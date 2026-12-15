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

function adDraft(product) {
  const title=clean(product.title).slice(0,140);
  const url=product.onlineStoreUrl||('https://homestro.de/products/'+product.handle);
  const variant=(product.variants?.nodes||[]).find(v=>Number(v.inventoryQuantity)>0)||
    (product.variants?.nodes||[]).find(v=>Number(v.price)>0);
  const price=variant?.price?Number(variant.price).toLocaleString('de-DE',{style:'currency',currency:'EUR'}):'';
  const priceLine=price?' Ab '+price+'.':'';
  const fb='Neu bei Homestro: '+title+'.'+priceLine+'\nJetzt im Shop ansehen: '+url;
  const instagram='Ein echtes Highlight für deinen Alltag: '+title+'.'+priceLine+'\nEntdecke das Produkt jetzt bei Homestro. Link im Shop: '+url+'\n#Homestro #Wohnen #Alltag';
  const googleHeadline=title.length<=30?title:title.slice(0,27).replace(/\s+\S*$/,'')+'…';
  const googleDescription=('Entdecke '+title+' bei Homestro. Details und Verfügbarkeit im Shop.').slice(0,90);
  const tiktok='Schon entdeckt? '+title+'.'+priceLine+'\nMehr erfahren: '+url;
  return [
    'WERBUNG-ENTWÜRFE · NICHT VERÖFFENTLICHT',
    '',
    'Facebook · DE',
    fb,
    '',
    'Instagram · DE',
    instagram,
    '',
    'Google Ads · DE',
    'Headline: '+googleHeadline,
    'Description: '+googleDescription,
    'Final URL: '+url,
    '',
    'TikTok · DE',
    tiktok,
    '',
    'Deutsche Werbetexte. Entwürfe – keine Anzeige und kein Budget wurde aktiviert.'
  ].join('\n');
}
function registerTelegramBot(app,{env=process.env,getStatus,findProduct,searchProducts,generateBanner,uploadSelectedBanner,bannerEstimateUSD=0.07}={}) {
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
  const isCzech=message=>/[ěščřžýáíéůúďťň]/i.test(message)||/\b(?:udělej|prosím|chci|vytvoř|plakát|reklamu|fotky|produkt|můžeš|jak|co|potřebuji)\b/i.test(message);
  const startBannerPreview=async(chatId,term,knownProduct=null,lang='cs')=>{
    if(typeof generateBanner!=='function'){await send(chatId,lang==='cs'?'Generování plakátů není v tomto nasazení dostupné.':'Die Banner-Erstellung ist in diesem Deployment nicht verfügbar.');return false;}
    const product=knownProduct||await findProduct?.(term);
    if(!product){await send(chatId,lang==='cs'?'Produkt nebyl v Shopify jednoznačně nalezen. Zkontroluji podobné aktivní produkty.':'Das Produkt wurde in Shopify nicht eindeutig gefunden. Ich suche ähnliche aktive Produkte.');return false;}
    const tags=(product.tags||[]).map(t=>String(t).trim().toLowerCase());
    const blocked=tags.find(t=>t==='homestro-ai-rejected'||t==='homestro-qa-rejected');
    if(blocked){await send(chatId,lang==='cs'?'Produkt „'+product.title+'“ je zablokovaný štítkem '+blocked+'. Reklamu ani plakáty nevytvořím.':'Produkt „'+product.title+'“ ist durch das Tag '+blocked+' gesperrt. Es werden keine Werbemittel erstellt.');return false;}
    if(product.status!=='ACTIVE'){await send(chatId,lang==='cs'?'Produkt „'+product.title+'“ není v Shopify aktivní (stav: '+String(product.status||'neznámý')+').':'Das Produkt „'+product.title+'“ ist in Shopify nicht aktiv (Status: '+String(product.status||'unbekannt')+').');return false;}
    if(!product.featuredImage?.url){await send(chatId,lang==='cs'?'Produkt „'+product.title+'“ nemá ověřenou hlavní fotografii Shopify. Plakáty nelze bezpečně vytvořit.':'Für „'+product.title+'“ fehlt ein verifiziertes Shopify-Hauptbild.');return false;}
    const variants=product.variants?.nodes||[];
    const inStock=variants.some(v=>Number(v.inventoryQuantity)>0);
    if(!inStock){await send(chatId,lang==='cs'?'Produkt „'+product.title+'“ nemá žádnou variantu skladem. Marketingový návrh proto nevytvořím.':'Für „'+product.title+'“ ist keine Variante auf Lager.');return false;}
    const id=require('node:crypto').randomUUID().replace(/-/g,'').slice(0,12);
    pendingBanners.set(id,{product,createdAt:Date.now(),confirmed:false,generationAttempted:false,language:lang});
    const variant=variants.find(v=>Number(v.inventoryQuantity)>0)||variants[0];
    const price=variant?.price?Number(variant.price).toLocaleString('de-DE',{style:'currency',currency:'EUR'}):'Preis nicht verfügbar';
    const estimate=Number(bannerEstimateUSD);
    const cost=Number.isFinite(estimate)?estimate.toFixed(2):'0.07';
    const lead=lang==='cs'?'Produkt nalezen a ověřen v Shopify.':'Produkt in Shopify gefunden und geprüft.';
    const approval=lang==='cs'?'Po kliknutí se spustí placená AI generace šesti navazujících fotek. Video se sestaví lokálně bez dalších nákladů OpenAI. Shopify se změní až po tvém následném výběru nebo potvrzení karuselu.':'Mit dem Klick startest du die kostenpflichtige KI-Erstellung von sechs zusammenhängenden Bildern. Das Video wird lokal ohne zusätzliche OpenAI-Kosten erstellt. Shopify wird erst nach deiner anschließenden Auswahl oder Karussell-Freigabe geändert.';
    const button=lang==='cs'?'🎨 Vygenerovat 6 profi fotek + Video (cca 0,14 $)':'🎨 6 Profi-Fotos + Video generieren (ca. 0,14 $)';
    const productInfo=lang==='cs'?'Produkt: '+product.title+'\nCena: '+price+'\nShopify: ACTIVE · hlavní fotka ověřena · skladem':'Produkt: '+product.title+'\nPreis: '+price+'\nShopify: ACTIVE · Hauptbild geprüft · auf Lager';
    const costLine=lang==='cs'?'Odhad AI nákladů za 6 fotorealistických scén: cca $':'Geschätzte KI-Kosten für 6 fotorealistische Szenen: ca. $';
    await send(chatId,lead+'\\n\\n'+productInfo+'\\n\\n'+adDraft(product)+'\\n\\n'+costLine+cost+'.\\n'+approval,{inline_keyboard:[[{text:button,callback_data:'banner_generate:'+id}]]});
    return true;
  };
  const generateApprovedBanner=async(chatId,id,item)=>{
    const lang=item.language||'cs';
    if(Date.now()-item.createdAt>30*60*1000){pendingBanners.delete(id);await send(chatId,lang==='cs'?'Potvrzení vypršelo. Pošli znovu název produktu.':'Die Freigabe ist abgelaufen. Bitte sende den Produktnamen erneut.');return;}
    if(item.generating){await send(chatId,lang==='cs'?'Generování šesti fotek už probíhá.':'Die sechs Fotos werden bereits erstellt.');return;}
    if(item.generationAttempted){await send(chatId,lang==='cs'?'Generování už bylo jednou spuštěno. Nebudu opakovat placený požadavek.':'Die kostenpflichtige Generierung wurde bereits gestartet und wird nicht wiederholt.');return;}
    item.generationAttempted=true;item.generating=true;
    try{
      const result=await generateBanner({product:item.product});
      const variants=Array.isArray(result?.variants)?result.variants:[];
      if(variants.length!==6||variants.some(v=>!Buffer.isBuffer(v.buffer)))throw new Error('BANNER_SIX_SCENES_REQUIRED');
      item.generating=false;item.confirmed=true;item.variants=variants;
      for(let i=0;i<variants.length;i++){
        const variant=variants[i];
        await sendPhoto(chatId,variant.buffer,'HOMESTRO · SZENE '+(i+1)+'/6 · '+['HOOK','LIFESTYLE','DETAIL','BENEFIT','STIMMUNG','CALL TO ACTION'][i]+'\\n'+item.product.title+'\\n'+(i===0?'ab '+result.price+' € | ':'')+'homestro.de',{inline_keyboard:[[{text:'Vybrat '+(i+1),callback_data:'banner_select:'+id+':'+i}]]});
      }
      try {
        if(typeof createBannerVideo!=='function')throw new Error('BANNER_VIDEO_ENCODER_UNAVAILABLE');
        const video=await createBannerVideo({variants});
        item.video=video;
        const keyboard={inline_keyboard:[
          [{text:'🎠 Nahrát všech 6 fotek jako Karusel do Shopify',callback_data:'banner_carousel:'+id}],
          [{text:'Vybrat 1',callback_data:'banner_select:'+id+':0'},{text:'Vybrat 2',callback_data:'banner_select:'+id+':1'},{text:'Vybrat 3',callback_data:'banner_select:'+id+':2'}],
          [{text:'Vybrat 4',callback_data:'banner_select:'+id+':3'},{text:'Vybrat 5',callback_data:'banner_select:'+id+':4'},{text:'Vybrat 6',callback_data:'banner_select:'+id+':5'}]
        ]};
        await sendVideo(chatId,video,'HOMESTRO · 6 SCENEN · 15 SEKUND · '+item.product.title,keyboard);
      } catch(videoError) {
        console.warn('[telegram] BANNER_VIDEO_FAILED '+String(videoError?.message||'FAILED'));
        await send(chatId,lang==='cs'?'Šest fotek je hotových, ale video se nepodařilo sestavit: '+String(videoError?.message||'VIDEO_FAILED')+'. Fotky můžeš nahrát jednotlivě nebo jako karusel.':'Sechs Fotos sind fertig, aber das Video konnte nicht erstellt werden: '+String(videoError?.message||'VIDEO_FAILED')+'. Du kannst die Bilder einzeln oder als Karussell hochladen.',{inline_keyboard:[[{text:'🎠 Nahrát všech 6 fotek jako Karusel do Shopify',callback_data:'banner_carousel:'+id}]]});
      }
      await send(chatId,lang==='cs'?'Všech 6 scén je hotových. Video je sestavené lokálně. Vyber jednu fotku pro hlavní pozici nebo nahraj celý karusel.':'Alle sechs Szenen sind fertig. Das Video wurde lokal erstellt. Wähle ein Bild als Titelbild oder lade das gesamte Karussell hoch.');
    }catch(error){item.generating=false;console.warn('[telegram] BANNER_GENERATION_FAILED '+String(error?.message||'FAILED'));await send(chatId,(lang==='cs'?'Generování plakátů selhalo: ':'Die Banner-Erstellung ist fehlgeschlagen: ')+String(error?.message||'BANNER_GENERATION_FAILED')+'.');}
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
        const [action,id,indexText]=data.split(':');
        const item=pendingBanners.get(id);
        if(!item){await send(callbackChatId,'Dieser Banner-Entwurf ist abgelaufen. Bitte /banner erneut senden.');return;}
        if(action==='banner_generate'){
          await generateApprovedBanner(callbackChatId,id,item);
          return;
        }
        if(action==='banner_carousel'){
          if(!item.confirmed||!Array.isArray(item.variants)||item.variants.length!==6){await send(callbackChatId,'Sechs freigegebene Bilder sind nicht verfügbar.');return;}
          if(item.uploading){await send(callbackChatId,'Der Shopify-Upload läuft bereits.');return;}
          if(typeof uploadBannerCarousel!=='function'){await send(callbackChatId,'Shopify-Karussell-Upload ist in diesem Deployment nicht verfügbar.');return;}
          item.uploading=true;
          try{
            const result=await uploadBannerCarousel({product:item.product,variants:item.variants});
            await send(callbackChatId,'Shopify-Karussell erfolgreich hochgeladen und Reihenfolge 1–6 verifiziert. Produkt: '+item.product.title+'\\n'+(result.urls||[]).join('\\n'));
            pendingBanners.delete(id);
          }catch(error){item.uploading=false;await send(callbackChatId,'Karussell-Upload fehlgeschlagen: '+String(error?.message||'SHOPIFY_CAROUSEL_UPLOAD_FAILED')+'. Es wurde nichts veröffentlicht.');}
          return;
        }
        if(action==='banner_select'){
          const index=Number(indexText);
          const variant=item.variants?.[index];
          if(!Number.isInteger(index)||!variant?.buffer){await send(callbackChatId,'Diese Banner-Variante ist nicht verfügbar.');return;}
          if(item.uploading){await send(callbackChatId,'Der Shopify-Upload läuft bereits.');return;}
          if(typeof uploadSelectedBanner!=='function'){await send(callbackChatId,'Shopify-Upload ist in diesem Deployment nicht verfügbar.');return;}
          item.uploading=true;
          try{
            const result=await uploadSelectedBanner({product:item.product,buffer:variant.buffer,filename:variant.filename});
            await send(callbackChatId,'Shopify-Upload erfolgreich. Variante '+(index+1)+' ist jetzt das erste Hauptbild von „'+item.product.title+'“.\n'+(result.url||''));
            pendingBanners.delete(id);
          }catch(error){item.uploading=false;await send(callbackChatId,'Shopify-Upload fehlgeschlagen: '+String(error?.message||'SHOPIFY_UPLOAD_FAILED')+'. Es wurde keine Veröffentlichung ausgelöst.');}
          return;
        }
        if(action==='banner_retry'){
          await send(callbackChatId,'Die drei Varianten sind bereits erstellt. Wähle bitte Variante 1, 2 oder 3. Eine neue Generierung ist nicht erforderlich.');
          return;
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
        await send(chatId,'Homestro Marketing-Assistent\nNapiš jednoduše název produktu nebo požadavek česky či německy – například „Erazer XP6“ nebo „udělej marketing na Erazer XP6“. Najdu produkt, připravím německé texty pro Facebook a Instagram a nabídnu tlačítko pro šest AI fotek a video. Placená generace se spustí až po kliknutí.\n/report – stav pilota\n/inzerat – Kleinanzeigen návrhy pro MS Handwerk');
        return;
      }
      if(command==='/inzerat') {
        await send(chatId,'MS HANDWERK & SERVICE · KLEINANZEIGEN\n\nAlte Anzeigen bitte nach deiner Prüfung selbst entfernen und diese Texte anschließend neu einstellen. Es wird nichts automatisch gelöscht oder veröffentlicht.\n\n'+buildKleinanzeigenDrafts());
        return;
      }
      if(command==='/status'||command==='/report') {
        const status=await getStatus?.()||{};
        await send(chatId,statusText(status));
        return;
      }
      if(command==='/banner') {
        if(!argument){await send(chatId,'Verwendung: /banner Produktname oder Shopify-URL');return;}
        await startBannerPreview(chatId,argument);
        return;
      }
      if(command==='/banner_confirm') {
        const id=argument.trim(),item=pendingBanners.get(id);
        if(!item){await send(chatId,'Potvrzení plakátů nebylo nalezeno nebo vypršelo. Pošli znovu název produktu.');return;}
        await generateApprovedBanner(chatId,id,item);
        return;
      }
      // Product names and marketing requests are handled before generic chat.
      if(!command.startsWith('/')) {
        const lang=isCzech(text)?'cs':(/[äöüß]/i.test(text)||/\b(?:hallo|guten|danke|mach|bitte|erstelle|werbung|marketing|produkt|für|fuer)\b/i.test(text)?'de':'cs');
        const marketingIntent=/\b(?:marketing|werbung|werbeanzeige|werbefoto|reklam(?:a|u|ni|ní)|plak(?:at|át)|poster|banner|foto|fotky|bilder?|obrazek|obrázek|facebook|instagram|reklamu)\b/i.test(text);
        const shortProductQuery=text.length<=90&&!/[?!.]{1,}/.test(text)&&!/\b(?:ahoj|čau|cau|dobrý den|dobry den|děkuji|dekuji|díky|diky|prosím|prosim|hello|hi|hallo|guten morgen|guten tag|danke|wie geht|co je|jak se)\b/i.test(text);
        if(marketingIntent||shortProductQuery) {
          let productQuery=text;
          if(marketingIntent) {
            const afterPreposition=text.match(/\b(?:für|fuer|auf|for|von|of|na|pro|o|on|s|se)\s+(.+)$/i);
            if(afterPreposition)productQuery=afterPreposition[1].trim();
            else productQuery=text.replace(/^.*?\b(?:marketing|werbung|werbeanzeige|werbefoto|reklam(?:a|u|ni|ní)|plak(?:at|át)|poster|banner|foto|fotky|bilder?|obrazek|obrázek|facebook|instagram|reklamu)\b/i,'').trim();
            productQuery=productQuery.replace(/\b(?:produkt(?:u|em)?|na|pro|für|fuer)\b/gi,' ').replace(/^[\s:,-]+|[\s?!.,]+$/g,'').trim();
          }
          if(productQuery) {
            let product=null,candidates=[];
            try{product=await findProduct?.(productQuery);}catch(error){console.warn('[telegram] NATURAL_PRODUCT_LOOKUP_FAILED '+String(error?.message||'LOOKUP_FAILED'));}
            if(!product&&typeof searchProducts==='function') {
              try{candidates=await searchProducts(productQuery)||[];}catch(error){console.warn('[telegram] NATURAL_PRODUCT_CANDIDATES_FAILED '+String(error?.message||'LOOKUP_FAILED'));}
              const words=productQuery.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').split(/[^a-z0-9]+/).filter(w=>w.length>1);
              const ranked=candidates.map(p=>{
                const title=String(p.title||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
                const hits=words.filter(w=>title.includes(w)).length;
                return {product:p,score:words.length?hits/words.length:0};
              }).sort((a,b)=>b.score-a.score);
              if(ranked[0]?.score>=0.6)product=ranked[0].product;
              if(!product) {
                const suggestions=ranked.filter(x=>x.product.status==='ACTIVE'&&!(x.product.tags||[]).some(t=>['homestro-ai-rejected','homestro-qa-rejected'].includes(String(t).toLowerCase()))&&x.product.featuredImage?.url&&(x.product.variants?.nodes||[]).some(v=>Number(v.inventoryQuantity)>0)).slice(0,5).map((x,i)=>(i+1)+'. '+x.product.title).join('\n');
                const rejected=ranked.find(x=>x.score>=0.6&&(x.product.tags||[]).some(t=>['homestro-ai-rejected','homestro-qa-rejected'].includes(String(t).toLowerCase())));
                if(rejected) {
                  const tag=rejected.product.tags.find(t=>['homestro-ai-rejected','homestro-qa-rejected'].includes(String(t).toLowerCase()));
                  await send(chatId,lang==='cs'?'Produkt „'+rejected.product.title+'“ je blokovaný štítkem '+tag+'. Reklamu nevytvořím.'+(suggestions?'\n\nPět aktivních alternativ:\n'+suggestions:''):'Produkt „'+rejected.product.title+'“ ist durch das Tag '+tag+' gesperrt.'+(suggestions?'\n\nFünf aktive Alternativen:\n'+suggestions:''));
                  return;
                }
                const prefix=lang==='cs'?'Produkt „'+productQuery+'“ jsem v Shopify nenašel.':'Ich habe „'+productQuery+'“ in Shopify nicht gefunden.';
                const notFoundTail=lang==='cs'?(suggestions?'\n\nPět nejbližších aktivních produktů připravených k propagaci:\n'+suggestions:'\n\nV Shopify se nepodařilo najít vhodný aktivní produkt.'):(suggestions?'\n\nFünf passende aktive Produkte mit Bestand:\n'+suggestions:'\n\nIn Shopify wurde kein passendes aktives Produkt gefunden.');
                await send(chatId,prefix+notFoundTail);
                if(marketingIntent||shortProductQuery)return;
              }
            }
            if(product){await startBannerPreview(chatId,productQuery,product,lang);return;}
            if(marketingIntent)return;
          }
        }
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
              model:'gpt-4o-mini',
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
          if(!response.ok||!answer) {
            const providerError=payload?.error||{};
            const detail=String(providerError.message||'No response content').replace(/[\\r\\n]+/g,' ').slice(0,500);
            const code=String(providerError.code||providerError.type||'unknown').slice(0,100);
            const failure=new Error('OPENAI_HTTP_'+response.status+' '+code+': '+detail);
            failure.httpStatus=response.status; failure.providerCode=code;
            throw failure;
          }
          await send(chatId,String(answer).slice(0,MAX_MESSAGE_LENGTH));
        } catch(error) {
          console.warn('[telegram] AI_REPLY_FAILED '+JSON.stringify({httpStatus:error?.httpStatus||null,providerCode:error?.providerCode||null,message:String(error?.message||'AI_REPLY_FAILED').slice(0,600)}));
          if(command==='/reklama') {
            await send(chatId,msHandwerkAdDraft(argument)+'\\n\\nOpenAI odpověď selhala: '+String(error?.message||'neznámá chyba')+'. Toto je bezpečný šablonový návrh.');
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
  void telegramApi(token,'setWebhook',{url:webhookUrl,secret_token:secret,allowed_updates:['message','callback_query']})
    .then(()=>console.log('[telegram] WEBHOOK_REGISTERED '+JSON.stringify({url:webhookUrl,chatRestrictionConfigured:Boolean(configuredChat)})))
    .catch(error=>console.warn('[telegram] WEBHOOK_SETUP_FAILED '+String(error?.message||'SET_WEBHOOK_FAILED')));
  return true;
}

function buildKleinanzeigenDrafts(cycle){return kleinanzeigenDrafts(cycle).join('\n\n');}

module.exports={registerTelegramBot,buildKleinanzeigenDrafts,kleinanzeigenDrafts};
:'Geschätzte KI-Kosten für 6 fotorealistische Szenen: ca. 
    await send(chatId,lead+'\n\n'+productInfo+'\n\n'+adDraft(product)+'\n\n'+costLine+cost+'.\n'+approval,{inline_keyboard:[[{text:button,callback_data:'banner_generate:'+id}]]});
    return true;
  };
  const generateApprovedBanner=async(chatId,id,item)=>{
    const lang=item.language||'cs';
    if(Date.now()-item.createdAt>30*60*1000){pendingBanners.delete(id);await send(chatId,lang==='cs'?'Potvrzení vypršelo. Pošli znovu název produktu.':'Die Freigabe ist abgelaufen. Bitte sende den Produktnamen erneut.');return;}
    if(item.generating){await send(chatId,lang==='cs'?'Generování tří plakátů už probíhá.':'Die drei Plakate werden bereits erstellt.');return;}
    if(item.generationAttempted){await send(chatId,lang==='cs'?'Generování už bylo jednou spuštěno. Nebudu opakovat placený požadavek.':'Die kostenpflichtige Generierung wurde bereits gestartet und wird nicht wiederholt.');return;}
    item.generationAttempted=true;item.generating=true;
    try{
      const result=await generateBanner({product:item.product});
      const variants=Array.isArray(result?.variants)?result.variants:[];
      if(variants.length!==3||variants.some(v=>!Buffer.isBuffer(v.buffer)))throw new Error('BANNER_THREE_VARIANTS_REQUIRED');
      item.generating=false;item.confirmed=true;item.variants=variants;
      for(let i=0;i<variants.length;i++){
        const variant=variants[i];
        await sendPhoto(chatId,variant.buffer,'HOMESTRO · '+['EDEL','STIMMUNG','PLAKATIV'][i]+'\n'+item.product.title+'\nab '+result.price+' € | homestro.de',{inline_keyboard:[[{text:'Vybrat '+(i+1),callback_data:'banner_select:'+id+':'+i}]]});
      }
      await send(chatId,lang==='cs'?'Všechny tři plakáty jsou hotové. Vyber 1, 2 nebo 3. Teprve poté se vybraný plakát nahraje do Shopify jako první fotografie.':'Alle drei Plakate sind fertig. Wähle 1, 2 oder 3. Erst danach wird das ausgewählte Motiv als erstes Shopify-Bild hochgeladen.');
    }catch(error){item.generating=false;console.warn('[telegram] BANNER_GENERATION_FAILED '+String(error?.message||'FAILED'));await send(chatId,(lang==='cs'?'Generování plakátů selhalo: ':'Die Banner-Erstellung ist fehlgeschlagen: ')+String(error?.message||'BANNER_GENERATION_FAILED')+'.');}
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
        const [action,id,indexText]=data.split(':');
        const item=pendingBanners.get(id);
        if(!item){await send(callbackChatId,'Dieser Banner-Entwurf ist abgelaufen. Bitte /banner erneut senden.');return;}
        if(action==='banner_generate'){
          await generateApprovedBanner(callbackChatId,id,item);
          return;
        }
        if(action==='banner_select'){
          const index=Number(indexText);
          const variant=item.variants?.[index];
          if(!Number.isInteger(index)||!variant?.buffer){await send(callbackChatId,'Diese Banner-Variante ist nicht verfügbar.');return;}
          if(item.uploading){await send(callbackChatId,'Der Shopify-Upload läuft bereits.');return;}
          if(typeof uploadSelectedBanner!=='function'){await send(callbackChatId,'Shopify-Upload ist in diesem Deployment nicht verfügbar.');return;}
          item.uploading=true;
          try{
            const result=await uploadSelectedBanner({product:item.product,buffer:variant.buffer,filename:variant.filename});
            await send(callbackChatId,'Shopify-Upload erfolgreich. Variante '+(index+1)+' ist jetzt das erste Hauptbild von „'+item.product.title+'“.\n'+(result.url||''));
            pendingBanners.delete(id);
          }catch(error){item.uploading=false;await send(callbackChatId,'Shopify-Upload fehlgeschlagen: '+String(error?.message||'SHOPIFY_UPLOAD_FAILED')+'. Es wurde keine Veröffentlichung ausgelöst.');}
          return;
        }
        if(action==='banner_retry'){
          await send(callbackChatId,'Die drei Varianten sind bereits erstellt. Wähle bitte Variante 1, 2 oder 3. Eine neue Generierung ist nicht erforderlich.');
          return;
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
        await send(chatId,'Homestro Marketing-Assistent\nNapiš jednoduše název produktu nebo požadavek česky či německy – například „Erazer XP6“ nebo „udělej marketing na Erazer XP6“. Najdu produkt, připravím německé texty pro Facebook a Instagram a nabídnu tlačítko pro tři AI plakáty. Placená generace se spustí až po kliknutí.\n/report – stav pilota\n/inzerat – Kleinanzeigen návrhy pro MS Handwerk');
        return;
      }
      if(command==='/inzerat') {
        await send(chatId,'MS HANDWERK & SERVICE · KLEINANZEIGEN\n\nAlte Anzeigen bitte nach deiner Prüfung selbst entfernen und diese Texte anschließend neu einstellen. Es wird nichts automatisch gelöscht oder veröffentlicht.\n\n'+buildKleinanzeigenDrafts());
        return;
      }
      if(command==='/status'||command==='/report') {
        const status=await getStatus?.()||{};
        await send(chatId,statusText(status));
        return;
      }
      if(command==='/banner') {
        if(!argument){await send(chatId,'Verwendung: /banner Produktname oder Shopify-URL');return;}
        await startBannerPreview(chatId,argument);
        return;
      }
      if(command==='/banner_confirm') {
        const id=argument.trim(),item=pendingBanners.get(id);
        if(!item){await send(chatId,'Potvrzení plakátů nebylo nalezeno nebo vypršelo. Pošli znovu název produktu.');return;}
        await generateApprovedBanner(chatId,id,item);
        return;
      }
      // Product names and marketing requests are handled before generic chat.
      if(!command.startsWith('/')) {
        const lang=isCzech(text)?'cs':(/[äöüß]/i.test(text)||/\b(?:hallo|guten|danke|mach|bitte|erstelle|werbung|marketing|produkt|für|fuer)\b/i.test(text)?'de':'cs');
        const marketingIntent=/\b(?:marketing|werbung|werbeanzeige|werbefoto|reklam(?:a|u|ni|ní)|plak(?:at|át)|poster|banner|foto|fotky|bilder?|obrazek|obrázek|facebook|instagram|reklamu)\b/i.test(text);
        const shortProductQuery=text.length<=90&&!/[?!.]{1,}/.test(text)&&!/\b(?:ahoj|čau|cau|dobrý den|dobry den|děkuji|dekuji|díky|diky|prosím|prosim|hello|hi|hallo|guten morgen|guten tag|danke|wie geht|co je|jak se)\b/i.test(text);
        if(marketingIntent||shortProductQuery) {
          let productQuery=text;
          if(marketingIntent) {
            const afterPreposition=text.match(/\b(?:für|fuer|auf|for|von|of|na|pro|o|on|s|se)\s+(.+)$/i);
            if(afterPreposition)productQuery=afterPreposition[1].trim();
            else productQuery=text.replace(/^.*?\b(?:marketing|werbung|werbeanzeige|werbefoto|reklam(?:a|u|ni|ní)|plak(?:at|át)|poster|banner|foto|fotky|bilder?|obrazek|obrázek|facebook|instagram|reklamu)\b/i,'').trim();
            productQuery=productQuery.replace(/\b(?:produkt(?:u|em)?|na|pro|für|fuer)\b/gi,' ').replace(/^[\s:,-]+|[\s?!.,]+$/g,'').trim();
          }
          if(productQuery) {
            let product=null,candidates=[];
            try{product=await findProduct?.(productQuery);}catch(error){console.warn('[telegram] NATURAL_PRODUCT_LOOKUP_FAILED '+String(error?.message||'LOOKUP_FAILED'));}
            if(!product&&typeof searchProducts==='function') {
              try{candidates=await searchProducts(productQuery)||[];}catch(error){console.warn('[telegram] NATURAL_PRODUCT_CANDIDATES_FAILED '+String(error?.message||'LOOKUP_FAILED'));}
              const words=productQuery.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').split(/[^a-z0-9]+/).filter(w=>w.length>1);
              const ranked=candidates.map(p=>{
                const title=String(p.title||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
                const hits=words.filter(w=>title.includes(w)).length;
                return {product:p,score:words.length?hits/words.length:0};
              }).sort((a,b)=>b.score-a.score);
              if(ranked[0]?.score>=0.6)product=ranked[0].product;
              if(!product) {
                const suggestions=ranked.filter(x=>x.product.status==='ACTIVE'&&!(x.product.tags||[]).some(t=>['homestro-ai-rejected','homestro-qa-rejected'].includes(String(t).toLowerCase()))&&x.product.featuredImage?.url&&(x.product.variants?.nodes||[]).some(v=>Number(v.inventoryQuantity)>0)).slice(0,5).map((x,i)=>(i+1)+'. '+x.product.title).join('\n');
                const rejected=ranked.find(x=>x.score>=0.6&&(x.product.tags||[]).some(t=>['homestro-ai-rejected','homestro-qa-rejected'].includes(String(t).toLowerCase())));
                if(rejected) {
                  const tag=rejected.product.tags.find(t=>['homestro-ai-rejected','homestro-qa-rejected'].includes(String(t).toLowerCase()));
                  await send(chatId,lang==='cs'?'Produkt „'+rejected.product.title+'“ je blokovaný štítkem '+tag+'. Reklamu nevytvořím.'+(suggestions?'\n\nPět aktivních alternativ:\n'+suggestions:''):'Produkt „'+rejected.product.title+'“ ist durch das Tag '+tag+' gesperrt.'+(suggestions?'\n\nFünf aktive Alternativen:\n'+suggestions:''));
                  return;
                }
                const prefix=lang==='cs'?'Produkt „'+productQuery+'“ jsem v Shopify nenašel.':'Ich habe „'+productQuery+'“ in Shopify nicht gefunden.';
                const notFoundTail=lang==='cs'?(suggestions?'\n\nPět nejbližších aktivních produktů připravených k propagaci:\n'+suggestions:'\n\nV Shopify se nepodařilo najít vhodný aktivní produkt.'):(suggestions?'\n\nFünf passende aktive Produkte mit Bestand:\n'+suggestions:'\n\nIn Shopify wurde kein passendes aktives Produkt gefunden.');
                await send(chatId,prefix+notFoundTail);
                if(marketingIntent||shortProductQuery)return;
              }
            }
            if(product){await startBannerPreview(chatId,productQuery,product,lang);return;}
            if(marketingIntent)return;
          }
        }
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
              model:'gpt-4o-mini',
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
          if(!response.ok||!answer) {
            const providerError=payload?.error||{};
            const detail=String(providerError.message||'No response content').replace(/[\\r\\n]+/g,' ').slice(0,500);
            const code=String(providerError.code||providerError.type||'unknown').slice(0,100);
            const failure=new Error('OPENAI_HTTP_'+response.status+' '+code+': '+detail);
            failure.httpStatus=response.status; failure.providerCode=code;
            throw failure;
          }
          await send(chatId,String(answer).slice(0,MAX_MESSAGE_LENGTH));
        } catch(error) {
          console.warn('[telegram] AI_REPLY_FAILED '+JSON.stringify({httpStatus:error?.httpStatus||null,providerCode:error?.providerCode||null,message:String(error?.message||'AI_REPLY_FAILED').slice(0,600)}));
          if(command==='/reklama') {
            await send(chatId,msHandwerkAdDraft(argument)+'\\n\\nOpenAI odpověď selhala: '+String(error?.message||'neznámá chyba')+'. Toto je bezpečný šablonový návrh.');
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
  void telegramApi(token,'setWebhook',{url:webhookUrl,secret_token:secret,allowed_updates:['message','callback_query']})
    .then(()=>console.log('[telegram] WEBHOOK_REGISTERED '+JSON.stringify({url:webhookUrl,chatRestrictionConfigured:Boolean(configuredChat)})))
    .catch(error=>console.warn('[telegram] WEBHOOK_SETUP_FAILED '+String(error?.message||'SET_WEBHOOK_FAILED')));
  return true;
}

function buildKleinanzeigenDrafts(cycle){return kleinanzeigenDrafts(cycle).join('\n\n');}

module.exports={registerTelegramBot,buildKleinanzeigenDrafts,kleinanzeigenDrafts};
;
    await send(chatId,lead+'\n\n'+productInfo+'\n\n'+adDraft(product)+'\n\n'+costLine+cost+'.\n'+approval,{inline_keyboard:[[{text:button,callback_data:'banner_generate:'+id}]]});
    return true;
  };
  const generateApprovedBanner=async(chatId,id,item)=>{
    const lang=item.language||'cs';
    if(Date.now()-item.createdAt>30*60*1000){pendingBanners.delete(id);await send(chatId,lang==='cs'?'Potvrzení vypršelo. Pošli znovu název produktu.':'Die Freigabe ist abgelaufen. Bitte sende den Produktnamen erneut.');return;}
    if(item.generating){await send(chatId,lang==='cs'?'Generování tří plakátů už probíhá.':'Die drei Plakate werden bereits erstellt.');return;}
    if(item.generationAttempted){await send(chatId,lang==='cs'?'Generování už bylo jednou spuštěno. Nebudu opakovat placený požadavek.':'Die kostenpflichtige Generierung wurde bereits gestartet und wird nicht wiederholt.');return;}
    item.generationAttempted=true;item.generating=true;
    try{
      const result=await generateBanner({product:item.product});
      const variants=Array.isArray(result?.variants)?result.variants:[];
      if(variants.length!==3||variants.some(v=>!Buffer.isBuffer(v.buffer)))throw new Error('BANNER_THREE_VARIANTS_REQUIRED');
      item.generating=false;item.confirmed=true;item.variants=variants;
      for(let i=0;i<variants.length;i++){
        const variant=variants[i];
        await sendPhoto(chatId,variant.buffer,'HOMESTRO · '+['EDEL','STIMMUNG','PLAKATIV'][i]+'\n'+item.product.title+'\nab '+result.price+' € | homestro.de',{inline_keyboard:[[{text:'Vybrat '+(i+1),callback_data:'banner_select:'+id+':'+i}]]});
      }
      await send(chatId,lang==='cs'?'Všechny tři plakáty jsou hotové. Vyber 1, 2 nebo 3. Teprve poté se vybraný plakát nahraje do Shopify jako první fotografie.':'Alle drei Plakate sind fertig. Wähle 1, 2 oder 3. Erst danach wird das ausgewählte Motiv als erstes Shopify-Bild hochgeladen.');
    }catch(error){item.generating=false;console.warn('[telegram] BANNER_GENERATION_FAILED '+String(error?.message||'FAILED'));await send(chatId,(lang==='cs'?'Generování plakátů selhalo: ':'Die Banner-Erstellung ist fehlgeschlagen: ')+String(error?.message||'BANNER_GENERATION_FAILED')+'.');}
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
        const [action,id,indexText]=data.split(':');
        const item=pendingBanners.get(id);
        if(!item){await send(callbackChatId,'Dieser Banner-Entwurf ist abgelaufen. Bitte /banner erneut senden.');return;}
        if(action==='banner_generate'){
          await generateApprovedBanner(callbackChatId,id,item);
          return;
        }
        if(action==='banner_select'){
          const index=Number(indexText);
          const variant=item.variants?.[index];
          if(!Number.isInteger(index)||!variant?.buffer){await send(callbackChatId,'Diese Banner-Variante ist nicht verfügbar.');return;}
          if(item.uploading){await send(callbackChatId,'Der Shopify-Upload läuft bereits.');return;}
          if(typeof uploadSelectedBanner!=='function'){await send(callbackChatId,'Shopify-Upload ist in diesem Deployment nicht verfügbar.');return;}
          item.uploading=true;
          try{
            const result=await uploadSelectedBanner({product:item.product,buffer:variant.buffer,filename:variant.filename});
            await send(callbackChatId,'Shopify-Upload erfolgreich. Variante '+(index+1)+' ist jetzt das erste Hauptbild von „'+item.product.title+'“.\n'+(result.url||''));
            pendingBanners.delete(id);
          }catch(error){item.uploading=false;await send(callbackChatId,'Shopify-Upload fehlgeschlagen: '+String(error?.message||'SHOPIFY_UPLOAD_FAILED')+'. Es wurde keine Veröffentlichung ausgelöst.');}
          return;
        }
        if(action==='banner_retry'){
          await send(callbackChatId,'Die drei Varianten sind bereits erstellt. Wähle bitte Variante 1, 2 oder 3. Eine neue Generierung ist nicht erforderlich.');
          return;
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
        await send(chatId,'Homestro Marketing-Assistent\nNapiš jednoduše název produktu nebo požadavek česky či německy – například „Erazer XP6“ nebo „udělej marketing na Erazer XP6“. Najdu produkt, připravím německé texty pro Facebook a Instagram a nabídnu tlačítko pro tři AI plakáty. Placená generace se spustí až po kliknutí.\n/report – stav pilota\n/inzerat – Kleinanzeigen návrhy pro MS Handwerk');
        return;
      }
      if(command==='/inzerat') {
        await send(chatId,'MS HANDWERK & SERVICE · KLEINANZEIGEN\n\nAlte Anzeigen bitte nach deiner Prüfung selbst entfernen und diese Texte anschließend neu einstellen. Es wird nichts automatisch gelöscht oder veröffentlicht.\n\n'+buildKleinanzeigenDrafts());
        return;
      }
      if(command==='/status'||command==='/report') {
        const status=await getStatus?.()||{};
        await send(chatId,statusText(status));
        return;
      }
      if(command==='/banner') {
        if(!argument){await send(chatId,'Verwendung: /banner Produktname oder Shopify-URL');return;}
        await startBannerPreview(chatId,argument);
        return;
      }
      if(command==='/banner_confirm') {
        const id=argument.trim(),item=pendingBanners.get(id);
        if(!item){await send(chatId,'Potvrzení plakátů nebylo nalezeno nebo vypršelo. Pošli znovu název produktu.');return;}
        await generateApprovedBanner(chatId,id,item);
        return;
      }
      // Product names and marketing requests are handled before generic chat.
      if(!command.startsWith('/')) {
        const lang=isCzech(text)?'cs':(/[äöüß]/i.test(text)||/\b(?:hallo|guten|danke|mach|bitte|erstelle|werbung|marketing|produkt|für|fuer)\b/i.test(text)?'de':'cs');
        const marketingIntent=/\b(?:marketing|werbung|werbeanzeige|werbefoto|reklam(?:a|u|ni|ní)|plak(?:at|át)|poster|banner|foto|fotky|bilder?|obrazek|obrázek|facebook|instagram|reklamu)\b/i.test(text);
        const shortProductQuery=text.length<=90&&!/[?!.]{1,}/.test(text)&&!/\b(?:ahoj|čau|cau|dobrý den|dobry den|děkuji|dekuji|díky|diky|prosím|prosim|hello|hi|hallo|guten morgen|guten tag|danke|wie geht|co je|jak se)\b/i.test(text);
        if(marketingIntent||shortProductQuery) {
          let productQuery=text;
          if(marketingIntent) {
            const afterPreposition=text.match(/\b(?:für|fuer|auf|for|von|of|na|pro|o|on|s|se)\s+(.+)$/i);
            if(afterPreposition)productQuery=afterPreposition[1].trim();
            else productQuery=text.replace(/^.*?\b(?:marketing|werbung|werbeanzeige|werbefoto|reklam(?:a|u|ni|ní)|plak(?:at|át)|poster|banner|foto|fotky|bilder?|obrazek|obrázek|facebook|instagram|reklamu)\b/i,'').trim();
            productQuery=productQuery.replace(/\b(?:produkt(?:u|em)?|na|pro|für|fuer)\b/gi,' ').replace(/^[\s:,-]+|[\s?!.,]+$/g,'').trim();
          }
          if(productQuery) {
            let product=null,candidates=[];
            try{product=await findProduct?.(productQuery);}catch(error){console.warn('[telegram] NATURAL_PRODUCT_LOOKUP_FAILED '+String(error?.message||'LOOKUP_FAILED'));}
            if(!product&&typeof searchProducts==='function') {
              try{candidates=await searchProducts(productQuery)||[];}catch(error){console.warn('[telegram] NATURAL_PRODUCT_CANDIDATES_FAILED '+String(error?.message||'LOOKUP_FAILED'));}
              const words=productQuery.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').split(/[^a-z0-9]+/).filter(w=>w.length>1);
              const ranked=candidates.map(p=>{
                const title=String(p.title||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
                const hits=words.filter(w=>title.includes(w)).length;
                return {product:p,score:words.length?hits/words.length:0};
              }).sort((a,b)=>b.score-a.score);
              if(ranked[0]?.score>=0.6)product=ranked[0].product;
              if(!product) {
                const suggestions=ranked.filter(x=>x.product.status==='ACTIVE'&&!(x.product.tags||[]).some(t=>['homestro-ai-rejected','homestro-qa-rejected'].includes(String(t).toLowerCase()))&&x.product.featuredImage?.url&&(x.product.variants?.nodes||[]).some(v=>Number(v.inventoryQuantity)>0)).slice(0,5).map((x,i)=>(i+1)+'. '+x.product.title).join('\n');
                const rejected=ranked.find(x=>x.score>=0.6&&(x.product.tags||[]).some(t=>['homestro-ai-rejected','homestro-qa-rejected'].includes(String(t).toLowerCase())));
                if(rejected) {
                  const tag=rejected.product.tags.find(t=>['homestro-ai-rejected','homestro-qa-rejected'].includes(String(t).toLowerCase()));
                  await send(chatId,lang==='cs'?'Produkt „'+rejected.product.title+'“ je blokovaný štítkem '+tag+'. Reklamu nevytvořím.'+(suggestions?'\n\nPět aktivních alternativ:\n'+suggestions:''):'Produkt „'+rejected.product.title+'“ ist durch das Tag '+tag+' gesperrt.'+(suggestions?'\n\nFünf aktive Alternativen:\n'+suggestions:''));
                  return;
                }
                const prefix=lang==='cs'?'Produkt „'+productQuery+'“ jsem v Shopify nenašel.':'Ich habe „'+productQuery+'“ in Shopify nicht gefunden.';
                const notFoundTail=lang==='cs'?(suggestions?'\n\nPět nejbližších aktivních produktů připravených k propagaci:\n'+suggestions:'\n\nV Shopify se nepodařilo najít vhodný aktivní produkt.'):(suggestions?'\n\nFünf passende aktive Produkte mit Bestand:\n'+suggestions:'\n\nIn Shopify wurde kein passendes aktives Produkt gefunden.');
                await send(chatId,prefix+notFoundTail);
                if(marketingIntent||shortProductQuery)return;
              }
            }
            if(product){await startBannerPreview(chatId,productQuery,product,lang);return;}
            if(marketingIntent)return;
          }
        }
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
              model:'gpt-4o-mini',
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
          if(!response.ok||!answer) {
            const providerError=payload?.error||{};
            const detail=String(providerError.message||'No response content').replace(/[\\r\\n]+/g,' ').slice(0,500);
            const code=String(providerError.code||providerError.type||'unknown').slice(0,100);
            const failure=new Error('OPENAI_HTTP_'+response.status+' '+code+': '+detail);
            failure.httpStatus=response.status; failure.providerCode=code;
            throw failure;
          }
          await send(chatId,String(answer).slice(0,MAX_MESSAGE_LENGTH));
        } catch(error) {
          console.warn('[telegram] AI_REPLY_FAILED '+JSON.stringify({httpStatus:error?.httpStatus||null,providerCode:error?.providerCode||null,message:String(error?.message||'AI_REPLY_FAILED').slice(0,600)}));
          if(command==='/reklama') {
            await send(chatId,msHandwerkAdDraft(argument)+'\\n\\nOpenAI odpověď selhala: '+String(error?.message||'neznámá chyba')+'. Toto je bezpečný šablonový návrh.');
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
  void telegramApi(token,'setWebhook',{url:webhookUrl,secret_token:secret,allowed_updates:['message','callback_query']})
    .then(()=>console.log('[telegram] WEBHOOK_REGISTERED '+JSON.stringify({url:webhookUrl,chatRestrictionConfigured:Boolean(configuredChat)})))
    .catch(error=>console.warn('[telegram] WEBHOOK_SETUP_FAILED '+String(error?.message||'SET_WEBHOOK_FAILED')));
  return true;
}

function buildKleinanzeigenDrafts(cycle){return kleinanzeigenDrafts(cycle).join('\n\n');}

module.exports={registerTelegramBot,buildKleinanzeigenDrafts,kleinanzeigenDrafts};
:'Geschätzte KI-Kosten für 6 fotorealistische Szenen: ca. '\n\n'+productInfo+'\n\n'+adDraft(product)+'\n\n'+costLine+cost+'.\n'+approval,{inline_keyboard:[[{text:button,callback_data:'banner_generate:'+id}]]});
    return true;
  };
  const generateApprovedBanner=async(chatId,id,item)=>{
    const lang=item.language||'cs';
    if(Date.now()-item.createdAt>30*60*1000){pendingBanners.delete(id);await send(chatId,lang==='cs'?'Potvrzení vypršelo. Pošli znovu název produktu.':'Die Freigabe ist abgelaufen. Bitte sende den Produktnamen erneut.');return;}
    if(item.generating){await send(chatId,lang==='cs'?'Generování šesti fotek už probíhá.':'Die sechs Fotos werden bereits erstellt.');return;}
    if(item.generationAttempted){await send(chatId,lang==='cs'?'Generování už bylo jednou spuštěno. Nebudu opakovat placený požadavek.':'Die kostenpflichtige Generierung wurde bereits gestartet und wird nicht wiederholt.');return;}
    item.generationAttempted=true;item.generating=true;
    try{
      const result=await generateBanner({product:item.product});
      const variants=Array.isArray(result?.variants)?result.variants:[];
      if(variants.length!==6||variants.some(v=>!Buffer.isBuffer(v.buffer)))throw new Error('BANNER_SIX_SCENES_REQUIRED');
      item.generating=false;item.confirmed=true;item.variants=variants;
      for(let i=0;i<variants.length;i++){
        const variant=variants[i];
        await sendPhoto(chatId,variant.buffer,'HOMESTRO · SZENE '+(i+1)+'/6 · '+['HOOK','LIFESTYLE','DETAIL','BENEFIT','STIMMUNG','CALL TO ACTION'][i]+'\\n'+item.product.title+'\\n'+(i===0?'ab '+result.price+' € | ':'')+'homestro.de',{inline_keyboard:[[{text:'Vybrat '+(i+1),callback_data:'banner_select:'+id+':'+i}]]});
      }
      try {
        if(typeof createBannerVideo!=='function')throw new Error('BANNER_VIDEO_ENCODER_UNAVAILABLE');
        const video=await createBannerVideo({variants});
        item.video=video;
        const keyboard={inline_keyboard:[
          [{text:'🎠 Nahrát všech 6 fotek jako Karusel do Shopify',callback_data:'banner_carousel:'+id}],
          [{text:'Vybrat 1',callback_data:'banner_select:'+id+':0'},{text:'Vybrat 2',callback_data:'banner_select:'+id+':1'},{text:'Vybrat 3',callback_data:'banner_select:'+id+':2'}],
          [{text:'Vybrat 4',callback_data:'banner_select:'+id+':3'},{text:'Vybrat 5',callback_data:'banner_select:'+id+':4'},{text:'Vybrat 6',callback_data:'banner_select:'+id+':5'}]
        ]};
        await sendVideo(chatId,video,'HOMESTRO · 6 SCENEN · 15 SEKUND · '+item.product.title,keyboard);
      } catch(videoError) {
        console.warn('[telegram] BANNER_VIDEO_FAILED '+String(videoError?.message||'FAILED'));
        await send(chatId,lang==='cs'?'Šest fotek je hotových, ale video se nepodařilo sestavit: '+String(videoError?.message||'VIDEO_FAILED')+'. Fotky můžeš nahrát jednotlivě nebo jako karusel.':'Sechs Fotos sind fertig, aber das Video konnte nicht erstellt werden: '+String(videoError?.message||'VIDEO_FAILED')+'. Du kannst die Bilder einzeln oder als Karussell hochladen.',{inline_keyboard:[[{text:'🎠 Nahrát všech 6 fotek jako Karusel do Shopify',callback_data:'banner_carousel:'+id}]]});
      }
      await send(chatId,lang==='cs'?'Všech 6 scén je hotových. Video je sestavené lokálně. Vyber jednu fotku pro hlavní pozici nebo nahraj celý karusel.':'Alle sechs Szenen sind fertig. Das Video wurde lokal erstellt. Wähle ein Bild als Titelbild oder lade das gesamte Karussell hoch.');
    }catch(error){item.generating=false;console.warn('[telegram] BANNER_GENERATION_FAILED '+String(error?.message||'FAILED'));await send(chatId,(lang==='cs'?'Generování plakátů selhalo: ':'Die Banner-Erstellung ist fehlgeschlagen: ')+String(error?.message||'BANNER_GENERATION_FAILED')+'.');}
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
        const [action,id,indexText]=data.split(':');
        const item=pendingBanners.get(id);
        if(!item){await send(callbackChatId,'Dieser Banner-Entwurf ist abgelaufen. Bitte /banner erneut senden.');return;}
        if(action==='banner_generate'){
          await generateApprovedBanner(callbackChatId,id,item);
          return;
        }
        if(action==='banner_carousel'){
          if(!item.confirmed||!Array.isArray(item.variants)||item.variants.length!==6){await send(callbackChatId,'Sechs freigegebene Bilder sind nicht verfügbar.');return;}
          if(item.uploading){await send(callbackChatId,'Der Shopify-Upload läuft bereits.');return;}
          if(typeof uploadBannerCarousel!=='function'){await send(callbackChatId,'Shopify-Karussell-Upload ist in diesem Deployment nicht verfügbar.');return;}
          item.uploading=true;
          try{
            const result=await uploadBannerCarousel({product:item.product,variants:item.variants});
            await send(callbackChatId,'Shopify-Karussell erfolgreich hochgeladen und Reihenfolge 1–6 verifiziert. Produkt: '+item.product.title+'\\n'+(result.urls||[]).join('\\n'));
            pendingBanners.delete(id);
          }catch(error){item.uploading=false;await send(callbackChatId,'Karussell-Upload fehlgeschlagen: '+String(error?.message||'SHOPIFY_CAROUSEL_UPLOAD_FAILED')+'. Es wurde nichts veröffentlicht.');}
          return;
        }
        if(action==='banner_select'){
          const index=Number(indexText);
          const variant=item.variants?.[index];
          if(!Number.isInteger(index)||!variant?.buffer){await send(callbackChatId,'Diese Banner-Variante ist nicht verfügbar.');return;}
          if(item.uploading){await send(callbackChatId,'Der Shopify-Upload läuft bereits.');return;}
          if(typeof uploadSelectedBanner!=='function'){await send(callbackChatId,'Shopify-Upload ist in diesem Deployment nicht verfügbar.');return;}
          item.uploading=true;
          try{
            const result=await uploadSelectedBanner({product:item.product,buffer:variant.buffer,filename:variant.filename});
            await send(callbackChatId,'Shopify-Upload erfolgreich. Variante '+(index+1)+' ist jetzt das erste Hauptbild von „'+item.product.title+'“.\n'+(result.url||''));
            pendingBanners.delete(id);
          }catch(error){item.uploading=false;await send(callbackChatId,'Shopify-Upload fehlgeschlagen: '+String(error?.message||'SHOPIFY_UPLOAD_FAILED')+'. Es wurde keine Veröffentlichung ausgelöst.');}
          return;
        }
        if(action==='banner_retry'){
          await send(callbackChatId,'Die drei Varianten sind bereits erstellt. Wähle bitte Variante 1, 2 oder 3. Eine neue Generierung ist nicht erforderlich.');
          return;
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
        await send(chatId,'Homestro Marketing-Assistent\nNapiš jednoduše název produktu nebo požadavek česky či německy – například „Erazer XP6“ nebo „udělej marketing na Erazer XP6“. Najdu produkt, připravím německé texty pro Facebook a Instagram a nabídnu tlačítko pro šest AI fotek a video. Placená generace se spustí až po kliknutí.\n/report – stav pilota\n/inzerat – Kleinanzeigen návrhy pro MS Handwerk');
        return;
      }
      if(command==='/inzerat') {
        await send(chatId,'MS HANDWERK & SERVICE · KLEINANZEIGEN\n\nAlte Anzeigen bitte nach deiner Prüfung selbst entfernen und diese Texte anschließend neu einstellen. Es wird nichts automatisch gelöscht oder veröffentlicht.\n\n'+buildKleinanzeigenDrafts());
        return;
      }
      if(command==='/status'||command==='/report') {
        const status=await getStatus?.()||{};
        await send(chatId,statusText(status));
        return;
      }
      if(command==='/banner') {
        if(!argument){await send(chatId,'Verwendung: /banner Produktname oder Shopify-URL');return;}
        await startBannerPreview(chatId,argument);
        return;
      }
      if(command==='/banner_confirm') {
        const id=argument.trim(),item=pendingBanners.get(id);
        if(!item){await send(chatId,'Potvrzení plakátů nebylo nalezeno nebo vypršelo. Pošli znovu název produktu.');return;}
        await generateApprovedBanner(chatId,id,item);
        return;
      }
      // Product names and marketing requests are handled before generic chat.
      if(!command.startsWith('/')) {
        const lang=isCzech(text)?'cs':(/[äöüß]/i.test(text)||/\b(?:hallo|guten|danke|mach|bitte|erstelle|werbung|marketing|produkt|für|fuer)\b/i.test(text)?'de':'cs');
        const marketingIntent=/\b(?:marketing|werbung|werbeanzeige|werbefoto|reklam(?:a|u|ni|ní)|plak(?:at|át)|poster|banner|foto|fotky|bilder?|obrazek|obrázek|facebook|instagram|reklamu)\b/i.test(text);
        const shortProductQuery=text.length<=90&&!/[?!.]{1,}/.test(text)&&!/\b(?:ahoj|čau|cau|dobrý den|dobry den|děkuji|dekuji|díky|diky|prosím|prosim|hello|hi|hallo|guten morgen|guten tag|danke|wie geht|co je|jak se)\b/i.test(text);
        if(marketingIntent||shortProductQuery) {
          let productQuery=text;
          if(marketingIntent) {
            const afterPreposition=text.match(/\b(?:für|fuer|auf|for|von|of|na|pro|o|on|s|se)\s+(.+)$/i);
            if(afterPreposition)productQuery=afterPreposition[1].trim();
            else productQuery=text.replace(/^.*?\b(?:marketing|werbung|werbeanzeige|werbefoto|reklam(?:a|u|ni|ní)|plak(?:at|át)|poster|banner|foto|fotky|bilder?|obrazek|obrázek|facebook|instagram|reklamu)\b/i,'').trim();
            productQuery=productQuery.replace(/\b(?:produkt(?:u|em)?|na|pro|für|fuer)\b/gi,' ').replace(/^[\s:,-]+|[\s?!.,]+$/g,'').trim();
          }
          if(productQuery) {
            let product=null,candidates=[];
            try{product=await findProduct?.(productQuery);}catch(error){console.warn('[telegram] NATURAL_PRODUCT_LOOKUP_FAILED '+String(error?.message||'LOOKUP_FAILED'));}
            if(!product&&typeof searchProducts==='function') {
              try{candidates=await searchProducts(productQuery)||[];}catch(error){console.warn('[telegram] NATURAL_PRODUCT_CANDIDATES_FAILED '+String(error?.message||'LOOKUP_FAILED'));}
              const words=productQuery.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').split(/[^a-z0-9]+/).filter(w=>w.length>1);
              const ranked=candidates.map(p=>{
                const title=String(p.title||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
                const hits=words.filter(w=>title.includes(w)).length;
                return {product:p,score:words.length?hits/words.length:0};
              }).sort((a,b)=>b.score-a.score);
              if(ranked[0]?.score>=0.6)product=ranked[0].product;
              if(!product) {
                const suggestions=ranked.filter(x=>x.product.status==='ACTIVE'&&!(x.product.tags||[]).some(t=>['homestro-ai-rejected','homestro-qa-rejected'].includes(String(t).toLowerCase()))&&x.product.featuredImage?.url&&(x.product.variants?.nodes||[]).some(v=>Number(v.inventoryQuantity)>0)).slice(0,5).map((x,i)=>(i+1)+'. '+x.product.title).join('\n');
                const rejected=ranked.find(x=>x.score>=0.6&&(x.product.tags||[]).some(t=>['homestro-ai-rejected','homestro-qa-rejected'].includes(String(t).toLowerCase())));
                if(rejected) {
                  const tag=rejected.product.tags.find(t=>['homestro-ai-rejected','homestro-qa-rejected'].includes(String(t).toLowerCase()));
                  await send(chatId,lang==='cs'?'Produkt „'+rejected.product.title+'“ je blokovaný štítkem '+tag+'. Reklamu nevytvořím.'+(suggestions?'\n\nPět aktivních alternativ:\n'+suggestions:''):'Produkt „'+rejected.product.title+'“ ist durch das Tag '+tag+' gesperrt.'+(suggestions?'\n\nFünf aktive Alternativen:\n'+suggestions:''));
                  return;
                }
                const prefix=lang==='cs'?'Produkt „'+productQuery+'“ jsem v Shopify nenašel.':'Ich habe „'+productQuery+'“ in Shopify nicht gefunden.';
                const notFoundTail=lang==='cs'?(suggestions?'\n\nPět nejbližších aktivních produktů připravených k propagaci:\n'+suggestions:'\n\nV Shopify se nepodařilo najít vhodný aktivní produkt.'):(suggestions?'\n\nFünf passende aktive Produkte mit Bestand:\n'+suggestions:'\n\nIn Shopify wurde kein passendes aktives Produkt gefunden.');
                await send(chatId,prefix+notFoundTail);
                if(marketingIntent||shortProductQuery)return;
              }
            }
            if(product){await startBannerPreview(chatId,productQuery,product,lang);return;}
            if(marketingIntent)return;
          }
        }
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
              model:'gpt-4o-mini',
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
          if(!response.ok||!answer) {
            const providerError=payload?.error||{};
            const detail=String(providerError.message||'No response content').replace(/[\\r\\n]+/g,' ').slice(0,500);
            const code=String(providerError.code||providerError.type||'unknown').slice(0,100);
            const failure=new Error('OPENAI_HTTP_'+response.status+' '+code+': '+detail);
            failure.httpStatus=response.status; failure.providerCode=code;
            throw failure;
          }
          await send(chatId,String(answer).slice(0,MAX_MESSAGE_LENGTH));
        } catch(error) {
          console.warn('[telegram] AI_REPLY_FAILED '+JSON.stringify({httpStatus:error?.httpStatus||null,providerCode:error?.providerCode||null,message:String(error?.message||'AI_REPLY_FAILED').slice(0,600)}));
          if(command==='/reklama') {
            await send(chatId,msHandwerkAdDraft(argument)+'\\n\\nOpenAI odpověď selhala: '+String(error?.message||'neznámá chyba')+'. Toto je bezpečný šablonový návrh.');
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
  void telegramApi(token,'setWebhook',{url:webhookUrl,secret_token:secret,allowed_updates:['message','callback_query']})
    .then(()=>console.log('[telegram] WEBHOOK_REGISTERED '+JSON.stringify({url:webhookUrl,chatRestrictionConfigured:Boolean(configuredChat)})))
    .catch(error=>console.warn('[telegram] WEBHOOK_SETUP_FAILED '+String(error?.message||'SET_WEBHOOK_FAILED')));
  return true;
}

function buildKleinanzeigenDrafts(cycle){return kleinanzeigenDrafts(cycle).join('\n\n');}

module.exports={registerTelegramBot,buildKleinanzeigenDrafts,kleinanzeigenDrafts};
:'Geschätzte KI-Kosten für 6 fotorealistische Szenen: ca. 
    await send(chatId,lead+'\n\n'+productInfo+'\n\n'+adDraft(product)+'\n\n'+costLine+cost+'.\n'+approval,{inline_keyboard:[[{text:button,callback_data:'banner_generate:'+id}]]});
    return true;
  };
  const generateApprovedBanner=async(chatId,id,item)=>{
    const lang=item.language||'cs';
    if(Date.now()-item.createdAt>30*60*1000){pendingBanners.delete(id);await send(chatId,lang==='cs'?'Potvrzení vypršelo. Pošli znovu název produktu.':'Die Freigabe ist abgelaufen. Bitte sende den Produktnamen erneut.');return;}
    if(item.generating){await send(chatId,lang==='cs'?'Generování tří plakátů už probíhá.':'Die drei Plakate werden bereits erstellt.');return;}
    if(item.generationAttempted){await send(chatId,lang==='cs'?'Generování už bylo jednou spuštěno. Nebudu opakovat placený požadavek.':'Die kostenpflichtige Generierung wurde bereits gestartet und wird nicht wiederholt.');return;}
    item.generationAttempted=true;item.generating=true;
    try{
      const result=await generateBanner({product:item.product});
      const variants=Array.isArray(result?.variants)?result.variants:[];
      if(variants.length!==3||variants.some(v=>!Buffer.isBuffer(v.buffer)))throw new Error('BANNER_THREE_VARIANTS_REQUIRED');
      item.generating=false;item.confirmed=true;item.variants=variants;
      for(let i=0;i<variants.length;i++){
        const variant=variants[i];
        await sendPhoto(chatId,variant.buffer,'HOMESTRO · '+['EDEL','STIMMUNG','PLAKATIV'][i]+'\n'+item.product.title+'\nab '+result.price+' € | homestro.de',{inline_keyboard:[[{text:'Vybrat '+(i+1),callback_data:'banner_select:'+id+':'+i}]]});
      }
      await send(chatId,lang==='cs'?'Všechny tři plakáty jsou hotové. Vyber 1, 2 nebo 3. Teprve poté se vybraný plakát nahraje do Shopify jako první fotografie.':'Alle drei Plakate sind fertig. Wähle 1, 2 oder 3. Erst danach wird das ausgewählte Motiv als erstes Shopify-Bild hochgeladen.');
    }catch(error){item.generating=false;console.warn('[telegram] BANNER_GENERATION_FAILED '+String(error?.message||'FAILED'));await send(chatId,(lang==='cs'?'Generování plakátů selhalo: ':'Die Banner-Erstellung ist fehlgeschlagen: ')+String(error?.message||'BANNER_GENERATION_FAILED')+'.');}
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
        const [action,id,indexText]=data.split(':');
        const item=pendingBanners.get(id);
        if(!item){await send(callbackChatId,'Dieser Banner-Entwurf ist abgelaufen. Bitte /banner erneut senden.');return;}
        if(action==='banner_generate'){
          await generateApprovedBanner(callbackChatId,id,item);
          return;
        }
        if(action==='banner_select'){
          const index=Number(indexText);
          const variant=item.variants?.[index];
          if(!Number.isInteger(index)||!variant?.buffer){await send(callbackChatId,'Diese Banner-Variante ist nicht verfügbar.');return;}
          if(item.uploading){await send(callbackChatId,'Der Shopify-Upload läuft bereits.');return;}
          if(typeof uploadSelectedBanner!=='function'){await send(callbackChatId,'Shopify-Upload ist in diesem Deployment nicht verfügbar.');return;}
          item.uploading=true;
          try{
            const result=await uploadSelectedBanner({product:item.product,buffer:variant.buffer,filename:variant.filename});
            await send(callbackChatId,'Shopify-Upload erfolgreich. Variante '+(index+1)+' ist jetzt das erste Hauptbild von „'+item.product.title+'“.\n'+(result.url||''));
            pendingBanners.delete(id);
          }catch(error){item.uploading=false;await send(callbackChatId,'Shopify-Upload fehlgeschlagen: '+String(error?.message||'SHOPIFY_UPLOAD_FAILED')+'. Es wurde keine Veröffentlichung ausgelöst.');}
          return;
        }
        if(action==='banner_retry'){
          await send(callbackChatId,'Die drei Varianten sind bereits erstellt. Wähle bitte Variante 1, 2 oder 3. Eine neue Generierung ist nicht erforderlich.');
          return;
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
        await send(chatId,'Homestro Marketing-Assistent\nNapiš jednoduše název produktu nebo požadavek česky či německy – například „Erazer XP6“ nebo „udělej marketing na Erazer XP6“. Najdu produkt, připravím německé texty pro Facebook a Instagram a nabídnu tlačítko pro tři AI plakáty. Placená generace se spustí až po kliknutí.\n/report – stav pilota\n/inzerat – Kleinanzeigen návrhy pro MS Handwerk');
        return;
      }
      if(command==='/inzerat') {
        await send(chatId,'MS HANDWERK & SERVICE · KLEINANZEIGEN\n\nAlte Anzeigen bitte nach deiner Prüfung selbst entfernen und diese Texte anschließend neu einstellen. Es wird nichts automatisch gelöscht oder veröffentlicht.\n\n'+buildKleinanzeigenDrafts());
        return;
      }
      if(command==='/status'||command==='/report') {
        const status=await getStatus?.()||{};
        await send(chatId,statusText(status));
        return;
      }
      if(command==='/banner') {
        if(!argument){await send(chatId,'Verwendung: /banner Produktname oder Shopify-URL');return;}
        await startBannerPreview(chatId,argument);
        return;
      }
      if(command==='/banner_confirm') {
        const id=argument.trim(),item=pendingBanners.get(id);
        if(!item){await send(chatId,'Potvrzení plakátů nebylo nalezeno nebo vypršelo. Pošli znovu název produktu.');return;}
        await generateApprovedBanner(chatId,id,item);
        return;
      }
      // Product names and marketing requests are handled before generic chat.
      if(!command.startsWith('/')) {
        const lang=isCzech(text)?'cs':(/[äöüß]/i.test(text)||/\b(?:hallo|guten|danke|mach|bitte|erstelle|werbung|marketing|produkt|für|fuer)\b/i.test(text)?'de':'cs');
        const marketingIntent=/\b(?:marketing|werbung|werbeanzeige|werbefoto|reklam(?:a|u|ni|ní)|plak(?:at|át)|poster|banner|foto|fotky|bilder?|obrazek|obrázek|facebook|instagram|reklamu)\b/i.test(text);
        const shortProductQuery=text.length<=90&&!/[?!.]{1,}/.test(text)&&!/\b(?:ahoj|čau|cau|dobrý den|dobry den|děkuji|dekuji|díky|diky|prosím|prosim|hello|hi|hallo|guten morgen|guten tag|danke|wie geht|co je|jak se)\b/i.test(text);
        if(marketingIntent||shortProductQuery) {
          let productQuery=text;
          if(marketingIntent) {
            const afterPreposition=text.match(/\b(?:für|fuer|auf|for|von|of|na|pro|o|on|s|se)\s+(.+)$/i);
            if(afterPreposition)productQuery=afterPreposition[1].trim();
            else productQuery=text.replace(/^.*?\b(?:marketing|werbung|werbeanzeige|werbefoto|reklam(?:a|u|ni|ní)|plak(?:at|át)|poster|banner|foto|fotky|bilder?|obrazek|obrázek|facebook|instagram|reklamu)\b/i,'').trim();
            productQuery=productQuery.replace(/\b(?:produkt(?:u|em)?|na|pro|für|fuer)\b/gi,' ').replace(/^[\s:,-]+|[\s?!.,]+$/g,'').trim();
          }
          if(productQuery) {
            let product=null,candidates=[];
            try{product=await findProduct?.(productQuery);}catch(error){console.warn('[telegram] NATURAL_PRODUCT_LOOKUP_FAILED '+String(error?.message||'LOOKUP_FAILED'));}
            if(!product&&typeof searchProducts==='function') {
              try{candidates=await searchProducts(productQuery)||[];}catch(error){console.warn('[telegram] NATURAL_PRODUCT_CANDIDATES_FAILED '+String(error?.message||'LOOKUP_FAILED'));}
              const words=productQuery.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').split(/[^a-z0-9]+/).filter(w=>w.length>1);
              const ranked=candidates.map(p=>{
                const title=String(p.title||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
                const hits=words.filter(w=>title.includes(w)).length;
                return {product:p,score:words.length?hits/words.length:0};
              }).sort((a,b)=>b.score-a.score);
              if(ranked[0]?.score>=0.6)product=ranked[0].product;
              if(!product) {
                const suggestions=ranked.filter(x=>x.product.status==='ACTIVE'&&!(x.product.tags||[]).some(t=>['homestro-ai-rejected','homestro-qa-rejected'].includes(String(t).toLowerCase()))&&x.product.featuredImage?.url&&(x.product.variants?.nodes||[]).some(v=>Number(v.inventoryQuantity)>0)).slice(0,5).map((x,i)=>(i+1)+'. '+x.product.title).join('\n');
                const rejected=ranked.find(x=>x.score>=0.6&&(x.product.tags||[]).some(t=>['homestro-ai-rejected','homestro-qa-rejected'].includes(String(t).toLowerCase())));
                if(rejected) {
                  const tag=rejected.product.tags.find(t=>['homestro-ai-rejected','homestro-qa-rejected'].includes(String(t).toLowerCase()));
                  await send(chatId,lang==='cs'?'Produkt „'+rejected.product.title+'“ je blokovaný štítkem '+tag+'. Reklamu nevytvořím.'+(suggestions?'\n\nPět aktivních alternativ:\n'+suggestions:''):'Produkt „'+rejected.product.title+'“ ist durch das Tag '+tag+' gesperrt.'+(suggestions?'\n\nFünf aktive Alternativen:\n'+suggestions:''));
                  return;
                }
                const prefix=lang==='cs'?'Produkt „'+productQuery+'“ jsem v Shopify nenašel.':'Ich habe „'+productQuery+'“ in Shopify nicht gefunden.';
                const notFoundTail=lang==='cs'?(suggestions?'\n\nPět nejbližších aktivních produktů připravených k propagaci:\n'+suggestions:'\n\nV Shopify se nepodařilo najít vhodný aktivní produkt.'):(suggestions?'\n\nFünf passende aktive Produkte mit Bestand:\n'+suggestions:'\n\nIn Shopify wurde kein passendes aktives Produkt gefunden.');
                await send(chatId,prefix+notFoundTail);
                if(marketingIntent||shortProductQuery)return;
              }
            }
            if(product){await startBannerPreview(chatId,productQuery,product,lang);return;}
            if(marketingIntent)return;
          }
        }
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
              model:'gpt-4o-mini',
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
          if(!response.ok||!answer) {
            const providerError=payload?.error||{};
            const detail=String(providerError.message||'No response content').replace(/[\\r\\n]+/g,' ').slice(0,500);
            const code=String(providerError.code||providerError.type||'unknown').slice(0,100);
            const failure=new Error('OPENAI_HTTP_'+response.status+' '+code+': '+detail);
            failure.httpStatus=response.status; failure.providerCode=code;
            throw failure;
          }
          await send(chatId,String(answer).slice(0,MAX_MESSAGE_LENGTH));
        } catch(error) {
          console.warn('[telegram] AI_REPLY_FAILED '+JSON.stringify({httpStatus:error?.httpStatus||null,providerCode:error?.providerCode||null,message:String(error?.message||'AI_REPLY_FAILED').slice(0,600)}));
          if(command==='/reklama') {
            await send(chatId,msHandwerkAdDraft(argument)+'\\n\\nOpenAI odpověď selhala: '+String(error?.message||'neznámá chyba')+'. Toto je bezpečný šablonový návrh.');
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
  void telegramApi(token,'setWebhook',{url:webhookUrl,secret_token:secret,allowed_updates:['message','callback_query']})
    .then(()=>console.log('[telegram] WEBHOOK_REGISTERED '+JSON.stringify({url:webhookUrl,chatRestrictionConfigured:Boolean(configuredChat)})))
    .catch(error=>console.warn('[telegram] WEBHOOK_SETUP_FAILED '+String(error?.message||'SET_WEBHOOK_FAILED')));
  return true;
}

function buildKleinanzeigenDrafts(cycle){return kleinanzeigenDrafts(cycle).join('\n\n');}

module.exports={registerTelegramBot,buildKleinanzeigenDrafts,kleinanzeigenDrafts};
;
    await send(chatId,lead+'\n\n'+productInfo+'\n\n'+adDraft(product)+'\n\n'+costLine+cost+'.\n'+approval,{inline_keyboard:[[{text:button,callback_data:'banner_generate:'+id}]]});
    return true;
  };
  const generateApprovedBanner=async(chatId,id,item)=>{
    const lang=item.language||'cs';
    if(Date.now()-item.createdAt>30*60*1000){pendingBanners.delete(id);await send(chatId,lang==='cs'?'Potvrzení vypršelo. Pošli znovu název produktu.':'Die Freigabe ist abgelaufen. Bitte sende den Produktnamen erneut.');return;}
    if(item.generating){await send(chatId,lang==='cs'?'Generování tří plakátů už probíhá.':'Die drei Plakate werden bereits erstellt.');return;}
    if(item.generationAttempted){await send(chatId,lang==='cs'?'Generování už bylo jednou spuštěno. Nebudu opakovat placený požadavek.':'Die kostenpflichtige Generierung wurde bereits gestartet und wird nicht wiederholt.');return;}
    item.generationAttempted=true;item.generating=true;
    try{
      const result=await generateBanner({product:item.product});
      const variants=Array.isArray(result?.variants)?result.variants:[];
      if(variants.length!==3||variants.some(v=>!Buffer.isBuffer(v.buffer)))throw new Error('BANNER_THREE_VARIANTS_REQUIRED');
      item.generating=false;item.confirmed=true;item.variants=variants;
      for(let i=0;i<variants.length;i++){
        const variant=variants[i];
        await sendPhoto(chatId,variant.buffer,'HOMESTRO · '+['EDEL','STIMMUNG','PLAKATIV'][i]+'\n'+item.product.title+'\nab '+result.price+' € | homestro.de',{inline_keyboard:[[{text:'Vybrat '+(i+1),callback_data:'banner_select:'+id+':'+i}]]});
      }
      await send(chatId,lang==='cs'?'Všechny tři plakáty jsou hotové. Vyber 1, 2 nebo 3. Teprve poté se vybraný plakát nahraje do Shopify jako první fotografie.':'Alle drei Plakate sind fertig. Wähle 1, 2 oder 3. Erst danach wird das ausgewählte Motiv als erstes Shopify-Bild hochgeladen.');
    }catch(error){item.generating=false;console.warn('[telegram] BANNER_GENERATION_FAILED '+String(error?.message||'FAILED'));await send(chatId,(lang==='cs'?'Generování plakátů selhalo: ':'Die Banner-Erstellung ist fehlgeschlagen: ')+String(error?.message||'BANNER_GENERATION_FAILED')+'.');}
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
        const [action,id,indexText]=data.split(':');
        const item=pendingBanners.get(id);
        if(!item){await send(callbackChatId,'Dieser Banner-Entwurf ist abgelaufen. Bitte /banner erneut senden.');return;}
        if(action==='banner_generate'){
          await generateApprovedBanner(callbackChatId,id,item);
          return;
        }
        if(action==='banner_select'){
          const index=Number(indexText);
          const variant=item.variants?.[index];
          if(!Number.isInteger(index)||!variant?.buffer){await send(callbackChatId,'Diese Banner-Variante ist nicht verfügbar.');return;}
          if(item.uploading){await send(callbackChatId,'Der Shopify-Upload läuft bereits.');return;}
          if(typeof uploadSelectedBanner!=='function'){await send(callbackChatId,'Shopify-Upload ist in diesem Deployment nicht verfügbar.');return;}
          item.uploading=true;
          try{
            const result=await uploadSelectedBanner({product:item.product,buffer:variant.buffer,filename:variant.filename});
            await send(callbackChatId,'Shopify-Upload erfolgreich. Variante '+(index+1)+' ist jetzt das erste Hauptbild von „'+item.product.title+'“.\n'+(result.url||''));
            pendingBanners.delete(id);
          }catch(error){item.uploading=false;await send(callbackChatId,'Shopify-Upload fehlgeschlagen: '+String(error?.message||'SHOPIFY_UPLOAD_FAILED')+'. Es wurde keine Veröffentlichung ausgelöst.');}
          return;
        }
        if(action==='banner_retry'){
          await send(callbackChatId,'Die drei Varianten sind bereits erstellt. Wähle bitte Variante 1, 2 oder 3. Eine neue Generierung ist nicht erforderlich.');
          return;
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
        await send(chatId,'Homestro Marketing-Assistent\nNapiš jednoduše název produktu nebo požadavek česky či německy – například „Erazer XP6“ nebo „udělej marketing na Erazer XP6“. Najdu produkt, připravím německé texty pro Facebook a Instagram a nabídnu tlačítko pro tři AI plakáty. Placená generace se spustí až po kliknutí.\n/report – stav pilota\n/inzerat – Kleinanzeigen návrhy pro MS Handwerk');
        return;
      }
      if(command==='/inzerat') {
        await send(chatId,'MS HANDWERK & SERVICE · KLEINANZEIGEN\n\nAlte Anzeigen bitte nach deiner Prüfung selbst entfernen und diese Texte anschließend neu einstellen. Es wird nichts automatisch gelöscht oder veröffentlicht.\n\n'+buildKleinanzeigenDrafts());
        return;
      }
      if(command==='/status'||command==='/report') {
        const status=await getStatus?.()||{};
        await send(chatId,statusText(status));
        return;
      }
      if(command==='/banner') {
        if(!argument){await send(chatId,'Verwendung: /banner Produktname oder Shopify-URL');return;}
        await startBannerPreview(chatId,argument);
        return;
      }
      if(command==='/banner_confirm') {
        const id=argument.trim(),item=pendingBanners.get(id);
        if(!item){await send(chatId,'Potvrzení plakátů nebylo nalezeno nebo vypršelo. Pošli znovu název produktu.');return;}
        await generateApprovedBanner(chatId,id,item);
        return;
      }
      // Product names and marketing requests are handled before generic chat.
      if(!command.startsWith('/')) {
        const lang=isCzech(text)?'cs':(/[äöüß]/i.test(text)||/\b(?:hallo|guten|danke|mach|bitte|erstelle|werbung|marketing|produkt|für|fuer)\b/i.test(text)?'de':'cs');
        const marketingIntent=/\b(?:marketing|werbung|werbeanzeige|werbefoto|reklam(?:a|u|ni|ní)|plak(?:at|át)|poster|banner|foto|fotky|bilder?|obrazek|obrázek|facebook|instagram|reklamu)\b/i.test(text);
        const shortProductQuery=text.length<=90&&!/[?!.]{1,}/.test(text)&&!/\b(?:ahoj|čau|cau|dobrý den|dobry den|děkuji|dekuji|díky|diky|prosím|prosim|hello|hi|hallo|guten morgen|guten tag|danke|wie geht|co je|jak se)\b/i.test(text);
        if(marketingIntent||shortProductQuery) {
          let productQuery=text;
          if(marketingIntent) {
            const afterPreposition=text.match(/\b(?:für|fuer|auf|for|von|of|na|pro|o|on|s|se)\s+(.+)$/i);
            if(afterPreposition)productQuery=afterPreposition[1].trim();
            else productQuery=text.replace(/^.*?\b(?:marketing|werbung|werbeanzeige|werbefoto|reklam(?:a|u|ni|ní)|plak(?:at|át)|poster|banner|foto|fotky|bilder?|obrazek|obrázek|facebook|instagram|reklamu)\b/i,'').trim();
            productQuery=productQuery.replace(/\b(?:produkt(?:u|em)?|na|pro|für|fuer)\b/gi,' ').replace(/^[\s:,-]+|[\s?!.,]+$/g,'').trim();
          }
          if(productQuery) {
            let product=null,candidates=[];
            try{product=await findProduct?.(productQuery);}catch(error){console.warn('[telegram] NATURAL_PRODUCT_LOOKUP_FAILED '+String(error?.message||'LOOKUP_FAILED'));}
            if(!product&&typeof searchProducts==='function') {
              try{candidates=await searchProducts(productQuery)||[];}catch(error){console.warn('[telegram] NATURAL_PRODUCT_CANDIDATES_FAILED '+String(error?.message||'LOOKUP_FAILED'));}
              const words=productQuery.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').split(/[^a-z0-9]+/).filter(w=>w.length>1);
              const ranked=candidates.map(p=>{
                const title=String(p.title||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
                const hits=words.filter(w=>title.includes(w)).length;
                return {product:p,score:words.length?hits/words.length:0};
              }).sort((a,b)=>b.score-a.score);
              if(ranked[0]?.score>=0.6)product=ranked[0].product;
              if(!product) {
                const suggestions=ranked.filter(x=>x.product.status==='ACTIVE'&&!(x.product.tags||[]).some(t=>['homestro-ai-rejected','homestro-qa-rejected'].includes(String(t).toLowerCase()))&&x.product.featuredImage?.url&&(x.product.variants?.nodes||[]).some(v=>Number(v.inventoryQuantity)>0)).slice(0,5).map((x,i)=>(i+1)+'. '+x.product.title).join('\n');
                const rejected=ranked.find(x=>x.score>=0.6&&(x.product.tags||[]).some(t=>['homestro-ai-rejected','homestro-qa-rejected'].includes(String(t).toLowerCase())));
                if(rejected) {
                  const tag=rejected.product.tags.find(t=>['homestro-ai-rejected','homestro-qa-rejected'].includes(String(t).toLowerCase()));
                  await send(chatId,lang==='cs'?'Produkt „'+rejected.product.title+'“ je blokovaný štítkem '+tag+'. Reklamu nevytvořím.'+(suggestions?'\n\nPět aktivních alternativ:\n'+suggestions:''):'Produkt „'+rejected.product.title+'“ ist durch das Tag '+tag+' gesperrt.'+(suggestions?'\n\nFünf aktive Alternativen:\n'+suggestions:''));
                  return;
                }
                const prefix=lang==='cs'?'Produkt „'+productQuery+'“ jsem v Shopify nenašel.':'Ich habe „'+productQuery+'“ in Shopify nicht gefunden.';
                const notFoundTail=lang==='cs'?(suggestions?'\n\nPět nejbližších aktivních produktů připravených k propagaci:\n'+suggestions:'\n\nV Shopify se nepodařilo najít vhodný aktivní produkt.'):(suggestions?'\n\nFünf passende aktive Produkte mit Bestand:\n'+suggestions:'\n\nIn Shopify wurde kein passendes aktives Produkt gefunden.');
                await send(chatId,prefix+notFoundTail);
                if(marketingIntent||shortProductQuery)return;
              }
            }
            if(product){await startBannerPreview(chatId,productQuery,product,lang);return;}
            if(marketingIntent)return;
          }
        }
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
              model:'gpt-4o-mini',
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
          if(!response.ok||!answer) {
            const providerError=payload?.error||{};
            const detail=String(providerError.message||'No response content').replace(/[\\r\\n]+/g,' ').slice(0,500);
            const code=String(providerError.code||providerError.type||'unknown').slice(0,100);
            const failure=new Error('OPENAI_HTTP_'+response.status+' '+code+': '+detail);
            failure.httpStatus=response.status; failure.providerCode=code;
            throw failure;
          }
          await send(chatId,String(answer).slice(0,MAX_MESSAGE_LENGTH));
        } catch(error) {
          console.warn('[telegram] AI_REPLY_FAILED '+JSON.stringify({httpStatus:error?.httpStatus||null,providerCode:error?.providerCode||null,message:String(error?.message||'AI_REPLY_FAILED').slice(0,600)}));
          if(command==='/reklama') {
            await send(chatId,msHandwerkAdDraft(argument)+'\\n\\nOpenAI odpověď selhala: '+String(error?.message||'neznámá chyba')+'. Toto je bezpečný šablonový návrh.');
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
  void telegramApi(token,'setWebhook',{url:webhookUrl,secret_token:secret,allowed_updates:['message','callback_query']})
    .then(()=>console.log('[telegram] WEBHOOK_REGISTERED '+JSON.stringify({url:webhookUrl,chatRestrictionConfigured:Boolean(configuredChat)})))
    .catch(error=>console.warn('[telegram] WEBHOOK_SETUP_FAILED '+String(error?.message||'SET_WEBHOOK_FAILED')));
  return true;
}

function buildKleinanzeigenDrafts(cycle){return kleinanzeigenDrafts(cycle).join('\n\n');}

module.exports={registerTelegramBot,buildKleinanzeigenDrafts,kleinanzeigenDrafts};
;
    await send(chatId,lead+'\n\n'+productInfo+'\n\n'+adDraft(product)+'\n\n'+costLine+cost+'.\n'+approval,{inline_keyboard:[[{text:button,callback_data:'banner_generate:'+id}]]});
    return true;
  };
  const generateApprovedBanner=async(chatId,id,item)=>{
    const lang=item.language||'cs';
    if(Date.now()-item.createdAt>30*60*1000){pendingBanners.delete(id);await send(chatId,lang==='cs'?'Potvrzení vypršelo. Pošli znovu název produktu.':'Die Freigabe ist abgelaufen. Bitte sende den Produktnamen erneut.');return;}
    if(item.generating){await send(chatId,lang==='cs'?'Generování šesti fotek už probíhá.':'Die sechs Fotos werden bereits erstellt.');return;}
    if(item.generationAttempted){await send(chatId,lang==='cs'?'Generování už bylo jednou spuštěno. Nebudu opakovat placený požadavek.':'Die kostenpflichtige Generierung wurde bereits gestartet und wird nicht wiederholt.');return;}
    item.generationAttempted=true;item.generating=true;
    try{
      const result=await generateBanner({product:item.product});
      const variants=Array.isArray(result?.variants)?result.variants:[];
      if(variants.length!==6||variants.some(v=>!Buffer.isBuffer(v.buffer)))throw new Error('BANNER_SIX_SCENES_REQUIRED');
      item.generating=false;item.confirmed=true;item.variants=variants;
      for(let i=0;i<variants.length;i++){
        const variant=variants[i];
        await sendPhoto(chatId,variant.buffer,'HOMESTRO · SZENE '+(i+1)+'/6 · '+['HOOK','LIFESTYLE','DETAIL','BENEFIT','STIMMUNG','CALL TO ACTION'][i]+'\\n'+item.product.title+'\\n'+(i===0?'ab '+result.price+' € | ':'')+'homestro.de',{inline_keyboard:[[{text:'Vybrat '+(i+1),callback_data:'banner_select:'+id+':'+i}]]});
      }
      try {
        if(typeof createBannerVideo!=='function')throw new Error('BANNER_VIDEO_ENCODER_UNAVAILABLE');
        const video=await createBannerVideo({variants});
        item.video=video;
        const keyboard={inline_keyboard:[
          [{text:'🎠 Nahrát všech 6 fotek jako Karusel do Shopify',callback_data:'banner_carousel:'+id}],
          [{text:'Vybrat 1',callback_data:'banner_select:'+id+':0'},{text:'Vybrat 2',callback_data:'banner_select:'+id+':1'},{text:'Vybrat 3',callback_data:'banner_select:'+id+':2'}],
          [{text:'Vybrat 4',callback_data:'banner_select:'+id+':3'},{text:'Vybrat 5',callback_data:'banner_select:'+id+':4'},{text:'Vybrat 6',callback_data:'banner_select:'+id+':5'}]
        ]};
        await sendVideo(chatId,video,'HOMESTRO · 6 SCENEN · 15 SEKUND · '+item.product.title,keyboard);
      } catch(videoError) {
        console.warn('[telegram] BANNER_VIDEO_FAILED '+String(videoError?.message||'FAILED'));
        await send(chatId,lang==='cs'?'Šest fotek je hotových, ale video se nepodařilo sestavit: '+String(videoError?.message||'VIDEO_FAILED')+'. Fotky můžeš nahrát jednotlivě nebo jako karusel.':'Sechs Fotos sind fertig, aber das Video konnte nicht erstellt werden: '+String(videoError?.message||'VIDEO_FAILED')+'. Du kannst die Bilder einzeln oder als Karussell hochladen.',{inline_keyboard:[[{text:'🎠 Nahrát všech 6 fotek jako Karusel do Shopify',callback_data:'banner_carousel:'+id}]]});
      }
      await send(chatId,lang==='cs'?'Všech 6 scén je hotových. Video je sestavené lokálně. Vyber jednu fotku pro hlavní pozici nebo nahraj celý karusel.':'Alle sechs Szenen sind fertig. Das Video wurde lokal erstellt. Wähle ein Bild als Titelbild oder lade das gesamte Karussell hoch.');
    }catch(error){item.generating=false;console.warn('[telegram] BANNER_GENERATION_FAILED '+String(error?.message||'FAILED'));await send(chatId,(lang==='cs'?'Generování plakátů selhalo: ':'Die Banner-Erstellung ist fehlgeschlagen: ')+String(error?.message||'BANNER_GENERATION_FAILED')+'.');}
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
        const [action,id,indexText]=data.split(':');
        const item=pendingBanners.get(id);
        if(!item){await send(callbackChatId,'Dieser Banner-Entwurf ist abgelaufen. Bitte /banner erneut senden.');return;}
        if(action==='banner_generate'){
          await generateApprovedBanner(callbackChatId,id,item);
          return;
        }
        if(action==='banner_carousel'){
          if(!item.confirmed||!Array.isArray(item.variants)||item.variants.length!==6){await send(callbackChatId,'Sechs freigegebene Bilder sind nicht verfügbar.');return;}
          if(item.uploading){await send(callbackChatId,'Der Shopify-Upload läuft bereits.');return;}
          if(typeof uploadBannerCarousel!=='function'){await send(callbackChatId,'Shopify-Karussell-Upload ist in diesem Deployment nicht verfügbar.');return;}
          item.uploading=true;
          try{
            const result=await uploadBannerCarousel({product:item.product,variants:item.variants});
            await send(callbackChatId,'Shopify-Karussell erfolgreich hochgeladen und Reihenfolge 1–6 verifiziert. Produkt: '+item.product.title+'\\n'+(result.urls||[]).join('\\n'));
            pendingBanners.delete(id);
          }catch(error){item.uploading=false;await send(callbackChatId,'Karussell-Upload fehlgeschlagen: '+String(error?.message||'SHOPIFY_CAROUSEL_UPLOAD_FAILED')+'. Es wurde nichts veröffentlicht.');}
          return;
        }
        if(action==='banner_select'){
          const index=Number(indexText);
          const variant=item.variants?.[index];
          if(!Number.isInteger(index)||!variant?.buffer){await send(callbackChatId,'Diese Banner-Variante ist nicht verfügbar.');return;}
          if(item.uploading){await send(callbackChatId,'Der Shopify-Upload läuft bereits.');return;}
          if(typeof uploadSelectedBanner!=='function'){await send(callbackChatId,'Shopify-Upload ist in diesem Deployment nicht verfügbar.');return;}
          item.uploading=true;
          try{
            const result=await uploadSelectedBanner({product:item.product,buffer:variant.buffer,filename:variant.filename});
            await send(callbackChatId,'Shopify-Upload erfolgreich. Variante '+(index+1)+' ist jetzt das erste Hauptbild von „'+item.product.title+'“.\n'+(result.url||''));
            pendingBanners.delete(id);
          }catch(error){item.uploading=false;await send(callbackChatId,'Shopify-Upload fehlgeschlagen: '+String(error?.message||'SHOPIFY_UPLOAD_FAILED')+'. Es wurde keine Veröffentlichung ausgelöst.');}
          return;
        }
        if(action==='banner_retry'){
          await send(callbackChatId,'Die drei Varianten sind bereits erstellt. Wähle bitte Variante 1, 2 oder 3. Eine neue Generierung ist nicht erforderlich.');
          return;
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
        await send(chatId,'Homestro Marketing-Assistent\nNapiš jednoduše název produktu nebo požadavek česky či německy – například „Erazer XP6“ nebo „udělej marketing na Erazer XP6“. Najdu produkt, připravím německé texty pro Facebook a Instagram a nabídnu tlačítko pro šest AI fotek a video. Placená generace se spustí až po kliknutí.\n/report – stav pilota\n/inzerat – Kleinanzeigen návrhy pro MS Handwerk');
        return;
      }
      if(command==='/inzerat') {
        await send(chatId,'MS HANDWERK & SERVICE · KLEINANZEIGEN\n\nAlte Anzeigen bitte nach deiner Prüfung selbst entfernen und diese Texte anschließend neu einstellen. Es wird nichts automatisch gelöscht oder veröffentlicht.\n\n'+buildKleinanzeigenDrafts());
        return;
      }
      if(command==='/status'||command==='/report') {
        const status=await getStatus?.()||{};
        await send(chatId,statusText(status));
        return;
      }
      if(command==='/banner') {
        if(!argument){await send(chatId,'Verwendung: /banner Produktname oder Shopify-URL');return;}
        await startBannerPreview(chatId,argument);
        return;
      }
      if(command==='/banner_confirm') {
        const id=argument.trim(),item=pendingBanners.get(id);
        if(!item){await send(chatId,'Potvrzení plakátů nebylo nalezeno nebo vypršelo. Pošli znovu název produktu.');return;}
        await generateApprovedBanner(chatId,id,item);
        return;
      }
      // Product names and marketing requests are handled before generic chat.
      if(!command.startsWith('/')) {
        const lang=isCzech(text)?'cs':(/[äöüß]/i.test(text)||/\b(?:hallo|guten|danke|mach|bitte|erstelle|werbung|marketing|produkt|für|fuer)\b/i.test(text)?'de':'cs');
        const marketingIntent=/\b(?:marketing|werbung|werbeanzeige|werbefoto|reklam(?:a|u|ni|ní)|plak(?:at|át)|poster|banner|foto|fotky|bilder?|obrazek|obrázek|facebook|instagram|reklamu)\b/i.test(text);
        const shortProductQuery=text.length<=90&&!/[?!.]{1,}/.test(text)&&!/\b(?:ahoj|čau|cau|dobrý den|dobry den|děkuji|dekuji|díky|diky|prosím|prosim|hello|hi|hallo|guten morgen|guten tag|danke|wie geht|co je|jak se)\b/i.test(text);
        if(marketingIntent||shortProductQuery) {
          let productQuery=text;
          if(marketingIntent) {
            const afterPreposition=text.match(/\b(?:für|fuer|auf|for|von|of|na|pro|o|on|s|se)\s+(.+)$/i);
            if(afterPreposition)productQuery=afterPreposition[1].trim();
            else productQuery=text.replace(/^.*?\b(?:marketing|werbung|werbeanzeige|werbefoto|reklam(?:a|u|ni|ní)|plak(?:at|át)|poster|banner|foto|fotky|bilder?|obrazek|obrázek|facebook|instagram|reklamu)\b/i,'').trim();
            productQuery=productQuery.replace(/\b(?:produkt(?:u|em)?|na|pro|für|fuer)\b/gi,' ').replace(/^[\s:,-]+|[\s?!.,]+$/g,'').trim();
          }
          if(productQuery) {
            let product=null,candidates=[];
            try{product=await findProduct?.(productQuery);}catch(error){console.warn('[telegram] NATURAL_PRODUCT_LOOKUP_FAILED '+String(error?.message||'LOOKUP_FAILED'));}
            if(!product&&typeof searchProducts==='function') {
              try{candidates=await searchProducts(productQuery)||[];}catch(error){console.warn('[telegram] NATURAL_PRODUCT_CANDIDATES_FAILED '+String(error?.message||'LOOKUP_FAILED'));}
              const words=productQuery.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').split(/[^a-z0-9]+/).filter(w=>w.length>1);
              const ranked=candidates.map(p=>{
                const title=String(p.title||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
                const hits=words.filter(w=>title.includes(w)).length;
                return {product:p,score:words.length?hits/words.length:0};
              }).sort((a,b)=>b.score-a.score);
              if(ranked[0]?.score>=0.6)product=ranked[0].product;
              if(!product) {
                const suggestions=ranked.filter(x=>x.product.status==='ACTIVE'&&!(x.product.tags||[]).some(t=>['homestro-ai-rejected','homestro-qa-rejected'].includes(String(t).toLowerCase()))&&x.product.featuredImage?.url&&(x.product.variants?.nodes||[]).some(v=>Number(v.inventoryQuantity)>0)).slice(0,5).map((x,i)=>(i+1)+'. '+x.product.title).join('\n');
                const rejected=ranked.find(x=>x.score>=0.6&&(x.product.tags||[]).some(t=>['homestro-ai-rejected','homestro-qa-rejected'].includes(String(t).toLowerCase())));
                if(rejected) {
                  const tag=rejected.product.tags.find(t=>['homestro-ai-rejected','homestro-qa-rejected'].includes(String(t).toLowerCase()));
                  await send(chatId,lang==='cs'?'Produkt „'+rejected.product.title+'“ je blokovaný štítkem '+tag+'. Reklamu nevytvořím.'+(suggestions?'\n\nPět aktivních alternativ:\n'+suggestions:''):'Produkt „'+rejected.product.title+'“ ist durch das Tag '+tag+' gesperrt.'+(suggestions?'\n\nFünf aktive Alternativen:\n'+suggestions:''));
                  return;
                }
                const prefix=lang==='cs'?'Produkt „'+productQuery+'“ jsem v Shopify nenašel.':'Ich habe „'+productQuery+'“ in Shopify nicht gefunden.';
                const notFoundTail=lang==='cs'?(suggestions?'\n\nPět nejbližších aktivních produktů připravených k propagaci:\n'+suggestions:'\n\nV Shopify se nepodařilo najít vhodný aktivní produkt.'):(suggestions?'\n\nFünf passende aktive Produkte mit Bestand:\n'+suggestions:'\n\nIn Shopify wurde kein passendes aktives Produkt gefunden.');
                await send(chatId,prefix+notFoundTail);
                if(marketingIntent||shortProductQuery)return;
              }
            }
            if(product){await startBannerPreview(chatId,productQuery,product,lang);return;}
            if(marketingIntent)return;
          }
        }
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
              model:'gpt-4o-mini',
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
          if(!response.ok||!answer) {
            const providerError=payload?.error||{};
            const detail=String(providerError.message||'No response content').replace(/[\\r\\n]+/g,' ').slice(0,500);
            const code=String(providerError.code||providerError.type||'unknown').slice(0,100);
            const failure=new Error('OPENAI_HTTP_'+response.status+' '+code+': '+detail);
            failure.httpStatus=response.status; failure.providerCode=code;
            throw failure;
          }
          await send(chatId,String(answer).slice(0,MAX_MESSAGE_LENGTH));
        } catch(error) {
          console.warn('[telegram] AI_REPLY_FAILED '+JSON.stringify({httpStatus:error?.httpStatus||null,providerCode:error?.providerCode||null,message:String(error?.message||'AI_REPLY_FAILED').slice(0,600)}));
          if(command==='/reklama') {
            await send(chatId,msHandwerkAdDraft(argument)+'\\n\\nOpenAI odpověď selhala: '+String(error?.message||'neznámá chyba')+'. Toto je bezpečný šablonový návrh.');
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
  void telegramApi(token,'setWebhook',{url:webhookUrl,secret_token:secret,allowed_updates:['message','callback_query']})
    .then(()=>console.log('[telegram] WEBHOOK_REGISTERED '+JSON.stringify({url:webhookUrl,chatRestrictionConfigured:Boolean(configuredChat)})))
    .catch(error=>console.warn('[telegram] WEBHOOK_SETUP_FAILED '+String(error?.message||'SET_WEBHOOK_FAILED')));
  return true;
}

function buildKleinanzeigenDrafts(cycle){return kleinanzeigenDrafts(cycle).join('\n\n');}

module.exports={registerTelegramBot,buildKleinanzeigenDrafts,kleinanzeigenDrafts};
:'Geschätzte KI-Kosten für 6 fotorealistische Szenen: ca. 
    await send(chatId,lead+'\n\n'+productInfo+'\n\n'+adDraft(product)+'\n\n'+costLine+cost+'.\n'+approval,{inline_keyboard:[[{text:button,callback_data:'banner_generate:'+id}]]});
    return true;
  };
  const generateApprovedBanner=async(chatId,id,item)=>{
    const lang=item.language||'cs';
    if(Date.now()-item.createdAt>30*60*1000){pendingBanners.delete(id);await send(chatId,lang==='cs'?'Potvrzení vypršelo. Pošli znovu název produktu.':'Die Freigabe ist abgelaufen. Bitte sende den Produktnamen erneut.');return;}
    if(item.generating){await send(chatId,lang==='cs'?'Generování tří plakátů už probíhá.':'Die drei Plakate werden bereits erstellt.');return;}
    if(item.generationAttempted){await send(chatId,lang==='cs'?'Generování už bylo jednou spuštěno. Nebudu opakovat placený požadavek.':'Die kostenpflichtige Generierung wurde bereits gestartet und wird nicht wiederholt.');return;}
    item.generationAttempted=true;item.generating=true;
    try{
      const result=await generateBanner({product:item.product});
      const variants=Array.isArray(result?.variants)?result.variants:[];
      if(variants.length!==3||variants.some(v=>!Buffer.isBuffer(v.buffer)))throw new Error('BANNER_THREE_VARIANTS_REQUIRED');
      item.generating=false;item.confirmed=true;item.variants=variants;
      for(let i=0;i<variants.length;i++){
        const variant=variants[i];
        await sendPhoto(chatId,variant.buffer,'HOMESTRO · '+['EDEL','STIMMUNG','PLAKATIV'][i]+'\n'+item.product.title+'\nab '+result.price+' € | homestro.de',{inline_keyboard:[[{text:'Vybrat '+(i+1),callback_data:'banner_select:'+id+':'+i}]]});
      }
      await send(chatId,lang==='cs'?'Všechny tři plakáty jsou hotové. Vyber 1, 2 nebo 3. Teprve poté se vybraný plakát nahraje do Shopify jako první fotografie.':'Alle drei Plakate sind fertig. Wähle 1, 2 oder 3. Erst danach wird das ausgewählte Motiv als erstes Shopify-Bild hochgeladen.');
    }catch(error){item.generating=false;console.warn('[telegram] BANNER_GENERATION_FAILED '+String(error?.message||'FAILED'));await send(chatId,(lang==='cs'?'Generování plakátů selhalo: ':'Die Banner-Erstellung ist fehlgeschlagen: ')+String(error?.message||'BANNER_GENERATION_FAILED')+'.');}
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
        const [action,id,indexText]=data.split(':');
        const item=pendingBanners.get(id);
        if(!item){await send(callbackChatId,'Dieser Banner-Entwurf ist abgelaufen. Bitte /banner erneut senden.');return;}
        if(action==='banner_generate'){
          await generateApprovedBanner(callbackChatId,id,item);
          return;
        }
        if(action==='banner_select'){
          const index=Number(indexText);
          const variant=item.variants?.[index];
          if(!Number.isInteger(index)||!variant?.buffer){await send(callbackChatId,'Diese Banner-Variante ist nicht verfügbar.');return;}
          if(item.uploading){await send(callbackChatId,'Der Shopify-Upload läuft bereits.');return;}
          if(typeof uploadSelectedBanner!=='function'){await send(callbackChatId,'Shopify-Upload ist in diesem Deployment nicht verfügbar.');return;}
          item.uploading=true;
          try{
            const result=await uploadSelectedBanner({product:item.product,buffer:variant.buffer,filename:variant.filename});
            await send(callbackChatId,'Shopify-Upload erfolgreich. Variante '+(index+1)+' ist jetzt das erste Hauptbild von „'+item.product.title+'“.\n'+(result.url||''));
            pendingBanners.delete(id);
          }catch(error){item.uploading=false;await send(callbackChatId,'Shopify-Upload fehlgeschlagen: '+String(error?.message||'SHOPIFY_UPLOAD_FAILED')+'. Es wurde keine Veröffentlichung ausgelöst.');}
          return;
        }
        if(action==='banner_retry'){
          await send(callbackChatId,'Die drei Varianten sind bereits erstellt. Wähle bitte Variante 1, 2 oder 3. Eine neue Generierung ist nicht erforderlich.');
          return;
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
        await send(chatId,'Homestro Marketing-Assistent\nNapiš jednoduše název produktu nebo požadavek česky či německy – například „Erazer XP6“ nebo „udělej marketing na Erazer XP6“. Najdu produkt, připravím německé texty pro Facebook a Instagram a nabídnu tlačítko pro tři AI plakáty. Placená generace se spustí až po kliknutí.\n/report – stav pilota\n/inzerat – Kleinanzeigen návrhy pro MS Handwerk');
        return;
      }
      if(command==='/inzerat') {
        await send(chatId,'MS HANDWERK & SERVICE · KLEINANZEIGEN\n\nAlte Anzeigen bitte nach deiner Prüfung selbst entfernen und diese Texte anschließend neu einstellen. Es wird nichts automatisch gelöscht oder veröffentlicht.\n\n'+buildKleinanzeigenDrafts());
        return;
      }
      if(command==='/status'||command==='/report') {
        const status=await getStatus?.()||{};
        await send(chatId,statusText(status));
        return;
      }
      if(command==='/banner') {
        if(!argument){await send(chatId,'Verwendung: /banner Produktname oder Shopify-URL');return;}
        await startBannerPreview(chatId,argument);
        return;
      }
      if(command==='/banner_confirm') {
        const id=argument.trim(),item=pendingBanners.get(id);
        if(!item){await send(chatId,'Potvrzení plakátů nebylo nalezeno nebo vypršelo. Pošli znovu název produktu.');return;}
        await generateApprovedBanner(chatId,id,item);
        return;
      }
      // Product names and marketing requests are handled before generic chat.
      if(!command.startsWith('/')) {
        const lang=isCzech(text)?'cs':(/[äöüß]/i.test(text)||/\b(?:hallo|guten|danke|mach|bitte|erstelle|werbung|marketing|produkt|für|fuer)\b/i.test(text)?'de':'cs');
        const marketingIntent=/\b(?:marketing|werbung|werbeanzeige|werbefoto|reklam(?:a|u|ni|ní)|plak(?:at|át)|poster|banner|foto|fotky|bilder?|obrazek|obrázek|facebook|instagram|reklamu)\b/i.test(text);
        const shortProductQuery=text.length<=90&&!/[?!.]{1,}/.test(text)&&!/\b(?:ahoj|čau|cau|dobrý den|dobry den|děkuji|dekuji|díky|diky|prosím|prosim|hello|hi|hallo|guten morgen|guten tag|danke|wie geht|co je|jak se)\b/i.test(text);
        if(marketingIntent||shortProductQuery) {
          let productQuery=text;
          if(marketingIntent) {
            const afterPreposition=text.match(/\b(?:für|fuer|auf|for|von|of|na|pro|o|on|s|se)\s+(.+)$/i);
            if(afterPreposition)productQuery=afterPreposition[1].trim();
            else productQuery=text.replace(/^.*?\b(?:marketing|werbung|werbeanzeige|werbefoto|reklam(?:a|u|ni|ní)|plak(?:at|át)|poster|banner|foto|fotky|bilder?|obrazek|obrázek|facebook|instagram|reklamu)\b/i,'').trim();
            productQuery=productQuery.replace(/\b(?:produkt(?:u|em)?|na|pro|für|fuer)\b/gi,' ').replace(/^[\s:,-]+|[\s?!.,]+$/g,'').trim();
          }
          if(productQuery) {
            let product=null,candidates=[];
            try{product=await findProduct?.(productQuery);}catch(error){console.warn('[telegram] NATURAL_PRODUCT_LOOKUP_FAILED '+String(error?.message||'LOOKUP_FAILED'));}
            if(!product&&typeof searchProducts==='function') {
              try{candidates=await searchProducts(productQuery)||[];}catch(error){console.warn('[telegram] NATURAL_PRODUCT_CANDIDATES_FAILED '+String(error?.message||'LOOKUP_FAILED'));}
              const words=productQuery.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').split(/[^a-z0-9]+/).filter(w=>w.length>1);
              const ranked=candidates.map(p=>{
                const title=String(p.title||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
                const hits=words.filter(w=>title.includes(w)).length;
                return {product:p,score:words.length?hits/words.length:0};
              }).sort((a,b)=>b.score-a.score);
              if(ranked[0]?.score>=0.6)product=ranked[0].product;
              if(!product) {
                const suggestions=ranked.filter(x=>x.product.status==='ACTIVE'&&!(x.product.tags||[]).some(t=>['homestro-ai-rejected','homestro-qa-rejected'].includes(String(t).toLowerCase()))&&x.product.featuredImage?.url&&(x.product.variants?.nodes||[]).some(v=>Number(v.inventoryQuantity)>0)).slice(0,5).map((x,i)=>(i+1)+'. '+x.product.title).join('\n');
                const rejected=ranked.find(x=>x.score>=0.6&&(x.product.tags||[]).some(t=>['homestro-ai-rejected','homestro-qa-rejected'].includes(String(t).toLowerCase())));
                if(rejected) {
                  const tag=rejected.product.tags.find(t=>['homestro-ai-rejected','homestro-qa-rejected'].includes(String(t).toLowerCase()));
                  await send(chatId,lang==='cs'?'Produkt „'+rejected.product.title+'“ je blokovaný štítkem '+tag+'. Reklamu nevytvořím.'+(suggestions?'\n\nPět aktivních alternativ:\n'+suggestions:''):'Produkt „'+rejected.product.title+'“ ist durch das Tag '+tag+' gesperrt.'+(suggestions?'\n\nFünf aktive Alternativen:\n'+suggestions:''));
                  return;
                }
                const prefix=lang==='cs'?'Produkt „'+productQuery+'“ jsem v Shopify nenašel.':'Ich habe „'+productQuery+'“ in Shopify nicht gefunden.';
                const notFoundTail=lang==='cs'?(suggestions?'\n\nPět nejbližších aktivních produktů připravených k propagaci:\n'+suggestions:'\n\nV Shopify se nepodařilo najít vhodný aktivní produkt.'):(suggestions?'\n\nFünf passende aktive Produkte mit Bestand:\n'+suggestions:'\n\nIn Shopify wurde kein passendes aktives Produkt gefunden.');
                await send(chatId,prefix+notFoundTail);
                if(marketingIntent||shortProductQuery)return;
              }
            }
            if(product){await startBannerPreview(chatId,productQuery,product,lang);return;}
            if(marketingIntent)return;
          }
        }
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
              model:'gpt-4o-mini',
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
          if(!response.ok||!answer) {
            const providerError=payload?.error||{};
            const detail=String(providerError.message||'No response content').replace(/[\\r\\n]+/g,' ').slice(0,500);
            const code=String(providerError.code||providerError.type||'unknown').slice(0,100);
            const failure=new Error('OPENAI_HTTP_'+response.status+' '+code+': '+detail);
            failure.httpStatus=response.status; failure.providerCode=code;
            throw failure;
          }
          await send(chatId,String(answer).slice(0,MAX_MESSAGE_LENGTH));
        } catch(error) {
          console.warn('[telegram] AI_REPLY_FAILED '+JSON.stringify({httpStatus:error?.httpStatus||null,providerCode:error?.providerCode||null,message:String(error?.message||'AI_REPLY_FAILED').slice(0,600)}));
          if(command==='/reklama') {
            await send(chatId,msHandwerkAdDraft(argument)+'\\n\\nOpenAI odpověď selhala: '+String(error?.message||'neznámá chyba')+'. Toto je bezpečný šablonový návrh.');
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
  void telegramApi(token,'setWebhook',{url:webhookUrl,secret_token:secret,allowed_updates:['message','callback_query']})
    .then(()=>console.log('[telegram] WEBHOOK_REGISTERED '+JSON.stringify({url:webhookUrl,chatRestrictionConfigured:Boolean(configuredChat)})))
    .catch(error=>console.warn('[telegram] WEBHOOK_SETUP_FAILED '+String(error?.message||'SET_WEBHOOK_FAILED')));
  return true;
}

function buildKleinanzeigenDrafts(cycle){return kleinanzeigenDrafts(cycle).join('\n\n');}

module.exports={registerTelegramBot,buildKleinanzeigenDrafts,kleinanzeigenDrafts};
;
    await send(chatId,lead+'\n\n'+productInfo+'\n\n'+adDraft(product)+'\n\n'+costLine+cost+'.\n'+approval,{inline_keyboard:[[{text:button,callback_data:'banner_generate:'+id}]]});
    return true;
  };
  const generateApprovedBanner=async(chatId,id,item)=>{
    const lang=item.language||'cs';
    if(Date.now()-item.createdAt>30*60*1000){pendingBanners.delete(id);await send(chatId,lang==='cs'?'Potvrzení vypršelo. Pošli znovu název produktu.':'Die Freigabe ist abgelaufen. Bitte sende den Produktnamen erneut.');return;}
    if(item.generating){await send(chatId,lang==='cs'?'Generování tří plakátů už probíhá.':'Die drei Plakate werden bereits erstellt.');return;}
    if(item.generationAttempted){await send(chatId,lang==='cs'?'Generování už bylo jednou spuštěno. Nebudu opakovat placený požadavek.':'Die kostenpflichtige Generierung wurde bereits gestartet und wird nicht wiederholt.');return;}
    item.generationAttempted=true;item.generating=true;
    try{
      const result=await generateBanner({product:item.product});
      const variants=Array.isArray(result?.variants)?result.variants:[];
      if(variants.length!==3||variants.some(v=>!Buffer.isBuffer(v.buffer)))throw new Error('BANNER_THREE_VARIANTS_REQUIRED');
      item.generating=false;item.confirmed=true;item.variants=variants;
      for(let i=0;i<variants.length;i++){
        const variant=variants[i];
        await sendPhoto(chatId,variant.buffer,'HOMESTRO · '+['EDEL','STIMMUNG','PLAKATIV'][i]+'\n'+item.product.title+'\nab '+result.price+' € | homestro.de',{inline_keyboard:[[{text:'Vybrat '+(i+1),callback_data:'banner_select:'+id+':'+i}]]});
      }
      await send(chatId,lang==='cs'?'Všechny tři plakáty jsou hotové. Vyber 1, 2 nebo 3. Teprve poté se vybraný plakát nahraje do Shopify jako první fotografie.':'Alle drei Plakate sind fertig. Wähle 1, 2 oder 3. Erst danach wird das ausgewählte Motiv als erstes Shopify-Bild hochgeladen.');
    }catch(error){item.generating=false;console.warn('[telegram] BANNER_GENERATION_FAILED '+String(error?.message||'FAILED'));await send(chatId,(lang==='cs'?'Generování plakátů selhalo: ':'Die Banner-Erstellung ist fehlgeschlagen: ')+String(error?.message||'BANNER_GENERATION_FAILED')+'.');}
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
        const [action,id,indexText]=data.split(':');
        const item=pendingBanners.get(id);
        if(!item){await send(callbackChatId,'Dieser Banner-Entwurf ist abgelaufen. Bitte /banner erneut senden.');return;}
        if(action==='banner_generate'){
          await generateApprovedBanner(callbackChatId,id,item);
          return;
        }
        if(action==='banner_select'){
          const index=Number(indexText);
          const variant=item.variants?.[index];
          if(!Number.isInteger(index)||!variant?.buffer){await send(callbackChatId,'Diese Banner-Variante ist nicht verfügbar.');return;}
          if(item.uploading){await send(callbackChatId,'Der Shopify-Upload läuft bereits.');return;}
          if(typeof uploadSelectedBanner!=='function'){await send(callbackChatId,'Shopify-Upload ist in diesem Deployment nicht verfügbar.');return;}
          item.uploading=true;
          try{
            const result=await uploadSelectedBanner({product:item.product,buffer:variant.buffer,filename:variant.filename});
            await send(callbackChatId,'Shopify-Upload erfolgreich. Variante '+(index+1)+' ist jetzt das erste Hauptbild von „'+item.product.title+'“.\n'+(result.url||''));
            pendingBanners.delete(id);
          }catch(error){item.uploading=false;await send(callbackChatId,'Shopify-Upload fehlgeschlagen: '+String(error?.message||'SHOPIFY_UPLOAD_FAILED')+'. Es wurde keine Veröffentlichung ausgelöst.');}
          return;
        }
        if(action==='banner_retry'){
          await send(callbackChatId,'Die drei Varianten sind bereits erstellt. Wähle bitte Variante 1, 2 oder 3. Eine neue Generierung ist nicht erforderlich.');
          return;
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
        await send(chatId,'Homestro Marketing-Assistent\nNapiš jednoduše název produktu nebo požadavek česky či německy – například „Erazer XP6“ nebo „udělej marketing na Erazer XP6“. Najdu produkt, připravím německé texty pro Facebook a Instagram a nabídnu tlačítko pro tři AI plakáty. Placená generace se spustí až po kliknutí.\n/report – stav pilota\n/inzerat – Kleinanzeigen návrhy pro MS Handwerk');
        return;
      }
      if(command==='/inzerat') {
        await send(chatId,'MS HANDWERK & SERVICE · KLEINANZEIGEN\n\nAlte Anzeigen bitte nach deiner Prüfung selbst entfernen und diese Texte anschließend neu einstellen. Es wird nichts automatisch gelöscht oder veröffentlicht.\n\n'+buildKleinanzeigenDrafts());
        return;
      }
      if(command==='/status'||command==='/report') {
        const status=await getStatus?.()||{};
        await send(chatId,statusText(status));
        return;
      }
      if(command==='/banner') {
        if(!argument){await send(chatId,'Verwendung: /banner Produktname oder Shopify-URL');return;}
        await startBannerPreview(chatId,argument);
        return;
      }
      if(command==='/banner_confirm') {
        const id=argument.trim(),item=pendingBanners.get(id);
        if(!item){await send(chatId,'Potvrzení plakátů nebylo nalezeno nebo vypršelo. Pošli znovu název produktu.');return;}
        await generateApprovedBanner(chatId,id,item);
        return;
      }
      // Product names and marketing requests are handled before generic chat.
      if(!command.startsWith('/')) {
        const lang=isCzech(text)?'cs':(/[äöüß]/i.test(text)||/\b(?:hallo|guten|danke|mach|bitte|erstelle|werbung|marketing|produkt|für|fuer)\b/i.test(text)?'de':'cs');
        const marketingIntent=/\b(?:marketing|werbung|werbeanzeige|werbefoto|reklam(?:a|u|ni|ní)|plak(?:at|át)|poster|banner|foto|fotky|bilder?|obrazek|obrázek|facebook|instagram|reklamu)\b/i.test(text);
        const shortProductQuery=text.length<=90&&!/[?!.]{1,}/.test(text)&&!/\b(?:ahoj|čau|cau|dobrý den|dobry den|děkuji|dekuji|díky|diky|prosím|prosim|hello|hi|hallo|guten morgen|guten tag|danke|wie geht|co je|jak se)\b/i.test(text);
        if(marketingIntent||shortProductQuery) {
          let productQuery=text;
          if(marketingIntent) {
            const afterPreposition=text.match(/\b(?:für|fuer|auf|for|von|of|na|pro|o|on|s|se)\s+(.+)$/i);
            if(afterPreposition)productQuery=afterPreposition[1].trim();
            else productQuery=text.replace(/^.*?\b(?:marketing|werbung|werbeanzeige|werbefoto|reklam(?:a|u|ni|ní)|plak(?:at|át)|poster|banner|foto|fotky|bilder?|obrazek|obrázek|facebook|instagram|reklamu)\b/i,'').trim();
            productQuery=productQuery.replace(/\b(?:produkt(?:u|em)?|na|pro|für|fuer)\b/gi,' ').replace(/^[\s:,-]+|[\s?!.,]+$/g,'').trim();
          }
          if(productQuery) {
            let product=null,candidates=[];
            try{product=await findProduct?.(productQuery);}catch(error){console.warn('[telegram] NATURAL_PRODUCT_LOOKUP_FAILED '+String(error?.message||'LOOKUP_FAILED'));}
            if(!product&&typeof searchProducts==='function') {
              try{candidates=await searchProducts(productQuery)||[];}catch(error){console.warn('[telegram] NATURAL_PRODUCT_CANDIDATES_FAILED '+String(error?.message||'LOOKUP_FAILED'));}
              const words=productQuery.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').split(/[^a-z0-9]+/).filter(w=>w.length>1);
              const ranked=candidates.map(p=>{
                const title=String(p.title||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
                const hits=words.filter(w=>title.includes(w)).length;
                return {product:p,score:words.length?hits/words.length:0};
              }).sort((a,b)=>b.score-a.score);
              if(ranked[0]?.score>=0.6)product=ranked[0].product;
              if(!product) {
                const suggestions=ranked.filter(x=>x.product.status==='ACTIVE'&&!(x.product.tags||[]).some(t=>['homestro-ai-rejected','homestro-qa-rejected'].includes(String(t).toLowerCase()))&&x.product.featuredImage?.url&&(x.product.variants?.nodes||[]).some(v=>Number(v.inventoryQuantity)>0)).slice(0,5).map((x,i)=>(i+1)+'. '+x.product.title).join('\n');
                const rejected=ranked.find(x=>x.score>=0.6&&(x.product.tags||[]).some(t=>['homestro-ai-rejected','homestro-qa-rejected'].includes(String(t).toLowerCase())));
                if(rejected) {
                  const tag=rejected.product.tags.find(t=>['homestro-ai-rejected','homestro-qa-rejected'].includes(String(t).toLowerCase()));
                  await send(chatId,lang==='cs'?'Produkt „'+rejected.product.title+'“ je blokovaný štítkem '+tag+'. Reklamu nevytvořím.'+(suggestions?'\n\nPět aktivních alternativ:\n'+suggestions:''):'Produkt „'+rejected.product.title+'“ ist durch das Tag '+tag+' gesperrt.'+(suggestions?'\n\nFünf aktive Alternativen:\n'+suggestions:''));
                  return;
                }
                const prefix=lang==='cs'?'Produkt „'+productQuery+'“ jsem v Shopify nenašel.':'Ich habe „'+productQuery+'“ in Shopify nicht gefunden.';
                const notFoundTail=lang==='cs'?(suggestions?'\n\nPět nejbližších aktivních produktů připravených k propagaci:\n'+suggestions:'\n\nV Shopify se nepodařilo najít vhodný aktivní produkt.'):(suggestions?'\n\nFünf passende aktive Produkte mit Bestand:\n'+suggestions:'\n\nIn Shopify wurde kein passendes aktives Produkt gefunden.');
                await send(chatId,prefix+notFoundTail);
                if(marketingIntent||shortProductQuery)return;
              }
            }
            if(product){await startBannerPreview(chatId,productQuery,product,lang);return;}
            if(marketingIntent)return;
          }
        }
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
              model:'gpt-4o-mini',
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
          if(!response.ok||!answer) {
            const providerError=payload?.error||{};
            const detail=String(providerError.message||'No response content').replace(/[\\r\\n]+/g,' ').slice(0,500);
            const code=String(providerError.code||providerError.type||'unknown').slice(0,100);
            const failure=new Error('OPENAI_HTTP_'+response.status+' '+code+': '+detail);
            failure.httpStatus=response.status; failure.providerCode=code;
            throw failure;
          }
          await send(chatId,String(answer).slice(0,MAX_MESSAGE_LENGTH));
        } catch(error) {
          console.warn('[telegram] AI_REPLY_FAILED '+JSON.stringify({httpStatus:error?.httpStatus||null,providerCode:error?.providerCode||null,message:String(error?.message||'AI_REPLY_FAILED').slice(0,600)}));
          if(command==='/reklama') {
            await send(chatId,msHandwerkAdDraft(argument)+'\\n\\nOpenAI odpověď selhala: '+String(error?.message||'neznámá chyba')+'. Toto je bezpečný šablonový návrh.');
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
  void telegramApi(token,'setWebhook',{url:webhookUrl,secret_token:secret,allowed_updates:['message','callback_query']})
    .then(()=>console.log('[telegram] WEBHOOK_REGISTERED '+JSON.stringify({url:webhookUrl,chatRestrictionConfigured:Boolean(configuredChat)})))
    .catch(error=>console.warn('[telegram] WEBHOOK_SETUP_FAILED '+String(error?.message||'SET_WEBHOOK_FAILED')));
  return true;
}

function buildKleinanzeigenDrafts(cycle){return kleinanzeigenDrafts(cycle).join('\n\n');}

module.exports={registerTelegramBot,buildKleinanzeigenDrafts,kleinanzeigenDrafts};
