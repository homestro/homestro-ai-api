import {checkStorefrontTracking} from './site-tracking-check.js';
import {MarketingOperations} from './operations.js';
import {openAiHealth,checkOpenAiAccess} from './openai-health.js';
import {CatalogBrain} from './catalog-brain.js';
import {createSourceLocalizer} from './source-localizer.js';
import {ImportedMediaCoordinator,importMetadata} from './imported-media.js';
import {GeneratedVideoDrafts} from './generative-video.js';
import {checkMetaOrganicAudience} from './meta-audience-check.js';
import express from 'express';
import {join} from 'node:path';
import {stat,mkdir,writeFile} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {secureEqual,codeOf,log,fail,config,hash} from './core.js';
import {compilePost} from './localization.js';
import {Store} from './store.js';
import {fetchProduct,syncCatalog} from './shopify.js';
import {MediaRenderer,extractMedia} from './media.js';
import {ensureApprovedAssets} from './approved-assets.js';
import {Ingestion,snapshot} from './ingestion.js';
import {MetaOrganic} from './meta.js';
import {Worker} from './worker.js';
import {generateFeed} from './feed.js';
import {GoogleTrends} from './trends.js';
import {createFeedRefresh} from './feed-refresh.js';
import {publishProductSeo,syncSeoCatalogBatch} from './seo-publication.js';
import {queueEditorial} from './editorial.js';
import {registerReview} from './review.js';
import {approveReviewed,verifyHistory} from './autonomy.js';
import {SocialCoordinator,socialConfig,publicPostURL} from './social.js';
import {runTikTokRecoveryProbe} from './tiktok-recovery-probe.js';
import {validateTikTokFailure} from './tiktok-validation.js';
import {socialReviewPage} from './social-review.js';
import {inspectSocialConnection} from './social-connection.js';
import {channelPolicy} from './publishing-policy.js';
import {buildGrowthReport,reportWindow} from './growth-report.js';
import {createSeoArticleDraft,publishNextSeoArticle} from './seo-articles.js';
import {buildSeoContentPlan} from './content-plan.js';
import {parseTrackedLink,trackedDestination} from './tracking.js';
import {syncSeoGuides} from './seo-guides.js';
import {refreshPerformance,readPerformance} from './performance.js';
import {buildAdsReadiness} from './ads-readiness.js';
import {buildSalesPlan,refreshProductSales} from './ads-sales-plan.js';

export async function attachMarketing(app,{pool,graphql,localizer,prepareInputs,apiKeyMiddleware,cfg=config()}) {
  log('ORGANIC_PUBLISH_POLICY',{policy:cfg.organicPolicy||'legacy',
    channelPolicies:Object.fromEntries(['facebook','instagram','tiktok','pinterest'].map(c=>[c,channelPolicy(cfg,c)])),
    publishAroundClock:cfg.publishAroundClock,adSpendEUR:0});
  if(String(process.env.PILOT_SOCIAL_CHECK_CONNECTION).toLowerCase()==='true') {
    inspectSocialConnection(process.env).then(result=>log('SOCIAL_CONNECTION_CHECK',result))
      .catch(e=>log('SOCIAL_CONNECTION_CHECK_FAILED',{reason:codeOf(e)}));
  }
  // Await initialization once at startup. Errors disable marketing, never the main server.
  try {
    if(!apiKeyMiddleware && (!cfg.adminKey || cfg.adminKey.length<32))fail('PILOT_ADMIN_KEY_REQUIRED');
    const store=new Store(pool);await store.migrate();
    const trendGeos=String(process.env.GOOGLE_TRENDS_GEOS||'DE,AT').split(',').map(x=>x.trim()).filter(Boolean);
    const googleTrends=new GoogleTrends({geos:trendGeos});
    if(process.env.PILOT_OPENAI_DIAGNOSTIC_ONCE==='true')try{log('OPENAI_ACCESS_DIAGNOSTIC',await checkOpenAiAccess(cfg));}
    catch(e){log('OPENAI_ACCESS_DIAGNOSTIC',{status:'unavailable',reason:codeOf(e),generationPerformed:false});}
    const renderer=new MediaRenderer(cfg), meta=new MetaOrganic(cfg);
    if(process.env.HOMESTRO_FFMPEG_SMOKE_TEST_ONCE==='true') {
      const marker=join(cfg.dataDir,'ffmpeg-smoke-test.once');
      await mkdir(cfg.dataDir,{recursive:true});
      try { await stat(marker); log('FFMPEG_SMOKE_TEST_SKIPPED',{reason:'ALREADY_ATTEMPTED'}); }
      catch {
        await writeFile(marker,new Date().toISOString(),'utf8');
        try { const result=await (await import('./media.js')).runPilotFfmpegSmokeTest();
          log('FFMPEG_SMOKE_TEST_RESULT',result);
        } catch(e) { log('FFMPEG_SMOKE_TEST_FAILED',{reason:codeOf(e),paidGeneration:false}); }
      }
    }
    const ingestion=new Ingestion({store,renderer,localizer,feeRate:cfg.feeRate,cfg});
    const extras=async(id,raw)=>({...((prepareInputs && raw)?await prepareInputs(raw):{}),
      ...((await pool.query('SELECT inputs FROM marketing_inputs WHERE product_id=$1',[id])).rows[0]?.inputs||{})});
    const enrichStoredWithTrends=async stored=>{
      if(!stored?.document?.localized)return stored;
      const optimized=await googleTrends.optimize(stored.document,stored.document.localized);
      if(!optimized.changed){log('GOOGLE_TRENDS_PRODUCT_NO_MATCH',{productId:stored.document.id});return stored;}
      const document={...stored.document,localized:optimized.copy};
      await store.saveProduct(document,stored.status,stored.reasons||[]);
      log('GOOGLE_TRENDS_PRODUCT_OPTIMIZED',{productId:document.id,matchedQuery:optimized.matchedQuery,country:optimized.country});
      return {...stored,document};
    };
    const fresh=async id=>{const raw=await fetchProduct(graphql,id);return snapshot(raw,await extras(id,raw),cfg.feeRate);};
    const dailyLimit=Number.parseInt(process.env.VIDEO_GENERATION_DAILY_LIMIT_CENTS||'60',10);
    const generated=new GeneratedVideoDrafts({pool,fresh,cfg:{publicOrigin:cfg.publicOrigin,dataDir:cfg.dataDir,
      key:process.env.RUNWAY_API_KEY||'',enabled:process.env.PILOT_GENERATIVE_VIDEO_ENABLED==='true',
      videoGenerationEnabled:process.env.VIDEO_GENERATION_ENABLED==='true',
      dailyCents:Number.isInteger(dailyLimit)&&dailyLimit>=25&&dailyLimit<=10000?dailyLimit:60}});
    log('VIDEO_STUDIO_READY',{enabled:process.env.VIDEO_GENERATION_ENABLED==='true'&&process.env.PILOT_GENERATIVE_VIDEO_ENABLED==='true',
      dailyLimitCents:Number.isInteger(dailyLimit)&&dailyLimit>=25&&dailyLimit<=10000?dailyLimit:60,
      providerConfigured:Boolean(process.env.RUNWAY_API_KEY),publishingEnabled:false});
    await generated.migrate();
    let social=null,importedMedia=null;
    try{
      const providerCfg=cfg.social===undefined?socialConfig(process.env,cfg):cfg.social;
      if(providerCfg){
        social=new SocialCoordinator({pool,cfg,providerCfg,freshSnapshot:fresh,ensureAssets:(job,source)=>job.payload.importedMedia
          ? importedMedia?importedMedia.ensure(job,source):Promise.reject(new Error('IMPORTED_ASSET_VERIFIER_UNAVAILABLE'))
          : ensureApprovedAssets({job,source,cfg,renderer})});
        await social.migrate();
        const recoveryAudit=(await pool.query(`SELECT id,product_id,channel,status,error_code,attempted_at,
          remote->>'phase' AS phase,remote->>'providerPostId' AS provider_post_id,
          remote->>'providerDiagnostic' AS provider_diagnostic,
          remote ? 'recoveryProbe' AS recovery_probe_checked,
          remote ? 'assetRepairProbe' AS asset_repair_probe_checked
          FROM marketing_social_posts WHERE status='recovery_required'
          ORDER BY attempted_at DESC NULLS LAST LIMIT 20`)).rows;
        log('SOCIAL_RECOVERY_ITEMS_AUDIT',{count:recoveryAudit.length,items:recoveryAudit,
          writesPerformed:false,automaticRetry:false});
        if(String(process.env.PILOT_SOCIAL_CHECK_CONNECTION).toLowerCase()==='true') {
          social.checkTikTokPreflight()
            .then(result=>log('TIKTOK_PREFLIGHT_CHECK',result))
            .catch(e=>log('TIKTOK_PREFLIGHT_CHECK_FAILED',{reason:codeOf(e)}));
        }
        await social.emitReport(true).catch(e=>log('SOCIAL_REPORT_PENDING',{reason:codeOf(e)}));
      }
    }catch(e){social=null;log('SOCIAL_DISABLED',{reason:codeOf(e)});}
    try{importedMedia=new ImportedMediaCoordinator({pool,cfg,fresh,social});await importedMedia.migrate();}
    catch(e){importedMedia=null;log('MEDIA_IMPORT_DISABLED',{reason:codeOf(e)});}
    const freeRenderer=new MediaRenderer({...cfg,aiVideoEnabled:false,openaiApiKey:''});
    const photoRenderer={render:async product=>freeRenderer.carousel(extractMedia(product?.media).images,12)};
    const freeIngestion=new Ingestion({store,renderer:photoRenderer,localizer:createSourceLocalizer(),feeRate:cfg.feeRate,cfg});
    const organicPhotoProductIds=new Set(cfg.organicPublishProductIds||[]);
    const prepareShopifyPhotoAsset=async product=>{
      const images=extractMedia(product?.media).images;
      if(!images.length)fail('SHOPIFY_PRODUCT_PHOTOS_UNAVAILABLE');
      return freeRenderer.carousel(images,12);
    };
    const processProduct=async (id,{freeOnly=false}={})=>{
      try{
        if(cfg.excludedProductIds?.includes(id))return {processed:1,status:'excluded'};
        const raw=await fetchProduct(graphql,id),inputs=await extras(id,raw);
        if(freeOnly&&organicPhotoProductIds.has(id)){
          const previous=await store.product(id),source=snapshot(raw,inputs,cfg.feeRate);
          if(previous?.status==='ready'&&previous.document.revision===source.revision&&previous.document.localized&&previous.document.localizationPrepared===true&&previous.document.status==='ACTIVE'&&previous.document.contentReviewed===true&&source.status==='ACTIVE'){
            const photoAsset=await prepareShopifyPhotoAsset(source);
            await ensureApprovedAssets({job:{id:'shopify-photo',payload:{...photoAsset,productRevision:source.revision}},source,cfg,renderer:freeRenderer});
            let queued=0;const queuedPostIds=[];
            const optimizedPrevious=await enrichStoredWithTrends(previous);
            const prepared={...source,localized:optimizedPrevious.document.localized,asset:photoAsset};
            for(const channel of ['facebook','instagram']){
              if(prepared.previouslyPublished?.[channel])continue;
              const payload=compilePost(prepared,channel,photoAsset,cfg);
              payload.adSpendEUR=0;payload.requiresReview=false;payload.requiresVisualReview=false;
              const postId=await store.queue(id,channel,hash(payload),payload);if(postId){queued++;queuedPostIds.push(postId);}
            }
            try{await publishProductSeo(graphql,raw,prepared.localized);}catch(e){log('PRODUCT_SEO_SYNC_FAILED',{productId:id,reason:codeOf(e)});}
            return {processed:1,status:'draft_queued',queued,queuedPostIds,assetFormat:photoAsset.format,photoSource:'shopify_product_photos',videoURL:null};
          }
        }
        const result=await ((freeOnly||organicPhotoProductIds.has(id))?freeIngestion:ingestion).process(raw,inputs);
        if(result.status==='draft_queued' && result.processed) {
          const prepared=await enrichStoredWithTrends(await store.product(id));
          const doc=prepared?.document;
          if(organicPhotoProductIds.has(id)&&prepared?.status==='ready'&&doc?.status==='ACTIVE'&&doc.contentReviewed===true&&doc.rejected!==true&&doc.localized) {
            const photoAsset=await prepareShopifyPhotoAsset(doc);
            await ensureApprovedAssets({job:{id:'shopify-photo',payload:{...photoAsset,productRevision:doc.revision}},source:doc,cfg,renderer:freeRenderer});
            let queued=Number(result.queued||0);
            const queuedPostIds=Array.isArray(result.queuedPostIds)?[...result.queuedPostIds]:[];
            const photoPrepared={...doc,asset:photoAsset};
            for(const channel of ['facebook','instagram']) {
              if(photoPrepared.previouslyPublished?.[channel])continue;
              try {
                const payload=compilePost(photoPrepared,channel,photoAsset,cfg);
                payload.adSpendEUR=0;payload.requiresReview=false;payload.requiresVisualReview=false;
                const postId=await store.queue(id,channel,hash(payload),payload);if(postId){queued++;queuedPostIds.push(postId);}
              } catch(e) { log('META_ORGANIC_QUEUE_PENDING',{productId:id,channel,reason:codeOf(e)}); }
            }
            if(queued)log('META_ORGANIC_DRAFT_QUEUED',{productId:id,count:queued,format:photoAsset.format,source:'shopify_product_photos',adSpendEUR:0});
          }
          try {
            const seo=await publishProductSeo(graphql,raw,prepared?.document?.localized);
            if(seo.updated)log('PRODUCT_SEO_SYNCED',{productId:id,fields:seo.fields});
          } catch(e) {
            // SEO writeback is retried on the next catalog scan; keep approved social work intact.
            log('PRODUCT_SEO_SYNC_FAILED',{productId:id,reason:codeOf(e)});
          }
        }
        return result;
      }
      catch(e){
        // Archived/deleted products are invalidated and disappear from the feed.
        if(codeOf(e)==='PRODUCT_NOT_FOUND'){
          const old=await store.product(id);
          if(old)await store.saveProduct({...old.document,status:'ARCHIVED'},'pending_marketing',['PRODUCT_NOT_FOUND']);
        }
        log(codeOf(e),{productId:id});return {processed:0,status:'pending_marketing',reason:codeOf(e),assetFormat:null,videoURL:null,queuedPostIds:[]};
      }
    };
    const worker=new Worker({store,meta,cfg,freshSnapshot:fresh,ensureProductAssets:(job,source)=>ensureApprovedAssets({job,source,cfg,renderer}),prepareStartup:async channel=>{
      if(!organicPhotoProductIds.size){log('STARTUP_PHOTO_ALLOWLIST_EMPTY',{channel});return false;}
      let queued=0;
      for(const productId of organicPhotoProductIds){
        const result=await processProduct(productId,{freeOnly:true});
        queued+=Number(result?.queued||0);
        log('STARTUP_PHOTO_PREPARATION_RESULT',{productId,channel,status:result?.status||'unknown',
          queued:Number(result?.queued||0),assetFormat:result?.assetFormat||null,photoSource:result?.photoSource||null,
          adSpendEUR:0});
      }
      return queued>0;
    },ensureImportedAssets:(job,source)=>{
      if(!importedMedia)fail('IMPORTED_ASSET_VERIFIER_UNAVAILABLE');return importedMedia.ensure(job,source);
    }});
    let catalogBrain=null,brainTimer;
    try{
      catalogBrain=new CatalogBrain({pool,processProduct:id=>processProduct(id,{freeOnly:true}),enabled:cfg.workerEnabled,
        readEnabled:cfg.catalogReadEnabled,autoApprovalEnabled:cfg.autonomyEnabled,excludedProductIds:cfg.excludedProductIds||[],afterPrepare:async()=>{await approveReviewed(store,cfg);if(social)await social.prepare();}});
      await catalogBrain.migrate();
    }catch(e){catalogBrain=null;log('CATALOG_BRAIN_DISABLED',{reason:codeOf(e)});}
    let operations=null;
    try{operations=new MarketingOperations({pool,cfg,socialEnabled:Boolean(social)});await operations.migrate();}
    catch(e){operations=null;log('MARKETING_OPERATIONS_DISABLED',{reason:codeOf(e)});}
    let syncBusy=false,syncTimer;
    const sync=async()=>{
      if(syncBusy)return {busy:true};syncBusy=true;
      let client,locked=false;
      try {
        client=await pool.connect();
        locked=(await client.query('SELECT pg_try_advisory_lock(73341002) AS locked')).rows[0].locked;
        if(!locked)return {busy:true};
        await queueEditorial(store,cfg);
        await approveReviewed(store,cfg);
        // Refresh previously ready items too: active catalog omits archived/deleted products.
        for(const p of await store.feedRows())await processProduct(p.id);
        const r=await syncCatalog(graphql,id=>processProduct(id));
        await approveReviewed(store,cfg);
        try {
          const seoBatch=await syncSeoCatalogBatch({pool,graphql,fetchProduct,batchSize:cfg.seoCatalogBatchSize});
          log('SEO_CATALOG_BATCH',seoBatch);
        } catch(e) { log('SEO_CATALOG_BATCH_FAILED',{reason:codeOf(e)}); }
        if(cfg.seoBlogAutopublishEnabled) {
          try {
            const article=await publishNextSeoArticle({pool,graphql,products:await store.seoRows(),
              blogId:cfg.seoBlogId,author:cfg.seoAuthor,maxDaily:cfg.seoBlogMaxDailyArticles});
            log('SEO_BLOG_AUTOPUBLISH',article);
          } catch(e) { log('SEO_BLOG_AUTOPUBLISH_FAILED',{reason:codeOf(e)}); }
        }
        if(social)await social.prepare().catch(e=>log('SOCIAL_PREPARATION_FAILED',{reason:codeOf(e)}));
        const pendingReasons=(await pool.query(`SELECT reason,count(*)::int AS count FROM marketing_products p
          CROSS JOIN LATERAL jsonb_array_elements_text(p.reasons) reason
          WHERE p.status='pending_marketing' GROUP BY reason ORDER BY count DESC,reason`)).rows;
        log('CATALOG_SYNC',{...r,pendingReasons});
        if(catalogBrain)try{log('CATALOG_BRAIN_COVERAGE',await catalogBrain.reconcile());}
        catch(e){log('CATALOG_BRAIN_RECONCILE_FAILED',{reason:codeOf(e)});}
        try {await syncSeoGuides({pool,graphql,products:await store.seoRows(),cfg,freshSnapshot:fresh});}
        catch(e){log('SEO_PIPELINE_PENDING',{reason:codeOf(e)});}
        try {await refreshPerformance({pool,graphql,enabled:cfg.analyticsEnabled});}
        catch(e){log('PERFORMANCE_PIPELINE_PENDING',{reason:codeOf(e)});}
        try {const r=await refreshProductSales({pool,graphql,enabled:cfg.analyticsEnabled});
          log('PRODUCT_DEMAND_REFRESHED',{status:r.status,days:r.days,productsWithOrders:Object.keys(r.byTitle||{}).length,
            productsWithTraffic:Object.keys(r.byPath||{}).length,missingScopes:r.missingScopes||[]});}
        catch(e){log('PRODUCT_DEMAND_REFRESH_FAILED',{reason:codeOf(e)});}
        return {...r,pendingReasons};
      }catch(e){log(codeOf(e));return {error:codeOf(e)};}
      finally{if(locked)await client.query('SELECT pg_advisory_unlock(73341002)').catch(()=>{});client?.release();syncBusy=false;}
    };
    const auth=(req,res,next)=>{
      const key=req.get('authorization')?.replace(/^Bearer /,'');
      if(!secureEqual(key,cfg.adminKey))return res.status(401).json({error:'UNAUTHORIZED'});
      next();
    };
    const route=handler=>async(req,res)=>{try{await handler(req,res);}catch(e){res.status(400).json({error:codeOf(e)});}};
    app.get('/api/marketing/v2/catalog-brain',apiKeyMiddleware||auth,route(async(req,res)=>{
      if(!catalogBrain)return res.status(503).json({error:'CATALOG_BRAIN_NOT_CONFIGURED'});
      res.json(await catalogBrain.report({after:req.query.after??null}));
    }));
    app.post('/api/marketing/v2/catalog-brain/run',apiKeyMiddleware||auth,route(async(req,res)=>{
      if(!catalogBrain)return res.status(503).json({error:'CATALOG_BRAIN_NOT_CONFIGURED'});
      res.json(await catalogBrain.tick());
    }));
    app.get('/marketing-click/:payload/:signature',async(req,res)=>{
      try {
        const source=parseTrackedLink(req.params.payload,req.params.signature,cfg.adminKey);
        const row=(await pool.query('SELECT document FROM marketing_products WHERE id=$1',[source.productId])).rows[0];
        if(!row)return res.status(404).send('Link nicht verfügbar.');
        const destination=trackedDestination(row.document,source.channel,source.format,{secret:cfg.adminKey});
        try {
          await pool.query('INSERT INTO marketing_clicks(product_id,channel,format) VALUES($1,$2,$3)',
            [source.productId,source.channel,source.format]);
        } catch(e) { log('CLICK_RECORD_FAILED',{reason:codeOf(e)}); }
        res.set('Cache-Control','no-store').redirect(302,destination);
      } catch {
        res.status(404).send('Link nicht verfügbar.');
      }
    });
    // Public dashboard exposes aggregate counts and already-public permalinks only; no drafts, IDs, or customer data.
    app.get('/api/marketing/v2/public-results',route(async(req,res)=>{
      const days=reportWindow(req.query.days);
      const [posts,clicks,recent,guides]=await Promise.all([
        pool.query(`SELECT channel,count(*) FILTER (WHERE status='published')::int AS published
          FROM (SELECT channel,status,published_at,created_at FROM marketing_posts UNION ALL
            SELECT channel,status,published_at,created_at FROM marketing_social_posts) all_posts
          WHERE COALESCE(published_at,created_at)>=now()-($1::int*interval '1 day') GROUP BY channel`,[days]),
        pool.query(`SELECT channel,count(*)::int AS clicks FROM marketing_clicks
          WHERE created_at>=now()-($1::int*interval '1 day') GROUP BY channel`,[days]),
        pool.query(`SELECT channel,payload->>'title' AS title,remote->>'permalink' AS permalink,published_at
          FROM (SELECT channel,payload,remote,published_at,status FROM marketing_posts UNION ALL
            SELECT channel,payload,remote,published_at,status FROM marketing_social_posts) all_posts
          WHERE status='published' AND remote->>'permalink' ~ '^https://'
          ORDER BY published_at DESC NULLS LAST LIMIT 10`),
        pool.query("SELECT handle,url FROM marketing_seo_pages WHERE status='published' ORDER BY published_at DESC LIMIT 10")
      ]);
      const clicksByChannel=new Map(clicks.rows.map(x=>[x.channel,x.clicks]));
      const channels=posts.rows.map(x=>({channel:x.channel,published:x.published,clicks:clicksByChannel.get(x.channel)||0}));
      const publishedTotal=channels.reduce((n,x)=>n+x.published,0);
      const clickTotal=clicks.rows.reduce((n,x)=>n+x.clicks,0);
      res.set('Cache-Control','no-store').json({generatedAt:new Date().toISOString(),days,adSpendEUR:0,publishedTotal,clickTotal,
        clickMetric:'signed redirect requests; includes automated link previews and is not unique visitors',channels,
        recent:recent.rows.flatMap(p=>{const url=publicPostURL(p.permalink,p.channel);return url?[{...p,permalink:url}]:[];}),
        guides:guides.rows,seoIndexingConfirmed:false,
        feed:{enabled:cfg.feedEnabled,url:'/feeds/google-organic-v2.xml',maximumOffers:cfg.feedCap,merchantApprovalConfirmed:false}});
    }));
    const router=express.Router();router.use(apiKeyMiddleware||auth,express.json({limit:'128kb'}));
    const socialRequired=()=>{if(!social)fail('SOCIAL_NOT_CONFIGURED');return social;};
    router.get('/seo/guides',route(async(req,res)=>{
      const pages=(await pool.query('SELECT handle,status,url,product_ids,published_at,updated_at FROM marketing_seo_pages ORDER BY handle')).rows;
      res.json({enabled:cfg.seoAutopublishEnabled,maximumDailyPages:cfg.seoMaxDailyPages,pages,indexingConfirmed:false,adSpendEUR:0});
    }));
    router.get('/performance',route(async(req,res)=>{
      const days=reportWindow(req.query.days);
      await refreshPerformance({pool,graphql,days,enabled:cfg.analyticsEnabled});
      res.json(await readPerformance(pool,days));
    }));
    router.get('/social/status',route(async(req,res)=>{
      if(!social)return res.json({configured:false,adSpendEUR:0});
      const report=await social.report();
      res.json({...report,configured:true,channels:Object.keys(social.providerCfg.accounts),
        publishingEnabled:cfg.workerEnabled&&cfg.publishingEnabled&&social.providerCfg.publishingEnabled,
        maximumDailyPerChannel:Math.max(...['tiktok','pinterest'].map(c=>channelPolicy(cfg,c).daily)),
        publishEveryHours:cfg.publishEveryHours||24,publishAroundClock:cfg.publishAroundClock,
        channelPolicies:Object.fromEntries(['facebook','instagram','tiktok','pinterest'].map(c=>[c,channelPolicy(cfg,c)])),
        tiktokRequiresPreviewConsent:true,adSpendEUR:0});
    }));
    router.post('/media/import',express.raw({type:['image/png','image/jpeg','video/mp4'],limit:'100mb'}),route(async(req,res)=>{
      if(!importedMedia)fail('MEDIA_IMPORT_NOT_CONFIGURED');
      const metadata=importMetadata(req.get('X-Pilot-Asset-Meta'),req.body);
      const receipt=await importedMedia.receive(metadata,req.body);
      log('IMPORTED_MEDIA_QUEUED',{jobId:receipt.job_id,productId:receipt.product_id,
        queueRows:receipt.posts.length,requiresVisualReview:true,publicationConfirmed:false});
      res.json(receipt);
    }));
    router.get('/media/imports/:job',route(async(req,res)=>{
      if(!importedMedia)fail('MEDIA_IMPORT_NOT_CONFIGURED');res.json(await importedMedia.status(req.params.job));
    }));
    router.get('/social/posts',route(async(req,res)=>res.json(await socialRequired().list(req.query.status||'draft_queued'))));
    router.post('/social/prepare',route(async(req,res)=>res.json(await socialRequired().prepare())));
    router.get('/social/tiktok-settings',route(async(req,res)=>{
      const s=socialRequired();await s.provider.verifyConnection('tiktok');
      res.json(await s.provider.request('accounts/'+s.providerCfg.accounts.tiktok+'/tiktok/creator-info'));
    }));
    router.get('/social/connection',route(async(req,res)=>{
      const s=socialRequired();
      for(const channel of Object.keys(s.providerCfg.accounts))await s.provider.verifyConnection(channel);
      res.json({ok:true,channels:Object.keys(s.providerCfg.accounts),adSpendEUR:0});
    }));
    router.post('/social/posts/:id/approve',route(async(req,res)=>res.json(await socialRequired().approve(req.params.id,req.body))));
    router.post('/generated-videos/quote',route(async(req,res)=>res.json(await generated.quote(req.body))));
    router.post('/generated-videos',route(async(req,res)=>res.json(await generated.start(req.body))));
    router.get('/generated-videos/:key',route(async(req,res)=>res.json(await generated.poll(req.params.key))));
    router.post('/generated-videos/:key/handoff',route(async(req,res)=>{
      if(!importedMedia)fail('MEDIA_IMPORT_NOT_CONFIGURED');
      res.json(await generated.handoff(req.params.key,req.body,importedMedia));
    }));
    router.get('/video-studio/status',route(async(req,res)=>{
      const videoEnabled=process.env.VIDEO_GENERATION_ENABLED==='true'&&process.env.PILOT_GENERATIVE_VIDEO_ENABLED==='true';
      const spent=Number((await pool.query(`SELECT COALESCE(sum(cost_cents),0)::int AS spent FROM marketing_generated_videos
        WHERE created_at >= date_trunc('day',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`)).rows[0]?.spent||0);
      res.json({enabled:videoEnabled,generationLock:videoEnabled?'armed':'locked',
        spendTodayUSD:spent/100,dailyLimitUSD:generated.cfg.dailyCents/100,providerConfigured:Boolean(generated.cfg.key),
        modes:['real','cartoon'],aspectRatios:['9:16','16:9'],generationPerformed:false,publishingEnabled:false});
    }));
    router.post('/video-studio/quote',route(async(req,res)=>res.json(await generated.quote(req.body))));
    router.post('/video-studio/start',route(async(req,res)=>res.json(await generated.start(req.body))));
    router.get('/video-studio/jobs/:key',route(async(req,res)=>res.json(await generated.poll(req.params.key))));
    router.get('/posts',route(async(req,res)=>res.json(await store.list(req.query.status||'draft_queued'))));
    router.get('/pending-products',route(async(req,res)=>res.json(await store.pending())));
    router.get('/seo/articles/drafts',route(async(req,res)=>{
      const rows=(await pool.query('SELECT handle,status,shopify_id,created_at,updated_at FROM marketing_seo_articles ORDER BY created_at DESC LIMIT 100')).rows;
      res.json({blogConfigured:Boolean(cfg.seoBlogId),writeContentScopeRequired:true,
        autopublishEnabled:cfg.seoBlogAutopublishEnabled,maximumDailyArticles:cfg.seoBlogMaxDailyArticles,articles:rows});
    }));
    router.get('/seo/content-plan/:id',route(async(req,res)=>{
      const id=decodeURIComponent(String(req.params.id||''));
      if(!/^gid:\/\/shopify\/Product\/\d+$/.test(id))fail('INVALID_PRODUCT_ID');
      const row=(await pool.query('SELECT document,status,reasons FROM marketing_products WHERE id=$1',[id])).rows[0];
      if(!row)fail('PRODUCT_NOT_FOUND');
      res.json(buildSeoContentPlan({product:row.document,status:row.status,reasons:row.reasons}));
    }));
    router.post('/seo/articles/draft',route(async(req,res)=>{
      if(!cfg.seoBlogId)fail('SEO_BLOG_NOT_CONFIGURED');
      const result=await createSeoArticleDraft({pool,graphql,blogId:cfg.seoBlogId,author:cfg.seoAuthor,input:req.body});
      res.json(result);
    }));
    // Paid media readiness is deliberately read-only; campaign creation/spend stays disabled.
    router.get('/ads/readiness',route(async(req,res)=>{
      const products=(await pool.query('SELECT document,status FROM marketing_products ORDER BY id LIMIT 5000')).rows;
      res.json(buildAdsReadiness({products,feedEnabled:cfg.feedEnabled,
        // Current operating brief records all Homestro Merchant Center items rejected.
        merchantApprovalConfirmed:false}));
    }));
    router.get('/ads/sales-plan',route(async(req,res)=>{
      const products=(await pool.query('SELECT document,status FROM marketing_products ORDER BY id LIMIT 5000')).rows;
      const productSales=await refreshProductSales({pool,graphql,enabled:cfg.analyticsEnabled});
      const configuredMargin=Number(process.env.MIN_NET_PROFIT_EUR||10);
      const minimumNetMarginEUR=Number.isFinite(configuredMargin)?Math.max(10,configuredMargin):10;
      res.json(buildSalesPlan({products,productSales,minimumNetMarginEUR}));
    }));
    router.get('/growth/report',route(async(req,res)=>{
      const days=reportWindow(req.query.days);
      const [products,posts,pendingReasons,clickRows]=await Promise.all([
        pool.query('SELECT status,count(*)::int AS count, count(*) FILTER (WHERE document->\'localized\'->>\'seoTitle\' IS NOT NULL AND document->\'localized\'->>\'seoDescription\' IS NOT NULL)::int AS seo_copy_ready, count(*) FILTER (WHERE document->\'localized\'->>\'seoTitle\' IS NULL OR document->\'localized\'->>\'seoDescription\' IS NULL)::int AS seo_copy_missing FROM marketing_products GROUP BY status'),
        pool.query(`SELECT channel,status,count(*)::int AS count,
          count(*) FILTER (WHERE remote->>'permalink' ~ '^https:')::int AS confirmed_permalink_count
          FROM (SELECT channel,status,remote,published_at,created_at FROM marketing_posts UNION ALL
            SELECT channel,status,remote,published_at,created_at FROM marketing_social_posts) all_posts
          WHERE COALESCE(published_at,created_at)>=now()-($1::int*interval '1 day') GROUP BY channel,status`,[days]),
        pool.query('SELECT reason,count(*)::int AS count FROM marketing_products p CROSS JOIN LATERAL jsonb_array_elements_text(p.reasons) reason WHERE p.status=\'pending_marketing\' GROUP BY reason ORDER BY count DESC,reason')
        ,pool.query("SELECT channel,count(*)::int AS count FROM marketing_clicks WHERE created_at>=now()-($1::int * interval '1 day') GROUP BY channel",[days])
      ]);
      await refreshPerformance({pool,graphql,days,enabled:cfg.analyticsEnabled});
      const performance=await readPerformance(pool,days);
      const seoPages=(await pool.query('SELECT handle,status,url,published_at FROM marketing_seo_pages ORDER BY handle')).rows;
      res.json({...buildGrowthReport({days,products:products.rows,posts:posts.rows,pendingReasons:pendingReasons.rows,clickRows:clickRows.rows}),
        performance,seo:{enabled:cfg.seoAutopublishEnabled,pages:seoPages,indexingConfirmed:false}});
    }));
    router.get('/status',route(async(req,res)=>{
      const products=(await pool.query('SELECT status,count(*)::int AS count FROM marketing_products GROUP BY status')).rows;
      const posts=(await pool.query('SELECT status,count(*)::int AS count FROM marketing_posts GROUP BY status')).rows;
      const pendingReasons=(await pool.query(`SELECT reason,count(*)::int AS count FROM marketing_products p
        CROSS JOIN LATERAL jsonb_array_elements_text(p.reasons) reason
        WHERE p.status='pending_marketing' GROUP BY reason ORDER BY count DESC,reason`)).rows;
      const publications=(await pool.query(`SELECT id,channel,payload->>'title' AS title,remote->>'permalink' AS permalink,
        published_at FROM marketing_posts WHERE status='published' ORDER BY published_at DESC NULLS LAST LIMIT 20`)).rows;
      res.json({enabled:true,workerEnabled:cfg.workerEnabled,publishingEnabled:cfg.publishingEnabled,
        feedEnabled:cfg.feedEnabled,products,posts,pendingReasons,publications,adSpendEUR:0});
    }));
    router.get('/operations',route(async(req,res)=>{
      if(!operations)return res.status(503).json({error:'MARKETING_OPERATIONS_NOT_CONFIGURED'});
      res.json(await operations.report(req.query.day));
    }));
    router.post('/operations/run',route(async(req,res)=>{
      if(!operations)return res.status(503).json({error:'MARKETING_OPERATIONS_NOT_CONFIGURED'});
      res.json(await operations.tick());
    }));
    router.post('/tracking/site-check',route(async(req,res)=>{
      let target;try{target=new URL(req.body.url);}catch{fail('TRACKING_CHECK_SOURCE_INVALID');}
      const rows=(await pool.query("SELECT document FROM marketing_products WHERE document->>'status'='ACTIVE' AND COALESCE(document->>'rejected','false')<>'true'")).rows;
      if(!rows.some(r=>{try{return new URL(r.document.url).pathname===target.pathname;}catch{return false;}}))fail('TRACKING_CHECK_CURRENT_PRODUCT_REQUIRED');
      res.json(await checkStorefrontTracking({url:target.href,expectedPixelId:req.body.expectedPixelId}));
    }));
    router.get('/providers/openai',route(async(req,res)=>res.json(await openAiHealth(cfg))));
    router.get('/connection',route(async(req,res)=>{await meta.verifyConnection();res.json({ok:true,publishingEnabled:cfg.publishingEnabled,adSpendEUR:0});}));
    router.post('/posts/:id/approve',route(async(req,res)=>{
      const reviewer=String(req.body.reviewer||'').trim();if(!reviewer || reviewer.length>100)fail('REVIEWER_REQUIRED');
      res.json(await store.approve(req.params.id,reviewer,req.body));
    }));
    // Explicit input review. Never automatically trust supplier footage or invented facts.
    router.put('/products/:id/inputs',route(async(req,res)=>{
      if(!/^gid:\/\/shopify\/Product\/\d+$/.test(req.params.id))fail('INVALID_PRODUCT_ID');
      const b=req.body;
      if(!Array.isArray(b.facts) || b.facts.length>30 || b.facts.some(f=>!f.id || !f.text))fail('INVALID_FACTS');
      await pool.query(`INSERT INTO marketing_inputs(product_id,inputs) VALUES($1,$2)
        ON CONFLICT(product_id) DO UPDATE SET inputs=$2,updated_at=now()`,[req.params.id,b]);
      res.json(await processProduct(req.params.id));
    }));
    router.post('/sync',route(async(req,res)=>res.json(await sync())));
    // No endpoint blindly changes recovery_required back to approved. Inspect platform IDs first.
    app.use('/api/marketing/v2',router);
    registerReview(app);
    app.get('/marketing-social-review',(req,res)=>{
      const nonce=randomBytes(16).toString('base64');
      res.set('Cache-Control','no-store').set('Content-Security-Policy',
        `default-src 'self'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src 'self'; media-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'`)
        .type('html').send(socialReviewPage(nonce));
    });
    const mediaDirectories=[...new Set([join(cfg.dataDir,'assets'),join(process.env.PILOT_DATA_DIR||'/data/marketing','assets'),'/data/assets','/data/marketing/assets'])];
    app.use('/marketing-assets',async(req,res,next)=>{
      if(!['GET','HEAD'].includes(req.method))return next();
      const paths=[req.path,req.url,req.originalUrl].map(value=>String(value||'').split('?')[0]);
      const match=paths.map(value=>value.match(/^\/(?:marketing-assets\/)?([a-f0-9]{64}\.(?:mp4|jpg))$/)).find(Boolean);
      if(!match)return res.status(404).end();
      const name=match[1];
      let file=null;
      for(const directory of mediaDirectories){const candidate=join(directory,name);try{const info=await stat(candidate);if(info.isFile()&&info.size>0){file=candidate;break;}}catch{}}
      if(!file)return res.status(404).end();
      res.set('Cache-Control','public, max-age=604800, immutable').set('X-Content-Type-Options','nosniff');
      return res.sendFile(file,error=>{if(error&&!res.headersSent)next(error);});
    });
    if(social&&process.env.PILOT_TIKTOK_VALIDATE_POST_ID&&process.env.PILOT_TIKTOK_RECOVERY_ACCOUNT_ID)
      await validateTikTokFailure(social,process.env.PILOT_TIKTOK_VALIDATE_POST_ID,process.env.PILOT_TIKTOK_RECOVERY_ACCOUNT_ID);
    if(process.env.PILOT_META_AUDIENCE_CHECK==='true')await checkMetaOrganicAudience(meta,pool,cfg);
    const freshFeedXML=createFeedRefresh({store,fresh,cfg});
    app.get('/feeds/google-organic-v2.xml',route(async(req,res)=>{
      if(!cfg.feedEnabled)return res.status(503).json({error:'FEED_DISABLED'});
      res.set('Cache-Control','no-store').type('application/xml').send(await freshFeedXML());
    }));
    if(cfg.autonomyEnabled){
      await verifyHistory(store,meta,cfg);
      void sync().then(async result=>{
        const posts=(await pool.query('SELECT status,count(*)::int AS count FROM marketing_posts GROUP BY status')).rows;
        const products=(await pool.query('SELECT status,count(*)::int AS count FROM marketing_products GROUP BY status')).rows;
        log('AUTONOMY_READY',{policy:'homestro-reviewed-organic-v1',initialCatalogSync:result?.error?'failed':'completed',posts,products,maxDailyPosts:cfg.maxDailyPosts,
          maxDailyPerChannel:cfg.maxDailyPerChannel,timezone:'Europe/Berlin',hours:'09:00-22:00',adSpendEUR:0});
      }).catch(error=>log('AUTONOMY_INITIAL_SYNC_FAILED',{reason:codeOf(error)}));
      log('AUTONOMY_INITIAL_SYNC_SCHEDULED',{policy:'homestro-reviewed-organic-v1',adSpendEUR:0});
    }
    if(social&&(process.env.PILOT_TIKTOK_RECOVERY_PROBE==='true'||process.env.PILOT_TIKTOK_ASSET_REPAIR_POST_ID)&&process.env.PILOT_TIKTOK_RECOVERY_CUTOFF&&process.env.PILOT_TIKTOK_RECOVERY_ACCOUNT_ID)
      await runTikTokRecoveryProbe(social,new Date(),new Date(process.env.PILOT_TIKTOK_RECOVERY_CUTOFF),process.env.PILOT_TIKTOK_RECOVERY_ACCOUNT_ID,process.env.PILOT_TIKTOK_ASSET_REPAIR_POST_ID||null);
    if(operations)await operations.tick().catch(e=>log('MARKETING_OPERATIONS_PENDING',{reason:codeOf(e)}));
    operations?.start();
    worker.start();
    social?.start();
    generated.startPolling();
    if(cfg.syncOnce){
      log('SYNC_ONCE_START',{publishingEnabled:cfg.publishingEnabled,workerEnabled:cfg.workerEnabled});
      try {
        const r=await sync();
        const rows=(await pool.query(`SELECT id,channel,payload FROM marketing_posts WHERE status='draft_queued' ORDER BY created_at DESC LIMIT 100`)).rows;
        const carousels=rows.filter(x=>x.payload?.format==='carousel').map(x=>({id:x.id,channel:x.channel,imageCount:Array.isArray(x.payload?.imageURLs)?x.payload.imageURLs.length:0,title:x.payload?.title||null}));
        const pendingReasons=(await pool.query(`SELECT reason, count(*)::int AS count FROM marketing_products p CROSS JOIN LATERAL jsonb_array_elements_text(p.reasons) reason WHERE p.status='pending_marketing' GROUP BY reason ORDER BY count DESC,reason LIMIT 20`)).rows;
        log('SYNC_ONCE_COMPLETE',{processed:r?.processed||0,carouselCount:carousels.length,carousels,pendingReasons});
      } catch(e) { log('SYNC_ONCE_FAILED',{reason:codeOf(e)}); }
    }
    if(cfg.workerEnabled){syncTimer=setInterval(()=>void sync(),15*60000);syncTimer.unref();if(!cfg.autonomyEnabled)void sync();}
    log('CATALOG_BRAIN_STARTUP_CHECK',{
      workerEnabled:cfg.workerEnabled===true,catalogReadEnabled:cfg.catalogReadEnabled===true,
      autonomyEnabled:cfg.autonomyEnabled===true,catalogBrainConstructed:Boolean(catalogBrain),
      catalogBrainEnabled:catalogBrain?.enabled===true,adSpendEUR:0
    });
    if(catalogBrain && cfg.workerEnabled===true){
      const runBrain=async(trigger='interval')=>{
        log('CATALOG_BRAIN_TICK_STARTED',{trigger,workerEnabled:cfg.workerEnabled===true,adSpendEUR:0});
        try{
          const result=await catalogBrain.tick();
          log('CATALOG_BRAIN_TICK_RESULT',{trigger,status:result?.status||'unknown',
            processed:Number(result?.processed||0),consumerPreparation:result?.consumerPreparation||null,
            autoApprovalEnabled:result?.publicationAutoApprovalEnabled===true,adSpendEUR:0});
          return result;
        }catch(e){
          log('CATALOG_BRAIN_FAILED',{trigger,reason:codeOf(e),adSpendEUR:0});
          return {status:'failed',reason:codeOf(e)};
        }
      };
      brainTimer=setInterval(()=>void runBrain('interval'),5*60000);brainTimer.unref();
      await runBrain('startup');
    }else{
      log('CATALOG_BRAIN_NOT_SCHEDULED',{
        reason:!catalogBrain?'CONSTRUCTOR_UNAVAILABLE':'WORKER_DISABLED',
        workerEnabled:cfg.workerEnabled===true,catalogReadEnabled:cfg.catalogReadEnabled===true,
        catalogBrainEnabled:catalogBrain?.enabled===true,adSpendEUR:0
      });
    }
    log('INITIALIZED',{publishingEnabled:cfg.publishingEnabled,feedEnabled:cfg.feedEnabled,adSpendEUR:0});
    return {enabled:true,processProduct,sync,store,worker,social,operations,feedXML:freshFeedXML,
      stop(){operations?.stop();worker.stop();social?.stop();generated.stopPolling();clearInterval(syncTimer);clearInterval(brainTimer);}};
  }catch(e){log('DISABLED',{reason:codeOf(e)});return {enabled:false,processProduct:async()=>({processed:0,status:'marketing_disabled'}),stop(){}};}
}
