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

function headlineFor(title, template) {
  const t = clean(title).toLowerCase();
  if (template === 1) {
    if (/auto|fahrzeug|lenkrad|kfz|motor/.test(t)) return 'Für echte Autofans';
    if (/licht|lampe|leucht/.test(t)) return 'Stilvolles Licht für Zuhause';
    if (/küche|haushalt|organis/.test(t)) return 'Mehr Komfort im Alltag';
    return 'Ein Highlight für dein Zuhause';
  }
  if (template === 2) {
    if (/auto|fahrzeug|lenkrad|kfz|motor/.test(t)) return 'Dein Alltag. Dein Fahrgefühl.';
    if (/licht|lampe|leucht/.test(t)) return 'Schaffe deine Wohlfühlatmosphäre';
    if (/sport|fitness|massage/.test(t)) return 'Mach mehr aus deinem Alltag';
    return 'Entdecke neue Möglichkeiten';
  }
  if (/geschenk|auto|fahrzeug|motor/.test(t)) return 'Das darfst du nicht verpassen!';
  if (/licht|lampe|leucht/.test(t)) return 'Jetzt Lichtblicke entdecken!';
  return 'Dein neues Lieblingsstück wartet!';
}

async function renderBanner(product, photo, template, photoMimeType='image/jpeg') {
  const title = clean(product.title).slice(0, 100);
  const price = priceFor(product);
  const headline = headlineFor(title, template);
  const photoTag = 'data:' + photoMimeType + ';base64,' + photo.toString('base64');
  let style = '';
  let content = '';
  if (template === 1) {
    style = `
      body{background:#101116}
      .photo{filter:brightness(.58) saturate(.8);transform:scale(1.04)}
      .shade{background:radial-gradient(circle at 80% 18%,rgba(255,215,145,.38),transparent 2.5%),radial-gradient(circle at 88% 28%,rgba(255,230,180,.28),transparent 1.8%),linear-gradient(180deg,rgba(0,0,0,.58),rgba(0,0,0,.08) 52%,rgba(0,0,0,.58))}
      .headline{top:78px;left:70px;right:70px;font-size:76px;text-align:left}
      .product{display:none}
      .price{left:70px;bottom:76px;background:#d71920;padding:22px 30px;border-radius:8px;font-size:43px}
      .brand{right:70px;bottom:91px}
    `;
    content = '<div class="price">ab ' + esc(price) + ' €</div>';
  } else if (template === 2) {
    style = `
      body{background:#19221f}
      .photo{filter:brightness(.72) saturate(1.12);transform:scale(1.03)}
      .shade{background:linear-gradient(180deg,rgba(0,0,0,.62),rgba(0,0,0,.04) 48%,rgba(0,0,0,.64))}
      .headline{top:72px;left:70px;right:70px;font-size:68px;max-width:900px}
      .product{left:72px;bottom:86px;font-size:27px;font-weight:600;max-width:650px}
      .price{display:none}
      .brand{right:70px;bottom:90px;font-size:28px;opacity:.9}
    `;
    content = '<div class="product">' + esc(title) + '</div>';
  } else {
    style = `
      body{background:#d71920}
      .canvas{background:#d71920}
      .photo{inset:210px 70px 175px;width:calc(100% - 140px);height:calc(100% - 385px);object-fit:contain;filter:drop-shadow(0 16px 25px rgba(0,0,0,.2))}
      .shade{display:none}
      .headline{top:55px;left:58px;right:58px;text-align:center;font-size:70px;line-height:1.02}
      .product{display:none}
      .price{left:50%;transform:translateX(-50%);bottom:80px;background:#fff;color:#d71920;padding:18px 34px;border-radius:999px;font-size:32px}
      .brand{right:0;left:0;bottom:27px;text-align:center;font-size:24px}
      .cta{display:block;position:absolute;left:50%;bottom:160px;transform:translateX(-50%);background:#fff;color:#d71920;padding:17px 30px;border-radius:999px;font-size:27px;font-weight:800;white-space:nowrap}
    `;
    content = '<div class="cta">Jetzt entdecken</div><div class="price">ab ' + esc(price) + ' €</div>';
  }
  const html = `<!doctype html><html lang="de"><head><meta charset="utf-8"><style>
    *{box-sizing:border-box}html,body{margin:0;width:1080px;height:1080px;overflow:hidden}
    body{font-family:Arial,Helvetica,sans-serif;color:#fff}
    .canvas{position:relative;width:1080px;height:1080px;overflow:hidden}
    .photo{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
    .shade{position:absolute;inset:0}
    .headline{position:absolute;font-weight:900;line-height:1;letter-spacing:-2.2px;text-shadow:0 3px 20px rgba(0,0,0,.5)}
    .product{position:absolute;text-shadow:0 2px 14px rgba(0,0,0,.5)}
    .price{position:absolute;font-weight:900;line-height:1;box-shadow:0 8px 26px rgba(0,0,0,.22)}
    .brand{position:absolute;font-size:30px;font-weight:900;letter-spacing:.2px;text-shadow:0 2px 12px rgba(0,0,0,.55)}
    .cta{display:none}
    ${style}
  </style></head><body><main class="canvas"><img class="photo" src="${photoTag}"><div class="shade"></div><h1 class="headline">${esc(headline)}</h1>${content}<div class="brand">homestro.de</div></main></body></html>`;
  const browser = await chromium.launch({headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  try {
    const page = await browser.newPage({viewport:{width:1080,height:1080},deviceScaleFactor:1});
    await page.setContent(html,{waitUntil:'load',timeout:30000});
    return {buffer:await page.locator('.canvas').screenshot({type:'png'}),headline,subtitle:title,price,template};
  } finally { await browser.close(); }
}

async function generateBanner({product, env=process.env, assetDir='/tmp/homestro-banner-assets'}) {
  if (!product || product.status !== 'ACTIVE') throw new Error('BANNER_REQUIRES_ACTIVE_SHOPIFY_PRODUCT');
  const tags = Array.isArray(product.tags) ? product.tags.map(x => String(x).trim().toLowerCase()) : [];
  if (tags.includes('homestro-ai-rejected') || tags.includes('homestro-qa-rejected')) throw new Error('BANNER_PRODUCT_REJECTED');
  if (!product.onlineStoreUrl) throw new Error('BANNER_PRODUCT_NOT_PUBLISHED');
  const imageUrl = product.featuredImage?.url;
  if (!imageUrl || !/^https:\/\//i.test(imageUrl)) throw new Error('BANNER_PRODUCT_IMAGE_MISSING');
  const source = await fetch(imageUrl,{signal:AbortSignal.timeout(25000),headers:{Accept:'image/jpeg,image/png,image/webp'}});
  if (!source.ok) throw new Error('SHOPIFY_PRODUCT_IMAGE_HTTP_'+source.status);
  const type = String(source.headers.get('content-type')||'').split(';')[0].toLowerCase();
  if (!['image/jpeg','image/png','image/webp'].includes(type)) throw new Error('SHOPIFY_PRODUCT_IMAGE_UNSUPPORTED');
  const photo = Buffer.from(await source.arrayBuffer());
  if (!photo.length || photo.length > 20*1024*1024) throw new Error('SHOPIFY_PRODUCT_IMAGE_SIZE_INVALID');
  const variants = await Promise.all([1,2,3].map(template=>renderBanner(product,photo,template,type)));
  await fs.mkdir(assetDir,{recursive:true});
  const origin = String(env.JARVIS_PUBLIC_ORIGIN || 'https://homestro-ai-api-fixed-current-production.up.railway.app').replace(/\/$/,'');
  const saved = [];
  for (const variant of variants) {
    const id = crypto.randomUUID().replace(/-/g,'');
    const filename = id+'.png';
    await fs.writeFile(path.join(assetDir,filename),variant.buffer,{mode:0o600});
    saved.push({...variant,id,filename,assetUrl:origin+'/banner-assets/'+filename});
  }
  return {variants:saved,price:priceFor(product),productTitle:clean(product.title),productUrl:product.onlineStoreUrl,generationCostEUR:0};
}

module.exports = {generateBanner,priceFor,headlineFor};
