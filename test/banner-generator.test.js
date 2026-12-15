'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {generateBanner,priceFor,headlineFor,promptFor,MODEL,QUALITY,SIZE,ESTIMATED_COST_USD_TOTAL}=require('../banner-generator');
const product={status:'ACTIVE',title:'Premium LED Werkstattlampe',onlineStoreUrl:'https://homestro.de/products/werkstattlampe',tags:[],featuredImage:{url:'https://cdn.shopify.com/s/files/1/0000/0000/products/lamp.jpg'},variants:{nodes:[{price:'39.90',inventoryQuantity:8}]}};
test('AI banner generation uses supported current image edit model and bounded settings',()=>{
 assert.equal(MODEL,'gpt-image-2.5-sunburst');assert.equal(QUALITY,'medium');assert.equal(SIZE,'1024x1024');assert.ok(ESTIMATED_COST_USD_TOTAL>=0.13&&ESTIMATED_COST_USD_TOTAL<0.15);
});
test('price is based on the in-stock Shopify variant',()=>assert.equal(priceFor(product),'39,90'));
test('six prompts form a coherent realistic advertising story and preserve the Shopify product',()=>{
 const prompts=[1,2,3,4,5,6].map(n=>promptFor(product,n));
 assert.match(prompts[0],/HOOK/);assert.match(prompts[0],/ab 39,90 €/);assert.match(prompts[0],/homestro\.de/);
 assert.match(prompts[1],/LIFESTYLE/);assert.match(prompts[2],/DETAIL/);assert.match(prompts[3],/BENEFIT/);assert.match(prompts[4],/STIMMUNG/);assert.match(prompts[5],/CALL TO ACTION/);assert.match(prompts[5],/Jetzt entdecken/);
 for(const prompt of prompts){assert.match(prompt,/pixelgetreu/);assert.match(prompt,/Premium LED Werkstattlampe/);assert.match(prompt,/visuelle Identität/);}
});
test('rejected Shopify products are blocked before image processing',async()=>{
 await assert.rejects(()=>generateBanner({product:{...product,tags:['homestro-ai-rejected']}}),/BANNER_PRODUCT_REJECTED/);
});
test('automatic catalog paths contain no paid image generation calls',()=>{
 const source=fs.readFileSync(require.resolve('../server.js'),'utf8');
 const addStart=source.indexOf('async function addMedia('),addEnd=source.indexOf('async function setSeo(',addStart);
 const repairStart=source.indexOf('async function repairExistingDraftImages('),repairEnd=source.indexOf('function configuredCollectionId(',repairStart);
 assert.ok(addStart>=0&&addEnd>addStart&&repairStart>=0&&repairEnd>repairStart);
 assert.doesNotMatch(source.slice(addStart,addEnd),/generateBanner|generateHomestroImage|uploadGeneratedImageToShopify/);
 assert.doesNotMatch(source.slice(repairStart,repairEnd),/generateBanner|generateHomestroImage|uploadGeneratedImageToShopify/);
});
test('Telegram banner selection calls guarded Shopify upload',()=>{
 const telegram=fs.readFileSync(require.resolve('../telegram-bot'),'utf8');
 const server=fs.readFileSync(require.resolve('../server.js'),'utf8');
 assert.match(telegram,/command==='\/banner_confirm'/);
 assert.match(telegram,/callback_data:'banner_select:'/);\n assert.match(telegram,/banner_carousel:/);\n assert.match(server,/uploadBannerCarouselToShopify/);
 assert.match(telegram,/uploadSelectedBanner\(\{product:item\.product,buffer:variant\.buffer,filename:variant\.filename\}\)/);
 assert.match(telegram,/generationAttempted/);
 assert.match(telegram,/Odhad AI nákladů/);
 assert.match(server,/BANNER_PRODUCT_REJECTED/);
 assert.match(server,/SHOPIFY_BANNER_NOT_FEATURED_FIRST/);
});

test('all text and vision OpenAI calls are pinned to gpt-4o-mini with one short attempt',()=>{
 const source=fs.readFileSync(require.resolve('../server.js'),'utf8');
 const aiProduct=source.slice(source.indexOf('async function aiProduct('),source.indexOf("\n\napp.post('/api/ai/product'"));
 const vision=source.slice(source.indexOf('async function imageIsRelevant('),source.indexOf('\nasync function addMedia(',source.indexOf('async function imageIsRelevant(')));
 const telegram=fs.readFileSync(require.resolve('../telegram-bot'),'utf8');
 assert.match(aiProduct,/const model='gpt-4o-mini'/);
 assert.match(aiProduct,/description:\s*String\(input\?\.description\|\|''\)\.slice\(0,1800\)/);
 assert.match(aiProduct,/max_output_tokens:2200/);
 assert.match(aiProduct,/const attempts=\[\{max_output_tokens:2200\}\]/);
 assert.match(vision,/const model='gpt-4o-mini'/);
 assert.match(vision,/detail:'low'/);
 assert.match(vision,/attempt<1/);
 assert.match(telegram,/model:'gpt-4o-mini'/);
});
