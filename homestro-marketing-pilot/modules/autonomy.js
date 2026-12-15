import {log} from './core.js';
import {extractMedia,carouselAssetKey} from './media.js';

// Owner instruction 2026-10-08: media-rights evidence is audit metadata,
// not a required receipt or Shopify tag for organic publication.
export const reviewedSource = inputs => inputs?.contentReviewed===true && Boolean(inputs?.germanCopy);

export function sourceReviewReasons(inputs={}) {
  const reasons=[];
  if(inputs.contentReviewed!==true || !inputs.germanCopy)reasons.push('CONTENT_REVIEW_REQUIRED');
  return reasons;
}

export function publicationWindow(now=new Date()) {
  const hour=Number(new Intl.DateTimeFormat('en',{timeZone:'Europe/Berlin',hour:'2-digit',hourCycle:'h23'}).format(now));
  return hour>=9 && hour<22;
}

// Select only already-prepared CatalogBrain records with current Shopify source data,
// German copy, and a queued photo post whose rendered assets map to source product photos.
// This mutates only the in-memory allowlist; it does not create media or call a provider.
export async function autoSelectTopPrepared(store,cfg,limit=10) {
  if(!cfg.autonomyEnabled) {
    log('AUTONOMY_AUTOSELECT_SKIPPED',{reason:'POLICY_NOT_ENABLED',policy:cfg.autonomyPolicy||null,adSpendEUR:0});
    return [];
  }
  if((cfg.organicPublishProductIds||[]).length) {
    log('AUTONOMY_AUTOSELECT_SKIPPED',{reason:'EXPLICIT_PRODUCT_ALLOWLIST_PRESENT',allowlistCount:cfg.organicPublishProductIds.length,adSpendEUR:0});
    return cfg.organicPublishProductIds;
  }
  // Owner rejections and a higher-value, pet-free organic shortlist.
  cfg.excludedProductIds ||= [];
  const ownerRejectedIds=['gid://shopify/Product/16025694503294'];
  for(const id of ownerRejectedIds)if(!cfg.excludedProductIds.includes(id))cfg.excludedProductIds.push(id);
  const max=Math.max(1,Math.min(10,Number.isInteger(limit)?limit:10));
  const minPriceEUR=35,minMarginPct=20;
  const excludedTerms=/(ohrreinigung|tier|hund|katze|t(?:ü|ue)cher|pet|dog|cat|wipes?)/i;
  const priorityTerms=/(auto|moto|fahrzeug|werkzeug|werkstatt|garage|garten|haushalt|heimwerker|handwerk|maschine|zubehör|zubehoer)/i;
  const candidates=(await store.pool.query(`SELECT p.id,p.document,b.decision,b.priority
    FROM marketing_catalog_brain b JOIN marketing_products p ON p.id=b.product_id
    WHERE b.state='prepared' AND b.decision->>'eligible'='true'
      AND p.status='ready' AND p.document->>'status'='ACTIVE'
      AND COALESCE(p.document->>'rejected','false')<>'true'
      AND p.document->>'revision'=b.source_revision
      AND p.document->>'revision'=b.decision->>'revision'
      AND NOT (p.id=ANY($2::text[]))
    ORDER BY b.priority DESC,p.id ASC LIMIT $1`,[200,cfg.excludedProductIds])).rows;
  const skipped={excludedPetOrCleaning:0,belowPriceFloor:0,marginBelowFloor:0,invalidSource:0};
  const ranked=[];
  for(const row of candidates) {
    const product=row.document||{},copy=product.localized||{};
    const text=[product.title,product.handle,product.productType,product.categoryKey,product.description,copy.title,copy.hook].filter(Boolean).join(' ');
    if(excludedTerms.test(text)){skipped.excludedPetOrCleaning++;continue;}
    const prices=(Array.isArray(product.variants)?product.variants:[]).filter(v=>v?.available!==false&&Number(v?.price)>0).map(v=>Number(v.price));
    const priceEUR=prices.length?Math.max(...prices):0;
    if(priceEUR<minPriceEUR){skipped.belowPriceFloor++;continue;}
    const landedCost=Number(product.landedCost);
    const marginPct=Number.isFinite(landedCost)&&landedCost>0?((priceEUR-landedCost)/priceEUR)*100:null;
    if(marginPct!==null&&marginPct<minMarginPct){skipped.marginBelowFloor++;continue;}
    const categoryPriority=priorityTerms.test(text),priority=Number(row.priority)||0;
    const score=priority+Math.min(priceEUR,250)*2+(marginPct===null?0:marginPct*2)+(categoryPriority?250:0);
    ranked.push({row,product,copy,priceEUR,marginPct,categoryPriority,score});
  }
  ranked.sort((a,b)=>b.score-a.score||a.row.id.localeCompare(b.row.id));
  const selected=[];
  for(const candidate of ranked) {
    if(selected.length>=max)break;
    const {row,product,copy,priceEUR,marginPct,categoryPriority}=candidate;
    if(product.status!=='ACTIVE'||product.rejected===true||!product.revision||row.decision?.eligible!==true||copy.language!=='de'||typeof copy.title!=='string'||!copy.title.trim()||typeof copy.hook!=='string'||!copy.hook.trim()){skipped.invalidSource++;continue;}
    const source=extractMedia(Array.isArray(product.media)?product.media:[]);
    if(!source.images.length){skipped.invalidSource++;continue;}
    const sourceKeys=new Set(source.images.map(carouselAssetKey));
    const posts=(await store.pool.query(`SELECT id,channel,payload FROM marketing_posts
      WHERE product_id=$1 AND status='draft_queued' AND channel IN ('facebook','instagram'
        ) AND payload->>'productRevision'=$2
        AND COALESCE(payload->>'importedMedia','false')<>'true'
        AND COALESCE(payload->>'format','') IN ('image','carousel') AND COALESCE(payload->>'videoURL','')=''
      ORDER BY created_at DESC LIMIT 10`,[row.id,product.revision])).rows;
    const hasVerifiedPhotoPost=posts.some(post=>{
      const payload=post.payload||{},images=payload.imageURLs;
      if(typeof payload.caption!=='string'||!payload.caption.includes(copy.hook)||!Array.isArray(images)||images.length<1||images.length>10)return false;
      return images.every(raw=>{
        try{const u=new URL(raw),match=u.pathname.match(/^\/marketing-assets\/([a-f0-9]{64})\.jpg$/);
          return u.origin===cfg.publicOrigin&&!u.search&&!u.hash&&!u.username&&!u.password&&Boolean(match&&sourceKeys.has(match[1]));
        }catch{return false;}
      });
    });
    if(!hasVerifiedPhotoPost)continue;
    selected.push({productId:row.id,title:String(copy.title).replace(/\s+/g,' ').trim().slice(0,140),priceEUR:Number(priceEUR.toFixed(2)),marginPct:marginPct===null?null:Number(marginPct.toFixed(1)),categoryPriority});
  }
  cfg.organicPublishProductIds=selected.map(x=>x.productId);
  log('AUTONOMY_PREPARED_PRODUCTS_SELECTED',{policy:'homestro-reviewed-organic-v1',count:selected.length,limit:max,minPriceEUR,minMarginPct,skipped,products:selected,adSpendEUR:0,paidGenerationPerformed:false});
  return cfg.organicPublishProductIds;
}

// Consent applies to reviewed source material only. Changed copy still passes ingestion gates.
export async function approveReviewed(store,cfg) {
  const allowlistCount=(cfg.organicPublishProductIds||[]).length;
  log('AUTONOMY_APPROVAL_ENTER',{autonomyEnabled:cfg.autonomyEnabled===true,
    policy:cfg.autonomyPolicy||null,allowlistCount,adSpendEUR:0});
  if(cfg.autonomyEnabled!==true) {
    log('AUTONOMY_APPROVAL_SKIPPED',{reason:'POLICY_NOT_ENABLED',autonomyEnabled:cfg.autonomyEnabled??null,
      policy:cfg.autonomyPolicy||null,adSpendEUR:0});
    return {approved:0,skipped:true,reason:'POLICY_NOT_ENABLED'};
  }
  if(!allowlistCount)await autoSelectTopPrepared(store,cfg,10);
  const result=await store.pool.query(`UPDATE marketing_posts s
    SET status='approved',approved_by='auto-verified-shopify-organic-v1',approved_at=now(),updated_at=now(),
      payload=jsonb_set(jsonb_set(s.payload,'{requiresReview}','false'::jsonb),'{adSpendEUR}','0'::jsonb)
    FROM marketing_products p WHERE s.product_id=p.id AND s.status='draft_queued'
    AND p.status='ready' AND p.document->>'status'='ACTIVE' AND s.channel IN ('facebook','instagram')
    AND COALESCE(p.document->>'rejected','false')<>'true'
    AND p.document->>'contentReviewed'='true'
    AND jsonb_typeof(p.document->'variants')='array'
    AND EXISTS (SELECT 1 FROM jsonb_array_elements(p.document->'variants') v
      WHERE COALESCE((v->>'available')::boolean,false)=true
      AND COALESCE((v->>'price')::numeric,0)>0)
    AND length(COALESCE(s.payload->>'caption','')) BETWEEN 20 AND 2200
    AND COALESCE(s.payload->>'caption','') !~* '(PayPal|Klarna|Gate B14|Was macht .+ im Alltag leichter)'
    AND COALESCE(s.payload->>'importedMedia','false')<>'true'
    AND COALESCE(s.payload->>'format','') IN ('image','carousel') AND COALESCE(s.payload->>'videoURL','')=''
    AND s.product_id=ANY($3::text[])
    AND (COALESCE(s.payload->>'format','')<>'reels'
      OR s.payload->>'videoURL' LIKE $2 || '/marketing-assets/%.mp4')
    AND s.payload->>'productRevision'=p.document->>'revision'
    AND NOT (s.product_id=ANY($1::text[]))
    AND NOT EXISTS (SELECT 1 FROM marketing_posts old WHERE old.product_id=s.product_id
      AND old.channel=s.channel AND old.status IN ('published','publishing','recovery_required')
      AND old.payload->>'caption'=s.payload->>'caption'
      AND old.payload->>'videoURL' IS NOT DISTINCT FROM s.payload->>'videoURL'
      AND old.payload->'imageURLs' IS NOT DISTINCT FROM s.payload->'imageURLs')
    RETURNING s.id,s.channel`,[cfg.excludedProductIds||[],cfg.publicOrigin,cfg.organicPublishProductIds||[]]);
  if(!result.rowCount) {
    const d=await store.pool.query(`WITH q AS (
      SELECT s.*,p.status AS product_state,p.document AS doc
      FROM marketing_posts s LEFT JOIN marketing_products p ON p.id=s.product_id
      WHERE s.status='draft_queued' AND s.channel IN ('facebook','instagram')
        AND s.product_id LIKE 'gid://shopify/Product/%'
    )
    SELECT count(*) AS queued,
      count(*) FILTER (WHERE product_state='ready') AS product_ready,
      count(*) FILTER (WHERE doc->>'status'='ACTIVE') AS product_active,
      count(*) FILTER (WHERE doc->>'contentReviewed'='true') AS content_reviewed,
      count(*) FILTER (WHERE jsonb_typeof(doc->'variants')='array') AS variants_array,
      count(*) FILTER (WHERE payload->>'adSpendEUR'='0') AS zero_spend_flag,
      count(*) FILTER (WHERE COALESCE(payload->>'requiresReview','false')='false') AS review_clear,
      count(*) FILTER (WHERE COALESCE(payload->>'importedMedia','false')<>'true') AS no_imported_media,
      count(*) FILTER (WHERE payload->>'productRevision'=doc->>'revision') AS revision_match,
      count(*) FILTER (WHERE length(COALESCE(payload->>'caption','')) BETWEEN 20 AND 2200) AS caption_length_ok,
      count(*) FILTER (WHERE COALESCE(payload->>'caption','') !~* '(PayPal|Klarna|Gate B14|Was macht .+ im Alltag leichter)') AS claims_clear
    FROM q`).then(r=>r.rows?.[0]||{});
    log('AUTONOMY_APPROVAL_DIAGNOSTIC',d);
  }
  log('AUTONOMY_APPROVAL',{policy:'homestro-reviewed-organic-v1',approved:result.rowCount,
    selectedProductCount:(cfg.organicPublishProductIds||[]).length,adSpendEUR:0});
  return {approved:result.rowCount,selectedProductCount:(cfg.organicPublishProductIds||[]).length};
}

// Read-only verification can settle an uncertain Instagram result only with an exact
// caption and a publication timestamp after the stored job was created. Never retry writes.
export async function verifyHistory(store,meta,cfg) {
  try {
    await store.withWorkerLock(async client=>{
      const jobs=(await client.query(`SELECT * FROM marketing_posts WHERE status IN
        ('published','recovery_required') ORDER BY updated_at DESC LIMIT 20`)).rows;
      let recent;
      for(const job of jobs) {
        try {
          if(job.status==='recovery_required' && job.channel==='instagram') {
            recent??=await meta.request(cfg.instagramId+'/media',{fields:'id,caption,permalink,media_type,timestamp'});
            const matches=(recent.data||[]).filter(p=>p.caption===job.payload.caption &&
              Date.parse(p.timestamp)>=new Date(job.created_at).getTime());
            if(matches.length===1) {
              await store.checkpoint(job.id,{...job.remote,phase:'published',postId:matches[0].id,permalink:matches[0].permalink});
              await store.setStatus(job.id,'published');
              log('HISTORY_VERIFIED',{postId:job.id,channel:job.channel,remotePostId:matches[0].id,permalink:matches[0].permalink});
            } else log('HISTORY_RECOVERY_PENDING',{postId:job.id,channel:job.channel});
          } else if(job.status==='published' && job.remote?.postId) {
            const p=await meta.request(String(job.remote.postId),{fields:job.channel==='instagram'?'id,permalink,media_type':'id,permalink_url'});
            const permalink=p.permalink||p.permalink_url||null;
            await client.query('UPDATE marketing_posts SET remote=$2 WHERE id=$1',[job.id,{...job.remote,permalink}]);
            log('HISTORY_VERIFIED',{postId:job.id,channel:job.channel,remotePostId:p.id,permalink});
          }
        } catch {log('HISTORY_VERIFICATION_PENDING',{postId:job.id,channel:job.channel});}
      }
    });
  } catch {log('HISTORY_CHECK_UNAVAILABLE');}
}
