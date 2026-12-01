'use strict';

const crypto=require('node:crypto');
const fs=require('node:fs/promises');
const path=require('node:path');

function cents(value){const n=Number(value);return Number.isFinite(n)?Math.round(n*100):0;}
function orderId(order){return String(order?.admin_graphql_api_id||order?.id||'');}
function normalizeEvent(event,order){
 const items=(order?.line_items||[]).map(item=>({product_id:String(item.product_id||''),variant_id:String(item.variant_id||''),sku:String(item.sku||'').slice(0,120),title:String(item.title||'').slice(0,180),quantity:Math.max(0,Number(item.quantity)||0),gross_revenue_cents:cents(item.price)*Math.max(0,Number(item.quantity)||0)}));
 let utmTerm='';
 for(const value of [order?.landing_site,order?.referring_site]){
  try{const parsed=new URL(String(value||''),'https://homestro.de');utmTerm=parsed.searchParams.get('utm_term')||utmTerm;}catch{}
 }
 const note=(order?.note_attributes||[]).find(item=>String(item?.name||'').toLowerCase()==='utm_term');
 utmTerm=String(note?.value||utmTerm).trim().slice(0,120);
 return {event_id:event.deliveryId,topic:event.topic,order_id:orderId(order),utm_term:utmTerm,currency:String(order?.currency||order?.presentment_currency||'EUR').slice(0,3),processed_at:new Date().toISOString(),items,total_revenue_cents:items.reduce((sum,item)=>sum+item.gross_revenue_cents,0)};
}
function signatureValid(secret,raw,signature){if(!secret||!raw||!signature)return false;const expected=crypto.createHmac('sha256',secret).update(raw).digest();let supplied;try{supplied=Buffer.from(signature,'base64');}catch{return false;}return supplied.length===expected.length&&crypto.timingSafeEqual(supplied,expected);}
function createFeedbackStore(filePath='/data/company-ledger.json'){
 let pending=Promise.resolve();
 async function mutate(operation){const next=pending.then(async()=>{let state={events:[],orders:{}};try{state=JSON.parse(await fs.readFile(filePath,'utf8'));}catch(error){if(error.code!=='ENOENT')throw new Error('ORDER_FEEDBACK_STATE_UNREADABLE');}if(!Array.isArray(state.events))state.events=[];if(!state.orders||typeof state.orders!=='object')state.orders={};const result=operation(state);await fs.mkdir(path.dirname(filePath),{recursive:true});const temp=filePath+'.tmp';await fs.writeFile(temp,JSON.stringify(state));await fs.rename(temp,filePath);return result;});pending=next.catch(()=>{});return next;}
 return {
  async record(event){return mutate(state=>{if(state.events.some(row=>row.event_id===event.event_id))return {status:'duplicate'};if(['checkouts/create','carts/update'].includes(event.topic)){state.events.push({...event,order:undefined});if(state.events.length>5000)state.events.splice(0,state.events.length-5000);return {status:'recorded',funnel_event:true};}const id=event.order_id;if(!id)return {status:'ignored',reason:'ORDER_ID_MISSING'};const previous=state.orders[id]||{order_id:id,currency:event.currency,items:[],gross_revenue_cents:0,refund_cents:0,cancelled:false};
    if(event.topic==='orders/create'){previous.items=event.items;previous.gross_revenue_cents=event.total_revenue_cents;previous.created_at=event.processed_at;previous.utm_term=event.utm_term||previous.utm_term||'';}
    if(event.topic==='orders/paid'){previous.items=event.items;previous.gross_revenue_cents=event.total_revenue_cents;previous.paid_at=event.processed_at;previous.utm_term=event.utm_term||previous.utm_term||'';}
    if(event.topic==='refunds/create'){const amount=cents(event.order?.refunds?.at?.(-1)?.transactions?.reduce?.((sum,t)=>sum+Number(t.amount||0),0));previous.refund_cents=Math.min(previous.gross_revenue_cents,previous.refund_cents+(amount||event.total_revenue_cents));previous.refunded_at=event.processed_at;}
    if(event.topic==='orders/cancelled'){previous.cancelled=true;previous.cancelled_at=event.processed_at;}
    state.orders[id]=previous;state.events.push({...event,order:undefined});if(state.events.length>5000)state.events.splice(0,state.events.length-5000);return {status:'recorded'};});},
  async summary(){let state={orders:{},events:[]};try{state=JSON.parse(await fs.readFile(filePath,'utf8'));}catch(error){if(error.code!=='ENOENT')throw new Error('ORDER_FEEDBACK_STATE_UNREADABLE');}const products={},cutoff=Date.now()-7*24*60*60*1000,eventTopics={};for(const event of state.events||[])eventTopics[event.topic]=(eventTopics[event.topic]||0)+1;for(const order of Object.values(state.orders||{})){for(const item of order.items||[]){const key=item.product_id||item.sku||item.variant_id;if(!key)continue;const row=products[key]||{product_id:item.product_id||null,sku:item.sku||null,title:item.title||'',orders:0,attributed_orders:0,attributed_orders_7d:0,attributed_revenue_cents:0,attributed_revenue_cents_7d:0,attribution_verified:false,quantity:0,revenue_cents:0};row.quantity+=order.cancelled?0:item.quantity;const netItemRevenue=Math.max(0,item.gross_revenue_cents-Math.round((order.refund_cents||0)*(order.gross_revenue_cents?item.gross_revenue_cents/order.gross_revenue_cents:0)));row.revenue_cents+=order.cancelled?0:netItemRevenue;row.orders+=1;const term=String(order.utm_term||'').replace(/^gid:\/\/shopify\/Product\//,'').replace(/^(?:product|pid)[:_-]/i,'');const matched=!order.cancelled&&Boolean(order.paid_at)&&String(item.product_id||'')===term;if(matched){row.attributed_orders+=1;row.attributed_revenue_cents+=netItemRevenue;row.attribution_verified=true;const paidAt=Date.parse(order.paid_at);if(Number.isFinite(paidAt)&&paidAt>=cutoff){row.attributed_orders_7d+=1;row.attributed_revenue_cents_7d+=netItemRevenue;}}products[key]=row;}}const revenue=Object.values(products).reduce((sum,row)=>sum+row.revenue_cents,0);return {orders:Object.keys(state.orders||{}).length,revenue_cents:revenue,by_product:Object.values(products),funnel_events:(state.events||[]).length,event_topics:eventTopics,ad_spend_eur:0,roas:null,roas_status:'UNAVAILABLE_ZERO_SPEND'};}
 };
}
function registerShopifyOrderFeedback(app,{apiKey,env=process.env,store=createFeedbackStore(),onEvent=()=>{}}={}){
 app.post('/webhooks/shopify/orders',async(req,res)=>{
  const raw=req.rawBody,secret=String(env.SHOPIFY_WEBHOOK_SECRET||'');
  if(!signatureValid(secret,raw,req.get('x-shopify-hmac-sha256')))return res.status(401).send('Invalid webhook signature');
  const shop=String(req.get('x-shopify-shop-domain')||'').toLowerCase(),expected=String(env.SHOPIFY_STORE_DOMAIN||'').replace(/^https?:\/\//,'').replace(/\/$/,'').toLowerCase();
  if(!shop||shop!==expected)return res.status(401).send('Invalid shop');
  const topic=String(req.get('x-shopify-topic')||'').toLowerCase();if(!['orders/create','orders/paid','orders/cancelled','refunds/create','checkouts/create','carts/update'].includes(topic))return res.status(404).send('Unsupported topic');
  let order;try{order=JSON.parse(raw.toString('utf8'));}catch{return res.status(400).send('Invalid payload');}
  const event=normalizeEvent({deliveryId:String(req.get('x-shopify-webhook-id')||'')||crypto.createHash('sha256').update(`${topic}:${orderId(order)}:${JSON.stringify(order)}`).digest('hex'),topic},order);event.order=order;
  try{const result=await store.record(event);if(result.status==='recorded')onEvent(topic);return res.status(200).json({...result,ad_spend_eur:0});}catch{return res.status(500).json({error:'ORDER_FEEDBACK_WRITE_FAILED',ad_spend_eur:0});}
 });
 app.get('/api/orders/feedback',apiKey,async(_req,res)=>{try{res.json(await store.summary());}catch{res.status(503).json({error:'ORDER_FEEDBACK_UNAVAILABLE',ad_spend_eur:0});}});
 return store;
}
module.exports={signatureValid,normalizeEvent,createFeedbackStore,registerShopifyOrderFeedback};
