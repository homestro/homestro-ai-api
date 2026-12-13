import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {registerGoogleOrganicFeed}=createRequire(import.meta.url)('../../google-organic-feed.js');
function response(){return {code:200,headers:{},set(k,v){this.headers[k]=v;return this;},type(v){this.mime=v;return this;},status(v){this.code=v;return this;},send(v){this.body=v;return this;}};}
function routes(options){const handlers=new Map();registerGoogleOrganicFeed({get:(path,handler)=>handlers.set(path,handler)},()=>{throw Error('legacy must not run');},options);return handlers;}
test('existing Merchant URL serves fresh reviewed Pilot feed without legacy catalog query',async()=>{
 const handlers=routes({env:{PILOT_FEED_LEGACY_ALIAS:'true'},getPilotFeed:async()=>'<rss>verified</rss>'});
 assert.ok(handlers.has('/feeds/google-organic.xml'));
 const res=response();await handlers.get('/feeds/google-organic.xml')({},res);
 assert.equal(res.body,'<rss>verified</rss>');assert.equal(res.headers['Cache-Control'],'no-store');assert.equal(res.code,200);
});
test('unavailable Pilot feed fails closed without returning old legacy prices',async()=>{
 let legacy=0;const handlers=routes({env:{PILOT_FEED_LEGACY_ALIAS:'true'},getPilotFeed:async()=>{throw Error('offline');}});
 const res=response();await handlers.get('/feeds/google-organic.xml')({},res);
 assert.equal(res.code,502);assert.equal(legacy,0);assert.equal(res.body,'Feed generation failed');
});
