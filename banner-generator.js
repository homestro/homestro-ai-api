'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { chromium } = require('playwright');

const clean = value => String(value || '').replace(/<[^>]*>/g, ' ').replace(/\\s+/g, ' ').trim();
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

function priceFor(product) {
  const variants = product?.variants?.nodes || [];
  const variant = variants.find(v => Number(v.inventoryQuantity) > 0 && Number(v.price) > 0)
    || variants.find(v => Number(v.price) > 0);
  const amount = Number(variant?.price);
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('BANNER_PRODUCT_PRICE_MISSING');
  return amount.toLocaleString('de-DE', {minimumFractionDigits:2, maximumFractionDigits:2});
}

function headlineFor(title) {
  const t = clean(title).toLowerCase();
  if (/kind|baby|spielzeug|zimmer/.test(t)) return 'Freude fürs Zuhause';
  if (/auto|fahrzeug|lenkrad|kfz/.test(t)) return 'Für echte Autofans';
  if (/licht|lampe|leucht/.test(t)) return 'Licht. Stil. Atmosphäre.';
  if (/küche|haushalt|organis/.test(t)) return 'Mehr Ordnung im Alltag';
  if (/sport|fitness|massage/.test(t)) return 'Mehr Power im Alltag';
  return 'Kleine Idee. Große Freude.';
}

async function makeCopy(product, apiKey, env) {
  const title = clean(product.title).slice(0, 150);
  const fallback = {headline:headlineFor(title), subtitle:title};
  if (!apiKey) return fallback;
  try {
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method:'POST',
      headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json'},
      body:JSON.stringify({
        model:String(env.OPENAI_MODEL || 'gpt-4o-mini'),
        temperature:0.6,
        max_tokens:100,
        response_format:{type:'json_object'},
        messages:[
          {role:'system',content:'Schreibe deutsche Meta-Werbetexte. Antworte nur JSON mit headline und subtitle. headline maximal vier kurze Wörter, prägnant und verkaufsstark. subtitle ist der echte Produktname. Keine erfundenen Eigenschaften, Versprechen oder Rabatte.'},
          {role:'user',content:'Produkt: '+title}
        ]
      }),
      signal:AbortSignal.timeout(20000)
    });
    const data = await response.json();
    if (!response.ok) throw new Error('OPENAI_COPY_HTTP_'+response.status);
    const parsed = JSON.parse(data?.choices?.[0]?.message?.content || '{}');
    const headline = clean(parsed.headline).split(/\\s+/).slice(0,4).join(' ');
    return {headline:headline || fallback.headline,subtitle:title};
  } catch (error) {
    console.warn('[banner] COPY_FALLBACK '+String(error?.message || 'COPY_FAILED'));
    return fallback;
  }
}

async function editProductPhoto(imageUrl, title, apiKey, env) {
  if (!apiKey) throw new Error('OPENAI_API_KEY_MISSING');
  const source = await fetch(imageUrl, {signal:AbortSignal.timeout(25000),headers:{Accept:'image/jpeg,image/png,image/webp'}});
  if (!source.ok) throw new Error('SHOPIFY_PRODUCT_IMAGE_HTTP_'+source.status);
  const type = String(source.headers.get('content-type') || '').split(';')[0].toLowerCase();
  const ext = ({'image/jpeg':'jpg','image/png':'png','image/webp':'webp'})[type];
  if (!ext) throw new Error('SHOPIFY_PRODUCT_IMAGE_UNSUPPORTED');
  const bytes = Buffer.from(await source.arrayBuffer());
  if (!bytes.length || bytes.length > 20*1024*1024) throw new Error('SHOPIFY_PRODUCT_IMAGE_SIZE_INVALID');

  const form = new FormData();
  form.append('model', String(env.OPENAI_IMAGE_MODEL || 'gpt-image-2.5-sunburst'));
  form.append('prompt',
    'Edit this exact product photograph into a premium, photorealistic German ecommerce advertising scene. '+
    'Preserve the exact physical product identity, silhouette, proportions, controls, materials, colors, labels and all distinguishing details. '+
    'Do not redesign, replace, add accessories to, or invent features for the product. Place it in an attractive, tasteful lifestyle environment appropriate to the product. '+
    'Square composition, product clearly visible, polished commercial lighting, realistic shadows, premium advertising photography. '+
    'Absolutely no text, letters, numbers, logos, watermarks, badges, prices, typography, UI or collage. Product: '+clean(title).slice(0,300)+'.');
  form.append('size','1024x1024');
  form.append('quality',String(env.OPENAI_IMAGE_QUALITY || 'medium'));
  form.append('n','1');
  form.append('image',new Blob([bytes],{type}), 'shopify-product.'+ext);

  const response = await fetch('https://api.openai.com/v1/images/edits', {
    method:'POST',headers:{Authorization:'Bearer '+apiKey},body:form,signal:AbortSignal.timeout(180000)
  });
  const raw = await response.text();
  let data = {};
  try { data = JSON.parse(raw); } catch {}
  if (!response.ok) {
    console.error('[banner] IMAGE_EDIT_FAILED status='+response.status+' body='+raw.slice(0,500));
    throw new Error('OPENAI_IMAGE_EDIT_HTTP_'+response.status);
  }
  const b64 = data?.data?.[0]?.b64_json;
  if (!b64) throw new Error('OPENAI_IMAGE_EDIT_NO_IMAGE');
  return Buffer.from(b64,'base64');
}

async function renderBanner(product, photo, copy) {
  const title = clean(product.title);
  const price = priceFor(product);
  const html = `<!doctype html><html lang="de"><head><meta charset="utf-8"><style>
    *{box-sizing:border-box}html,body{margin:0;width:1080px;height:1080px;overflow:hidden}
    body{font-family:Arial,Helvetica,sans-serif;background:#101010;color:#fff}
    .canvas{position:relative;width:1080px;height:1080px;background:#111;overflow:hidden}
    .photo{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
    .shade{position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,.68) 0%,rgba(0,0,0,.28) 34%,rgba(0,0,0,0) 58%,rgba(0,0,0,.32) 100%)}
    .copy{position:absolute;left:76px;top:72px;max-width:780px;text-shadow:0 3px 18px rgba(0,0,0,.4)}
    h1{font-size:76px;line-height:.98;letter-spacing:-2.8px;font-weight:800;margin:0 0 22px;max-width:760px}
    .sub{font-size:30px;line-height:1.2;font-weight:600;max-width:700px}
    .price{position:absolute;left:76px;bottom:76px;background:#D92D20;color:#fff;border-radius:22px;padding:23px 34px;font-size:43px;line-height:1;font-weight:800;letter-spacing:-.7px;box-shadow:0 10px 28px rgba(0,0,0,.25)}
    .brand{position:absolute;right:72px;bottom:91px;font-size:31px;font-weight:800;letter-spacing:.3px;text-shadow:0 2px 12px rgba(0,0,0,.55)}
  </style></head><body><main class="canvas"><img class="photo" src="data:image/png;base64,${photo.toString('base64')}"><div class="shade"></div><section class="copy"><h1>${esc(copy.headline)}</h1><div class="sub">${esc(copy.subtitle)}</div></section><div class="price">ab ${esc(price)} €</div><div class="brand">homestro.de</div></main></body></html>`;
  const browser = await chromium.launch({headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  try {
    const page = await browser.newPage({viewport:{width:1080,height:1080},deviceScaleFactor:1});
    await page.setContent(html,{waitUntil:'load',timeout:30000});
    return await page.locator('.canvas').screenshot({type:'png'});
  } finally { await browser.close(); }
}

async function generateBanner({product, env=process.env, assetDir='/tmp/homestro-banner-assets'}) {
  if (!product || product.status !== 'ACTIVE') throw new Error('BANNER_REQUIRES_ACTIVE_SHOPIFY_PRODUCT');
  if (!product.onlineStoreUrl) throw new Error('BANNER_PRODUCT_NOT_PUBLISHED');
  const imageUrl = product.featuredImage?.url;
  if (!imageUrl || !/^https:\\/\\//i.test(imageUrl)) throw new Error('BANNER_PRODUCT_IMAGE_MISSING');
  const apiKey = String(env.OPENAI_API_KEY || '').trim();
  const copy = await makeCopy(product,apiKey,env);
  const photo = await editProductPhoto(imageUrl,product.title,apiKey,env);
  const buffer = await renderBanner(product,photo,copy);
  await fs.mkdir(assetDir,{recursive:true});
  const id = crypto.randomUUID().replace(/-/g,'');
  const filename = id+'.png';
  await fs.writeFile(path.join(assetDir,filename),buffer,{mode:0o600});
  const origin = String(env.JARVIS_PUBLIC_ORIGIN || 'https://homestro-ai-api-fixed-current-production.up.railway.app').replace(/\\/$/,'');
  return {id,filename,buffer,assetUrl:origin+'/banner-assets/'+filename,headline:copy.headline,subtitle:copy.subtitle,price:priceFor(product),productTitle:clean(product.title),productUrl:product.onlineStoreUrl};
}

module.exports = {generateBanner,priceFor,headlineFor};
