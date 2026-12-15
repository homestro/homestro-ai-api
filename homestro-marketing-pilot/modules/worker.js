import {codeOf,log} from './core.js';
import {editorialEnabled,validEditorial} from './editorial.js';
import {publicationWindow} from './autonomy.js';
import {repeatedMedia} from './publishing-policy.js';
import {carouselAssetKey,extractMedia} from './media.js';
import {sourceLooksGerman} from './source-localizer.js';
import {productImageFallback,publicPostURL} from './social.js';\nimport {notifyTelegramPublication} from './telegram-notifications.js';
import {compilePost} from './localization.js';
import {germanHook} from './video-story.js';

function sameProductPage(a,b) {
  try {
    const x=new URL(a),y=new URL(b);
    return x.origin==='https://homestro.de'&&y.origin==='https://homestro.de'&&
      x.pathname.replace(/\/$/,'')===y.pathname.replace(/\/$/,'');
  } catch { return false; }
}

async function autoApproveVerifiedDrafts({client,store,freshSnapshot,cfg}) {
  if(!cfg.autonomyEnabled&&!cfg.publishingEnabled)return 0;
  const candidates=(await client.query("SELECT * FROM marketing_posts WHERE status='draft_queued' AND channel IN ('facebook','instagram') AND product_id LIKE 'gid://shopify/Product/%' AND COALESCE(payload->>'importedMedia','false')<>'true' AND COALESCE(payload->>'format','') IN ('image','carousel') AND COALESCE(payload->>'videoURL','')='' AND product_id=ANY($1::text[]) ORDER BY created_at DESC LIMIT 20",[cfg.organicPublishProductIds||[]])).rows;
  let approved=0;
  for(const job of candidates) {
    try {
      if(!/^gid:\/\/shopify\/Product\/\d+$/.test(job.product_id))continue;
      const payload=job.payload||{},stored=await store.product(job.product_id);
      const current=await freshSnapshot(job.product_id);
      const localized=current?.localized||current?.germanCopy||stored?.document?.localized||stored?.document?.germanCopy;
      const images=payload.imageURLs,source=extractMedia(current?.media||[]);
      const isReel=payload.format==='reels'&&Array.isArray(images)&&images.length===0&&
        typeof payload.videoURL==='string'&&payload.requiresReview!==true&&
        /^https:\/\/[a-z0-9.-]+\/marketing-assets\/[a-f0-9]{64}\.mp4$/.test(payload.videoURL);
      if(!current||stored?.status!=='ready'||current.status!=='ACTIVE'||current.rejected===true||
        !current.contentReviewed||current.revision!==payload.productRevision||
        stored.document?.revision!==current.revision||localized?.language!=='de'||
        typeof localized.hook!=='string'||!localized.hook.trim()||
        typeof payload.caption!=='string'||payload.caption.length<20||payload.caption.length>2200||
        !payload.caption.includes(localized.hook)||!sourceLooksGerman(payload.caption)||
        !current.variants?.some(v=>v.available&&Number(v.price)>0)||
        (!isReel&&!['image','carousel'].includes(payload.format))||(!isReel&&payload.videoURL)||
        (isReel&&!['image','video'].some(k=>k==='video'?Boolean(source.videoURL):source.images.length>=1))||
        (!isReel&&(!Array.isArray(images)||images.length<1||images.length>10)))continue;
      const sourceImages=source.images;
      if(!sourceImages.length&&!source.videoURL)continue;
      let imageIsProductPhoto=false;
      if(isReel) {
        try {
          const u=new URL(payload.videoURL);
          imageIsProductPhoto=u.origin===cfg.publicOrigin&&!u.search&&!u.hash&&
            /^\/marketing-assets\/[a-f0-9]{64}\.mp4$/.test(u.pathname);
        } catch { imageIsProductPhoto=false; }
      } else if(payload.importedMedia===true) {
        const imported=(await client.query("SELECT checksum,product_id,product_revision,metadata,asset,state FROM marketing_imported_media WHERE job_id=$1",[payload.importedJobId])).rows[0];
        const asset=imported?.asset||{};
        imageIsProductPhoto=Boolean(imported&&imported.state==='queued'&&
          imported.product_id===job.product_id&&imported.product_revision===current.revision&&
          imported.checksum===payload.assetSha256&&imported.metadata?.provider==='higgsfield'&&
          imported.metadata?.kind==='image'&&sameProductPage(imported.metadata?.product_url,current.url)&&
          asset.format==='image'&&Array.isArray(asset.imageURLs)&&
          JSON.stringify(asset.imageURLs)===JSON.stringify(images));
      } else {
        const photoKeys=new Set(sourceImages.map(carouselAssetKey));
        imageIsProductPhoto=images.every(raw=>{
          try {
            const u=new URL(raw),match=u.pathname.match(/^\/marketing-assets\/([a-f0-9]{64})\.jpg$/);
            return u.origin===cfg.publicOrigin&&!u.search&&!u.hash&&!u.username&&!u.password&&Boolean(match&&photoKeys.has(match[1]));
          } catch { return false; }
        });
      }
      if(!imageIsProductPhoto)continue;
      const changed=await client.query("UPDATE marketing_posts SET status='approved',approved_by='auto-verified-shopify-product-v1',approved_at=now(),updated_at=now(),payload=jsonb_set(jsonb_set(payload,'{requiresVisualReview}','false'::jsonb),'{requiresReview}','false'::jsonb) WHERE id=$1 AND status='draft_queued' AND product_id=$2 AND payload->>'productRevision'=$3 RETURNING id",[job.id,job.product_id,current.revision]);
      approved+=changed.rowCount;
    } catch {
      // A stale or temporarily unavailable source remains in draft_queued.
    }
  }
  if(approved)log('VERIFIED_DRAFTS_AUTO_APPROVED',{count:approved,channels:['facebook','instagram']});
  return approved;
}
export class Worker {
  constructor({store,meta,cfg,freshSnapshot,isPublishingWindow=publicationWindow,ensureImportedAssets,ensureProductAssets,prepareStartup}) {Object.assign(this,{store,meta,cfg,freshSnapshot,isPublishingWindow,ensureImportedAssets,ensureProductAssets,prepareStartup});this.busy=false;this.lastPublished=null;this.startupTimer=null;}
  async tick(postId=null,options={}) {
    if(this.busy){log('PUBLISH_BLOCKED',{reason:'WORKER_ALREADY_BUSY'});return {status:'busy',posts:[]};}
    if(!this.cfg.workerEnabled || !this.cfg.publishingEnabled){log('PUBLISH_BLOCKED',{reason:'PUBLISHING_DISABLED',workerEnabled:this.cfg.workerEnabled,publishingEnabled:this.cfg.publishingEnabled});return {status:'disabled',posts:[]};}
    const startupOverride=this.cfg.autonomyEnabled&&options?.startup===true;
    const requiredChannel=['facebook','instagram'].includes(options?.channel)?options.channel:null;
    this.busy=true;
    let publishedPost=null;
    try {
      if(startupOverride&&requiredChannel&&this.prepareStartup) {
        try { await this.prepareStartup(requiredChannel); }
        catch(e) { log('STARTUP_PRODUCT_PREPARATION_FAILED',{channel:requiredChannel,reason:codeOf(e)}); }
      }
      const acquired=await this.store.withWorkerLock(async client=>{
        const count=Number((await client.query(`SELECT count(*) FROM marketing_posts WHERE
          (status='published' AND published_at>now()-interval '24 hours') OR (status IN ('publishing','recovery_required') AND COALESCE(attempted_at,updated_at)>now()-interval '24 hours')`)).rows[0].count);
        // Only recent attempts consume daily quota. Same-product uncertainty remains blocked below.
        const dailyLimit=this.cfg.maxDailyPosts;
        if(count>=dailyLimit){
          log('PUBLISH_BLOCKED',{reason:'DAILY_TOTAL_LIMIT',publishedOrUncertainLast24h:count,limit:dailyLimit});
          return;
        }
        await autoApproveVerifiedDrafts({client,store:this.store,freshSnapshot:this.freshSnapshot,cfg:this.cfg});
        const job=(postId
          ? await client.query("SELECT * FROM marketing_posts WHERE status='approved' AND id=$1 AND COALESCE(payload->>'importedMedia','false')<>'true' AND COALESCE(payload->>'format','') IN ('image','carousel') AND COALESCE(payload->>'videoURL','')='' AND product_id=ANY($3::text[]) AND ($2::boolean OR NOT EXISTS (SELECT 1 FROM marketing_publication_schedule plan WHERE plan.queue='marketing_posts' AND plan.post_id=marketing_posts.id AND plan.scheduled_for>now()))",[postId,startupOverride,this.cfg.organicPublishProductIds||[]])
          : this.cfg.autonomyEnabled
            ? await client.query(`SELECT s.* FROM marketing_posts s WHERE s.status='approved'
              AND ($4::boolean OR NOT EXISTS (SELECT 1 FROM marketing_publication_schedule plan WHERE plan.queue='marketing_posts' AND plan.post_id=s.id AND plan.scheduled_for>now()))
              AND ($5::text IS NULL OR s.channel=$5)
              AND EXISTS (SELECT 1 FROM marketing_products current_product WHERE current_product.id=s.product_id
                AND current_product.status='ready' AND current_product.document->>'status'='ACTIVE'
                AND current_product.document->>'revision'=s.payload->>'productRevision')
              AND NOT (s.product_id=ANY($1::text[]))
              AND COALESCE(s.payload->>'importedMedia','false')<>'true'
              AND COALESCE(s.payload->>'format','') IN ('image','carousel') AND COALESCE(s.payload->>'videoURL','')=''
              AND s.product_id=ANY($6::text[])
              AND (SELECT count(*) FROM marketing_posts recent WHERE recent.channel=s.channel
                AND ((recent.status='published' AND recent.published_at>now()-interval '24 hours')
                  OR (recent.status IN ('publishing','recovery_required') AND COALESCE(recent.attempted_at,recent.updated_at)>now()-interval '24 hours'))) < $2::int
              AND NOT EXISTS (SELECT 1 FROM marketing_posts recent_same WHERE recent_same.channel=s.channel
                AND recent_same.product_id=s.product_id AND recent_same.id<>s.id
                AND ((recent_same.status='published' AND recent_same.published_at>now()-interval '24 hours')
                  OR (recent_same.status IN ('publishing','recovery_required')
                    AND COALESCE(recent_same.attempted_at,recent_same.updated_at)>now()-interval '24 hours')))
              AND s.product_id NOT IN (
                SELECT recent.product_id FROM (
                  SELECT DISTINCT ON (p.product_id) p.product_id,
                    COALESCE(p.published_at,p.attempted_at,p.updated_at) AS activity_at
                  FROM marketing_posts p WHERE p.channel=s.channel
                    AND p.status IN ('published','publishing','recovery_required')
                  ORDER BY p.product_id,COALESCE(p.published_at,p.attempted_at,p.updated_at) DESC
                ) recent ORDER BY recent.activity_at DESC LIMIT 4)
              AND ($3::int=0 OR $4::boolean OR NOT EXISTS (SELECT 1 FROM marketing_posts spaced WHERE spaced.channel=s.channel
                AND spaced.status IN ('published','publishing','recovery_required')
                AND COALESCE(spaced.published_at,spaced.attempted_at,spaced.updated_at)>now()-$3::int*interval '1 hour'))
              ORDER BY CASE WHEN s.approved_by='auto-verified-shopify-product-v1' THEN 0 ELSE 1 END,s.approved_at DESC LIMIT 1`,[this.cfg.excludedProductIds||[],this.cfg.maxDailyPerChannel,this.cfg.publishEveryHours||0,startupOverride,requiredChannel,this.cfg.organicPublishProductIds||[]])
            : await client.query("SELECT * FROM marketing_posts WHERE status='approved' AND COALESCE(payload->>'importedMedia','false')<>'true' AND COALESCE(payload->>'format','') IN ('image','carousel') AND COALESCE(payload->>'videoURL','')='' AND (cardinality($1::text[])=0 OR product_id=ANY($1::text[])) AND NOT EXISTS (SELECT 1 FROM marketing_publication_schedule plan WHERE plan.queue='marketing_posts' AND plan.post_id=marketing_posts.id AND plan.scheduled_for>now()) ORDER BY approved_at LIMIT 1",[this.cfg.organicPublishProductIds||[]])).rows[0];
        if(!job){
          if(this.cfg.autonomyEnabled) {
            const d=(await client.query(`WITH approved AS (
              SELECT s.*,
                NOT EXISTS (SELECT 1 FROM marketing_publication_schedule plan WHERE plan.queue='marketing_posts'
                  AND plan.post_id=s.id AND plan.scheduled_for>now()) AS unscheduled,
                (SELECT count(*) FROM marketing_posts recent WHERE recent.channel=s.channel
                  AND ((recent.status='published' AND recent.published_at>now()-interval '24 hours')
                    OR (recent.status IN ('publishing','recovery_required')
                      AND COALESCE(recent.attempted_at,recent.updated_at)>now()-interval '24 hours'))) < $2::int AS under_daily_channel,
                NOT EXISTS (SELECT 1 FROM marketing_posts recent_same WHERE recent_same.channel=s.channel
                  AND recent_same.product_id=s.product_id AND recent_same.id<>s.id
                  AND ((recent_same.status='published' AND recent_same.published_at>now()-interval '24 hours')
                    OR (recent_same.status IN ('publishing','recovery_required')
                      AND COALESCE(recent_same.attempted_at,recent_same.updated_at)>now()-interval '24 hours'))) AS not_recent_same,
                s.product_id NOT IN (SELECT recent.product_id FROM (
                  SELECT DISTINCT ON (p.product_id) p.product_id,
                    COALESCE(p.published_at,p.attempted_at,p.updated_at) AS activity_at
                  FROM marketing_posts p WHERE p.channel=s.channel
                    AND p.status IN ('published','publishing','recovery_required')
                  ORDER BY p.product_id,COALESCE(p.published_at,p.attempted_at,p.updated_at) DESC
                ) recent ORDER BY recent.activity_at DESC LIMIT 4) AS not_recent_four,
                ($3::int=0 OR NOT EXISTS (SELECT 1 FROM marketing_posts spaced WHERE spaced.channel=s.channel
                  AND spaced.status IN ('published','publishing','recovery_required')
                  AND COALESCE(spaced.published_at,spaced.attempted_at,spaced.updated_at)>now()-$3::int*interval '1 hour')) AS interval_clear,
                NOT (s.product_id=ANY($1::text[])) AS not_excluded
              FROM marketing_posts s WHERE s.status='approved' AND s.channel IN ('facebook','instagram')
            )
            SELECT count(*) AS approved,
              count(*) FILTER (WHERE unscheduled) AS unscheduled,
              count(*) FILTER (WHERE under_daily_channel) AS under_daily_channel,
              count(*) FILTER (WHERE not_recent_same) AS not_recent_same,
              count(*) FILTER (WHERE not_recent_four) AS not_recent_four,
              count(*) FILTER (WHERE interval_clear) AS interval_clear,
              count(*) FILTER (WHERE not_excluded) AS not_excluded,
              count(*) FILTER (WHERE unscheduled AND under_daily_channel AND not_recent_same
                AND not_recent_four AND interval_clear AND not_excluded) AS eligible
            FROM approved`,[this.cfg.excludedProductIds||[],this.cfg.maxDailyPerChannel,this.cfg.publishEveryHours||0])).rows[0];
            log('PUBLISH_CANDIDATE_DIAGNOSTIC',{...d,publishedOrUncertainLast24h:count});
          }
          log('PUBLISH_BLOCKED',{reason:'NO_ELIGIBLE_APPROVED_POST',publishedOrUncertainLast24h:count,limit:this.cfg.maxDailyPosts});
          return;
        }
        if(this.cfg.autonomyEnabled && !this.cfg.publishAroundClock && !this.isPublishingWindow() &&
          job.approved_by!=='auto-verified-shopify-product-v1') {
          log('PUBLISH_BLOCKED',{postId:job.id,reason:'OUTSIDE_PUBLISHING_WINDOW'});
          return;
        }
        if(this.cfg.organicPolicy==='balanced-v1'){
          const used=Number((await client.query(`SELECT count(*) AS channel_used FROM marketing_posts
            WHERE channel=$1 AND ((status IN ('publishing','recovery_required') AND COALESCE(attempted_at,updated_at)>now()-interval '24 hours') OR
              (status='published' AND published_at>now()-interval '24 hours'))`,[job.channel])).rows[0].channel_used);
          if(used>=this.cfg.maxDailyPerChannel){log('PUBLISH_BLOCKED',{reason:'DAILY_CHANNEL_LIMIT',channel:job.channel});return;}
        }
        if(this.cfg.publishEveryHours && !startupOverride) {
          const recent=Number((await client.query(`SELECT count(*) AS recent FROM marketing_posts WHERE channel=$1
            AND status IN ('published','publishing','recovery_required')
            AND COALESCE(published_at,attempted_at,updated_at)>now()-$2::int*interval '1 hour'`,[job.channel,this.cfg.publishEveryHours])).rows[0].recent);
          if(recent>0){log('PUBLISH_BLOCKED',{reason:'CHANNEL_INTERVAL',channel:job.channel,hours:this.cfg.publishEveryHours});return;}
        }
        if(job.payload.requiresVisualReview){log('PUBLISH_BLOCKED',{postId:job.id,reason:'IMPORTED_VISUAL_REVIEW_REQUIRED'});return;}
        if(job.payload.previewOnly===true) {
          await this.store.setStatus(job.id,'superseded','PREVIEW_NOT_PUBLISHABLE');
          log('PUBLISH_SKIPPED',{postId:job.id,productId:job.product_id,reason:'PREVIEW_NOT_PUBLISHABLE'});return;
        }
        if(this.cfg.excludedProductIds?.includes(job.product_id)) {
          await this.store.setStatus(job.id,'superseded','PRODUCT_EXCLUDED');
          log('PUBLISH_SKIPPED',{postId:job.id,productId:job.product_id,reason:'PRODUCT_EXCLUDED'});return;
        }
        if(this.cfg.autonomyEnabled) {
          const prior=Number((await client.query(`SELECT count(*) FROM marketing_posts WHERE product_id=$1 AND id<>$2 AND channel=$3
            AND (status IN ('publishing','recovery_required') OR
              (status='published' AND published_at>now()-interval '24 hours'))`,
            [job.product_id,job.id,job.channel])).rows[0].count);
          if(prior>0){log('PUBLISH_SKIPPED',{postId:job.id,productId:job.product_id,channel:job.channel,reason:'CHANNEL_OR_PRODUCT_RECENTLY_PUBLISHED',count:prior});return;}
        }
        if((job.product_id.startsWith('editorial:') || job.payload.kind==='brand_editorial') && !editorialEnabled()) {
          await this.store.setStatus(job.id,'superseded','EDITORIAL_DISABLED');
          log('PUBLISH_SKIPPED',{postId:job.id,productId:job.product_id,reason:'EDITORIAL_DISABLED'});return;
        }
        if(await repeatedMedia(client,'marketing_posts',job,this.cfg)){
          await this.store.setStatus(job.id,'superseded','REPEATED_MEDIA');
          log('PUBLISH_SKIPPED',{postId:job.id,channel:job.channel,reason:'REPEATED_MEDIA'});return;
        }
        await this.meta.verifyConnection();
        const stored=await this.store.product(job.product_id);
        if(job.product_id.startsWith('editorial:') || job.payload.kind==='brand_editorial') {
          if(!validEditorial(job,stored,this.cfg)) {
            await this.store.setStatus(job.id,'superseded','EDITORIAL_CHANGED');
            log('PUBLISH_SKIPPED',{postId:job.id,productId:job.product_id,reason:'EDITORIAL_CHANGED'});return;
          }
        } else {
          const current=await this.freshSnapshot(job.product_id);
          if(!current || stored?.status!=='ready' || current.revision!==job.payload.productRevision ||
            current.rejected===true || current.status!=='ACTIVE' || !current.variants.some(v=>v.available && v.price>0)){
            await this.store.setStatus(job.id,'superseded','PRODUCT_CHANGED');
            log('PUBLISH_SKIPPED',{postId:job.id,productId:job.product_id,reason:'PRODUCT_CHANGED',storedReady:stored?.status==='ready',currentActive:current?.status==='ACTIVE',revisionMatches:current?.revision===job.payload.productRevision});return;
          }
          if(job.payload.importedMedia){if(!this.ensureImportedAssets)throw new Error('IMPORTED_ASSET_VERIFIER_UNAVAILABLE');await this.ensureImportedAssets(job,current);}
        }
        if(['facebook','instagram'].includes(job.channel)&&job.payload.format==='reels'&&!job.payload.importedMedia){
          let publicVideoReady=false,safeVideoURL=false;
          try{
            const video=new URL(job.payload.videoURL);
            safeVideoURL=video.origin===this.cfg.publicOrigin&&!video.search&&!video.hash&&
              /^\/marketing-assets\/[a-f0-9]{64}\.mp4$/.test(video.pathname);
            if(safeVideoURL){
              const response=await this.meta.fetch(video.href,{method:'HEAD',redirect:'error',signal:AbortSignal.timeout(10000)});
              publicVideoReady=response.status===200&&String(response.headers.get('content-type')||'').toLowerCase().startsWith('video/mp4');
            }
          }catch{}
          if(!publicVideoReady){
            let repaired=false,lastError='PUBLIC_VIDEO_ASSET_NOT_HTTP_200';
            for(let imageIndex=0;imageIndex<extractMedia(current.media||[]).images.length&&!repaired;imageIndex++){
              const asset=productImageFallback(current,this.cfg,imageIndex);if(!asset)continue;
              try{
                const localized={...(current.localized||current.germanCopy||{}),
                  hook:germanHook(current.localized||current.germanCopy||{},'')};
                const payload=compilePost({...current,localized},job.channel,asset,this.cfg);
                payload.productRevision=current.revision;payload.adSpendEUR=0;payload.requiresReview=false;
                const candidate={...job,payload};
                if(!this.ensureProductAssets)throw new Error('PRODUCT_IMAGE_ASSET_VERIFIER_UNAVAILABLE');
                await this.ensureProductAssets(candidate,current);
                const updated=await client.query("UPDATE marketing_posts SET payload=$2::jsonb,error_code=NULL,updated_at=now() WHERE id=$1 AND status='approved' RETURNING id",
                  [job.id,JSON.stringify(payload)]);
                if(!updated.rowCount)throw new Error('SOCIAL_DRAFT_STATE_CHANGED');
                job.payload=payload;repaired=true;
                log('SOCIAL_VIDEO_IMAGE_FALLBACK_READY',{postId:job.id,productId:job.product_id,channel:job.channel});
              }catch(error){lastError=codeOf(error);}
            }
            if(!repaired){
              log('SOCIAL_IMAGE_FALLBACK_PENDING',{postId:job.id,productId:job.product_id,channel:job.channel,reason:lastError});
              return;
            }
          }
        }
        log('PUBLISH_SELECTED',{postId:job.id,productId:job.product_id,channel:job.channel,title:job.payload.title||null});
        // Persist all prerequisites before Meta mutations.
        await this.store.setStatus(job.id,'publishing');job.status='publishing';
        let remote=job.remote;
        try {
          await this.meta.publish(job,async state=>{remote=state;await this.store.checkpoint(job.id,state);});
          await this.store.setStatus(job.id,'published');log('PUBLISHED',{postId:job.id,productId:job.product_id,channel:job.channel,title:job.payload.title||null});
          publishedPost={localPostId:job.id,remotePostId:remote?.postId||null,productId:job.product_id,channel:job.channel,permalink:remote?.permalink||null};
          this.lastPublished=publishedPost;
          if(this.cfg.autonomyEnabled && remote?.postId) {
            try {
              const p=await this.meta.request(String(remote.postId),{fields:job.channel==='instagram'?'id,permalink,media_type':'id,permalink_url'});
              const permalink=p.permalink||p.permalink_url||null;
              await this.store.checkpoint(job.id,{...remote,permalink});
              log('PUBLICATION_VERIFIED',{postId:job.id,channel:job.channel,remotePostId:p.id,permalink});
            } catch {log('PUBLICATION_VERIFICATION_PENDING',{postId:job.id,channel:job.channel});}
          }
          const publishedPermalink=publicPostURL(remote?.permalink,job.channel);
          if(publishedPermalink)await notifyTelegramPublication({channel:job.channel,title:job.payload.title,permalink:publishedPermalink,postId:job.id});
          else log('TELEGRAM_PUBLICATION_NOTIFICATION_SKIPPED',{channel:job.channel,postId:job.id,reason:'PUBLIC_PERMALINK_UNAVAILABLE'});
          if(this.cfg.publishOnce){this.cfg.publishingEnabled=false;this.cfg.workerEnabled=false;this.stop();log('ONE_SHOT_COMPLETE',{postId:job.id,channel:job.channel});}
        }catch(e){
          // No automatic retry of writes: timeout may mean the platform already accepted publication.
          await this.store.setStatus(job.id,'recovery_required',codeOf(e));
          log('RECOVERY_REQUIRED',{postId:job.id,productId:job.product_id,channel:job.channel,phase:remote?.phase||'preflight',reason:codeOf(e)});
          if(this.cfg.publishOnce){
            this.cfg.publishingEnabled=false;this.cfg.workerEnabled=false;this.stop();
            log('ONE_SHOT_HALTED',{postId:job.id,result:'recovery_required',reason:codeOf(e)});
          }
        }
      });
      if(acquired===false)log('PUBLISH_BLOCKED',{reason:'WORKER_DATABASE_LOCK_BUSY'});
      return publishedPost?{status:'published',posts:[publishedPost]}:{status:acquired===false?'locked':'no_eligible_post',posts:[]};
    }catch(e){log('PUBLISH_TICK_ERROR',{reason:codeOf(e)});return {status:'failed',reason:codeOf(e),posts:[]};}finally{this.busy=false;}
  }
  start(){
    if(this.timer||this.startupTimer)return;
    const intervalMs=this.cfg.intervalMs||4*60*60*1000,startupDelayMs=30000;
    log('PUBLISH_WORKER_STARTED',{schedulerEnabled:this.cfg.workerEnabled&&this.cfg.publishingEnabled,
      workerEnabled:this.cfg.workerEnabled,publishingEnabled:this.cfg.publishingEnabled,intervalMs,startupDelayMs});
    this.timer=setInterval(()=>void this.tick(),intervalMs);this.timer.unref();
    this.startupTimer=setTimeout(async()=>{
      this.startupTimer=null;
      await this.tick(null,{startup:true,channel:'facebook'});
      await this.tick(null,{startup:true,channel:'instagram'});
    },startupDelayMs);this.startupTimer.unref();
  }
  stop(){clearInterval(this.timer);clearTimeout(this.startupTimer);this.timer=null;this.startupTimer=null;}
}
