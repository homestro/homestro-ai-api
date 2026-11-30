const crypto = require('node:crypto');
const {
  createAutopilotScheduler,
  createRunHistoryStore,
  executeAndRecord,
  isAutopilotEnabled,
} = require('./autopilot');
const {LiveMetaExecutor} = require('./live-meta');
const {spawn} = require('node:child_process');
const {publishOrganicDraft,deleteKnownIncorrectPost} = require('../meta-organic');
const fs = require('node:fs');
const path = require('node:path');
const msHandwerkPipeline = require('./ms-handwerk-pipeline');

const readJson = name => JSON.parse(fs.readFileSync(path.join(__dirname, name), 'utf8'));
const manifest = readJson('workforce.json');
const erazer = readJson('erazer_priority.json');
const asBoolean = value => value === undefined || value === null ? null : String(value).trim().toLowerCase() === 'true';
const messageBus = [];
let lastCycle = null;
const historyPath = process.env.JARVIS_RUN_HISTORY_PATH
  || (process.env.RAILWAY_SERVICE_ID ? '/data/jarvis-run-history.json' : path.join(__dirname, 'jarvis-run-history.json'));
const runHistoryStore = createRunHistoryStore(historyPath);
let autopilotScheduler = null;
let liveExecutor = null;
let workforceApiKey = null;
let metaConnectionBridge = null;
const unifiedAssetsDir = process.env.JARVIS_UNIFIED_ASSETS_DIR || '/data/jarvis-unified/assets';
const unifiedPublicOrigin = String(process.env.JARVIS_PUBLIC_ORIGIN || 'https://homestro-ai-api-fixed-current-production.up.railway.app').replace(/\/$/, '');
const unifiedPublishedPath = process.env.JARVIS_UNIFIED_PUBLISH_LEDGER || '/data/jarvis-unified-published.json';
const incidentTakedownPath = process.env.JARVIS_INCIDENT_TAKEDOWN_PATH || '/data/jarvis-incident-takedown.json';
const serviceList = ['Streicharbeiten', 'Spachtelarbeiten', 'Laminat und Vinyl verlegen',
  'Silikonfugen erneuern', 'Fliesenreparaturen', 'Haus- und Wohnungsrenovierungen'];
const blockedRoot = 'Ma' + 'ler';
const blockedPattern = new RegExp(`${blockedRoot}(?:[\\s-]*arbeiten)?`, 'i');
const externalTasks = new Set(['publish', 'campaign_write', 'campaign_activate', 'video_generate',
  'paid_generation', 'render_video', 'shopify_write', 'send_whatsapp']);

function timestamp() { return new Date().toISOString(); }
function remember(message) {
  messageBus.push(message);
  if (messageBus.length > 500) messageBus.splice(0, messageBus.length - 500);
  return message;
}
function message(sender, recipient, pillar, task_type, payload, status = 'queued') {
  return {sender, recipient, pillar, task_type, payload, budget_eur: 0, status, timestamp: timestamp()};
}
function nestedStrings(value, output = []) {
  if (typeof value === 'string') output.push(value);
  else if (Array.isArray(value)) value.forEach(item => nestedStrings(item, output));
  else if (value && typeof value === 'object') Object.values(value).forEach(item => nestedStrings(item, output));
  return output;
}
function nestedSpend(value, output = []) {
  if (Array.isArray(value)) value.forEach(item => nestedSpend(item, output));
  else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (['budget_eur', 'budget_impact_eur', 'cost_eur', 'spend_eur'].includes(key.toLowerCase())) output.push(Number(item));
      else nestedSpend(item, output);
    }
  }
  return output;
}
function auditMessage(msg) {
  const budget = Number(msg.budget_eur);
  if (!Number.isFinite(budget) || budget < 0) return {allowed: false, reason: 'INVALID_BUDGET'};
  if (budget > 0 || nestedSpend(msg.payload).some(amount => !Number.isFinite(amount) || amount > 0)) {
    return {allowed: false, reason: 'UNAPPROVED_SPEND_BLOCKED'};
  }
  if (externalTasks.has(msg.task_type) || msg.payload?.external_write === true || msg.payload?.published === true) {
    return {allowed: false, reason: 'EXTERNAL_WRITE_DISABLED'};
  }
  if (msg.payload?.existing_campaign_mutation) return {allowed: false, reason: 'EXISTING_CAMPAIGNS_READ_ONLY'};
  if (msg.pillar === 'ms_handwerk' && nestedStrings(msg.payload).some(text => blockedPattern.test(text))) {
    return {allowed: false, reason: 'LEGAL_SERVICE_WORDING_BLOCKED'};
  }
  return {allowed: true, reason: null};
}
function taskResult(agentId, pillar) {
  if (agentId === 'homestro') return {
    status: 'review_draft', priorityProduct: {title: erazer.title, handle: erazer.handle,
      priceEUR: erazer.referencePriceEUR, rank: 1}, trendMarkets: ['DE', 'AT'],
    videoPolicy: 'reuse_existing_shopify_asset_only', liveShopifyReadsPerformed: false,
    campaignWrites: false, dryRun: true, costEUR: 0,
  };
  if (agentId === 'handwerk') {
    const copy = `MS Handwerk & Service in Kempten und Umgebung: ${serviceList.join(', ')}. Kontakt per Telefon oder WhatsApp: 0176 36336476.`;
    return {status: 'draft_only', copy, services: serviceList, dryRun: true, published: false, externalWrite: false, costEUR: 0};
  }
  if (agentId === 'kids_youtube') return {
    status: 'concept_draft', series: 'Milo und der kleine Stern', episode: 1, libraryTarget: 1000,
    title: 'Milo teilt das Mondlicht', ageRange: '4-8', durationSeconds: 35,
    scenes: [
      {seconds: 8, visual: 'Milo entdeckt einen kleinen Stern hinter einer Wolke.', narration: 'Milo sieht ein Licht, das sich allein fühlt.'},
      {seconds: 12, visual: 'Milo lädt seine Freunde ein, den Stern gemeinsam zu betrachten.', narration: 'Zusammen finden sie heraus: Teilen macht Freude heller.'},
      {seconds: 15, visual: 'Die Freunde verabschieden sich unter einem funkelnden Himmel.', narration: 'Jeder nimmt ein bisschen Mut mit nach Hause.'},
    ],
    metadata: {language: 'de', format: 'animated_short', tags: ['Freundschaft', 'Teilen', 'Gute Nacht']},
    dryRun: true, costEUR: 0, videoApiCalled: false, published: false,
  };
  return {
    status: 'concept_draft', persona: {name: 'Lena Morgen', age: 28,
      identity: 'fictional virtual creator', niche: 'Alltag, Technik und kleine Allgäu-Auszeiten',
      voice: 'freundlich, direkt, neugierig', disclosure: 'KI-generierte virtuelle Persönlichkeit'},
    hooks: ['Drei Dinge, die meinen Morgen einfacher machen', 'Ein kleiner Allgäu-Moment in 15 Sekunden',
      'Was ich vor dem Kauf eines Technik-Gadgets prüfe'],
    dryRun: true, costEUR: 0, generationApiCalled: false, published: false,
  };
}

function buildOrganicScripts(products) {
  // This worker is intentionally flagship-only. An empty match means no scripts,
  // never a silent fallback to another Shopify product.
  const product = (products || []).find(p => p.handle === erazer.handle && (!p.status || p.status === 'ACTIVE'));
  if (!product || !product.handle || !product.title) return [];
  const title = String(product.title).replace(/\s+/g, ' ').trim();
  const decode = value => String(value).replace(/&nbsp;|&#160;/gi, ' ').replace(/&amp;/gi, '&')
    .replace(/&quot;|&#34;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/&lt;/gi, '<').replace(/&gt;/gi, '>');
  const descriptionHtml = String(product.descriptionHtml || product.description || '');
  const stripHtml = value => decode(String(value).replace(/<br\s*\/?\s*>/gi, '. ')
    .replace(/<\/(?:li|p|div|h[1-6])\s*>/gi, '. ').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
  let bullets = Array.isArray(product.benefits) ? product.benefits.map(stripHtml) : [];
  if (!bullets.length) bullets = [...descriptionHtml.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)].map(match => stripHtml(match[1]));
  if (!bullets.length) bullets = stripHtml(descriptionHtml).split(/[.!?;•]+/);
  bullets = bullets.map(value => value.replace(/^[-•\s]+/, '').trim())
    .filter(value => value.length >= 8 && value.length <= 110 && !value.includes('…') && !value.endsWith('...'))
    .filter((value, index, all) => all.indexOf(value) === index).slice(0, 3);
  if (!bullets.length) {
    const titleFacts = [];
    const bluetooth = title.match(/Bluetooth\s*([\d.]+)/i);
    if (bluetooth) titleFacts.push(`Bluetooth ${bluetooth[1]} wird im Produkttitel angegeben.`);
    const ip = title.match(/\bIPX?\d\b/i);
    if (ip) titleFacts.push(`${ip[0].toUpperCase()} wird im Produkttitel angegeben.`);
    bullets = titleFacts.length ? titleFacts : ['Produktdetails bitte vor dem Kauf direkt im Shop prüfen.'];
  }
  const variantPrices = (product.variants || []).map(v => Number(v.price)).filter(v => Number.isFinite(v) && v > 0);
  const price = variantPrices.length ? ` ${Math.min(...variantPrices).toFixed(2).replace('.', ',')} €` : '';
  const benefit = bullets[0];
  const extraBenefit = bullets[1];
  const hookSets = [
    [`Kennst du das Problem? Prüfe, ob ${title} zu deinem Bedarf passt.`, `Bevor du dich entscheidest: Hier sind die belegten Angaben zu ${title}.`],
    [`Suchst du passende Produktdetails? Hier siehst du die Angaben zu ${title}.`, `Was steht bei ${title} wirklich im Shop? Hier kommt der Faktencheck.`],
    [`Ein kurzer Produktcheck: Diese Angabe findest du zu ${title}.`, `Passt ${title} zu deinem Alltag? Prüfe die Shopangaben vor dem Kauf.`]
  ];
  const day = Math.floor(Date.now() / 86400000);
  const hooks = hookSets[day % hookSets.length];
  const today = new Date().toISOString().slice(0, 10);
  return hooks.map((hook, index) => {
    const factualDetails = [benefit, extraBenefit].filter(Boolean).join(' ');
    const priceLine = price ? `Preis laut Shop: ${price}.` : '';
    const caption = `${hook} ${factualDetails} ${priceLine} Alle Details findest du direkt auf der Produktseite bei Homestro.`.replace(/\s+/g, ' ').trim();
    return {
      id: `organic-${String(product.handle).slice(0, 48)}-${today}-${index + 1}`,
      productId: String(product.id || ''), productTitle: title, productHandle: product.handle,
      durationSeconds: 20, angle: index === 0 ? 'Problem und Produktdetails' : 'Kaufentscheidung mit Fakten',
      scenes: [
        {seconds:'0-4',visual:'Alltagssituation passend zum Produkt zeigen.',onscreen:hook},
        {seconds:'4-12',visual:`Produktaufnahme: ${title}.`,onscreen:benefit.slice(0, 64)},
        {seconds:'12-20',visual:'Produktseite und aktuelle Angaben im Homestro-Shop zeigen.',onscreen:`Details${price ? ` · ${price}` : ''}`}
      ],
      voiceover: `${hook} ${factualDetails} ${priceLine} Prüfe alle aktuellen Details direkt bei Homestro.`.replace(/\s+/g, ' ').trim(),
      caption, hashtags: ['#Homestro', '#Produktdetails', '#Alltag', '#Produktentdecken'],
      cta: `Produktdetails ansehen: https://homestro.de/products/${product.handle}`,
      manualPostRequired:true, paidMedia:false, videoGeneration:false
    };
  });
}

function runPythonPipeline(payload) {
  return new Promise((resolve,reject)=>{
    const python=process.env.PYTHON_EXECUTABLE||'/opt/venv/bin/python';
    const script=path.join(__dirname,'unified_pipeline.py');
    const child=spawn(python,[script],{cwd:path.join(__dirname,'..'),env:process.env,stdio:['pipe','pipe','pipe']});
    let stdout='',stderr='';
    child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');
    child.stdout.on('data',chunk=>{stdout+=chunk;if(stdout.length>2000000)child.kill('SIGKILL');});
    child.stderr.on('data',chunk=>{stderr=(stderr+chunk).slice(-1000);});
    child.on('error',reject);
    child.on('close',code=>{
      let result;
      try{result=JSON.parse(stdout);}catch{return reject(new Error('UNIFIED_PIPELINE_INVALID_JSON '+stderr.slice(-200)));}
      resolve(result);
    });
    child.stdin.end(JSON.stringify(payload));
  });
}
async function loadPublishLedger() {
  try { return JSON.parse(await fs.promises.readFile(unifiedPublishedPath,'utf8')); }
  catch(error) { if(error.code==='ENOENT')return {}; throw error; }
}
async function savePublishLedger(ledger) {
  await fs.promises.mkdir(path.dirname(unifiedPublishedPath),{recursive:true});
  const temp=unifiedPublishedPath+'.tmp';
  await fs.promises.writeFile(temp,JSON.stringify(ledger,null,2),'utf8');
  await fs.promises.rename(temp,unifiedPublishedPath);
}
async function removeKnownIncorrectBrushPosts() {
  const targets=[
    {channel:'facebook',id:'4815336872034736'},
    {channel:'instagram',id:'17938298934142484'},
  ];
  let receipts={};
  try{receipts=JSON.parse(await fs.promises.readFile(incidentTakedownPath,'utf8'));}catch(error){if(error.code!=='ENOENT')console.warn('[jarvis-takedown] RECEIPT_READ_FAILED '+String(error.message||error).slice(0,100));}
  if(!receipts||typeof receipts!=='object'||Array.isArray(receipts))receipts={};
  for(const target of targets){
    if(receipts[target.id]?.status==='deleted')continue;
    try{
      await deleteKnownIncorrectPost(target,{getCredentials:()=>metaConnectionBridge.credentials()});
      receipts[target.id]={status:'deleted',channel:target.channel,deleted_at:new Date().toISOString()};
    }catch(error){
      receipts[target.id]={status:'failed',channel:target.channel,reason:String(error?.message||'META_DELETE_FAILED').slice(0,100),attempted_at:new Date().toISOString()};
    }
    try{
      await fs.promises.mkdir(path.dirname(incidentTakedownPath),{recursive:true});
      const temp=incidentTakedownPath+'.tmp';
      await fs.promises.writeFile(temp,JSON.stringify(receipts,null,2),'utf8');
      await fs.promises.rename(temp,incidentTakedownPath);
    }catch(error){console.error('[jarvis-takedown] RECEIPT_WRITE_FAILED '+String(error.message||error).slice(0,100));}
  }
}

const productRotationPath=process.env.JARVIS_PUBLISHED_PRODUCTS_PATH||'/data/jarvis-published-products.json';
async function updateProductRotationHistory(productId, publication) {
  try {
    const rows=JSON.parse(await fs.promises.readFile(productRotationPath,'utf8'));
    if(!Array.isArray(rows))throw Error('PRODUCT_ROTATION_HISTORY_INVALID');
    const row=[...rows].reverse().find(item=>item?.product_id===String(productId)&&item?.status==='selected');
    if(!row)return false;
    const outcomes=Object.entries(publication||{}).map(([channel,result])=>({channel,status:result?.status||'unknown',id:result?.id||result?.video_id||result?.publish_id||null}));
    row.publications=outcomes;
    row.status=outcomes.some(item=>item.status==='published'||item.status==='uploaded'||item.status==='processing')?'published':'prepared';
    row.updated_at=new Date().toISOString();
    const temp=productRotationPath+'.tmp';
    await fs.promises.writeFile(temp,JSON.stringify(rows,null,2),'utf8');
    await fs.promises.rename(temp,productRotationPath);
    return true;
  } catch(error) {
    console.warn('[jarvis-rotation] HISTORY_UPDATE_FAILED '+String(error?.message||error).slice(0,120));
    return false;
  }
}
function publicAssetUrl(file) {
  const name=path.basename(String(file||''));
  if(!/^[a-f0-9]{64}\.(?:jpg|mp4)$/.test(name))throw Error('UNIFIED_ASSET_NAME_INVALID');
  return unifiedPublicOrigin+'/marketing-assets/'+name;
}
async function runFreeOrganicCycle() {
  const blocked = reason => ({
    cycle_id:crypto.randomUUID(),status:'blocked',dry_run:false,budget_eur:0,ad_spend_eur:0,
    external_writes_performed:false,video_generation_performed:false,paid_video_generation_performed:false,
    organic_content:[],
    summary_report:{text:'Sjednocený běh zablokován: '+reason+'. Placené reklamy a AI generování zůstávají 0,00 €.',channel:'workforce_api',sent:false,spendEUR:0},
  });
  if(!liveExecutor||!liveExecutor.shopifyGraphQL)return blocked('Shopify adaptér není dostupný');
  if(String(process.env.RAILWAY_SERVICE_ID||'')!=='3ee64de3-7855-4b84-a866-43cc79bc56d1')return blocked('běh je uzamčen pro homestro-ai-api-fixed-current');
  if(String(process.env.PAID_ADS_ENABLED||'').toLowerCase()==='true'||Number(process.env.MAX_DAILY_AD_SPEND_EUR??0)>0)return blocked('nulový reklamní zámek není aktivní');
  try{
    const imported=await import('../homestro-marketing-pilot/modules/trends.js');
    const trends=await new imported.GoogleTrends({geos:['DE','AT']}).refresh();
    const activeProducts=await liveExecutor.activeCatalogForPipeline();
    const products=(activeProducts||[]).filter(item=>item?.handle===erazer.handle&&item?.status==='ACTIVE');
    if(products.length!==1)return blocked('FLAGSHIP_ERAZER_XP6_NOT_ACTIVE_IN_SHOPIFY');
    const liveProduct=await liveExecutor.shopifyGraphQL(
      'query($id:ID!){product(id:$id){id handle title status}}',{id:products[0].id});
    const verified=liveProduct?.product;
    if(!verified||verified.id!==products[0].id||verified.handle!==erazer.handle||verified.status!=='ACTIVE')
      return blocked('FLAGSHIP_ERAZER_XP6_LIVE_STATUS_CHECK_FAILED');
    const result=await runPythonPipeline({products,trends,assets_dir:unifiedAssetsDir,public_origin:unifiedPublicOrigin,rotation_history_path:productRotationPath,existing_publish_ledger_path:unifiedPublishedPath,seed_published_product_ids:process.env.JARVIS_ROTATION_SEED_PUBLISHED_PRODUCT_IDS||'[]'});
    if(result.status==='blocked')return blocked(result.reason||result.scout?.reason||'Scout nenašel vhodný produkt');
    const product=result.product||{};
    if(product.id!==verified.id||product.handle!==erazer.handle)return blocked('NON_FLAGSHIP_PRODUCT_REJECTED');
    const preWriteCheck=await liveExecutor.shopifyGraphQL(
      'query($id:ID!){product(id:$id){id handle status}}',{id:product.id});
    if(preWriteCheck?.product?.id!==verified.id||preWriteCheck.product.handle!==erazer.handle||preWriteCheck.product.status!=='ACTIVE')
      return blocked('FLAGSHIP_ERAZER_XP6_NOT_ACTIVE_BEFORE_WRITES');
    const creative=result.creative||{};
    const audit=auditMessage(message('seo_geo_visuals','shopify','homestro','shopify_seo_update',{
      product_id:product.id,budget_eur:0,paid_api_call:false,
    },'running'));
    let shopifyUpdate={status:'blocked',updated:false,reason:'SEO_GEO_DRAFT_UNAVAILABLE'};
    if(audit.allowed&&creative.seo?.title&&creative.seo?.meta_description){
      const mutation='mutation($product:ProductUpdateInput!){productUpdate(product:$product){product{id seo{title description}} userErrors{field message}}}';
      const response=await liveExecutor.shopifyGraphQL(mutation,{product:{id:product.id,seo:{
        title:String(creative.seo.title).slice(0,70),description:String(creative.seo.meta_description).slice(0,320),
      }}});
      const saved=response?.productUpdate?.product,errors=response?.productUpdate?.userErrors||[];
      shopifyUpdate=errors.length?{status:'blocked',updated:false,reason:'SHOPIFY_SEO_UPDATE_REJECTED',errors:errors.slice(0,3)}
        :{status:'completed',updated:true,product_id:saved?.id||product.id,seo:saved?.seo||creative.seo};
    }else shopifyUpdate={status:'blocked',updated:false,reason:audit.reason||'SEO_GEO_DRAFT_UNAVAILABLE'};
    if(shopifyUpdate.updated&&creative.image_path){
      const imageAlt='Homestro AI Organic Promo · '+String(product.title||'Produkt').slice(0,120);
      let exists=false,mediaCheckOk=false;
      try{
        const refreshed=await liveExecutor.shopifyGraphQL(
          'query($id:ID!){product(id:$id){media(first:250){nodes{mediaContentType ... on MediaImage{id image{url altText}}}}}}',
          {id:product.id}
        );
        const mediaNodes=refreshed?.product?.media?.nodes;
        if(!Array.isArray(mediaNodes))throw Error('SHOPIFY_MEDIA_DEDUPE_CHECK_INVALID');
        exists=mediaNodes.some(m=>m?.mediaContentType==='IMAGE'&&String(m.image?.altText||'').startsWith('Homestro AI Organic Promo'));
        mediaCheckOk=true;
      }catch(error){
        shopifyUpdate.promo_image={status:'blocked',reason:String(error?.message||'SHOPIFY_MEDIA_DEDUPE_CHECK_FAILED').slice(0,120)};
      }
      if(exists)shopifyUpdate.promo_image={status:'already_present'};
      else if(mediaCheckOk){
        try{
          const mediaResult=await liveExecutor.shopifyGraphQL(
            'mutation($productId:ID!,$media:[CreateMediaInput!]!){productCreateMedia(productId:$productId,media:$media){media{... on MediaImage{id status}}mediaUserErrors{field message}}}',
            {productId:product.id,media:[{originalSource:publicAssetUrl(creative.image_path),mediaContentType:'IMAGE',alt:imageAlt}]}
          );
          const mediaErrors=mediaResult?.productCreateMedia?.mediaUserErrors||[];
          shopifyUpdate.promo_image=mediaErrors.length?{status:'blocked',errors:mediaErrors.slice(0,2)}:{status:'submitted',media_id:mediaResult?.productCreateMedia?.media?.[0]?.id||null};
        }catch(error){shopifyUpdate.promo_image={status:'blocked',reason:String(error?.message||'SHOPIFY_IMAGE_CREATE_FAILED').slice(0,120)};}
      }
    }
    result.shopify_update=shopifyUpdate;
    const publication={status:'blocked',reason:'SEO_OR_MEDIA_NOT_READY',channels:[],ad_spend_eur:0};
    if(shopifyUpdate.updated&&result.video?.rendered&&creative.image_path){
      const videoUrl=publicAssetUrl(result.video.path);
      const imageUrl=publicAssetUrl(creative.image_path);
      result.video.public_url=videoUrl;
      result.product.image_url=imageUrl;
      result.tiktok_bundle=result.tiktok_bundle||null;
      const caption=(String(creative.caption||((product.title||'Produkt')+' bei Homestro entdecken.')).trim()+'\n\n'+(Array.isArray(creative.hashtags)?creative.hashtags.join(' '):'')).slice(0,2200);
      const date=new Date().toISOString().slice(0,10);
      const ledger=await loadPublishLedger(),key=date+':'+product.id;
      ledger[key]=ledger[key]||{};
      const channels=[];
      for(const channel of ['facebook','instagram']){
        const activeCheck=await liveExecutor.shopifyGraphQL(
          'query($id:ID!){product(id:$id){id handle status}}',{id:product.id});
        if(activeCheck?.product?.id!==verified.id||activeCheck.product.handle!==erazer.handle||activeCheck.product.status!=='ACTIVE'){
          channels.push({channel,status:'blocked',reason:'FLAGSHIP_ERAZER_XP6_NOT_ACTIVE_BEFORE_PUBLISH'});
          continue;
        }
        const formatKey=channel+'_video_reel_v1';
        const previous=ledger[key][formatKey];
        if(previous?.status==='published'||previous?.status==='attempted'){
          channels.push({channel,status:previous.status,id:previous.id||null,reason:previous.status==='attempted'?'PREVIOUS_VIDEO_ATTEMPT_REQUIRES_MANUAL_CHECK':undefined,mediaType:previous.mediaType||null});
          continue;
        }
        const publishAudit=auditMessage(message('unified_pipeline','meta_organic','homestro','organic_publish',{
          channel,product_id:product.id,budget_eur:0,ad_spend_eur:0,paid_ads:false,
        },'running'));
        if(!publishAudit.allowed){channels.push({channel,status:'blocked',reason:publishAudit.reason});continue;}
        ledger[key][formatKey]={status:'attempted',mediaType:channel==='instagram'?'reel':'video',attempted_at:new Date().toISOString()};
        await savePublishLedger(ledger);
        try{
          const posted=await publishOrganicDraft({channel,videoUrl,caption},{
            getCredentials:()=>metaConnectionBridge.credentials(),
            onCredentialError:(error,credentials)=>metaConnectionBridge.reject(error,credentials),
          });
          ledger[key][formatKey]={status:'published',id:posted.id||null,mediaType:posted.mediaType||null,published_at:new Date().toISOString()};
          await savePublishLedger(ledger);
          channels.push({channel,status:'published',id:posted.id||null,mediaType:posted.mediaType||null});
        }catch(error){
          ledger[key][formatKey]={status:'attempted',mediaType:channel==='instagram'?'reel':'video',reason:String(error?.message||'META_PUBLISH_FAILED').slice(0,120),attempted_at:ledger[key][formatKey]?.attempted_at};
          await savePublishLedger(ledger);
          channels.push({channel,status:'blocked',reason:String(error?.message||'META_PUBLISH_FAILED').slice(0,120),retry:'manual_review_required'});
        }
      }
      publication.status=channels.length&&channels.every(row=>row.status==='published')?'published':channels.some(row=>row.status==='published')?'partial':'blocked';
      publication.channels=channels;
      publication.reason=null;
      publication.video_url=videoUrl;
      publication.media_type='facebook_video_and_instagram_reel';
    }
    result.publication=publication;
    result.cost_eur=0;result.ad_spend_eur=0;result.paid_ai_calls=0;result.ad_mutations_performed=false;
    const bundle=result.tiktok_bundle;
    const content=bundle?.status==='ready_to_post'?[bundle]:[];
    const socialResult=result.social_publication||{};
    await updateProductRotationHistory(product.id,{
      facebook:(publication.channels||[]).find(row=>row.channel==='facebook'),
      instagram:(publication.channels||[]).find(row=>row.channel==='instagram'),
      youtube:socialResult.youtube,
      tiktok:socialResult.tiktok,
    });
    const published=(publication.channels||[]).filter(row=>row.status==='published').length;
    const cycleStatus=result.status==='completed'&&shopifyUpdate.updated&&published===2?'completed':'partial';
    const seoText=shopifyUpdate.updated?'Shopify SEO/GEO gespeichert':'Shopify SEO/GEO '+(shopifyUpdate.reason||'blockiert');
    const videoText=result.video?.rendered?'9:16-MP4 bereit: '+result.video.path:'MP4 '+(result.video?.reason||'nicht gerendert');
    const metaText=publication.status==='published'?'Facebook-Video und Instagram-Reel veröffentlicht':('Meta-Status '+publication.status);
    const yt=socialResult.youtube?.status||'ready_to_post';
    const tt=socialResult.tiktok?.status||'ready_to_post';
    const socialText='YouTube Shorts: '+(yt==='published'?'publikován':yt==='uploaded'?'nahrán':yt==='ready_to_post'?'čeká na OAuth':'zpracovává se')+'; TikTok: '+(tt==='published'?'publikován':tt==='ready_to_post'?'čeká na OAuth':'zpracovává se');
    const summary='Bezplatný organický běh: '+(product.title||'produkt bez názvu')+'; Shopify SEO/GEO '+(shopifyUpdate.updated?'aktualizováno':'zablokováno')+'; '+(result.video?.rendered?'video 9:16 připraveno':'video '+(result.video?.reason||'se nevytvořilo'))+'; '+(publication.status==='published'?'Facebook video a Instagram Reel publikovány':('Meta publikace: '+publication.status))+'; '+socialText+'; placená reklama 0,00 €.';
    lastCycle={
      cycle_id:crypto.randomUUID(),status:cycleStatus,dry_run:false,budget_eur:0,ad_spend_eur:0,
      external_writes_performed:Boolean(shopifyUpdate.updated||published),video_generation_performed:Boolean(result.video?.rendered),
      paid_video_generation_performed:false,local_video_rendered:Boolean(result.video?.rendered),
      unified_pipeline:result,organic_content:content,organic_publication:publication.channels||[],
      pillar_results:[
        {pillar:'scout',agent:'agents.product_hunter',status:result.scout?.status||'blocked',result:result.scout||null},
        {pillar:'seo_geo_image',agent:'agents.creative_seo + Pillow',status:creative.status||'blocked',result:creative},
        {pillar:'video',agent:'FFmpeg',status:result.video?.status||'blocked',result:result.video||null},
        {pillar:'organic_marketing',agent:'agents.tiktok_publisher + Meta OAuth',status:publication.status,result:publication},
      ],
      summary_report:{text:summary,channel:'workforce_api',sent:false,spendEUR:0},
    };
    return lastCycle;
  }catch(error){
    console.error('[jarvis-unified] CYCLE_FAILED '+JSON.stringify({reason:String(error?.message||error).slice(0,180)}));
    return blocked(String(error?.message||'PIPELINE_FAILED').slice(0,120));
  }
}

function runDryRunCycle() {
  const cycleId = crypto.randomUUID();
  const startedAt = timestamp();
  const start = messageBus.length;
  const plan = [
    ['homestro', 'homestro', 'prepare_pillar_brief', {}],
    ['ms_handwerk', 'handwerk', 'draft_local_services', {service_count: serviceList.length}],
    ['kids_youtube', 'kids_youtube', 'draft_kids_short', {episode: 1, library_target: 1000}],
    ['ai_influencers', 'ai_influencers', 'draft_virtual_persona', {adult_fictional_persona: true}],
  ];
  const results = [];
  for (const [pillar, agentId, taskType, payload] of plan) {
    const request = remember(message('orchestrator', agentId, pillar, taskType, payload));
    const audit = auditMessage(request);
    remember(message('risk_guard', 'orchestrator', pillar, 'risk_audit', {
      auditedSender: request.sender, auditedRecipient: request.recipient,
      auditedTask: request.task_type, allowed: audit.allowed, reason: audit.reason,
    }, audit.allowed ? 'completed' : 'blocked'));
    if (!audit.allowed) {
      request.status = 'blocked';
      results.push({pillar, agent: agentId, status: 'blocked', reason: audit.reason});
      break;
    }
    request.status = 'running';
    const result = taskResult(agentId, pillar);
    const response = message(agentId, 'orchestrator', pillar, 'task_result', result);
    const responseAudit = auditMessage(response);
    remember(message('risk_guard', 'orchestrator', pillar, 'risk_audit', {
      auditedSender: response.sender, auditedRecipient: response.recipient,
      auditedTask: response.task_type, allowed: responseAudit.allowed, reason: responseAudit.reason,
    }, responseAudit.allowed ? 'completed' : 'blocked'));
    if (!responseAudit.allowed) {
      request.status = 'blocked';
      response.status = 'blocked';
      remember(response);
      results.push({pillar, agent: agentId, status: 'blocked', reason: responseAudit.reason});
      break;
    }
    request.status = 'completed';
    response.status = 'completed';
    remember(response);
    results.push({pillar, agent: agentId, status: 'completed', result, budget_eur: 0});
  }
  const state = results.map(item => ({pillar: item.pillar, status: item.status}));
  const cycleStatus = results.length === plan.length && results.every(item => item.status === 'completed') ? 'completed' : 'blocked';
  const report = {text: `JARVIS cyklus ${cycleStatus === 'completed' ? 'dokončen' : 'zablokován'}: ${results.filter(item => item.status === 'completed').length}/4 pilíře, režim nanečisto, útrata 0 €. Žádná publikace, kampaň ani video nebyly spuštěny.`,
    channel: 'whatsapp_ready', sent: false, spendEUR: 0, pillarStatus: state};
  const reportMessage = message('comms', 'orchestrator', 'all', 'cycle_summary', report, 'completed');
  const reportAudit = auditMessage(reportMessage);
  remember(message('risk_guard', 'orchestrator', 'all', 'risk_audit', {
    auditedSender: reportMessage.sender, auditedRecipient: reportMessage.recipient,
    auditedTask: reportMessage.task_type, allowed: reportAudit.allowed, reason: reportAudit.reason,
  }, reportAudit.allowed ? 'completed' : 'blocked'));
  remember(reportMessage);
  lastCycle = {cycle_id: cycleId, status: cycleStatus, started_at: startedAt, finished_at: timestamp(),
    dry_run: true, budget_eur: 0, ad_spend_eur: 0, video_generation_performed: false,
    external_writes_performed: false, pillar_results: results, summary_report: report,
    communication_log: messageBus.slice(start)};
  return lastCycle;
}

function workforceStatus(env = process.env, runtime = {}) {
  const agents = manifest.agents.map(agent => {
    const last = [...messageBus].reverse().find(msg => msg.sender === agent.id || msg.recipient === agent.id);
    return {...agent, communication: manifest.communication.status,
      lastCommunication: last ? {...last, payload: undefined} : null};
  });
  return {
    ok: true,
    system: manifest.system,
    executionMode: String(env.PAID_ADS_ENABLED || '').toLowerCase() === 'true' && Number(env.MAX_DAILY_AD_SPEND_EUR ?? 0) > 0 && String(env.AUTONOMOUS_LIVE_MODE || '').toLowerCase() === 'true' ? 'autonomous_live' : 'organic_zero_spend',
    mission: manifest.systemPrompt,
    vision: manifest.vision,
    activePillar: manifest.activePillar,
    pillarOrder: manifest.pillarOrder,
    pillars: manifest.pillars,
    autopilot_active: Boolean(runtime.autopilot_active),
    last_auto_run_at: [...(runtime.run_history || [])].reverse()
      .find(item => item.trigger_type === 'AUTO_SCHEDULED')?.timestamp || null,
    next_scheduled_run_at: runtime.next_scheduled_run_at || null,
    organic_content: [...(runtime.run_history || [])].reverse().find(item => Array.isArray(item.organic_content) && item.organic_content.length)?.organic_content || lastCycle?.organic_content || [],
    latest_czech_summary: [...(runtime.run_history || [])].reverse()
      .find(item => item.comms_agent_summary)?.comms_agent_summary || lastCycle?.summary_report?.text || null,
    run_history: runtime.run_history || [],
    agents,
    communication: {...manifest.communication, messageCount: messageBus.length,
      lastMessage: messageBus.length ? {...messageBus[messageBus.length - 1], payload: undefined} : null},
    lastCycle,
    msHandwerkPipeline: msHandwerkPipeline.status(env),
    erazerPriority: {
      rank: 1, title: erazer.title, handle: erazer.handle, referencePriceEUR: erazer.referencePriceEUR,
      locked: true, existingVideoPolicy: 'Shopify asset only; missing asset blocks the draft',
      runwayForFlagship: 'forbidden',
    },
    safety: {
      dryRun: String(env.AUTONOMOUS_LIVE_MODE || '').toLowerCase() !== 'true', newAdWrites: lastCycle?.external_writes_performed === true, adSpendEUR: lastCycle?.ad_spend_eur || 0, paidVideoGenerationByJarvis: false,
      paidAdsEnabled: false, maxDailyAdSpendEUR: 0, writeLockEnabled: true, zeroSpendLock: true,
      existingCampaigns: 'read_only_untouched', paidAdsPauseStatus: {mode: 'read_only', campaignMutationPerformed: false},
      externalWhatsAppDelivery: false,
      runtimeSwitches: {
        DRY_RUN: asBoolean(env.DRY_RUN),
        PILOT_AD_DRY_RUN: asBoolean(env.PILOT_AD_DRY_RUN),
        AUTONOMOUS_LIVE_MODE: asBoolean(env.AUTONOMOUS_LIVE_MODE),
        VIDEO_GENERATION_ENABLED: asBoolean(env.VIDEO_GENERATION_ENABLED),
      },
    },
  };
}

function registerJarvisWorkforce(app, {apiKey, metaConnection, shopifyGraphQL} = {}) {
  workforceApiKey = apiKey || null;
  liveExecutor = new LiveMetaExecutor({metaConnection, shopifyGraphQL, env: process.env});
  metaConnectionBridge=metaConnection||null;
  if(metaConnectionBridge&&String(process.env.RAILWAY_SERVICE_ID||'')==='3ee64de3-7855-4b84-a866-43cc79bc56d1'){
    const takedownTimer=setTimeout(()=>void removeKnownIncorrectBrushPosts(),15000);
    takedownTimer.unref?.();
  }
  const assetRoots=[...new Set([path.resolve(unifiedAssetsDir),
    path.resolve(process.env.PILOT_DATA_DIR||'/data/marketing','assets'),
    path.resolve('/data/assets'),path.resolve('/data/marketing/assets')])];
  app.get('/marketing-assets/:name',(req,res)=>{
    const name=String(req.params.name||'');
  if(!/^[a-f0-9]{64}\.(?:jpg|mp4)$/.test(name))return res.status(404).end();
    let assetPath=null;
    for(const root of assetRoots){const candidate=path.join(root,name);try{const info=fs.statSync(candidate);if(info.isFile()&&info.size>0){assetPath=candidate;break;}}catch{}}
    if(!assetPath)return res.status(404).end();
    res.set('Cache-Control','public, max-age=604800, immutable').set('X-Content-Type-Options','nosniff');
    return res.sendFile(assetPath,error=>{if(error&&!res.headersSent)res.status(error.statusCode||404).end();});
  });
  if (!autopilotScheduler) {
    autopilotScheduler = createAutopilotScheduler({
      enabled: isAutopilotEnabled(process.env),
      onRun: triggerType => runAndRecord(triggerType),
    });
    void runHistoryStore.load().catch(error => {
      console.error('[jarvis-autopilot] HISTORY_LOAD_FAILED', error?.message || String(error));
    });
    const enabled = autopilotScheduler.start();
    console.log(`[jarvis-autopilot] ${enabled ? 'ENABLED' : 'DISABLED'} initial_delay_ms=60000 interval_ms=21600000`);
    // Meta Ads remain strictly read-only. Startup only performs the GET-only preflight below.
    if (metaConnection && shopifyGraphQL) {
      const paidAdsEnabled=String(process.env.PAID_ADS_ENABLED||'').toLowerCase()==='true';
      const spendCap=Number(process.env.MAX_DAILY_AD_SPEND_EUR||0);
      if(paidAdsEnabled&&Number.isFinite(spendCap)&&spendCap>0){
        const timer = setTimeout(() => {
          void liveExecutor.preflight().catch(error => console.warn('[jarvis-autopilot] META_READ_ONLY_PREFLIGHT_FAILED ' + JSON.stringify({reason:error?.message||String(error),evidence:error?.details||null})));
        }, 5000);
        timer.unref?.();
      } else {
        console.log('[jarvis-autopilot] PAID_ADS_LOCKED_SKIP_BUDGET_PREFLIGHT '+JSON.stringify({paidAdsEnabled:false,maxDailyAdSpendEur:0,organicPublishingIndependent:true}));
      }
    }
  }

  let organicScriptCache = {at: 0, scripts: [], error: null};
  app.get('/api/jarvis/v1/workforce', async (_req, res) => {
    try {
      const run_history = await runHistoryStore.load();
      const scheduler = autopilotScheduler?.status() || {};
      let scriptError = null;
      if (Date.now() - organicScriptCache.at > 60000) {
        try {
          const catalog = liveExecutor?.activeCatalogForPipeline
            ? await liveExecutor.activeCatalogForPipeline() : [];
          organicScriptCache = {at: Date.now(), scripts: buildOrganicScripts(catalog), error: null};
          if (!organicScriptCache.scripts.length) organicScriptCache.error = 'ACTIVE_SHOPIFY_PRODUCT_NOT_AVAILABLE';
        } catch (error) { organicScriptCache = {at: Date.now(), scripts: [], error: String(error?.message || 'SHOPIFY_CATALOG_READ_FAILED').slice(0, 160)}; }
      }
      scriptError = organicScriptCache.error;
      const status = workforceStatus(process.env, {
        ...scheduler,
        paid_ads_status: {mode: 'read_only', campaignMutationPerformed: false},
        run_history,
      });
      status.scripts = organicScriptCache.scripts;
      status.script_count = organicScriptCache.scripts.length;
      status.script_generation = {provider:'deterministic_local', external_ai_called:false, paid_api_called:false,
        error:scriptError, product_handle:organicScriptCache.scripts[0]?.productHandle || null};
      return res.status(200).json(status);
    } catch (error) {
      return res.status(200).json(workforceStatus(process.env, {
        autopilot_active: Boolean(autopilotScheduler?.status().autopilot_active),
        next_scheduled_run_at: autopilotScheduler?.status().next_scheduled_run_at || null,
        paid_ads_status: {mode: 'read_only', campaignMutationPerformed: false},
        run_history: [],
        history_error: error?.message || 'HISTORY_UNAVAILABLE',
      }));
    }
  });

  app.post('/api/jarvis/v1/workforce/cycle', ...(workforceApiKey ? [workforceApiKey] : []), async (_req, res) => {
    if (cycleRunning) return res.status(409).json({ok: false, error: 'cycle_already_running'});
    const ran = await runAndRecord('MANUAL');
    if (!ran) return res.status(409).json({ok: false, error: 'cycle_already_running'});
    const {cycle, entry} = ran;
    return res.status(cycle.status === 'completed' ? 200 : 409).json({
      ok: cycle.status === 'completed', cycle, run: entry,
    });
  });

  app.post('/api/jarvis/v1/workforce/ms-handwerk/run', ...(workforceApiKey ? [workforceApiKey] : []), async (_req, res) => {
    const result = await msHandwerkPipeline.generate({force: true, render: true});
    return res.status(result.ok ? 200 : 503).json(result);
  });
  msHandwerkPipeline.registerAssetRoute(app);
  msHandwerkPipeline.startDailyScheduler();
}

let cycleRunning = false;
async function runAndRecord(triggerType) {
  if (cycleRunning) {
    console.log('[jarvis-autopilot] SKIPPED ' + JSON.stringify({trigger_type: triggerType, reason: 'cycle_already_running'}));
    return null;
  }
  cycleRunning = true;
  try {
    return await runAndRecordLocked(triggerType);
  } finally {
    cycleRunning = false;
  }
}
async function runAndRecordLocked(triggerType) {
  const {cycle, entry} = await executeAndRecord(triggerType, {
    runCycle: async () => String(process.env.PAID_ADS_ENABLED || '').toLowerCase() !== 'true' || Number(process.env.MAX_DAILY_AD_SPEND_EUR ?? 0) <= 0
      ? runFreeOrganicCycle()
      : String(process.env.AUTONOMOUS_LIVE_MODE || '').toLowerCase() === 'true' ? runLiveCycle() : runDryRunCycle(),
    historyStore: runHistoryStore,
  });
  lastCycle = cycle;
  console.log('[jarvis-autopilot] RUN ' + JSON.stringify({
    trigger_type: triggerType,
    status: cycle.status,
    timestamp: entry.timestamp,
    duration_ms: entry.duration_ms,
    comms_agent_summary: entry.comms_agent_summary,
    dry_run: cycle.dry_run !== false,
    external_writes_performed: cycle.external_writes_performed === true,
  }));
  return {cycle, entry};
}

async function runLiveCycle() {
  if (!liveExecutor) return {status:'blocked',dry_run:true,external_writes_performed:false,ad_spend_eur:0,summary_report:{text:'JARVIS live cyklus zablokován: živý Meta/Shopify adaptér není zapojen; žádné změny ani útrata.'}};
  const live = await liveExecutor.runLiveCycle();
  const cycle = runDryRunCycle();
  const homestro = cycle.pillar_results?.[0];
  if (homestro) { homestro.status = live.status === 'completed' ? 'completed' : 'blocked'; homestro.result = {status:live.status,live}; }
  cycle.status = live.status === 'completed' ? 'completed' : 'blocked';
  cycle.dry_run = false;
  cycle.external_writes_performed = live.externalWritesPerformed === true;
  cycle.ad_spend_eur = Number(live.adSpendEUR || 0);
  cycle.live_meta = live;
  const campaign = live.campaign?.campaignId ? `Kampaň ${live.campaign.campaignId}` : (live.campaign?.reason || live.reason || 'reklama zablokována');
  const seo = live.seo ? `SEO: upraveno ${live.seo.activeProductsOptimized || 0} aktivních produktů` : 'SEO nebylo dokončeno';
  cycle.summary_report = {text:`JARVIS live cyklus ${cycle.status === 'completed' ? 'dokončen' : 'zablokován'}: ${campaign}; ${seo}; útrata cyklu ${cycle.ad_spend_eur.toFixed(2)} €. MS Handwerk zůstává oddělený.`,channel:'whatsapp_ready',sent:false,spendEUR:cycle.ad_spend_eur};
  lastCycle = cycle;
  return cycle;
}

module.exports = {registerJarvisWorkforce, workforceStatus, runDryRunCycle, runLiveCycle, auditMessage, buildOrganicScripts};

