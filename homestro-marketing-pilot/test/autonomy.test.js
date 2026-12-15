import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewedSource,publicationWindow,verifyHistory,approveReviewed,autoSelectTopPrepared} from '../modules/autonomy.js';
import {carouselAssetKey} from '../modules/media.js';
import {CatalogBrain} from '../modules/catalog-brain.js';

test('approval reports and preserves the disabled policy gate without touching posts',async()=>{
  let queried=false;
  const result=await approveReviewed({pool:{query:async()=>{queried=true;return {rowCount:0,rows:[]};}}},{autonomyEnabled:false,autonomyPolicy:'',organicPublishProductIds:[]});
  assert.equal(queried,false);
  assert.deepEqual(result,{approved:0,skipped:true,reason:'POLICY_NOT_ENABLED'});
});

test('automatic preparation requires validated German content but not a separate price review',()=>{
  const good={rightsVerified:true,contentReviewed:true,priceReviewed:true,germanCopy:{language:'de'}};
  assert.equal(reviewedSource(good),true);
  assert.equal(reviewedSource({...good,rightsVerified:false}),true);
  assert.equal(reviewedSource({...good,priceReviewed:false}),true);
  for(const field of ['contentReviewed','germanCopy'])
    assert.equal(reviewedSource({...good,[field]:false}),false);
});
test('automatic approval uses an available current Shopify price and does not require supplier-cost review',async()=>{
  let sql,params;await approveReviewed({pool:{query:async(q,p)=>{sql=q;params=p;return {rowCount:1,rows:[]};}}},{autonomyEnabled:true,excludedProductIds:['excluded'],organicPublishProductIds:['selected']});
  assert.doesNotMatch(sql,/priceReviewed/);
  assert.match(sql,/p\.document->>'contentReviewed'='true'/);
  assert.match(sql,/COALESCE\(s\.payload->>'format',''\)<>'reels'/);
  assert.match(sql,/jsonb_array_elements\(p\.document->'variants'\)/);
  assert.match(sql,/COALESCE\(\(v->>'price'\)::numeric,0\)>0/);
  assert.ok(sql.includes("IN ('image','carousel')"));
  assert.deepEqual(params,[['excluded'],undefined,['selected']]);
});
test('autoSelectTopPrepared selects only prepared, eligible, current German photo posts and sets an in-memory allowlist',async()=>{
  const productId='gid://shopify/Product/101',revision='rev-101';
  const image='https://cdn.shopify.com/s/files/photo-101.jpg';
  const publicOrigin='https://pilot.example';
  const payload={productRevision:revision,format:'image',caption:'Ein klarer deutscher Einstieg für dieses Produkt.',imageURLs:[publicOrigin+'/marketing-assets/'+carouselAssetKey(image)+'.jpg'],importedMedia:false,videoURL:''};
  const calls=[];
  const store={pool:{query:async(sql,args=[])=>{
    calls.push({sql,args});
    if(sql.includes('FROM marketing_catalog_brain b'))return {rows:[{id:productId,priority:100,decision:{eligible:true,revision},document:{
      id:productId,revision,status:'ACTIVE',localized:{language:'de',title:'Produkt 101',hook:'Ein klarer deutscher Einstieg'},
      media:[{mediaContentType:'IMAGE',status:'READY',image:{url:image}}]}}]};
    if(sql.includes('FROM marketing_posts'))return {rows:[{id:'post-101',channel:'facebook',payload}]};
    throw new Error('unexpected query');
  }}};
  const cfg={autonomyEnabled:true,organicPublishProductIds:[],publicOrigin};
  const selected=await autoSelectTopPrepared(store,cfg,10);
  assert.deepEqual(selected,[productId]);assert.deepEqual(cfg.organicPublishProductIds,[productId]);
  assert.equal(calls.length,2);
  assert.deepEqual(calls[0].args,[10,['gid://shopify/Product/16025694503294']]);
  assert.ok(cfg.excludedProductIds.includes('gid://shopify/Product/16025694503294'));
  assert.match(calls[0].sql,/p\.id=ANY\(\$2::text\[\]\)/);
  assert.match(calls[0].sql,/b\.state='prepared'/);
  assert.match(calls[0].sql,/b\.decision->>'eligible'='true'/);
});
test('autoSelectTopPrepared never replaces a non-empty explicit allowlist or runs when policy is disabled',async()=>{
  let calls=0;const store={pool:{query:async()=>{calls++;return {rows:[]};}}};
  const explicit={autonomyEnabled:true,organicPublishProductIds:['explicit']};
  assert.deepEqual(await autoSelectTopPrepared(store,explicit,10),[]);
  assert.deepEqual(explicit.organicPublishProductIds,['explicit']);
  const disabled={autonomyEnabled:false,organicPublishProductIds:[]};
  assert.deepEqual(await autoSelectTopPrepared(store,disabled,10),[]);
  assert.equal(calls,0);
});

test('CatalogBrain runs prepared-product approval handoff when due_records is zero',async()=>{
  let handoffs=0;
  const pool={
    connect:async()=>({query:async sql=>{
      if(sql.includes('pg_try_advisory_lock'))return {rows:[{locked:true}]};
      return {rows:[]};
    },release:()=>{}}),
    query:async sql=>{
      if(sql.includes('SELECT document FROM marketing_products'))return {rows:[]};
      if(sql.includes('to_regclass'))return {rows:[{present:null}]};
      if(sql.includes('SELECT product_id,source_revision FROM marketing_catalog_brain'))return {rows:[]};
      return {rows:[]};
    }
  };
  const brain=new CatalogBrain({pool,processProduct:async()=>({}),enabled:true,
    afterPrepare:async()=>{handoffs++;}});
  const result=await brain.tick();
  assert.equal(result.processed,0);
  assert.equal(result.consumerPreparation.status,'existing_consumers_checked');
  assert.equal(result.consumerPreparation.trigger,'zero_due_records');
  assert.equal(handoffs,1);
});

test('publication uses Berlin local time in summer and winter',()=>{
  assert.equal(publicationWindow(new Date('2026-10-06T07:00:00Z')),true);
  assert.equal(publicationWindow(new Date('2026-10-06T20:00:00Z')),false);
  assert.equal(publicationWindow(new Date('2026-12-06T08:00:00Z')),true);
  assert.equal(publicationWindow(new Date('2026-12-06T07:59:00Z')),false);
});
test('read-only history verification never retries unmatched or ambiguous Instagram writes',async()=>{
  for(const data of [[],[{id:'1',caption:'same',timestamp:'2026-10-05T10:00:00Z'}],
    [{id:'1',caption:'same',timestamp:'2026-10-06T11:00:00Z'},{id:'2',caption:'same',timestamp:'2026-10-06T11:00:00Z'}]]) {
    let changes=0;
    const job={id:'job',channel:'instagram',status:'recovery_required',created_at:'2026-10-06T10:00:00Z',payload:{caption:'same'}};
    const store={withWorkerLock:fn=>fn({query:async()=>({rows:[job]})}),checkpoint:async()=>{changes++;},setStatus:async()=>{changes++;}};
    const meta={request:async(_,opts)=>{assert.equal(opts.method,undefined);return {data};}};
    await verifyHistory(store,meta,{instagramId:'123'});assert.equal(changes,0);
  }
});
test('confirmed historical publication does not change its daily-limit timestamp',async()=>{
  let update;
  const job={id:'job',channel:'facebook',status:'published',remote:{postId:'123'}};
  const store={withWorkerLock:fn=>fn({query:async sql=>{if(sql.startsWith('SELECT'))return {rows:[job]};update=sql;return {rows:[]};}})};
  await verifyHistory(store,{request:async()=>({id:'123',permalink_url:'https://www.facebook.com/123'})},{});
  assert.equal(update.includes('updated_at'),false);
});
