// Custom endpoints: any OpenAI-compatible server, added by base URL. The name and address are remembered in this browser;
// an API key, if the server wants one, stays in the tab's memory like every other provider's.
export const endpointsKey='collaboration.endpoints.v1';
const PREFIX='custom:',LOOPBACK=/^(localhost|127\.0\.0\.1)$/;
export const isCustom=id=>typeof id==='string'&&id.startsWith(PREFIX);
/** A typed address as the base every request is built on, e.g. "localhost:1337" → "http://localhost:1337/v1". Throws with what to fix. */
export function normalizeBase(input){
  let text=String(input||'').trim();if(!text)throw new Error('Enter the server’s base URL, for example http://localhost:1337/v1.');
  if(!/^[a-z][a-z0-9+.-]*:\/\//i.test(text))text=(/^(localhost|127\.0\.0\.1)(?=[:/]|$)/i.test(text)?'http://':'https://')+text;
  let url;try{url=new URL(text);}catch{throw new Error('That isn’t a valid address. Use a base URL such as http://localhost:1337/v1.');}
  if(!['http:','https:'].includes(url.protocol))throw new Error('The base URL must start with http:// or https://.');
  if(url.username||url.password||url.search||url.hash)throw new Error('Use only the address in the base URL. Put a key in the API key field.');
  // The page's CSP can't name a private network address, and plain http would send the key and the conversation unencrypted.
  if(url.protocol==='http:'&&!LOOPBACK.test(url.hostname))throw new Error('Plain http works only for a server on this computer (localhost or 127.0.0.1). Use an https address for any other server.');
  const path=url.pathname.replace(/\/+$/,'').replace(/\/(models|chat\/completions)$/,'').replace(/\/+$/,'');
  return url.origin+(path||'/v1');
}
// The ID is the address, so a key can only ever go to the server it was entered for, and a saved room finds its endpoint again if it was removed and re-added.
export const endpointId=base=>PREFIX+normalizeBase(base);
export const endpointBase=id=>normalizeBase(id.slice(PREFIX.length));
export const isLoopback=base=>LOOPBACK.test(new URL(base).hostname);
/** Models that run on this computer: Ollama, or a custom endpoint at a loopback address. They cost $0. */
export function isLocal(id){if(id==='ollama')return true;if(!isCustom(id))return false;try{return isLoopback(endpointBase(id));}catch{return false;}}
export function loadEndpoints(storage=globalThis.localStorage){try{const list=JSON.parse(storage.getItem(endpointsKey));return Array.isArray(list)?list.flatMap(e=>{try{const base=normalizeBase(e.base);return [{id:PREFIX+base,base,name:String(e.name||'').trim().slice(0,40)||new URL(base).host,keyed:!!e.keyed}];}catch{return [];}}):[];}catch{return [];}}
// keyed only records that the server was given a key, so a reload asks for it again instead of trying without. The key itself is never written.
function store(list,storage){storage.setItem(endpointsKey,JSON.stringify(list.map(({name,base,keyed})=>({name,base,keyed}))));}
export function saveEndpoint({base,name='',keyed=false},storage=globalThis.localStorage){const id=endpointId(base),entry={id,base:endpointBase(id),name:name.trim().slice(0,40)||new URL(endpointBase(id)).host,keyed:!!keyed},list=loadEndpoints(storage),at=list.findIndex(e=>e.id===id);if(at<0)list.push(entry);else list[at]=entry;store(list,storage);return entry;}
export function removeEndpoint(id,storage=globalThis.localStorage){store(loadEndpoints(storage).filter(e=>e.id!==id),storage);}
export function endpointName(id,storage=globalThis.localStorage){return loadEndpoints(storage).find(e=>e.id===id)?.name||id.slice(PREFIX.length);}

/** Setup steps when the browser can't use a custom endpoint, in the same shape as the Ollama guide. */
export function endpointGuide(problem,base,origin){
  const host=new URL(base).host,local=isLoopback(base),again={text:'Then choose Fetch models again.'};
  if(problem==='safari')return {title:'Safari can’t connect to this server from this site',intro:'Safari blocks secure (https) pages from reaching apps on your computer over plain http. The server may be running fine.',platformless:true,steps:[{text:'Open this page in Chrome, Edge or Firefox on the same computer:',command:origin},again],notes:['On an iPhone or iPad every browser uses Safari’s engine, and localhost is the device itself, not your computer.']};
  if(problem==='blocked')return {title:'Your browser blocked access to this server',intro:'This site isn’t allowed to reach apps on this computer, so the browser stopped the request.',platformless:true,steps:[{text:'Click the site settings icon to the left of the address bar.'},{text:'Set local network access (and access to apps on this device, if listed) to Allow, then reload the page.'},again],notes:[]};
  if(problem==='refused')return {title:'The server is running but refusing this site',intro:'It answered, but it doesn’t let this web page read the answer. The server has to allow cross-origin requests (CORS).',platformless:true,steps:[{text:'Turn on CORS in the server’s settings. If it takes a list of allowed origins, add this exact address:',command:origin},...(local?[{text:'For LM Studio, turn on CORS in its server settings, or run:',command:'lms server start --cors'}]:[]),{text:'Restart the server if it asks for that.'},again],notes:['If the server needs an API key, enter it above too. Some servers refuse a request without one in a way that looks like this.']};
  return {title:`Nothing answered at ${host}`,intro:local?'This page connects to a server on the same computer as this browser.':'Check the address and that the server is reachable from this browser.',platformless:true,steps:[{text:'Start the server in its app, with a model loaded.'},{text:'Check the address and port it shows. The base URL usually ends in /v1.'},...(local?[{text:'If your browser asks to let this site access apps on this device or your local network, choose Allow.'}]:[]),again],notes:[]};
}
