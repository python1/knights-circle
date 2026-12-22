import {test} from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
import {normalizeBase,endpointId,endpointBase,isCustom,isLocal,loadEndpoints,saveEndpoint,removeEndpoint,endpointName,endpointGuide,endpointsKey,HOSTED} from '../src/endpoints.js';
import {listModels,generate,providerName} from '../src/providers.js';
const storage=()=>{const data=new Map();return {data,getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)};};
const LOCAL='custom:http://localhost:1337/v1',REMOTE='custom:https://llm.example.com/v1';
const sse=chunks=>new Response(chunks.map(c=>'data: '+JSON.stringify(c)+'\n\n').join('')+'data: [DONE]\n\n');
const drain=async(args,fetcher)=>{const out=[];for await(const e of generate({messages:[{role:'user',content:'Hi'}],model:'m',...args},fetcher))out.push(e);return out;};
test('a typed address becomes one canonical base URL',()=>{
  for(const [typed,base] of [['http://localhost:1337/v1','http://localhost:1337/v1'],[' http://localhost:1337/v1/ ','http://localhost:1337/v1'],['localhost:1337','http://localhost:1337/v1'],['127.0.0.1:8080/v1','http://127.0.0.1:8080/v1'],['http://localhost:1234/v1/models','http://localhost:1234/v1'],['http://localhost:1234/v1/chat/completions','http://localhost:1234/v1'],['https://localhost:8443/api/openai/','https://localhost:8443/api/openai']])assert.equal(normalizeBase(typed),base,typed);
  assert.equal(endpointId('localhost:1337'),LOCAL);assert.equal(endpointBase(LOCAL),'http://localhost:1337/v1');
});
test('addresses the page can’t or shouldn’t call are refused with the reason',()=>{
  for(const [bad,why] of [['',/Enter the server/],['https://llm.example.com/v1',/only for a server on this computer/],['llm.example.com',/only for a server on this computer/],['https://localhost.evil.example/v1',/only for a server on this computer/],['http://192.168.1.20:1234/v1',/only for a server on this computer/],['http://localhost.evil.example/v1',/only for a server on this computer/],['ftp://localhost/v1',/http:\/\/ or https:\/\//],['javascript://localhost/%0aalert(1)',/http:\/\/ or https:\/\//],['http://user:pw@localhost/v1',/API key field/],['http://localhost/v1?key=abc',/API key field/],['http://',/valid address/]])assert.throws(()=>normalizeBase(bad),why,bad);
});
test('only this computer counts as local',()=>{assert.deepEqual(['ollama',LOCAL,'custom:http://127.0.0.1:1/v1',REMOTE,'openrouter','custom:nonsense://x','eureka',undefined].map(isLocal),[true,true,true,false,false,false,false,false]);assert.equal(isCustom('openai'),false);});
test('an endpoint is remembered by name and address, never with its key',()=>{const s=storage();
  saveEndpoint({base:'localhost:1337',name:'Atomic Chat',keyed:true,key:'sk-secret'},s);saveEndpoint({base:'localhost:1234'},s);
  assert.ok(!s.data.get(endpointsKey).includes('secret'));assert.deepEqual(loadEndpoints(s),[{id:LOCAL,base:'http://localhost:1337/v1',name:'Atomic Chat',keyed:true},{id:'custom:http://localhost:1234/v1',base:'http://localhost:1234/v1',name:'localhost:1234',keyed:false}]);
  saveEndpoint({base:'http://localhost:1337/v1/',name:'Jan'},s);assert.deepEqual(loadEndpoints(s).map(e=>e.name),['Jan','localhost:1234'],'the same address is updated, not added twice');
  removeEndpoint(LOCAL,s);assert.equal(loadEndpoints(s).length,1);assert.equal(endpointName(LOCAL,s),'http://localhost:1337/v1','a removed endpoint is still named by its address');});
test('damaged or tampered storage never yields an endpoint the form would refuse',()=>{const s=storage();for(const [raw,n] of [['{bad',0],['{}',0],[JSON.stringify([null,{base:'http://10.0.0.1/v1'},{base:'https://llm.example.com/v1'},{base:'javascript:alert(1)'},{base:'localhost:1'}]),1]]){s.data.set(endpointsKey,raw);assert.equal(loadEndpoints(s).length,n);}});
test('models come from /models, with a key only when there is one; they are free',async()=>{
  const calls=[],fetcher=async(url,init)=>{calls.push([url,init.headers.Authorization]);return Response.json({object:'list',data:[{id:'qwen'},{id:'nomic-embed-text'},{id:''},null]});};
  const local=await listModels(LOCAL,undefined,undefined,fetcher);await listModels(LOCAL,'sk-x',undefined,fetcher);
  assert.deepEqual(calls,[['http://localhost:1337/v1/models',undefined],['http://localhost:1337/v1/models','Bearer sk-x']]);await assert.rejects(listModels(REMOTE,'sk-x',undefined,fetcher),/only for a server on this computer/);assert.equal(calls.length,2,'a remote address gets no request');
  assert.deepEqual(local.map(m=>[m.id,m.free,m.chat]),[['nomic-embed-text',true,false],['qwen',true,true]]);});
test('catalog failures say whether it’s the address, the key or the connection',async()=>{const list=(key,response)=>listModels(LOCAL,key,undefined,async()=>response());
  await assert.rejects(list('',()=>new Response('SECRET',{status:404})),e=>/Base URL|base URL/.test(e.message)&&!e.message.includes('SECRET'));
  await assert.rejects(list('',()=>new Response('<html>')),/not with a model list/);await assert.rejects(list('',()=>Response.json({error:'x'})),/not with a model list/);
  await assert.rejects(list('',()=>new Response('',{status:401})),/needs an API key/);await assert.rejects(list('k',()=>new Response('',{status:401})),/rejected this key/);
  await assert.rejects(list('',()=>{throw new TypeError('Failed to fetch');}),e=>e.network===true);});
test('replies stream from /chat/completions, with both reasoning field names kept apart from the answer',async()=>{let sent;
  const events=await drain({provider:LOCAL,maxTokens:99},async(url,init)=>{sent=[url,init.headers.Authorization,JSON.parse(init.body)];return sse([{choices:[{delta:{reasoning_content:'a'}}]},{choices:[{delta:{reasoning:'b'}}]},{choices:[{delta:{content:'Hello'}}]},{choices:[{delta:{},finish_reason:'stop'}]}]);});
  assert.deepEqual(events,[{reasoning:'a'},{reasoning:'b'},{text:'Hello'}]);assert.equal(sent[0],'http://localhost:1337/v1/chat/completions');assert.equal(sent[1],undefined);assert.equal(sent[2].max_tokens,99);assert.equal(sent[2].stream,true);});
test('a silent local model isn’t reported as out of free requests',async()=>{assert.deepEqual(await drain({provider:LOCAL,info:{id:'m',free:true}},async()=>sse([{choices:[{delta:{},finish_reason:'stop'}]}])),[]);});
test('providers are named, not shown as IDs',()=>{assert.equal(providerName('openrouter'),'OpenRouter');assert.equal(providerName(LOCAL),'http://localhost:1337/v1');});
test('each connection problem has its own steps',()=>{for(const [p,why] of [['offline',/Nothing answered at localhost:1337/],['refused',/refusing this site/],['blocked',/browser blocked/],['safari',/Safari/]]){const g=endpointGuide(p,'http://localhost:1337/v1','https://site.example');assert.match(g.title,why);assert.ok(g.steps.length>1&&Array.isArray(g.notes));}
  assert.ok(endpointGuide('refused','http://localhost:1337/v1','https://site.example').steps.some(s=>s.command==='https://site.example'));});
test('the CSP reaches this computer and the fixed providers only, the same in development and production',()=>{
  const csp=t=>t.match(/default-src 'none';[^"]*frame-ancestors 'none'/)[0],read=f=>readFileSync(new URL('../'+f,import.meta.url),'utf8'),prod=csp(read('vercel.json'));
  assert.equal(csp(read('server.mjs')),prod);const connect=prod.match(/connect-src ([^;]*)/)[1].split(' ');for(const s of ['http://localhost:*','http://127.0.0.1:*'])assert.ok(connect.includes(s),s);
  assert.deepEqual(connect.filter(s=>s.startsWith('https://')).sort(),['https://api.openai.com','https://api.anthropic.com','https://api.x.ai','https://generativelanguage.googleapis.com','https://openrouter.ai',...Object.keys(HOSTED).map(h=>'https://'+h)].sort());for(const s of ['http:','https:','*'])assert.ok(!connect.includes(s),s);assert.match(prod,/script-src 'self';/);assert.match(prod,/form-action 'self'/);});
test('the five hosted services are allowed by exact name, over https, at their own API path, and count as paid',async()=>{
  assert.deepEqual(Object.keys(HOSTED),['api.groq.com','api.deepseek.com','api.together.xyz','api.mistral.ai','api.fireworks.ai']);
  for(const [host,{path,name}] of Object.entries(HOSTED)){const base=`https://${host}${path}`;for(const typed of [host,`https://${host}/`,`https://${host}/v1`,base,`${base}/chat/completions`])assert.equal(normalizeBase(typed),base,typed);
    assert.equal(isLocal(endpointId(host)),false);const s=storage();assert.equal(saveEndpoint({base:host},s).name,name);assert.equal(loadEndpoints(s)[0].base,base);
    const [m]=await listModels(endpointId(host),'k',undefined,async(url,init)=>{assert.equal(url,base+'/models');assert.equal(init.headers.Authorization,'Bearer k');return Response.json({data:[{id:'m'}]});});assert.equal(m.free,false);
    for(const bad of [`http://${host}/v1`,`https://${host}:8443/v1`])assert.throws(()=>normalizeBase(bad),/with no port/,bad);
    for(const bad of [`https://${host}.evil.example/v1`,`https://evil.${host}/v1`,`https://evil.example/${host}`])assert.throws(()=>normalizeBase(bad),/work only for/,bad);}
  for(const bad of ['https://groq.com/v1','https://api.together.ai/v1','https://constructor/v1'])assert.throws(()=>normalizeBase(bad),/work only for/,bad);
  assert.match(endpointGuide('refused','https://api.groq.com/openai/v1','https://site.example').title,/Couldn’t reach api\.groq\.com/);});
test('Together’s bare model list is read, and its non-chat types are marked',async()=>{const models=await listModels('custom:https://api.together.xyz/v1','k',undefined,async()=>Response.json([{id:'a',type:'chat'},{id:'b',type:'image'}]));assert.deepEqual(models.map(m=>[m.id,m.chat]),[['a',true],['b',false]]);});
test('Mistral gets no stream_options, and its thinking lists are split from the answer',async()=>{const bodies=[],reply=()=>sse([{choices:[{delta:{content:[{type:'thinking',thinking:[{type:'text',text:'hmm'}]}]}}]},{choices:[{delta:{content:[{type:'text',text:'Hi'}]}}]},{choices:[{delta:{content:' there'},finish_reason:'stop'}],usage:{prompt_tokens:1,completion_tokens:2}}]);
  const ask=provider=>drain({provider,key:'k'},async(url,init)=>{bodies.push(JSON.parse(init.body));return reply();});
  assert.deepEqual(await ask('custom:https://api.mistral.ai/v1'),[{reasoning:'hmm'},{text:'Hi'},{text:' there'},{usage:{prompt_tokens:1,completion_tokens:2}}]);await ask('custom:https://api.groq.com/openai/v1');
  assert.equal('stream_options' in bodies[0],false);assert.deepEqual(bodies[1].stream_options,{include_usage:true});});
