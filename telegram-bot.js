'use strict';

const MAX_MESSAGE_LENGTH=3900;
const clean=value=>String(value||'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();

async function telegramApi(token,method,payload) {
  const response=await fetch('https://api.telegram.org/bot'+token+'/'+method,{
    method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams(Object.entries(payload||{}).map(([k,v])=>[k,typeof v==='string'?v:JSON.stringify(v)])),
    signal:AbortSignal.timeout(15000),redirect:'error'
  });
  let data;try{data=await response.json();}catch{throw new Error('TELEGRAM_INVALID_RESPONSE');}
  if(!response.ok||data.ok!==true)throw new Error('TELEGRAM_API_REJECTED');
  return data.result;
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
    'Bezahlte Werbung: '+(locked?'GESPERRT · 0 €':'NICHT FREIGEGEBEN'),
    'Hinweis: Dieser Bot erstellt Vorschläge. Er aktiviert keine bezahlten Kampagnen.'
  ].join('\n');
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

function registerTelegramBot(app,{env=process.env,getStatus,findProduct}={}) {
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
  const send=async(chatId,text)=>{
    const value=String(text||'').slice(0,MAX_MESSAGE_LENGTH);
    try{await telegramApi(token,'sendMessage',{chat_id:String(chatId),text:value,disable_web_page_preview:true});}
    catch(error){console.warn('[telegram] SEND_FAILED '+String(error?.message||'SEND_FAILED'));}
  };
  app.post('/webhooks/telegram',async(req,res)=>{
    if(req.get('x-telegram-bot-api-secret-token')!==secret)return res.sendStatus(401);
    const message=req.body?.message;
    res.sendStatus(200);
    if(!message?.chat?.id||typeof message.text!=='string')return;
    const chatId=String(message.chat.id),text=message.text.trim();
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
        await send(chatId,'Homestro-Steuerung\n/status – Pilotstatus\n/report – letzter Betriebsbericht\n/werbung Produktname oder Shopify-URL – Entwürfe für Facebook, Google und TikTok\n\nBezahlte Kampagnen bleiben gesperrt. Dieser Bot veröffentlicht keine Anzeigen.');
        return;
      }
      if(command==='/status'||command==='/report') {
        const status=await getStatus?.()||{};
        await send(chatId,statusText(status));
        return;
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
      await send(chatId,'Unbekannter Befehl. Sende /help.');
    })().catch(error=>console.warn('[telegram] COMMAND_FAILED '+String(error?.message||'COMMAND_FAILED')));
  });
  void telegramApi(token,'setWebhook',{url:webhookUrl,secret_token:secret,allowed_updates:['message']})
    .then(()=>console.log('[telegram] WEBHOOK_REGISTERED '+JSON.stringify({url:webhookUrl,chatRestrictionConfigured:Boolean(configuredChat)})))
    .catch(error=>console.warn('[telegram] WEBHOOK_SETUP_FAILED '+String(error?.message||'SET_WEBHOOK_FAILED')));
  return true;
}

module.exports={registerTelegramBot};
