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
    console.log('[organic-pilot-v2] '+JSON.stringify({event:'STARTUP',databaseConfigured:Boolean(env.DATABASE_URL),workerEnabled:String(env.PILOT_WORKER_ENABLED||'').trim().toLowerCase()==='true',autonomyPolicy:env.PILOT_AUTONOMY_POLICY||null,adSpendEUR:0}));
    if(!env.DATABASE_URL){state={enabled:false,reason:'DATABASE_URL_MISSING'};console.log('[organic-pilot-v2] '+JSON.stringify(state));return null;}
    try {
      const importTracked=async specifier=>{console.log('[organic-pilot-v2] '+JSON.stringify({event:'MODULE_IMPORT_STARTED',module:specifier,adSpendEUR:0}));try{return await import(specifier);}catch(error){error.pilotModule=specifier;throw error;}};
      const [{default:pg},{attachMarketing},{config},{prepareExistingInputs},{createSourceLocalizer}]=await Promise.all([
        importTracked('pg'),importTracked('./modules/index.js'),importTracked('./modules/core.js'),importTracked('./modules/bridge.js'),importTracked('./modules/source-localizer.js')]);
      console.log('[organic-pilot-v2] '+JSON.stringify({event:'MODULE_IMPORTS_READY',catalogBrainModule:'./modules/index.js',adSpendEUR:0}));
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
      console.log('[organic-pilot-v2] '+JSON.stringify({event:'ATTACH_MARKETING_COMPLETE',...state,adSpendEUR:0}));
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
    const withStageTimeout=(promise,stage)=>{
      let timer;
      return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Object.assign(new Error(stage+'_TIMEOUT'),{code:stage+'_TIMEOUT'})),180000);})])
        .finally(()=>clearTimeout(timer));
    };
    let preparation={status:'no_selected_active_product'};
    const productId=String(brainResult?.selected_product_id||'');
    if(/^gid:\/\/shopify\/Product\/\d+$/.test(productId)){
      try{preparation=await withStageTimeout(current.processProduct(productId,{freeOnly:true}),'REEL_RENDER');}
      catch(error){preparation={processed:0,status:'timed_out',reason:error?.code||'REEL_RENDER_TIMEOUT',assetFormat:null,videoURL:null,queuedPostIds:[]};}
    }
    let publisher={status:'paused',posts:[]};
    if(current.worker&&current.worker.cfg.workerEnabled&&current.worker.cfg.publishingEnabled&&
      preparation.status==='draft_queued'&&preparation.assetFormat==='reels'&&preparation.videoURL&&Array.isArray(preparation.queuedPostIds)){
      const posts=[];let last={status:'no_eligible_post',posts:[]};
      for(const postId of preparation.queuedPostIds.slice(0,2)){
        try{last=await withStageTimeout(current.worker.tick(postId),'SOCIAL_PUBLISH');}
        catch(error){last={status:'timed_out',reason:error?.code||'SOCIAL_PUBLISH_TIMEOUT',posts:[]};break;}
        if(Array.isArray(last?.posts))posts.push(...last.posts);
        if(last?.status!=='published')break;
      }
      publisher={...last,status:posts.length?'published':last?.status||'no_eligible_post',posts};
    }else if(preparation.status==='timed_out')publisher={status:'not_started',reason:'REEL_RENDER_TIMEOUT',posts:[]};
    return {status:'ready',preparation,publisher};
  }};
}
module.exports={registerMarketingPilot,marketingGraphqlAllowed};
