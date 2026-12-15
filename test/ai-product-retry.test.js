'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {extractOpenAiResponseText}=require('../openai-response');
const source=fs.readFileSync(require.resolve('../server.js'),'utf8');
const body=source.slice(source.indexOf('async function aiProduct'),source.indexOf("\n\napp.post('/api/ai/product'"));
const plain=value=>String(value||'').replace(/<[^>]*>/g,'').trim();
const sanitize=(product,input)=>({...product,title:product.title||input.title,description:String(product.description||''),seoTitle:product.seoTitle||product.title||input.title,seoDescription:product.seoDescription||plain(product.description),tags:product.tags||[]});
const load=consoleStub=>new Function('cleanJson','homestroSanitizeProduct','homestroPlain','homestroStripEmoji','homestroCleanHandle','extractOpenAiResponseText','console',body+';return aiProduct;')(JSON.parse,sanitize,plain,value=>String(value||''),()=> 'produkt',extractOpenAiResponseText,consoleStub);
const response=product=>({ok:true,status:200,text:async()=>JSON.stringify({output_text:JSON.stringify(product)})});
const messageResponse=product=>({ok:true,status:200,text:async()=>JSON.stringify({status:'completed',output:[{type:'reasoning',summary:[]},{type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:JSON.stringify(product),annotations:[]}]}]})});
const product=length=>({title:'Deutsches Testprodukt',description:'<p>'+'D'.repeat(length)+'</p>',seoTitle:'Testprodukt',seoDescription:'Beschreibung'});
async function run(responses){
 const calls=[],logs=[],originalFetch=global.fetch,originalKey=process.env.OPENAI_API_KEY;
 process.env.OPENAI_API_KEY='test-key-not-logged';
 global.fetch=async(_url,request)=>{calls.push(JSON.parse(request.body));const next=responses.shift();if(next instanceof Error)throw next;return next;};
 try{const aiProduct=load({log:(...a)=>logs.push(a.join(' ')),warn:(...a)=>logs.push(a.join(' ')),error:(...a)=>logs.push(a.join(' '))});return{result:await aiProduct({title:'Quelle',description:'Belegte Quelldaten'}),calls,logs};}
 finally{global.fetch=originalFetch;if(originalKey===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=originalKey;}
}
test('top-level output_text is parsed in exactly one gpt-4o-mini request',async()=>{
 const {result,calls}=await run([response(product(1000))]);assert.equal(result.fallback,false);assert.equal(calls.length,1);assert.equal(calls[0].model,'gpt-4o-mini');assert.equal(calls[0].max_output_tokens,2200);
});
test('Responses API assistant output_text content is parsed in one request',async()=>{
 const {result,calls}=await run([messageResponse(product(1000))]);assert.equal(result.fallback,false);assert.equal(plain(result.product.description).length,1000);assert.equal(calls.length,1);
});
test('missing assistant text falls back locally without retry or leaking diagnostics',async()=>{
 const malformed={ok:true,status:200,text:async()=>JSON.stringify({status:'completed',secret:'must-not-appear',output:[{type:'reasoning',summary:[{text:'private reasoning'}]},{type:'message',role:'assistant',content:[{type:'output_text',text:'   '},{type:'refusal',refusal:'private refusal'}]}]})};
 const {result,calls,logs}=await run([malformed,malformed]);assert.equal(result.fallback,true);assert.equal(calls.length,1);assert.match(result.reason,/httpStatus=200,responseStatus=completed,outputStructure=reasoning\[\]\|message:assistant\[output_text,refusal\]/);assert.doesNotMatch(result.reason+logs.join('\n'),/must-not-appear|private reasoning|private refusal/);
});
test('short description does not trigger a second paid request',async()=>{
 const {result,calls,logs}=await run([response(product(200)),response(product(1000))]);assert.equal(result.fallback,false);assert.equal(calls.length,1);assert.equal(result.retried,undefined);assert.match(logs.join('\n'),/AI PRODUCT DESCRIPTION BELOW TARGET length=200 retry=false/);
});
test('short response is returned without a repair request',async()=>{
 const {result,calls}=await run([response(product(300)),response(product(1000))]);assert.equal(result.fallback,false);assert.equal(calls.length,1);assert.equal(plain(result.product.description).length,300);
});
test('API error uses deterministic local fallback after one request',async()=>{
 const {result,calls,logs}=await run([new Error('request unavailable'),response(product(1000))]);assert.equal(result.fallback,true);assert.equal(calls.length,1);assert.match(logs.join('\n'),/AI PRODUCT FALLBACK request unavailable/);assert.doesNotMatch(logs.join('\n'),/test-key-not-logged/);
});
