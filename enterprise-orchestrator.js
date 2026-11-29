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
  state.latest=report;state.updated_at=new Date().toISOString();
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
    const feeInputs=Number.isFinite(Number(env.PAYMENT_FEE_PERCENT))&&Number.isFinite(Number(env.PAYMENT_FEE_FIXED_EUR));
    const profitInputs=costs>0&&feeInputs&&Number.isFinite(Number(env.FULFILLMENT_COST_EUR));
    return {status:profitInputs?'completed':'blocked',variants_audited:variants,verified_unit_costs:costs,
      unverified_compare_at_removed:Number(brain.compare_at_prices_removed||0),price_changes:Number(audit.price_changes||0),
      margin_calculation:profitInputs?'verified_cost_fee_shipping_inputs':'blocked_missing_verified_supplier_shipping_or_payment_fee_inputs',price_floor_policy:'no price floor mutation'};
   });
   await runAgent('AGENT_04','Catalog_And_SEO_Merchandiser',async()=>({status:'completed',product_types_filled:Number(brain.product_types_filled||0),handles_cleaned:Number(brain.handles_cleaned||0),
      german_content_mode:'deterministic_verified_catalog_facts',compare_at_price_policy:'unverified_values_removed'}));
   await runAgent('AGENT_05','Feed_And_Marketplace_Distributor',async()=>{
    const gmc=context.gmc||{},meta=context.meta||{},feed=context.feed||{};
    const feedOk=Number(feed.http_status)===200;
    const s=!feedOk?'blocked':meta.status==='syncing'?'running':meta.status==='synced'?(gmc.status==='synced'?'completed':'degraded'):'degraded';
    return {status:s,feed_http_status:feed.http_status??null,feed_item_count:feed.item_count??null,
      google_merchant:{status:gmc.status||'unknown',products_synced:gmc.productsSynced||0,reason:gmc.lastError||null},
      meta_catalog:{status:meta.status||'unknown',products_synced:meta.productsSynced||0,reason:meta.lastError||null},feed_validation:feedOk?'verified':'failed',
      ad_spend_eur:0};
   });
   await runAgent('AGENT_06','Creative_Studio_Agent',async()=>{
    const prep=marketing.preparation||{};const media=marketing.video||{};
    const ready=Boolean(brain.hook&&brain.caption);
    return {status:ready?(media.status==='ready'?'completed':'degraded'):'blocked',script_status:ready?'deterministic_script_ready':'no_eligible_active_product',
      script_hook:brain.hook||null,video_status:media.status||'not_generated',renderer:'local_ffmpeg_only',paid_ai_calls:0};
   });
   await runAgent('AGENT_07','Social_Distribution_Agent',async()=>{
    const posts=Array.isArray(publisher.posts)?publisher.posts:[];
    const history=Array.isArray(context.publisherHistory?.posts)?context.publisherHistory.posts:[];
    const all=[...posts,...history];
    return {status:publisher.status||context.publisherHistory?.status||'not_run',fb_post_ids:all.filter(p=>p.channel==='facebook').map(p=>p.remotePostId).filter(Boolean),
      ig_media_ids:all.filter(p=>p.channel==='instagram').map(p=>p.remotePostId).filter(Boolean),confirmed_post_ids:all.map(p=>p.remotePostId).filter(Boolean),
      tiktok_youtube:'metadata_only_no_unconfigured_publisher'};
   });
   await runAgent('AGENT_08','Conversion_And_Cart_Recovery_Agent',async()=>{
    const feedback=context.feedback||{};const registered=String(env.SHOPIFY_WEBHOOKS_REGISTERED||'').toLowerCase()==='true';
    return {status:registered?'ready':'blocked',reason:registered?null:'SHOPIFY_WEBHOOK_SUBSCRIPTIONS_NOT_CONFIRMED',
      order_count:Number(feedback.orders||0),revenue_cents:Number(feedback.revenue_cents||0),funnel_events:Number(feedback.funnel_events||0),ledger_path:'/data/company-ledger.json'};
   });
   await runAgent('AGENT_09','ROAS_And_Budget_Allocator',async()=>({status:locked?'zero_spend_locked':'blocked_budget_lock_invalid',
      ad_spend_eur:0,roas:context.feedback?.roas??null,roas_status:context.feedback?.roas_status||'UNAVAILABLE_ZERO_SPEND',
      winner_products:[],demotions:0,reason:'No attributed conversion and traffic evidence; no product demotions performed'}));
   await runAgent('AGENT_10','MS_Handwerkservice_Local_Division',async()=>({status:brain.ms_handwerk_ready?'ready':'degraded',
      data_path:'/data/ms-handwerk-campaigns.json',location:'Kempten PLZ 87xxx',paid_spend_eur:0,
      compliant_claims_only:true,claims:['Saubere und zuverlässige Arbeit','Faire Preise','Kurzfristige Termine möglich','Kostenlose Besichtigung']}));
   agents.AGENT_01.status=locked?'completed':'failed';
   const blockerCount=Object.values(agents).filter(a=>['blocked','degraded','failed','guardrail_violation'].includes(a.status)).length;
   const report={schema_version:1,cycle_id:id,trigger:context.trigger||'scheduled',status:locked?(blockerCount?'completed_with_blockers':'completed'):'failed',
      started_at:started,completed_at:new Date().toISOString(),financial_lock:{valid:locked,paid_ads_enabled:false,dry_run:true,max_daily_ad_spend_eur:0},ad_spend_eur:0,
      kpis:{active_products:Number(brain.products_synced||0),feed_items:Number(context.feed?.item_count||0),orders:Number(context.feedback?.orders||0),revenue_cents:Number(context.feedback?.revenue_cents||0),roas:context.feedback?.roas??null},agents};
   await save(report);return report;
  })().finally(()=>{running=null;});
  return running;
 }
 async function status(){if(lastReport)return lastReport;try{const state=JSON.parse(await fs.readFile(statePath,'utf8'));return state.latest||null;}catch{return null;}}
 return {runCycle,status};
}
module.exports={AGENTS,createEnterpriseOrchestrator};
