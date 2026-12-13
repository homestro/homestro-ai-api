import test from 'node:test';
import assert from 'node:assert/strict';
import {Worker} from '../modules/worker.js';

const cfg={workerEnabled:true,publishingEnabled:true,maxDailyPosts:2,organicPublishProductIds:['p1']};
function setup({metaError=false,changed=false,tokenError=false}={}) {
  const statuses=[];let writes=0;
  const job={id:'1',product_id:'p1',status:'approved',approved_by:'Mirko',approved_at:new Date(),payload:{productRevision:'rev'},remote:{}};
  const client={query:async q=>({rows:q.includes('count(*)')?[{count:0}]:[job]})};
  const store={withWorkerLock:fn=>fn(client),product:async()=>({status:'ready'}),
    setStatus:async(_,s)=>statuses.push(s),checkpoint:async()=>{}};
  const meta={verifyConnection:async()=>{if(tokenError)throw new Error('expired');},
    publish:async(_,checkpoint)=>{writes++;await checkpoint({phase:'publish_intent'});if(metaError)throw new Error('timeout');}};
  const freshSnapshot=async()=>({revision:changed?'new':'rev',status:'ACTIVE',variants:[{available:true,price:39}]});
  return {worker:new Worker({store,meta,cfg,freshSnapshot}),statuses,writes:()=>writes};
}
test('autonomy enforces the configured per-channel daily cap',async()=>{
  let selectionQuery,selectionParams;
  const client={query:async(sql,params)=>{
    if(String(sql).includes("SELECT count(*) FROM marketing_posts WHERE"))return {rows:[{count:0}]};
    if(String(sql).includes("SELECT s.* FROM marketing_posts s WHERE s.status='approved'")){selectionQuery=String(sql);selectionParams=params;}
    return {rows:[],rowCount:0};
  }};
  const store={withWorkerLock:fn=>fn(client)};
  const worker=new Worker({store,cfg:{...cfg,autonomyEnabled:true,maxDailyPerChannel:3,excludedProductIds:[]},
    meta:{},freshSnapshot:async()=>null,isPublishingWindow:()=>true});
  await worker.tick();
  assert.match(selectionQuery,/SELECT count\(\*\) FROM marketing_posts recent WHERE recent.channel=s.channel/);
  assert.deepEqual(selectionParams,[[],3,0,false,null,['p1']]);
  assert.ok(selectionQuery.includes('s.product_id=ANY($6::text[])'));
  assert.ok(selectionQuery.includes("COALESCE(s.payload->>'format','') IN ('image','carousel')"));
});
test('four-hour spacing blocks even explicit post publication before any remote write',async()=>{
  const s=setup();s.worker.cfg={...cfg,publishEveryHours:4};
  const job={id:'1',channel:'instagram',product_id:'p1',payload:{productRevision:'rev',format:'image',imageURLs:['https://api.example/marketing-assets/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.jpg'],videoURL:null,adSpendEUR:0,requiresReview:false}};
  s.worker.store.withWorkerLock=fn=>fn({query:async(sql,args)=>{
    if(sql.includes('AS recent')){assert.deepEqual(args,['instagram',4]);assert.match(sql,/interval '1 hour'/);return {rows:[{recent:1}]};}
    return {rows:sql.includes('count(*)')?[{count:0}]:[job]};
  }});
  await s.worker.tick('1');assert.equal(s.writes(),0);assert.deepEqual(s.statuses,[]);
});
test('four-hour publishing can run overnight when explicitly configured',async()=>{
  const s=setup();s.worker.cfg={...cfg,autonomyEnabled:true,publishEveryHours:4,publishAroundClock:true,maxDailyPerChannel:6};
  s.worker.isPublishingWindow=()=>false;
  const job={id:'1',channel:'facebook',product_id:'p1',payload:{productRevision:'rev'}};
  s.worker.store.withWorkerLock=fn=>fn({query:async(sql)=>({rows:sql.includes('SELECT s.*')?[job]:sql.includes('AS recent')?[{recent:0}]:sql.includes('count(*)')?[{count:0}]:[job]})});
  await s.worker.tick();assert.equal(s.writes(),1);
});
test('worker explains when the rolling daily publication cap blocks the queue',async()=>{
  const entries=[],original=console.log;
  console.log=line=>entries.push(JSON.parse(line));
  try {
    const worker=new Worker({store:{withWorkerLock:fn=>fn({query:async()=>({rows:[{count:6}]})})},
      cfg:{...cfg,autonomyEnabled:true,maxDailyPosts:6},meta:{},freshSnapshot:async()=>null,isPublishingWindow:()=>true});
    await worker.tick();
  } finally {console.log=original;}
  assert.ok(entries.some(x=>x.code==='PUBLISH_BLOCKED' && x.reason==='DAILY_TOTAL_LIMIT' &&
    x.publishedOrUncertainLast24h===6 && x.limit===6));
});
test('worker explains when the database advisory lock is held elsewhere',async()=>{
  const entries=[],original=console.log;console.log=line=>entries.push(JSON.parse(line));
  try {
    const worker=new Worker({store:{withWorkerLock:async()=>false},cfg:{...cfg},meta:{},freshSnapshot:async()=>null});
    await worker.tick();
  } finally {console.log=original;}
  assert.ok(entries.some(x=>x.code==='PUBLISH_BLOCKED' && x.reason==='WORKER_DATABASE_LOCK_BUSY'));
});
test('worker records published only after publisher confirms',async()=>{
  const s=setup();await s.worker.tick();assert.deepEqual(s.statuses,['publishing','published']);
});
test('uncertain remote mutation is isolated and held for recovery',async()=>{
  const s=setup({metaError:true});await assert.doesNotReject(s.worker.tick());assert.deepEqual(s.statuses,['publishing','recovery_required']);
});
test('expired token in preflight does not reach mutation or throw into main pipeline',async()=>{
  const s=setup({tokenError:true});await assert.doesNotReject(s.worker.tick());assert.equal(s.writes(),0);
});
test('changed product invalidates old approval without publishing',async()=>{
  const s=setup({changed:true});await s.worker.tick();assert.equal(s.writes(),0);assert.deepEqual(s.statuses,['superseded']);
});
test('a different product posted on the same channel does not block this product',async()=>{
  const statuses=[];let writes=0;
  const job={id:'target',product_id:'p2',channel:'instagram',status:'approved',approved_at:new Date(),
    payload:{productRevision:'rev',format:'image',imageURLs:['https://api.example/marketing-assets/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.jpg'],videoURL:null,adSpendEUR:0,requiresReview:false,title:'Product 2'},remote:{}};
  const client={query:async sql=>{
    const q=String(sql);
    if(q.includes('SELECT s.* FROM marketing_posts'))return {rows:[job]};
    if(q.includes('WHERE channel=$1'))return {rows:[{count:1}]}; // A recent post for another product.
    return {rows:[{count:0}]};
  }};
  const store={withWorkerLock:fn=>fn(client),product:async()=>({status:'ready'}),
    setStatus:async(_id,status)=>statuses.push(status),checkpoint:async()=>{}};
  const worker=new Worker({store,cfg:{...cfg,autonomyEnabled:true,maxDailyPosts:6,maxDailyPerChannel:3,excludedProductIds:[],organicPublishProductIds:['p2']},
    meta:{verifyConnection:async()=>{},publish:async()=>{writes++;}},
    freshSnapshot:async()=>({revision:'rev',status:'ACTIVE',variants:[{available:true,price:39}]}),isPublishingWindow:()=>true});
  await worker.tick();
  assert.equal(writes,1);assert.deepEqual(statuses,['publishing','published']);
});


test('daily quota uses immutable attempt time while uncertain same-product duplicates stay blocked',async()=>{
  const queries=[];
  const worker=new Worker({store:{withWorkerLock:fn=>fn({query:async(sql)=>{
    queries.push(sql);return {rows:sql.includes('SELECT count(*) FROM marketing_posts WHERE')?[{count:0}]:[]};
  }})},cfg:{...cfg,autonomyEnabled:true,maxDailyPerChannel:2},meta:{},freshSnapshot:async()=>null,isPublishingWindow:()=>true});
  await worker.tick();
  assert.match(queries[0],/COALESCE\(attempted_at,updated_at\)>now\(\)-interval '24 hours'/);
  const selection=queries.find(sql=>sql.includes("SELECT s.* FROM marketing_posts s WHERE s.status='approved'"));
  assert.ok(selection);assert.match(selection,/COALESCE\(recent_same.attempted_at,recent_same.updated_at\)>now\(\)-interval '24 hours'/);
  assert.match(selection,/recent_same.status IN \('published','publishing','recovery_required'\)/);
  assert.doesNotMatch(selection,/old.attempted_at/);
});
