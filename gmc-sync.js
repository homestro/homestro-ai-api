'use strict';

const crypto=require('node:crypto');
const {isMarketingProductEligible}=require('./ecosystem-product-policy');

const PRODUCT_QUERY='query GoogleMerchantProducts($after:String){products(first:100,after:$after,query:"status:active"){nodes{id status title handle description productType tags onlineStoreUrl vendor featuredMedia{... on MediaImage{image{url}}} variants(first:100){nodes{id title price availableForSale sku barcode}}}pageInfo{hasNextPage endCursor}}}';
const SCOPE='https://www.googleapis.com/auth/content';
const API='https://merchantapi.googleapis.com';
const state={status:'disabled',lastRun:null,lastError:null,productsRead:0,productsSynced:0,adSpendEur:0};

function base64url(value){return Buffer.from(value).toString('base64url');}
async function googleAccessToken(serviceAccount,fetchImpl=global.fetch){
 const now=Math.floor(Date.now()/1000),head=base64url(JSON.stringify({alg:'RS256',typ:'JWT'}));
 const claims=base64url(JSON.stringify({iss:serviceAccount.client_email,scope:SCOPE,aud:'https://oauth2.googleapis.com/token',iat:now,exp:now+3600}));
 const unsigned=`${head}.${claims}`,signer=crypto.createSign('RSA-SHA256');signer.update(unsigned);signer.end();
 const assertion=`${unsigned}.${signer.sign(serviceAccount.private_key).toString('base64url')}`;
 const response=await fetchImpl('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion})});
 const body=await response.json();if(!response.ok||!body.access_token)throw new Error(`GMC_OAUTH_FAILED_${response.status}`);return body.access_token;
}
async function googleRequest(url,token,{method='GET',body,fetchImpl=global.fetch}={}){
 const response=await fetchImpl(url,{method,headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
 const raw=await response.text();let data={};try{data=raw?JSON.parse(raw):{};}catch{}
 if(!response.ok)throw new Error(`GMC_API_FAILED_${response.status}`);
 return data;
}
async function activeProducts(graphql){
 const products=[];let after=null;
 do{const data=await graphql(PRODUCT_QUERY,{after});const page=data?.products;if(!Array.isArray(page?.nodes))throw new Error('SHOPIFY_ACTIVE_PRODUCTS_UNAVAILABLE');products.push(...page.nodes);if(!page.pageInfo?.hasNextPage)break;after=page.pageInfo.endCursor;if(!after)throw new Error('SHOPIFY_PRODUCT_CURSOR_INVALID');}while(true);
 return products;
}
async function resolveDataSource(merchantId,token,env,fetchImpl){
 const configured=String(env.GMC_DATA_SOURCE_NAME||'').trim();
 if(configured){if(!new RegExp(`^accounts/${merchantId}/dataSources/\\d+$`).test(configured))throw new Error('GMC_DATA_SOURCE_NAME_INVALID');return configured;}
 const data=await googleRequest(`${API}/datasources/v1/accounts/${merchantId}/dataSources?pageSize=1000`,token,{fetchImpl});
 const eligible=(data.dataSources||[]).filter(source=>source.primaryProductDataSource&&/API/i.test(String(source.input||'')));
 if(eligible.length!==1)throw new Error(eligible.length?'GMC_API_DATA_SOURCE_AMBIGUOUS':'GMC_API_DATA_SOURCE_NOT_FOUND');
 return eligible[0].name;
}
function productInputs(products){
 const inputs=[];
 for(const product of products){
  if(!isMarketingProductEligible(product))continue;
  let link;try{link=new URL(product.onlineStoreUrl);}catch{continue;}
  if(link.hostname!=='homestro.de'||!link.pathname.startsWith('/products/'))continue;
  const image=product.featuredMedia?.image?.url; if(!image)continue;
  const cleanDescription=String(product.description||product.title||'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim().slice(0,5000);
  for(const variant of product.variants?.nodes||[]){
   const price=Number(variant.price);if(!variant.availableForSale||!Number.isFinite(price)||price<=0)continue;
   const variantId=String(variant.id||'').split('/').pop();if(!/^\d+$/.test(variantId))continue;
   const target=new URL(link);target.searchParams.set('variant',variantId);
   const attributes={title:String(product.title||'').slice(0,150),description:cleanDescription,link:target.href,imageLink:image,availability:'IN_STOCK',condition:'NEW',price:{amountMicros:String(Math.round(price*1_000_000)),currencyCode:'EUR'},brand:String(product.vendor||'Homestro').slice(0,70),productTypes:[String(product.productType||'Alltag & Haushalt').slice(0,750)]};
   const barcode=String(variant.barcode||'').trim();if(barcode)attributes.gtin=barcode;else attributes.identifierExists=false;
   inputs.push({contentLanguage:'de',feedLabel:'DE',offerId:variantId,productAttributes:attributes});
  }
 }
 return inputs;
}
async function syncGoogleMerchant({graphql,env=process.env,fetchImpl=global.fetch}={}){
 if(env.PAID_ADS_ENABLED==='true'||Number(env.PILOT_AD_MAX_BUDGET_EUR||0)>0||Number(env.MAX_DAILY_AD_SPEND_EUR||0)>0||Number(env.MARKETING_BUDGET_LIMIT||0)>0){state.status='blocked';state.lastError='ZERO_SPEND_LOCK_INVALID';throw new Error(state.lastError);}
 const merchantId=String(env.GMC_MERCHANT_ID||'').trim(),rawCredentials=String(env.GMC_SERVICE_ACCOUNT_JSON||'').trim();
 if(!merchantId||!rawCredentials){state.status='blocked';state.lastError='GMC_CREDENTIALS_NOT_CONFIGURED';return {...state};}
 if(!/^\d+$/.test(merchantId)){state.status='blocked';state.lastError='GMC_MERCHANT_ID_INVALID';return {...state};}
 state.status='syncing';state.lastError=null;state.lastRun=new Date().toISOString();state.productsSynced=0;
 try{
  const credentials=JSON.parse(rawCredentials);if(!credentials.client_email||!credentials.private_key)throw new Error('GMC_SERVICE_ACCOUNT_JSON_INVALID');
  const token=await googleAccessToken(credentials,fetchImpl),dataSource=await resolveDataSource(merchantId,token,env,fetchImpl);
  const products=await activeProducts(graphql),inputs=productInputs(products);state.productsRead=products.length;
  for(const input of inputs){await googleRequest(`${API}/products/v1/accounts/${merchantId}/productInputs:insert?dataSource=${encodeURIComponent(dataSource)}`,token,{method:'POST',body:input,fetchImpl});state.productsSynced++;}
  state.status='synced';state.lastError=null;return {...state,productInputsSynced:state.productsSynced,source:'shopify_active_feed',mutationsPerformed:state.productsSynced>0,adSpendEur:0};
 }catch(error){state.status='failed';state.lastError=String(error?.message||'GMC_SYNC_FAILED').slice(0,160);throw error;}
}
function registerGmcSync(app,{graphql,apiKey,env=process.env,schedule=true}={}){
 app.get('/api/merchant-center/status',apiKey,(_req,res)=>res.json({...state,enabled:env.GMC_SYNC_ENABLED==='true',configured:Boolean(env.GMC_MERCHANT_ID&&env.GMC_SERVICE_ACCOUNT_JSON),ad_spend_eur:0}));
 app.post('/api/merchant-center/sync',apiKey,async(_req,res)=>{try{res.json(await syncGoogleMerchant({graphql,env}));}catch(error){res.status(502).json({...state,error:state.lastError,ad_spend_eur:0});}});
 if(schedule&&env.GMC_SYNC_ENABLED==='true'){
  const interval=Math.max(1,Number(env.GMC_SYNC_INTERVAL_HOURS||12))*60*60*1000;
  const run=()=>syncGoogleMerchant({graphql,env}).then(result=>console.log('[gmc-sync] '+JSON.stringify(result))).catch(error=>console.error('[gmc-sync] '+String(error?.message||'SYNC_FAILED')));
  const timer=setTimeout(run,60_000);timer.unref?.();const intervalTimer=setInterval(run,interval);intervalTimer.unref?.();
 }
}
module.exports={googleAccessToken,activeProducts,productInputs,syncGoogleMerchant,registerGmcSync,state};
