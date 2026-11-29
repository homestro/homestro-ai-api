'use strict';
// Existing server adapter. Primary Shopify pipeline never depends on marketing initialization.
function marketingGraphqlAllowed(query) {
  const source=String(query||'').trim();
  if(/^query(?:\s|\{)/i.test(source))return true;
  const normalized=source.replace(/\s+/g,' ');
  const allowed=new Set([
    'mutation PilotProductSeoUpdate($input: ProductInput!) { productUpdate(input: $input) { product { id seo { title description } } userErrors { field message } } }',
    'mutation PilotFileAltUpdate($files:[FileUpdateInput!]!) { fileUpdate(files:$files) { files { id alt fileStatus } userErrors { field message code } } }',
    'mutation PilotArticleDraft($article: ArticleCreateInput!) { articleCreate(article: $article) { article { id title handle isPublished } userErrors { field message } } }',
    'mutation PilotGuideCreate($page: PageCreateInput!) { pageCreate(page: $page) { page { id handle isPublished } userErrors { field message } } }',
    'mutation PilotGuideUpdate($id: ID!, $page: PageUpdateInput!) { pageUpdate(id: $id, page: $page) { page { id handle isPublished } userErrors { field message } } }'
  ]);
  return allowed.has(normalized);
}
function registerMarketingPilot(app,{graphql,apiKey,env=process.env,getCredentials,onCredentialError}={}) {
  let instance=null,state={enabled:false,reason:'initializing'};
  app.get('/api/marketing/v2/runtime',apiKey,(_req,res)=>res.json({...state,adSpendEUR:0}));
  const ready=(async()=>{
    if(!env.DATABASE_URL){state={enabled:false,reason:'DATABASE_URL_MISSING'};console.log('[organic-pilot-v2] '+JSON.stringify(state));return null;}
    try {
      const importTracked=async specifier=>{try{return await import(specifier);}catch(error){error.pilotModule=specifier;throw error;}};
      const moduleImports=['./modules/site-tracking-check.js','./modules/operations.js','./modules/openai-health.js','./modules/catalog-brain.js',
        './modules/source-localizer.js','./modules/imported-media.js','./modules/generative-video.js','./modules/meta-audience-check.js','express','node:path','node:crypto',
        './modules/core.js','./modules/localization.js','./modules/store.js','./modules/shopify.js','./modules/media.js','./modules/approved-assets.js',
        './modules/ingestion.js','./modules/meta.js','./modules/worker.js','./modules/feed.js','./modules/trends.js','./modules/feed-refresh.js',
        './modules/seo-publication.js','./modules/editorial.js','./modules/review.js','./modules/autonomy.js','./modules/social.js',
        './modules/tiktok-recovery-probe.js','./modules/tiktok-validation.js','./modules/social-review.js','./modules/social-connection.js',
        './modules/publishing-policy.js','./modules/growth-report.js','./modules/seo-articles.js','./modules/content-plan.js','./modules/tracking.js',
        './modules/seo-guides.js','./modules/performance.js','./modules/ads-readiness.js','./modules/ads-sales-plan.js'];
      for(const specifier of moduleImports)await importTracked(specifier);
      const [{default:pg},{attachMarketing},{config},{prepareExistingInputs},{createSourceLocalizer}]=await Promise.all([
        importTracked('pg'),importTracked('./modules/index.js'),importTracked('./modules/core.js'),importTracked('./modules/bridge.js'),importTracked('./modules/source-localizer.js')]);
      const pool=new pg.Pool({connectionString:env.DATABASE_URL,max:5,connectionTimeoutMillis:10000,query_timeout:15000});
      pool.on('error',()=>console.warn('[organic-pilot-v2] DATABASE_CONNECTION_ERROR'));
      const cfg=config({...env,PILOT_ADMIN_KEY:env.PILOT_ADMIN_KEY||env.HOMESTRO_API_KEY});
      cfg.getCredentials=getCredentials;cfg.onCredentialError=onCredentialError;
      const boundedGraphql=(query,variables)=>{
        if(!marketingGraphqlAllowed(query))throw new Error('Marketing Shopify operation not allowed');
        let timer;
        return Promise.race([graphql(query,variables),new Promise((_,reject)=>{
          timer=setTimeout(()=>reject(new Error('SHOPIFY_TIMEOUT')),20000);
        })]).finally(()=>clearTimeout(timer));
      };
      instance=await attachMarketing(app,{pool,graphql:boundedGraphql,cfg,
        localizer:createSourceLocalizer({apiKey:env.OPENAI_API_KEY,model:env.OPENAI_MODEL}),
        prepareInputs:prepareExistingInputs,apiKeyMiddleware:apiKey});
      state={enabled:instance.enabled,workerEnabled:cfg.workerEnabled,publishingEnabled:cfg.publishingEnabled,syncOnce:cfg.syncOnce};
      console.log('[organic-pilot-v2] '+JSON.stringify(state));
      process.once('SIGTERM',()=>{instance?.stop();void pool.end().catch(()=>{});});
      if(!instance.enabled)await pool.end();
      if(instance.enabled && env.PILOT_TEST_ONCE_JSON) {
        try {
          const [{runOneShot},{fetchProduct},{snapshot}]=await Promise.all([
            import('./modules/one-shot.js'),import('./modules/shopify.js'),import('./modules/ingestion.js')]);
          const request=JSON.parse(env.PILOT_TEST_ONCE_JSON);
          const freshSnapshot=async id=>{
            const raw=await fetchProduct(boundedGraphql,id);
            const saved=(await pool.query('SELECT inputs FROM marketing_inputs WHERE product_id=$1',[id])).rows[0]?.inputs||{};
            return snapshot(raw,{...prepareExistingInputs(raw),...saved},cfg.feeRate);
          };
          await runOneShot({request,instance,pool,cfg,freshSnapshot});
        } catch(e) {console.warn('[organic-pilot-v2] '+JSON.stringify({reason:'TARGET_ONE_SHOT_FAILED',code:e?.code||'INTERNAL_ERROR'}));}
      }
      return instance;
    }catch(e){
      const name=String(e?.name||'Error').slice(0,60);
      const message=String(e?.message||'').slice(0,180);
      const code=String(e?.code||'').slice(0,60);
      const stack=String(e?.stack||'').split('\n').slice(0,5).join(' ').slice(0,500);
      const module=String(e?.pilotModule||'').slice(0,160);
      state={enabled:false,reason:'INITIALIZATION_FAILED',errorCode:code||name||'UNKNOWN',errorDetail:message,errorStack:stack,errorModule:module||null};
      console.warn('[organic-pilot-v2] '+JSON.stringify({reason:'INITIALIZATION_FAILED',name,code,message,module,stack}));
      return null;
    }
  })();
  return {ready,processProduct:async (id,options)=>{
    try{return (await ready)?.processProduct(id,options)||{processed:0,status:'marketing_disabled'};}
    catch{return {processed:0,status:'pending_marketing'};}
  },getStatus:async()=>{
    const current=instance;
    if(!current?.enabled||!current.worker)return {status:state.enabled?'initializing':'disabled',reason:state.reason||null,error_code:state.errorCode||null,
      error_detail:state.errorDetail||null,error_module:state.errorModule||null,error_stack:state.errorStack||null,last_post_ids:[]};
    let timer;
    try{
      const result=await Promise.race([
        current.worker.store.pool.query("SELECT id,product_id,channel,remote,published_at FROM marketing_posts WHERE status='published' ORDER BY published_at DESC LIMIT 20"),
        new Promise(resolve=>{timer=setTimeout(()=>resolve({rows:[]}),1200);})
      ]);
      const rows=result?.rows||[];
      const posts=rows.map(row=>{
        let remote=row.remote||{};
        if(typeof remote==='string'){try{remote=JSON.parse(remote);}catch{remote={};}}
        return {localPostId:row.id,remotePostId:remote.postId||null,productId:row.product_id,channel:row.channel,publishedAt:row.published_at};
      });
      return {status:'ready',posts,last_post_ids:posts.map(p=>p.remotePostId).filter(Boolean),last_published_product:posts[0]?.productId||null,last_published_at:posts[0]?.publishedAt||null};
    }catch{return {status:'unavailable',last_post_ids:[]};}
    finally{clearTimeout(timer);}
  },runCycle:async(brainResult={})=>{
    const current=await ready;
    if(!current?.enabled)return {status:'marketing_disabled',reason:state.reason||'MARKETING_RUNTIME_NOT_READY',error_code:state.errorCode||null,
      preparation:{status:'not_run'},publisher:{status:'disabled',reason:state.reason||'MARKETING_RUNTIME_NOT_READY',posts:[]}};
    let preparation={status:'no_selected_active_product'};
    const productId=String(brainResult?.selected_product_id||'');
    if(/^gid:\/\/shopify\/Product\/\d+$/.test(productId)){
      preparation=await current.processProduct(productId,{freeOnly:true});
    }
    let publisher={status:'paused',posts:[]};
    if(current.worker&&current.worker.cfg.workerEnabled&&current.worker.cfg.publishingEnabled){
      const posts=[];let last={status:'no_eligible_post',posts:[]};
      for(let i=0;i<2;i++){
        last=await current.worker.tick();
        if(Array.isArray(last?.posts))posts.push(...last.posts);
        if(last?.status!=='published')break;
      }
      publisher={...last,status:posts.length?'published':last?.status||'no_eligible_post',posts};
    }
    return {status:'ready',preparation,publisher};
  }};
}
module.exports={registerMarketingPilot,marketingGraphqlAllowed};

