// Chat history: chats kept in this browser's IndexedDB. Two stores, so listing chats never reads their messages: "chats" holds what the list shows, "messages" the rest.
const DB='collaboration-chats',STORES=['chats','messages'],MAX_TITLE=100;
export const historyKey='collaboration.chat-history.v1';
// On unless it was turned off here. Read each time, so turning it off in one tab stops every tab.
export function historyOn(storage=globalThis.localStorage){try{return storage.getItem(historyKey)!=='off';}catch{return true;}}
export function setHistoryOn(on,storage=globalThis.localStorage){storage.setItem(historyKey,on?'on':'off');}

export const cleanTitle=text=>String(text||'').replace(/\s+/g,' ').trim().slice(0,MAX_TITLE);
export function defaultTitle(chat){const said=cleanTitle(chat.messages.find(m=>!m.memberId)?.text);return said.length>60?`${said.slice(0,59).trimEnd()}…`:said||'Untitled chat';}
const number=(value,fallback)=>typeof value==='number'&&Number.isFinite(value)&&value>=0?value:fallback;
const only=(source,names)=>Object.fromEntries(names.filter(n=>source?.[n]!==undefined).map(n=>[n,source[n]]));
const savedModel=m=>only(m,['provider','model','label','via']);
const savedBudget=b=>({cap:number(b?.cap,1),perTurn:number(b?.perTurn,.1),reserved:number(b?.reserved,0)});
// Named fields only, so nothing else that ever ends up on a chat (a key, say) can be written. A reply cut off by a reload comes back as interrupted.
const savedMessage=m=>({...only(m,['id','memberId','speaker','at','reasoning','error']),text:String(m.text||''),status:m.status==='streaming'?'interrupted':m.status,
  ...(m.usage?{usage:Object.fromEntries(Object.entries(m.usage).filter(([,v])=>typeof v==='number'))}:{}),
  ...(m.sent?{sent:only(m.sent,['messages','of','trimmed','memory','propose','chars','to','nodeId'])}:{}),...(m.provenance?{provenance:only(m.provenance,['kind','nodeId'])}:{})});
export function chatRecord(chat,maxTokens,now=Date.now()){
  return {meta:{version:1,id:chat.id,title:cleanTitle(chat.title)||defaultTitle(chat),model:savedModel(chat.model),count:chat.messages.length,created:chat.messages[0]?.at||now,updated:now},
    body:{id:chat.id,messages:chat.messages.map(savedMessage),budget:savedBudget(chat.budget),maxTokens:Number.isInteger(maxTokens)&&maxTokens>=1&&maxTokens<=32768?maxTokens:null}};}
const usable=meta=>meta?.version===1&&typeof meta.id==='string'&&typeof meta.model?.provider==='string'&&typeof meta.model.model==='string';
/** A chat to continue, from its two records; null if either is missing or damaged. */
export function restoreChat(meta,body){
  if(!usable(meta)||!Array.isArray(body?.messages))return null;
  return {id:meta.id,title:meta.title,rev:meta.rev,model:savedModel(meta.model),messages:body.messages.filter(m=>m&&typeof m.text==='string').map(savedMessage),budget:savedBudget(body.budget),maxTokens:body.maxTokens??null};}
/** What a save may do, from the list entry stored now and the revision this tab last saw (undefined: never saved). */
export function saveDecision(stored,rev){if(rev===undefined)return stored?'conflict':'save';if(!stored)return 'deleted';return stored.rev===rev?'save':'conflict';}

let opening=null;
function database(){return opening??=new Promise((resolve,reject)=>{
  const request=indexedDB.open(DB,1),fail=e=>{opening=null;reject(e);};
  request.onupgradeneeded=()=>{for(const name of STORES)request.result.createObjectStore(name,{keyPath:'id'});};
  request.onerror=()=>fail(request.error);request.onblocked=()=>fail(new Error('blocked'));
  request.onsuccess=()=>{const db=request.result;db.onversionchange=()=>{db.close();opening=null;};db.onclose=()=>{opening=null;};resolve(db);};}).catch(e=>{opening=null;throw e;});}
// Runs work in one transaction and resolves once it is really on disk, not when the last request succeeds.
async function transact(mode,work){const db=await database();return new Promise((resolve,reject)=>{const tx=db.transaction(STORES,mode);let result;tx.oncomplete=()=>resolve(result);tx.onabort=()=>reject(tx.error||new Error('aborted'));work(tx.objectStore('chats'),tx.objectStore('messages'),value=>{result=value;});});}
export async function listChats(){return (await transact('readonly',(chats,_,done)=>{const r=chats.getAll();r.onsuccess=()=>done(r.result);})).filter(usable).sort((a,b)=>b.updated-a.updated);}
export async function loadChat(id){const found=await transact('readonly',(chats,messages,done)=>{const out={};done(out);chats.get(id).onsuccess=e=>{out.meta=e.target.result;};messages.get(id).onsuccess=e=>{out.body=e.target.result;};});return restoreChat(found.meta,found.body);}
/** Saves unless another tab changed or deleted the chat since this one last saw it. Returns {outcome,rev}. The stored title wins: renaming is its own action. */
export async function saveChat(chat,maxTokens){const {meta,body}=chatRecord(chat,maxTokens),{rev}=chat;
  return transact('readwrite',(chats,messages,done)=>{chats.get(meta.id).onsuccess=e=>{const stored=e.target.result,outcome=saveDecision(stored,rev),next=(stored?.rev||0)+1;done({outcome,rev:next,title:stored?.title});if(outcome!=='save')return;chats.put({...meta,...(stored?{title:stored.title,created:stored.created}:{}),rev:next});messages.put(body);};});}
export async function renameChat(id,title){return transact('readwrite',(chats,_,done)=>{chats.get(id).onsuccess=e=>{const stored=e.target.result;done(!!stored);if(stored)chats.put({...stored,title:cleanTitle(title)||stored.title});};});}
export async function deleteChat(id){return transact('readwrite',(chats,messages)=>{chats.delete(id);messages.delete(id);});}
export async function clearChats(){return transact('readwrite',(chats,messages)=>{chats.clear();messages.clear();});}
