'use strict';

const crypto = require('node:crypto');

const MODEL = 'gpt-image-2.5-sunburst';
const QUALITY = 'medium';
const SIZE = '1024x1024';
const ESTIMATED_COST_USD_PER_VARIANT = 0.023;
const ESTIMATED_COST_USD_TOTAL = ESTIMATED_COST_USD_PER_VARIANT * 6;

const clean = value => String(value || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

function priceFor(product) {
  const variants = product?.variants?.nodes || [];
  const variant = variants.find(v => Number(v.inventoryQuantity) > 0 && Number(v.price) > 0)
    || variants.find(v => Number(v.price) > 0);
  const amount = Number(variant?.price);
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('BANNER_PRODUCT_PRICE_MISSING');
  return amount.toLocaleString('de-DE', {minimumFractionDigits:2, maximumFractionDigits:2});
}

function headlineFor(title, scene) {
  const t = clean(title).toLowerCase();
  const headlines = [
    /auto|fahrzeug|lenkrad|kfz|motor/.test(t) ? 'Für echte Autofans gemacht' : 'Entdecke deinen neuen Favoriten',
    /licht|lampe|leucht/.test(t) ? 'Das richtige Licht im Alltag' : 'Passt in deinen Alltag',
    'Qualität im Blick. Details, die zählen.',
    'Mehr Komfort. Weniger Aufwand.',
    'Eine Geschenkidee mit Stil.',
    'Jetzt entdecken'
  ];
  return headlines[scene - 1] || headlines[0];
}

function promptFor(product, scene) {
  const title = clean(product.title).slice(0, 120);
  const price = priceFor(product);
  const headline = headlineFor(title, scene);
  const facts = clean(product.description || '').slice(0, 1200);
  const preservation = 'Nutze das beigefügte Shopify-Produktfoto als verbindliche Referenz. Das Produkt muss in Form, Proportionen, Farbe, Material, Oberflächen, Details, Logos und Zubehör pixelgetreu erhalten bleiben. Erfinde, ergänze, entferne oder verändere keinerlei Produktmerkmale. Verändere nur Umgebung, Licht, Schatten und Werbegestaltung. Produktname: "' + title + '". Fotorealistische Premium-E-Commerce-Kampagne, professionelle Art Direction, realistische Perspektive und physikalisch plausible Kontaktschatten. Einheitliche visuelle Identität über alle sechs Szenen: gleiche warme Key-Light-Richtung von links oben, dezentes Homestro-Rot als wiederkehrender Akzent, hochwertige neutrale Farbpalette, konsistente Kontrastkurve und Tiefenschärfe. Alle sichtbaren Texte exakt auf Deutsch. Keine erfundenen technischen Daten, Rabatte, Bewertungen, Siegel oder Garantien.';
  const verifiedFacts = facts ? ' Verwende für technische Detailaussagen ausschließlich diese Shopify-Produktbeschreibung: "' + facts + '". Wenn dort kein konkreter Parameter genannt ist, zeige nur sichtbare Material- und Verarbeitungsdetails ohne Zahlen oder Behauptungen.' : ' Es liegen keine verifizierten technischen Daten vor. Erfinde keine Parameter und konzentriere die Detaildarstellung auf tatsächlich sichtbare Verarbeitung.';
  const scenes = {
    1: 'Szene 1/6 – HOOK: Premium-Opener, dramatische dunkle Studio- und Lifestyle-Kulisse mit warmen goldenen Bokeh-Lichtern, Produkt groß und vollständig sichtbar. Oben ein prägnanter weißer Haupttitel "' + headline + '". Links unten klares rotes Preislabel exakt "ab ' + price + ' €". Unten klein "homestro.de". Sofortiger visueller Einstieg, luxuriös und hochwertig.',
    2: 'Szene 2/6 – LIFESTYLE: Das identische Produkt in glaubwürdiger alltäglicher Verwendung, passend zur tatsächlichen Produktart. Natürliche Umgebung, authentische menschliche Interaktion nur wenn sinnvoll, warme Lichtstimmung und dieselbe Farbwelt. Text "' + headline + '" und dezenter Produktname. Keine unpassenden Requisiten.',
    3: 'Szene 3/6 – DETAIL: Makro-nahe Premiumaufnahme mit Fokus auf tatsächlich sichtbare Verarbeitung, Oberflächen, Anschlüsse oder Bedienelemente. Technische Aussagen nur, falls sie in der verifizierten Shopify-Beschreibung stehen. Headline "' + headline + '". Klare, aufgeräumte Infografik ohne erfundene Werte.',
    4: 'Szene 4/6 – BENEFIT: Zeige einen konkreten, plausiblen Nutzungsvorteil des Produkts in einer realistischen Alltagssituation. Der Nutzen muss aus Produkttyp und bestätigter Beschreibung ableitbar sein; keine überzogenen Versprechen. Headline "' + headline + '".',
    5: 'Szene 5/6 – STIMMUNG: Atmosphärische, emotionale Premiumszene mit warmer Abendbeleuchtung und geschmackvoller Geschenk- oder Wohlfühlstimmung. Produkt bleibt klar erkennbar und unverändert. Headline "' + headline + '".',
    6: 'Szene 6/6 – CALL TO ACTION: Markanter Abschluss derselben Kampagne, Produkt groß und vollständig sichtbar, kräftiger aber edler Homestro-Rot-Akzent, klare weiße Typografie. Exakter CTA "Jetzt entdecken" und gut lesbar "homestro.de". Kein zusätzlicher Preis oder unbelegtes Angebot.'
  };
  if (!Number.isInteger(scene) || !scenes[scene]) throw new Error('BANNER_SCENE_INVALID');
  return preservation + verifiedFacts + ' ' + scenes[scene] + ' Quadratisches Werbemotiv 1:1, sauberes Layout mit ausreichend Freiraum, keine abgeschnittenen Produktteile, keine Wasserzeichen.';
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

async function generateBanner({product, env=process.env}) {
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
  const variants = [];
  // Deliberately sequential, one request per variant, no automatic retries.
  for (const template of [1,2,3,4,5,6]) {
    const edited = await generateEditedVariant({product,sourceImage:photo,sourceMimeType:type,template,env});
    if (!edited.buffer.length) throw new Error('OPENAI_IMAGE_EDIT_EMPTY_BUFFER');
    const id = crypto.randomUUID().replace(/-/g,'');
    const filename = id + '.png';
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
    costEstimateLabel:'approximately USD 0.14 for all six variants; actual token billing varies'
  };
}

module.exports = {
  generateBanner, priceFor, headlineFor, promptFor,
  MODEL, QUALITY, SIZE, ESTIMATED_COST_USD_TOTAL, ESTIMATED_COST_USD_PER_VARIANT
};
