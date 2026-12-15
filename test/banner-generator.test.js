'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {generateBanner,priceFor,headlineFor}=require('../banner-generator');

test('banner copy and price use German storefront values',()=>{
  const product={title:'Auto Organizer',variants:{nodes:[{price:'19.9',inventoryQuantity:3}]}};
  assert.equal(priceFor(product),'19,90');
  assert.match(headlineFor(product.title,1),/Autofans/);
  assert.ok(headlineFor(product.title,2).length>0);
  assert.ok(headlineFor(product.title,3).length>0);
});

test('rejected Shopify products are blocked before any image processing',async()=>{
  const product={status:'ACTIVE',tags:['homestro-ai-rejected'],onlineStoreUrl:'https://homestro.de/products/test',featuredImage:{url:'https://cdn.shopify.com/test.jpg'}};
  await assert.rejects(()=>generateBanner({product}),/BANNER_PRODUCT_REJECTED/);
});

test('automatic catalog image paths contain no generator invocation',()=>{
  const source=fs.readFileSync(require.resolve('../server.js'),'utf8');
  const addMedia=source.slice(source.indexOf('async function addMedia('),source.indexOf('\nasync function setSeo',source.indexOf('async function addMedia(')));
  const repair=source.slice(source.indexOf('async function repairExistingDraftImages('),source.indexOf('\nasync function ',source.indexOf('async function repairExistingDraftImages(')+20));
  assert.doesNotMatch(addMedia,/generateHomestroImage\s*\(/);
  assert.doesNotMatch(repair,/generateHomestroImage\s*\(/);
});

test('vision checks are pinned to gpt-4o-mini, low detail and one attempt',()=>{
  const source=fs.readFileSync(require.resolve('../server.js'),'utf8');
  const vision=source.slice(source.indexOf('async function imageIsRelevant('),source.indexOf('\nasync function generateHomestroImage',source.indexOf('async function imageIsRelevant(')));
  assert.match(vision,/const model='gpt-4o-mini'/);
  assert.match(vision,/detail:'low'/);
  assert.match(vision,/attempt<1/);
});

test('Telegram banner selection is wired to guarded Shopify upload, not Meta publishing',()=>{
  const telegram=fs.readFileSync(require.resolve('../telegram-bot'),'utf8');
  const server=fs.readFileSync(require.resolve('../server.js'),'utf8');
  assert.match(telegram,/callback_data:'banner_select:'/);
  assert.match(telegram,/uploadSelectedBanner\(\{product:item\.product,buffer:variant\.buffer,filename:variant\.filename\}\)/);
  assert.doesNotMatch(telegram,/banner_publish/);
  assert.match(server,/BANNER_PRODUCT_REJECTED/);
  assert.match(server,/SHOPIFY_BANNER_NOT_FEATURED_FIRST/);
});
