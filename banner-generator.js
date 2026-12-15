'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const MODEL = 'gpt-image-2.5-sunburst';
const QUALITY = 'medium';
const SIZE = '1024x1024';
const ESTIMATED_COST_USD_PER_VARIANT = 0.023;
const ESTIMATED_COST_USD_TOTAL = ESTIMATED_COST_USD_PER_VARIANT * 3;

const clean = value => String(value || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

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
    if (/auto|fahrzeug|lenkrad|kfz|motor/.test(t)) return 'Geschenkidee für echte Autofans';
    if (/licht|lampe|leucht/.test(t)) return 'Geschenkidee für stilvolles Licht';
    return 'Geschenkidee für besondere Momente';
  }
  if (template === 2) {
    if (/auto|fahrzeug|lenkrad|kfz|motor/.test(t)) return 'Mehr Fahrfreude. Jeden Tag.';
    if (/licht|lampe|leucht/.test(t)) return 'Licht, das Atmosphäre schafft.';
    return 'Mach deinen Alltag besonders.';
  }
  if (/geschenk|auto|fahrzeug|motor/.test(t)) return 'Das perfekte Geschenk wartet!';
  return 'Entdecke deinen neuen Favoriten!';
}

function promptFor(product, template) {
  const title = clean(product.title).slice(0, 120);
  const price = priceFor(product);
  const headline = headlineFor(title, template);
  const productPreservation = 'Nutze das beigefügte Shopify-Produktfoto als verbindliche Referenz. Das Produkt selbst muss pixelgetreu in Form, Proportionen, Farbe, Material, Oberflächen, Details, Logos und Zubehör erhalten bleiben. Erfinde, ergänze, entferne oder verändere keinerlei Produktmerkmale. Verändere ausschließlich Umgebung, Licht, Schatten und Werbegestaltung. Das Produkt muss vollständig sichtbar, scharf und der klare Blickfang sein. Fotorealistische Premium-E-Commerce-Kampagne, professionelle Art Direction, realistische Perspektive und physikalisch plausible Kontaktschatten. Alle sichtbaren Werbetexte exakt auf Deutsch, korrekt geschrieben und gut lesbar. Keine zusätzlichen erfundenen Angaben, Rabatte, Bewertungen, Siegel oder technischen Eigenschaften. Produktname: "' + title + '".';
  if (template === 1) {
    return productPreservation + ' Erzeuge ein hochwertiges quadratisches Werbeplakat im Stil einer luxuriösen Weihnachts- und Abendkampagne. Setze das Produkt in eine edle dunkle Szene mit warmen, unscharfen goldenen Bokeh-Lichtern, dezentem Tannengrün und einer geschmackvollen Geschenkbox mit roter Schleife im Hintergrund. Dramatische weiche Studiobeleuchtung, feine realistische Schatten, elegante Tiefenschärfe. Oben ein großer, hochwertig gesetzter weißer moderner Serifenschriftzug mit exakt diesem Text: "' + headline + '". Links unten ein gut lesbares abgerundetes rotes Preislabel mit exakt: "ab ' + price + ' €". Rechts unten klein, weiß und sauber: "homestro.de". Premium, elegant, nicht überladen.';
  }
  if (template === 2) {
    return productPreservation + ' Erzeuge ein fotorealistisches atmosphärisches Lifestyle-Werbefoto. Platziere das Produkt glaubwürdig in einer passenden echten Nutzungsszene: gemütliches hochwertiges Zuhause oder authentische Werkstatt, rustikale Holzoberflächen wo passend, warme Lichtquellen und kleine natürliche Details im Hintergrund, realistische Tiefenschärfe und weiche Schatten. Die Umgebung muss zum konkreten Produkt passen, keine unpassenden Requisiten. Oben ein dynamischer, handschriftlich wirkender weißer Slogan mit exakt diesem Text: "' + headline + '", darunter eine feine weiße Unterstreichung. Unten mittig dezent und klar lesbar der Produktname "' + title + '" und darunter "homestro.de". Keine Preisangabe.';
  }
  return productPreservation + ' Erzeuge ein starkes, modernes, fotorealistisches deutsches Verkaufsplakat mit sattem Homestro-Rot als Hintergrund, subtilen weißen Schneeflocken und zurückhaltenden grafischen Partikeln. Das Produkt steht groß und prominent im unteren mittleren Bildbereich, mit sauberem realistischem Bodenkontakt und weichem sichtbarem Schatten. Oben ein riesiger fetter weißer aufmerksamkeitsstarker Schriftzug mit exakt diesem Text: "' + headline + '". Direkt darunter ein weißer abgerundeter Button mit dunkler Schrift und exakt diesem CTA: "Jetzt entdecken". Ganz unten mittig sauber und gut lesbar: "homestro.de". Hoher Kontrast, klare Hierarchie, professionelles Retail-Kampagnendesign.';
}

async function generateEditedVariant({product, sourceImage, sourceMimeType, template, env}) {
  const key = String(env.OPENAI_API_KEY || '').trim();
  if (!key) throw new Error('OPENAI_API_KEY_NOT_CONFIGURED');
  const form = new FormData();
  form.append('model', MODEL);
  form.append('quality', QUALITY);
  form.append('size', SIZE);
  form.append('output_format', 'png');
  form.append('n', '1');
  form.append('prompt', promptFor(product, template));
  const extension = sourceMimeType === 'image/png' ? 'png' : sourceMimeType === 'image/webp' ? 'webp' : 'jpg';
  form.append('image[]', new Blob([sourceImage], {type:sourceMimeType}), 'shopify-product.' + extension);
  const response = await fetch('https://api.openai.com/v1/images/edits', {
    method:'POST',
    headers:{Authorization:'Bearer ' + key},
    body:form,
    signal:AbortSignal.timeout(180000)
  });
  const raw = await response.text();
  let data = {};
  try { data = JSON.parse(raw); } catch { throw new Error('OPENAI_IMAGE_EDIT_INVALID_RESPONSE_HTTP_' + response.status); }
  if (!response.ok) {
    const code = String(data?.error?.code || data?.error?.type || 'OPENAI_IMAGE_EDIT_FAILED');
    throw new Error('OPENAI_IMAGE_EDIT_' + code.replace(/[^A-Z0-9_-]/gi, '_').slice(0,80));
  }
  const b64 = data?.data?.[0]?.b64_json;
  if (typeof b64 !== 'string' || !b64.length) throw new Error('OPENAI_IMAGE_EDIT_EMPTY_RESULT');
  return {buffer:Buffer.from(b64,'base64'), usage:data.usage || null, revisedPrompt:data?.data?.[0]?.revised_prompt || null};
}

async function generateBanner({product, env=process.env, assetDir='/tmp/homestro-banner-assets'}) {
  if (!product || product.status !== 'ACTIVE') throw new Error('BANNER_REQUIRES_ACTIVE_SHOPIFY_PRODUCT');
  const tags = Array.isArray(product.tags) ? product.tags.map(x => String(x).trim().toLowerCase()) : [];
  if (tags.includes('homestro-ai-rejected') || tags.includes('homestro-qa-rejected')) throw new Error('BANNER_PRODUCT_REJECTED');
  if (!product.onlineStoreUrl) throw new Error('BANNER_PRODUCT_NOT_PUBLISHED');
  const imageUrl = product.featuredImage?.url;
  if (!imageUrl || !/^https:\/\/cdn\.shopify\.com\//i.test(imageUrl)) throw new Error('BANNER_REQUIRES_VERIFIED_SHOPIFY_CDN_IMAGE');
  const source = await fetch(imageUrl,{signal:AbortSignal.timeout(25000),headers:{Accept:'image/jpeg,image/png,image/webp'}});
  if (!source.ok) throw new Error('SHOPIFY_PRODUCT_IMAGE_HTTP_' + source.status);
  const type = String(source.headers.get('content-type')||'').split(';')[0].toLowerCase();
  if (!['image/jpeg','image/png','image/webp'].includes(type)) throw new Error('SHOPIFY_PRODUCT_IMAGE_UNSUPPORTED');
  const photo = Buffer.from(await source.arrayBuffer());
  if (!photo.length || photo.length > 20*1024*1024) throw new Error('SHOPIFY_PRODUCT_IMAGE_SIZE_INVALID');
  const assetDirResolved = path.resolve(assetDir);
  await fs.mkdir(assetDirResolved,{recursive:true});
  const variants = [];
  // Deliberately sequential, one request per variant, no automatic retries.
  for (const template of [1,2,3]) {
    const edited = await generateEditedVariant({product,sourceImage:photo,sourceMimeType:type,template,env});
    if (!edited.buffer.length) throw new Error('OPENAI_IMAGE_EDIT_EMPTY_BUFFER');
    const id = crypto.randomUUID().replace(/-/g,'');
    const filename = id + '.png';
    await fs.writeFile(path.join(assetDirResolved,filename),edited.buffer,{mode:0o600,flag:'wx'});
    variants.push({
      id, filename, buffer:edited.buffer, template,
      headline:headlineFor(product.title,template),
      usage:edited.usage,
      revisedPrompt:edited.revisedPrompt
    });
  }
  return {
    variants,
    price:priceFor(product),
    productTitle:clean(product.title),
    productUrl:product.onlineStoreUrl,
    model:MODEL,
    quality:QUALITY,
    size:SIZE,
    estimatedCostUSD:ESTIMATED_COST_USD_TOTAL,
    costEstimateLabel:'approximately USD 0.07 for all three variants; actual token billing varies'
  };
}

module.exports = {
  generateBanner, priceFor, headlineFor, promptFor,
  MODEL, QUALITY, SIZE, ESTIMATED_COST_USD_TOTAL
};
