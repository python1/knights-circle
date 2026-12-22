// Custom endpoints: any OpenAI-compatible server on this computer, or one of the hosted services below, added by base URL. The name and address are remembered in this browser;
// an API key, if the server wants one, stays in the tab's memory like every other provider's.
export const endpointsKey='collaboration.endpoints.v1';
const PREFIX='custom:',LOOPBACK=/^(localhost|127\.0\.0\.1)$/;
// Hosted services allowed by name, and where each keeps its OpenAI-compatible API. The CSP (vercel.json, server.mjs) lists the same hosts; a test keeps them equal.
export const HOSTED={'api.groq.com':{name:'Groq',path:'/openai/v1'},'api.deepseek.com':{name:'DeepSeek',path:'/v1'},'api.together.xyz':{name:'Together AI',path:'/v1'},'api.mistral.ai':{name:'Mistral',path:'/v1'},'api.fireworks.ai':{name:'Fireworks AI',path:'/inference/v1'}};
const hosted=url=>Object.hasOwn(HOSTED,url.hostname)?HOSTED[url.hostname]:null;
export const isCustom=id=>typeof id==='string'&&id.startsWith(PREFIX);
/** A typed address as the base every request is built on, e.g. "localhost:1337" → "http://localhost:1337/v1". Throws with what to fix. */
export function normalizeBase(input){
  let text=String(input||'').trim();if(!text)throw new Error('Enter the server’s base URL, for example http://localhost:1337/v1.');
  if(!/^[a-z][a-z0-9+.-]*:\/\//i.test(text))text=(/^(localhost|127\.0\.0\.1)(?=[:/]|$)/i.test(text)?'http://':'https://')+text;
  let url;try{url=new URL(text);}catch{throw new Error('That isn’t a valid address. Use a base URL such as http://localhost:1337/v1.');}
  if(!['http:','https:'].includes(url.protocol))throw new Error('The base URL must start with http:// or https://.');
  if(url.username||url.password||url.search||url.hash)throw new Error('Use only the address in the base URL. Put a key in the API key field.');
  // The page's CSP allows only these, so a script that got into the page still couldn't send data to an address of its choosing.
  const service=hosted(url);if(!service&&!LOOPBACK.test(url.hostname))throw new Error(`Custom endpoints work only for a server on this computer (localhost or 127.0.0.1) or one of these services: ${Object.keys(HOSTED).join(', ')}.`);
  if(service&&(url.protocol!=='https:'||url.port))throw new Error(`Use https://${url.hostname} with no port number.`);
  const path=url.pathname.replace(/\/+$/,'').replace(/\/(models|chat\/completions)$/,'').replace(/\/+$/,'');
  return url.origin+(service&&(!path||path==='/v1')?service.path:path||'/v1');
}
// The ID is the address, so a key can only ever go to the server it was entered for, and a saved room finds its endpoint again if it was removed and re-added.
export const endpointId=base=>PREFIX+normalizeBase(base);
export const endpointBase=id=>normalizeBase(id.slice(PREFIX.length));
const defaultName=base=>{const url=new URL(base);return hosted(url)?.name||url.host;};
export const isLoopback=base=>LOOPBACK.test(new URL(base).hostname);
/** Models that run on this computer: Ollama, or a custom endpoint at a loopback address. They cost $0. */
export function isLocal(id){if(id==='ollama')return true;if(!isCustom(id))return false;try{return isLoopback(endpointBase(id));}catch{return false;}}
export function loadEndpoints(storage=globalThis.localStorage){try{const list=JSON.parse(storage.getItem(endpointsKey));return Array.isArray(list)?list.flatMap(e=>{try{const base=normalizeBase(e.base);return [{id:PREFIX+base,base,name:String(e.name||'').trim().slice(0,40)||defaultName(base),keyed:!!e.keyed}];}catch{return [];}}):[];}catch{return [];}}
// keyed only records that the server was given a key, so a reload asks for it again instead of trying without. The key itself is never written.
function store(list,storage){storage.setItem(endpointsKey,JSON.stringify(list.map(({name,base,keyed})=>({name,base,keyed}))));}
export function saveEndpoint({base,name='',keyed=false},storage=globalThis.localStorage){const id=endpointId(base),entry={id,base:endpointBase(id),name:name.trim().slice(0,40)||defaultName(endpointBase(id)),keyed:!!keyed},list=loadEndpoints(storage),at=list.findIndex(e=>e.id===id);if(at<0)list.push(entry);else list[at]=entry;store(list,storage);return entry;}
export function removeEndpoint(id,storage=globalThis.localStorage){store(loadEndpoints(storage).filter(e=>e.id!==id),storage);}
export function endpointName(id,storage=globalThis.localStorage){return loadEndpoints(storage).find(e=>e.id===id)?.name||id.slice(PREFIX.length);}

/** Setup steps when the browser can't use a custom endpoint, in the same shape as the Ollama guide. */
export function endpointGuide(problem,base,origin){
  const host=new URL(base).host,again={text:'Then choose Fetch models again.'};
  if(!isLoopback(base))return {title:`Couldn’t reach ${host}`,intro:'The service didn’t answer this page. It may be down, or something between it and this browser may be blocking it.',platformless:true,steps:[{text:'Check your internet connection, and any VPN, firewall or ad blocker.'},{text:'Check the service’s status page.'},again],notes:[]};
  if(problem==='safari')return {title:'Safari can’t connect to this server from this site',intro:'Safari blocks secure (https) pages from reaching apps on your computer over plain http. The server may be running fine.',platformless:true,steps:[{text:'Open this page in Chrome, Edge or Firefox on the same computer:',command:origin},again],notes:['On an iPhone or iPad every browser uses Safari’s engine, and localhost is the device itself, not your computer.']};
  if(problem==='blocked')return {title:'Your browser blocked access to this server',intro:'This site isn’t allowed to reach apps on this computer, so the browser stopped the request.',platformless:true,steps:[{text:'Click the site settings icon to the left of the address bar.'},{text:'Set local network access (and access to apps on this device, if listed) to Allow, then reload the page.'},again],notes:[]};
  if(problem==='refused')return {title:'The server is running but refusing this site',intro:'It answered, but it doesn’t let this web page read the answer. The server has to allow cross-origin requests (CORS).',platformless:true,steps:[{text:'Turn on CORS in the server’s settings. If it takes a list of allowed origins, add this exact address:',command:origin},{text:'For LM Studio, turn on CORS in its server settings, or run:',command:'lms server start --cors'},{text:'Restart the server if it asks for that.'},again],notes:['If the server needs an API key, enter it above too. Some servers refuse a request without one in a way that looks like this.']};
  return {title:`Nothing answered at ${host}`,intro:'This page connects to a server on the same computer as this browser.',platformless:true,steps:[{text:'Start the server in its app, with a model loaded.'},{text:'Check the address and port it shows. The base URL usually ends in /v1.'},{text:'If your browser asks to let this site access apps on this device or your local network, choose Allow.'},again],notes:[]};
}
