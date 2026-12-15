import {log} from './core.js';

const CHANNEL_HOSTS={
  facebook:['facebook.com','www.facebook.com'],
  instagram:['instagram.com','www.instagram.com'],
  pinterest:['pinterest.com','www.pinterest.com'],
  tiktok:['tiktok.com','www.tiktok.com']
};

function validPermalink(value,channel){
  try{
    const url=new URL(value);
    if(url.protocol!=='https:'||url.username||url.password||url.port||
      !CHANNEL_HOSTS[channel]?.includes(url.hostname))return null;
    if(channel==='pinterest'&&!/^\\/pin\\/\\d+\\/?$/.test(url.pathname))return null;
    if(channel==='tiktok'&&!/^\\/@[^/]+\\/(video|photo)\\/\\d+\\/?$/.test(url.pathname))return null;
    if(channel==='instagram'&&!/^\\/(p|reel|tv)\\/[^/]+\\/?$/.test(url.pathname))return null;
    return url.href;
  }catch{return null;}
}

export async function notifyTelegramPublication({channel,title,permalink,postId}={}){
  const token=String(process.env.TELEGRAM_BOT_TOKEN||'').trim();
  const chatId=String(process.env.TELEGRAM_CHAT_ID||'').trim();
  const url=validPermalink(permalink,channel);
  if(!token||!chatId||!url){
    log('TELEGRAM_PUBLICATION_NOTIFICATION_SKIPPED',{
      channel,postId,reason:!token?'BOT_TOKEN_MISSING':!chatId?'CHAT_ID_MISSING':'PUBLIC_PERMALINK_UNAVAILABLE'
    });
    return false;
  }
  const message=[
    'Homestro: Beitrag erfolgreich veröffentlicht',
    'Produkt: '+String(title||'Produkt').slice(0,200),
    'Netzwerk: '+channel,
    'Link: '+url
  ].join('\\n');
  try{
    const response=await fetch('https://api.telegram.org/bot'+token+'/sendMessage',{
      method:'POST',
      headers:{'Content-Type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams({chat_id:chatId,text:message,disable_web_page_preview:'true'}),
      signal:AbortSignal.timeout(15000),redirect:'error'
    });
    let result;
    try{result=await response.json();}catch{throw new Error('TELEGRAM_INVALID_RESPONSE');}
    if(!response.ok||result?.ok!==true)throw new Error('TELEGRAM_API_REJECTED');
    log('TELEGRAM_PUBLICATION_NOTIFICATION_SENT',{channel,postId,hasPermalink:true});
    return true;
  }catch(error){
    log('TELEGRAM_PUBLICATION_NOTIFICATION_FAILED',{channel,postId,reason:String(error?.message||'TELEGRAM_SEND_FAILED').slice(0,80)});
    return false;
  }
}
