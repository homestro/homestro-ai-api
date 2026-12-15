'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const telegram=fs.readFileSync(require.resolve('../telegram-bot'),'utf8');
const server=fs.readFileSync(require.resolve('../server.js'),'utf8');
test('plain product names and natural marketing requests use Shopify lookup',()=>{
 assert.match(telegram,/if\(!command\.startsWith\('\/'\)\)/);
 assert.match(telegram,/product=await findProduct\?\.\(productQuery\)/);
 assert.match(telegram,/searchProducts\(productQuery\)/);
 assert.match(telegram,/startBannerPreview\(chatId,productQuery,product,lang\)/);
 assert.match(telegram,/marketingIntent=/);
});
test('Czech admin replies and German customer copy are separated',()=>{
 assert.match(telegram,/const isCzech=/);
 assert.match(telegram,/Produkt nalezen a ověřen v Shopify/);
 assert.match(telegram,/Facebook · DE/);
 assert.match(telegram,/Instagram · DE/);
 assert.match(telegram,/Entwürfe – keine Anzeige/);
});
test('preview displays product and price then offers explicit inline paid generation approval',()=>{
 const preview=telegram.slice(telegram.indexOf('const startBannerPreview='),telegram.indexOf('const generateApprovedBanner='));
 assert.doesNotMatch(preview,/generateBanner\(/);
 assert.match(preview,/callback_data:'banner_generate:'/);
 assert.match(preview,/Vygenerovat 6 profi fotek \\+ Video/);
 assert.match(preview,/Odhad AI nákladů/);
});
test('only the generation button or legacy manual confirmation starts the paid generation',()=>{
 assert.match(telegram,/if\(action==='banner_generate'\)/);
 assert.match(telegram,/await generateApprovedBanner\(callbackChatId,id,item\)/);
 assert.match(telegram,/if\(command==='\/banner_confirm'\)/);
 assert.match(telegram,/item\.generationAttempted=true/);
 assert.match(telegram,/BANNER_SIX_SCENES_REQUIRED/);
});
test('rejected products are blocked and no-match responses provide five ranked active alternatives',()=>{
 assert.match(telegram,/homestro-ai-rejected/);
 assert.match(telegram,/homestro-qa-rejected/);
 assert.match(telegram,/ranked\.filter\(x=>x\.product\.status==='ACTIVE'/);
 assert.match(telegram,/Pět nejbližších aktivních produktů připravených k propagaci/);
 assert.match(server,/searchProducts:async\(term\)=>/);
 assert.match(server,/TelegramProductCandidates/);
});
test('selected banner remains guarded by Shopify upload verification',()=>{
 assert.match(telegram,/uploadSelectedBanner\(\{product:item\.product,buffer:variant\.buffer,filename:variant\.filename\}\)/);
 assert.match(server,/BANNER_PRODUCT_REJECTED/);
 assert.match(server,/SHOPIFY_BANNER_NOT_FEATURED_FIRST/);
});

test('six-image story offers local video, ordered Shopify carousel and six single-image selections',()=>{
 assert.match(telegram,/createBannerVideo\(\{variants\}\)/);
 assert.match(telegram,/sendVideo\(chatId,video/);
 assert.match(telegram,/banner_carousel:/);
 assert.match(telegram,/banner_select:'\+id\+':5/);
 assert.match(telegram,/uploadBannerCarousel\(\{product:item\.product,variants:item\.variants\}\)/);
 assert.match(server,/SHOPIFY_CAROUSEL_ORDER_VERIFICATION_FAILED/);
});
