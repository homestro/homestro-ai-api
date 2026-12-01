'use strict';

const fs=require('node:fs/promises');
const path=require('node:path');
const crypto=require('node:crypto');

const AGENTS=[
 ['AGENT_01','CEO_Orchestrator'],
 ['AGENT_02','Sourcing_And_Inventory_Agent'],
 ['AGENT_03','Dynamic_Pricing_And_Margin_Agent'],
 ['AGENT_04','Catalog_And_SEO_Merchandiser'],
 ['AGENT_05','Feed_And_Marketplace_Distributor'],
 ['AGENT_06','Creative_Studio_Agent'],
 ['AGENT_07','Social_Distribution_Agent'],
 ['AGENT_08','Conversion_And_Cart_Recovery_Agent'],
 ['AGENT_09','ROAS_And_Budget_Allocator'],
 ['AGENT_10','MS_Handwerkservice_Local_Division']
];

function createEnterpriseOrchestrator({dataDir='/data',env=process.env}={}){
 const statePath=path.join(dataDir,'enterprise-state.json');
 let running=null,lastReport=null;
 async function save(report){
  let state={schema_version:1,cycles:[]};
  try{state=JSON.parse(await fs.readFile(statePath,'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
  if(!Array.isArray(state.cycles))state.cycles=[];
  state.cycles.push(report);state.cycles=state.cycles.slice(-100);
    const priorLatches=Array.isArray(state.stop_loss_products)?state.stop_loss_products:[];
  const latchMap=new Map(priorLatches.filter(x=>/^\d{1,30}$/.test(String(x.product_id||''))).map(x=>[String(x.product_id),x]));
  for(const item of report.stop_loss?.products||[])if(item.latched)latchMap.set(String(item.product_id),item);
  state.stop_loss_products=[...latchMap.values()];
state.latest=report;state.updated_at=new Date().toISOString();
  const social=report.agents?.AGENT_07||{};
  state.fb_post_id=social.fb_post_ids?.[0]||state.fb_post_id||null;
  state.ig_media_id=social.ig_media_ids?.[0]||state.ig_media_id||null;
  await fs.mkdir(path.dirname(statePath),{recursive:true});
  const temp=statePath+'.tmp';await fs.writeFile(temp,JSON.stringify(state,null,2));await fs.rename(temp,statePath);
  lastReport=report;return report;
 }
 async function runCycle(context={}){
  if(running)return running;
  running=(async()=>{
   const started=new Date().toISOString();
   const id=crypto.randomUUID();
   const locked=String(env.PAID_ADS_ENABLED||'').toLowerCase()!=='true'&&
      String(env.DRY_RUN||'').toLowerCase()==='true'&&Number(env.MAX_DAILY_AD_SPEND_EUR||0)===0&&
      Number(env.PILOT_AD_MAX_BUDGET_EUR||0)===0&&Number(env.MARKETING_BUDGET_LIMIT||0)===0;
   const brain=context.brain||{},marketing=context.marketing||{},publisher=marketing.publisher||{};
   const priorState=(()=>{try{return JSON.parse(require('node:fs').readFileSync(statePath,'utf8'));}catch{return {};}})();
   const priorStops=Array.isArray(priorState.stop_loss_products)?priorState.stop_loss_products:[];
   const stopLossMap=new Map(priorStops.filter(x=>/^\d{1,30}$/.test(String(x.product_id||''))).map(x=>[String(x.product_id),{...x,latched:true}]));
   const performance=Array.isArray(context.productPerformance)?context.productPerformance:
     Array.isArray(context.product_performance)?context.product_performance:[];
   const testBudget=Number(env.PILOT_PRODUCT_TEST_BUDGET_EUR||0),minNetMargin=20;
   for(const item of performance){
    const productId=String(item.product_id||item.productId||'');
    if(!/^\d{1,30}$/.test(productId))continue;
    const spend=Number(item.test_spend_eur??item.spend_eur??0),orders=Number(item.attributed_orders??item.orders??0);
    const margin=Number(item.net_margin_percent),marginVerified=item.net_margin_verified===true;
    const roas=Number(item.roas),targetRoas=Number(env.PILOT_TARGET_ROAS||1);
    const roasDecisionSpend=Number(env.PILOT_ROAS_MIN_SPEND_EUR||testBudget);
    const attributionReady=item.attribution_verified===true&&item.utm_term_product_id_matches===true&&item.attributed_orders_verified===true;
    const reason=marginVerified&&Number.isFinite(margin)&&margin<minNetMargin?'NET_MARGIN_BELOW_20_PERCENT':
      item.roas_verified===true&&item.spend_verified===true&&attributionReady&&roasDecisionSpend>0&&Number.isFinite(spend)&&spend>=roasDecisionSpend&&Number.isFinite(roas)&&Number.isFinite(targetRoas)&&targetRoas>0&&roas<targetRoas?'TARGET_ROAS_BELOW_MIN':
      item.spend_verified===true&&attributionReady&&testBudget>0&&Number.isFinite(spend)&&spend>=testBudget&&orders===0?'TEST_BUDGET_EXHAUSTED_NO_ORDER':null;
    if(reason&&!stopLossMap.has(productId)){
     const latch={product_id:productId,latched:true,reason,test_spend_eur:spend,attributed_orders:orders,
      net_margin_percent:marginVerified&&Number.isFinite(margin)?margin:null,latched_at:new Date().toISOString(),promotion_disabled:false};
     if(typeof context.disableProductPromotion==='function'){
      try{await context.disableProductPromotion(productId,{reason,test_spend_eur:spend,min_net_margin_percent:minNetMargin});
       latch.promotion_disabled=true;}catch(error){latch.actuator_error=String(error?.message||'PROMOTION_DISABLE_FAILED').slice(0,120);}
     }else latch.actuator_error='PRODUCT_PROMOTION_DISABLE_CALLBACK_MISSING';
     stopLossMap.set(productId,latch);
    }
   }
   for(const latch of stopLossMap.values()){
    if(latch.promotion_disabled!==true&&typeof context.disableProductPromotion==='function'){
     try{await context.disableProductPromotion(String(latch.product_id),{reason:latch.reason,latched:true});
      latch.promotion_disabled=true;delete latch.actuator_error;}
     catch(error){latch.actuator_error=String(error?.message||'PROMOTION_DISABLE_FAILED').slice(0,120);}
    }
   }
   const allStopLossProducts=[...stopLossMap.values()];
   const allStopLossDisabled=allStopLossProducts.every(x=>x.promotion_disabled===true);
   const paymentEvidence=context.paymentEvidence||{};
   const paidEnabled=String(env.PAID_ADS_ENABLED||'').toLowerCase()==='true';
   const dryRun=String(env.DRY_RUN||'').toLowerCase()==='true',dailyCap=Number(env.MAX_DAILY_AD_SPEND_EUR||0);
   const performanceVerified=performance.length>0&&performance.every(item=>item.spend_verified===true&&
     item.attributed_orders_verified===true&&item.attribution_verified===true&&item.utm_term_product_id_matches===true&&
     item.net_margin_verified===true&&item.roas_verified===true&&/^\d{1,30}$/.test(String(item.product_id||item.productId||'')));
   const paidGuardReady=paidEnabled&&!dryRun&&dailyCap>0&&dailyCap<=15&&testBudget>0&&
     performanceVerified&&paymentEvidence.attribution_verified===true&&
     typeof context.disableProductPromotion==='function'&&allStopLossDisabled;
   const agents={};
   const runAgent=async(key,name,work)=>{
    const at=new Date().toISOString();
    try{const result=await work();agents[key]={agent:name,status:result?.status||'completed',started_at:at,completed_at:new Date().toISOString(),...result};}
    catch(error){agents[key]={agent:name,status:'failed',reason:String(error?.message||'AGENT_FAILED').slice(0,140),started_at:at,completed_at:new Date().toISOString()};}
    agents[key].ad_spend_eur=0;
   };
   await runAgent('AGENT_01','CEO_Orchestrator',async()=>({status:locked?'running_locked':'guardrail_violation',trigger:context.trigger||'scheduled',cycle_id:id,dependency_order:AGENTS.map(x=>x[0])}));
   await runAgent('AGENT_02','Sourcing_And_Inventory_Agent',async()=>{
    const audit=brain.sourcing_audit||{};const failures=Number(audit.draft_failures?.length||0);
    const active=Number(brain.products_synced||0),eligible=Number(brain.eligible_marketing_products||0);
    return {status:failures?'degraded':(audit.image_checked===undefined?'blocked':'degraded'),active_products_audited:active,marketing_eligible_products:eligible,
      drafted_products:Number(brain.products_drafted||0),verified_out_of_stock:Number(audit.verified_out_of_stock||0),image_failures:Number(audit.missing_or_broken_images||0),
      draft_failures:failures,supplier_reliability:'unavailable_no_verified_supplier_feed'};
   });
   await runAgent('AGENT_03','Dynamic_Pricing_And_Margin_Agent',async()=>{
    const audit=brain.pricing_audit||{};const costs=Number(audit.cost_verified||0),variants=Number(audit.variants_checked||0);
    const profitInputs=costs>0&&Number(audit.net_profit_verified||0)===costs&&Number(audit.below_min_margin_count||0)===0;
    return {status:profitInputs?'completed':'blocked',variants_audited:variants,verified_unit_costs:costs,
      unverified_compare_at_removed:Number(brain.compare_at_prices_removed||0),price_changes:Number(audit.price_changes||0),
      net_profit_verified:Number(audit.net_profit_verified||0),net_profit_total_eur:Number(audit.net_profit_total_eur||0),
      average_net_profit_eur:audit.average_net_profit_eur??null,average_net_margin_percent:audit.average_net_margin_percent??null,
      minimum_net_margin_percent:audit.config?.MIN_NET_MARGIN_PERCENT??20,below_min_margin_count:Number(audit.below_min_margin_count||0),
      margin_calculation:profitInputs?'verified_variant_costs_shipping_payment_fees':'blocked_missing_verified_variant_costs',price_floor_policy:'no price floor mutation'};
   });
   await runAgent('AGENT_04','Catalog_And_SEO_Merchandiser',async()=>({status:'completed',product_types_filled:Number(brain.product_types_filled||0),handles_cleaned:Number(brain.handles_cleaned||0),
      german_content_mode:'deterministic_verified_catalog_facts',compare_at_price_policy:'unverified_values_removed'}));
   await runAgent('AGENT_05','Feed_And_Marketplace_Distributor',async()=>{
    const gmc=context.gmc||{},meta=context.meta||{},feed=context.feed||{};
    const feedOk=Number(feed.http_status)===200&&Number(feed.item_count)>0;
    const xmlPrimary=feedOk&&!String(env.GMC_SERVICE_ACCOUNT_JSON||'').trim();
    const s=!feedOk?'blocked':xmlPrimary?'completed':meta.status==='syncing'?'running':meta.status==='synced'?(gmc.status==='synced'?'completed':'degraded'):'degraded';
    return {status:s,feed_http_status:feed.http_status??null,feed_item_count:feed.item_count??null,
      feed_mode:xmlPrimary?'GMC_XML_FEED_ACTIVE':'direct_sync',feed_url:feed.url||null,
      google_merchant:{status:xmlPrimary?'ready_for_gmc_pull':gmc.status||'unknown',products_synced:gmc.productsSynced||0,reason:xmlPrimary?'GMC credentials missing; public XML feed is ready for Merchant Center fetch':gmc.lastError||null},
      meta_catalog:{status:meta.status||'unknown',products_synced:meta.productsSynced||0,reason:meta.lastError||null},feed_validation:feedOk?'verified':'failed',
      ad_spend_eur:0};
   });
   await runAgent('AGENT_06','Creative_Studio_Agent',async()=>{
    const prep=marketing.preparation||{};
    const ready=Boolean(brain.hook&&brain.caption);
    let publicVideoReady=false;
    if(prep.assetFormat==='reels'&&prep.status==='draft_queued'&&typeof prep.videoURL==='string'&&/^https:\/\//i.test(prep.videoURL)){
     try{const response=await fetch(prep.videoURL,{method:'HEAD',signal:AbortSignal.timeout(8000)});publicVideoReady=response.status===200;}
     catch{}
    }
    const videoReady=publicVideoReady&&typeof prep.scriptHook==='string'&&prep.scriptHook.trim().length>0;
    return {status:videoReady?'completed':ready?'degraded':'blocked',script_status:ready?'deterministic_script_ready':'no_eligible_active_product',
      script_hook:prep.scriptHook||null,video_status:videoReady?'rendered_and_adopted_by_publisher':prep.assetFormat||'not_generated',
      video_url:prep.videoURL||null,public_asset_http_status:publicVideoReady?200:null,reason:prep.reason||(Array.isArray(prep.reasons)&&prep.reasons.length?prep.reasons[0]:null)||(!publicVideoReady?(prep.status==='draft_queued'?'PUBLIC_VIDEO_ASSET_NOT_HTTP_200':'REEL_NOT_PREPARED'):!videoReady?'VIDEO_SCRIPT_HOOK_MISSING':null),renderer:'local_ffmpeg_only',paid_ai_calls:0,paid_ai_spend_eur:0};
   });
   await runAgent('AGENT_07','Social_Distribution_Agent',async()=>{
    const posts=Array.isArray(publisher.posts)?publisher.posts:[];
    const history=Array.isArray(context.publisherHistory?.posts)?context.publisherHistory.posts:[];
    const all=[...posts,...history];
    const fb=all.filter(p=>p.channel==='facebook').map(p=>p.remotePostId).filter(Boolean),ig=all.filter(p=>p.channel==='instagram').map(p=>p.remotePostId).filter(Boolean);
    return {status:publisher.status||context.publisherHistory?.status||'not_run',reason:publisher.reason||context.publisherHistory?.reason||null,
      error_code:context.publisherHistory?.error_code||null,fb_post_ids:fb,ig_media_ids:ig,fb_post_id:fb[0]||null,ig_media_id:ig[0]||null,
      confirmed_post_ids:all.map(p=>p.remotePostId).filter(Boolean),
      tiktok_youtube:'metadata_only_no_unconfigured_publisher'};
   });
   await runAgent('AGENT_08','Conversion_And_Cart_Recovery_Agent',async()=>{
    const feedback=context.feedback||{},webhook=context.webhookReadiness||{};
    const signatureConfigured=Boolean(String(env.SHOPIFY_WEBHOOK_SECRET||''));
    const shopConfigured=Boolean(String(env.SHOPIFY_STORE_DOMAIN||''));
    const listenerReady=signatureConfigured&&shopConfigured&&webhook.status==='ready';
    return {status:listenerReady?'listening_ready':'blocked',endpoint_active:true,signature_verification_configured:signatureConfigured,shop_domain_configured:shopConfigured,
      subscriptions_registered:webhook.status==='ready',webhook_topics:webhook.topics||[],webhook_url:webhook.endpoint||null,
      attribution_window_verified:webhook.attribution_window_verified===true,reason:webhook.reason||(!signatureConfigured?'SHOPIFY_WEBHOOK_SECRET_MISSING':!shopConfigured?'SHOPIFY_STORE_DOMAIN_MISSING':'SHOPIFY_WEBHOOK_SUBSCRIPTIONS_NOT_VERIFIED'),
      order_count:Number(feedback.orders||0),revenue_cents:Number(feedback.revenue_cents||0),funnel_events:Number(feedback.funnel_events||0),ledger_path:'/data/company-ledger.json'};
   });
   await runAgent('AGENT_09','ROAS_And_Budget_Allocator',async()=>({status:locked?'zero_spend_locked':paidGuardReady?'guarded_ready':'blocked_stop_loss_not_enforceable',
      ad_spend_eur:0,roas:context.feedback?.roas??null,roas_status:context.feedback?.roas_status||'UNAVAILABLE_ZERO_SPEND',
      max_daily_ad_spend_eur:Math.min(Number.isFinite(dailyCap)?dailyCap:0,15),product_test_budget_eur:testBudget,
      min_net_margin_percent:minNetMargin,stop_loss_triggered_products:allStopLossProducts.map(x=>x.product_id),
      promotion_disable_confirmed:allStopLossDisabled,attribution_verified:paymentEvidence.attribution_verified===true,
      performance_source:context.performanceSource||null,performance_products:performance.length,
      verified_performance_products:performance.filter(item=>item.spend_verified&&item.attributed_orders_verified&&item.net_margin_verified&&item.roas_verified).length,
      winner_products:[],demotions:allStopLossProducts.length,
      reason:locked?'PAID_ADS_LOCKED_ZERO_SPEND':paidGuardReady?'VERIFIED_ATTRIBUTION_AND_STOP_LOSS_READY':
        'Require product-level spend/order/margin evidence, signed order attribution, per-product test budget, and a working promotion-disable callback'}));
   await runAgent('AGENT_10','MS_Handwerkservice_Local_Division',async()=>({status:brain.ms_handwerk_ready?'ready':'degraded',
      data_path:'/data/ms-handwerk-campaigns.json',location:'Kempten PLZ 87xxx',paid_spend_eur:0,
      compliant_claims_only:true,claims:['Saubere und zuverlässige Arbeit','Faire Preise','Kurzfristige Termine möglich','Kostenlose Besichtigung']}));
   agents.AGENT_01.status=locked?'completed':'failed';
   const blockerCount=Object.values(agents).filter(a=>['blocked','degraded','failed','guardrail_violation'].includes(a.status)).length;
   const report={schema_version:1,cycle_id:id,trigger:context.trigger||'scheduled',status:locked?(blockerCount?'completed_with_blockers':'completed'):'failed',
      started_at:started,completed_at:new Date().toISOString(),financial_lock:{valid:locked,paid_ads_enabled:false,dry_run:true,max_daily_ad_spend_eur:0},ad_spend_eur:0,
      stop_loss:{minimum_net_margin_percent:minNetMargin,product_test_budget_eur:testBudget>0?testBudget:null,
        active_product_ids:allStopLossProducts.map(x=>x.product_id),promotion_disable_confirmed:allStopLossDisabled,
        products:allStopLossProducts},
      kpis:{active_products:Number(brain.products_synced||0),feed_items:Number(context.feed?.item_count||0),orders:Number(context.feedback?.orders||0),revenue_cents:Number(context.feedback?.revenue_cents||0),roas:context.feedback?.roas??null},agents};
   await save(report);return report;
  })().finally(()=>{running=null;});
  return running;
 }
 async function status(){if(lastReport)return lastReport;try{const state=JSON.parse(await fs.readFile(statePath,'utf8'));return state.latest||null;}catch{return null;}}
 return {runCycle,status};
}
module.exports={AGENTS,createEnterpriseOrchestrator};
