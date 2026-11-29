'use strict';

const {activeProducts}=require('./gmc-sync');
const {isMarketingProductEligible}=require('./ecosystem-product-policy');

const state={status:'disabled',lastRun:null,lastError:null,productsRead:0,productsSynced:0,adSpendEur:0};
async function syncMetaCatalog({graphql,env=process.env,fetchImpl=global.fetch}={}){
 if(env.PAID_ADS_ENABLED==='true'||Number(env.PILOT_AD_MAX_BUDGET_EUR||0)>0||Number(env.MAX_DAILY_AD_SPEND_EUR||0)>0||Number(env.MARKETING_BUDGET_LIMIT||0)>0){state.status='blocked';state.lastError='ZERO_SPEND_LOCK_INVALID';throw new Error(state.lastError);}
 const catalogId=String(env.META_PRODUCT_CATALOG_ID||'').trim(),token=String(env.META_ACCESS_TOKEN||env.META_PAGE_ACCESS_TOKEN||'').trim();
 if(!catalogId||!token){state.status='blocked';state.lastError='META_CATALOG_CREDENTIALS_NOT_CONFIGURED';return {...state};}
 state.status='syncing';state.lastRun=new Date().toISOString();state.productsSynced=0;state.lastError=null;
 try{
  const products=await activeProducts(graphql);state.productsRead=products.length;
  for(const product of products){
   if(!isMarketingProductEligible(product))continue;
   const image=product.featuredMedia?.image?.url;let link;try{link=new URL(product.onlineStoreUrl);}catch{continue;}
   if(!image||link.hostname!=='homestro.de'||!link.pathname.startsWith('/products/'))continue;
   for(const variant of product.variants?.nodes||[]){
    const price=Number(variant.price),retailerId=String(variant.id||'').split('/').pop();if(!variant.availableForSale||!Number.isFinite(price)||price<=0||!/^\d+$/.test(retailerId))continue;
    const target=new URL(link);target.searchParams.set('variant',retailerId);
    const form=new URLSearchParams({retailer_id:retailerId,allow_upsert:'true',name:String(product.title||'').slice(0,200),description:String(product.description||product.title||'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim().slice(0,5000),availability:'in stock',condition:'new',price:String(Math.round(price*100)),currency:'EUR',url:target.href,image_url:image,brand:String(product.vendor||'Homestro').slice(0,100),product_type:String(product.productType||'Alltag & Haushalt').slice(0,750)});
    const version=String(env.META_API_VERSION||'v27.0').replace(/^v?/,'v');
    const response=await fetchImpl(`https://graph.facebook.com/${version}/${catalogId}/products`,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/x-www-form-urlencoded'},body:form});
    const result=await response.json().catch(()=>({}));if(!response.ok||result.error)throw new Error(`META_CATALOG_API_FAILED_${response.status}`);state.productsSynced++;
   }
  }
  state.status='synced';state.lastError=null;return {...state,productSetConfigured:Boolean(env.META_PRODUCT_SET_ID),mutationsPerformed:state.productsSynced>0,adSpendEur:0};
 }catch(error){state.status='failed';state.lastError=String(error?.message||'META_CATALOG_SYNC_FAILED').slice(0,160);throw error;}
}
function registerMetaCatalogSync(app,{graphql,apiKey,env=process.env,schedule=true}={}){
 app.get('/api/meta/catalog/status',apiKey,(_req,res)=>res.json({...state,enabled:env.META_CATALOG_SYNC_ENABLED==='true',configured:Boolean(env.META_PRODUCT_CATALOG_ID&&(env.META_ACCESS_TOKEN||env.META_PAGE_ACCESS_TOKEN)),productSetConfigured:Boolean(env.META_PRODUCT_SET_ID),ad_spend_eur:0}));
 app.post('/api/meta/catalog/sync',apiKey,async(_req,res)=>{try{res.json(await syncMetaCatalog({graphql,env}));}catch(error){res.status(502).json({...state,error:state.lastError,ad_spend_eur:0});}});
 if(schedule&&env.META_CATALOG_SYNC_ENABLED==='true'){
  const interval=Math.max(1,Number(env.META_CATALOG_SYNC_INTERVAL_HOURS||12))*60*60*1000;
  const run=()=>syncMetaCatalog({graphql,env}).then(result=>console.log('[meta-catalog-sync] '+JSON.stringify(result))).catch(error=>console.error('[meta-catalog-sync] '+String(error?.message||'SYNC_FAILED')));
  const timer=setTimeout(run,60_000);timer.unref?.();const intervalTimer=setInterval(run,interval);intervalTimer.unref?.();
 }
}
module.exports={syncMetaCatalog,registerMetaCatalogSync,state};
