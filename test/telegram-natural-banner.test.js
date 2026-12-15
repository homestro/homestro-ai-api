'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const source=fs.readFileSync(require.resolve('../telegram-bot'),'utf8');
test('plain Shopify product titles trigger the same cost-preview flow',()=>{
 assert.match(source,/if\(!command\.startsWith\('\/'\)\)/);
 assert.match(source,/matchedProduct=await findProduct\?\.\(productQuery\)/);
 assert.match(source,/startBannerPreview\(chatId,productQuery,matchedProduct\)/);
 assert.match(source,/FOTOREALISTISCHE KI-BANNER – KOSTENPRÜFUNG/);
 assert.match(source,/Geschätzte API-Kosten für 3 Varianten/);
});
test('natural-language Czech and German banner requests extract the product tail',()=>{
 assert.match(source,/für\|fuer\|for\|von\|of\|na\|pro/);
 assert.match(source,/plakat\|poster\|banner\|werbung/);
});
test('no generation occurs during lookup or preview; manual confirmation is still required',()=>{
 const preview=source.slice(source.indexOf('const startBannerPreview='),source.indexOf('app.post(\'/webhooks/telegram\''));
 assert.doesNotMatch(preview,/generateBanner\(/);
 assert.match(source,/command==='\/banner_confirm'/);
 assert.match(source,/generationAttempted/);
 assert.match(source,/BANNER_THREE_VARIANTS_REQUIRED/);
});
test('the product lookup and selection flow keeps rejection safeguards',()=>{
 assert.match(source,/homestro-ai-rejected/);
 assert.match(source,/homestro-qa-rejected/);
 assert.match(source,/uploadSelectedBanner\(\{product:item\.product,buffer:variant\.buffer,filename:variant\.filename\}\)/);
});
