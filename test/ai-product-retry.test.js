'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { extractOpenAiResponseText } = require('../openai-response');

const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
const body = source.slice(source.indexOf('async function aiProduct'), source.indexOf("\n\napp.post('/api/ai/product'"));
const plain = value => String(value || '').replace(/<[^>]*>/g, '').trim();
const sanitize = (product, input) => ({
  ...product,
  title: product.title || input.title,
  description: String(product.description || ''),
  seoTitle: product.seoTitle || product.title || input.title,
  seoDescription: product.seoDescription || plain(product.description),
  tags: product.tags || []
});
const load = consoleStub => new Function('cleanJson','homestroSanitizeProduct','homestroPlain','homestroStripEmoji','homestroCleanHandle','extractOpenAiResponseText','console',body+';return aiProduct;')(
  JSON.parse,sanitize,plain,value=>String(value || ''),()=> 'produkt',extractOpenAiResponseText,consoleStub
);
const response = product => ({ ok:true,status:200,text:async()=>JSON.stringify({output_text:JSON.stringify(product)}) });
const messageResponse = product => ({ ok:true,status:200,text:async()=>JSON.stringify({
  status:'completed',
  output:[
    {type:'reasoning',summary:[]},
    {type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:JSON.stringify(product),annotations:[]}]}
  ]
}) });
const product = length => ({title:'Deutsches Testprodukt',description:'<p>'+'D'.repeat(length)+'</p>',seoTitle:'Testprodukt',seoDescription:'Beschreibung'});

async function run(responses, input={title:'Quelle',description:'Belegte Quelldaten'}) {
  const calls=[];
  const logs=[];
  const originalFetch=global.fetch;
  const originalKey=process.env.OPENAI_API_KEY;
  const originalModel=process.env.OPENAI_MODEL;
  process.env.OPENAI_API_KEY='test-key-not-logged';
  process.env.OPENAI_MODEL='expensive-model-must-be-ignored';
  global.fetch=async(_url,request)=>{calls.push(JSON.parse(request.body));const next=responses.shift();if(next instanceof Error)throw next;return next;};
  try {
    const aiProduct=load({log:(...args)=>logs.push(args.join(' ')),warn:(...args)=>logs.push(args.join(' ')),error:(...args)=>logs.push(args.join(' '))});
    return {result:await aiProduct(input),calls,logs};
  } finally {
    global.fetch=originalFetch;
    if(originalKey===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=originalKey;
    if(originalModel===undefined)delete process.env.OPENAI_MODEL;else process.env.OPENAI_MODEL=originalModel;
  }
}

test('valid Responses API JSON is parsed with one low-cost request', async()=>{
  const {result,calls}=await run([response(product(1000))]);
  assert.equal(result.fallback,false);
  assert.equal(calls.length,1);
  assert.equal(calls[0].model,'gpt-4o-mini');
  assert.equal(calls[0].max_output_tokens,2200);
});

test('assistant output_text content is parsed with one request', async()=>{
  const {result,calls}=await run([messageResponse(product(1000))]);
  assert.equal(result.fallback,false);
  assert.equal(plain(result.product.description).length,1000);
  assert.equal(calls.length,1);
});

test('short source data is bounded and never sends the whole catalog', async()=>{
  const huge={title:'T'.repeat(500),description:'D'.repeat(9000),category:'C'.repeat(200),variants:Array.from({length:50},()=>({title:'Variant'.repeat(50),price:'99'})),options:Array.from({length:30},(_,i)=>({name:'Option'+i}))};
  const {calls}=await run([response(product(1000))],huge);
  assert.equal(calls.length,1);
  const sent=JSON.parse(calls[0].input[1].content[0].text.split('\n').slice(1).join('\n'));
  assert.ok(sent.title.length<=160);
  assert.ok(sent.description.length<=1800);
  assert.ok(sent.variants.length<=4);
  assert.ok(sent.options.length<=3);
});

test('short product output falls back locally without a repair request', async()=>{
  const {result,calls,logs}=await run([response(product(200))]);
  assert.equal(result.fallback,true);
  assert.equal(calls.length,1);
  assert.match(logs.join('\n'),/retry=false/);
});

test('malformed or missing assistant text is terminal and does not retry', async()=>{
  const malformed={
    ok:true,status:200,text:async()=>JSON.stringify({status:'completed',secret:'must-not-appear',output:[
      {type:'reasoning',summary:[{text:'private reasoning'}]},
      {type:'message',role:'assistant',content:[{type:'output_text',text:'   '},{type:'refusal',refusal:'private refusal'}]}
    ]})
  };
  const {result,calls,logs}=await run([malformed]);
  assert.equal(result.fallback,true);
  assert.equal(calls.length,1);
  assert.doesNotMatch(result.reason+logs.join('\n'),/must-not-appear|private reasoning|private refusal|test-key-not-logged/);
});
