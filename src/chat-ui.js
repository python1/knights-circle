// Chat: a one-on-one conversation with a single model from any connected provider, or an allowed external agent.
import {ChatRunner,blankChat,defaultLimit,chatGrants,agentSystem,describeChatSent} from './chat.js';
import {historyOn,setHistoryOn,historyKey,listChats,loadChat,saveChat,renameChat,deleteChat,clearChats} from './chat-store.js';
import {count} from './format.js';
import {agentTurn,loadAgents} from './agents.js';
import {chatMarkdown,download} from './export.js';
import {usageTotals} from './memory.js';
import {modelLabel,pickDefault,providerName} from './providers.js';
import {renderMarkdown} from './markdown.js';
import {openModal} from './dialog.js';
import {follow} from './follow.js';
export function mountChat({catalogs,keyFor,generate:generateModel,working=new Map()}){
 const $=s=>document.querySelector(s),host=$('#chat-view'),openReasoning=new Set();let chat=blankChat(),runner,notice='',exported=null,chosen='',limitTouched=false;
 const generate=({provider,model,messages,...rest})=>provider==='eureka'?agentTurn({...rest,messages,system:agentSystem,member:{model,grants:chatGrants}}):generateModel({provider,model,messages,...rest});
 const isFree=({provider,model})=>provider==='eureka'||!!catalogs.get(provider)?.find(m=>m.id===model)?.free;
 host.innerHTML=`<div class="room-heading"><div><span class="eyebrow">ONE ON ONE</span><h1>Your chat.</h1><p>Pick one model and talk it through together.</p></div><button id="new-chat">New chat</button></div><dialog id="chat-dialog" class="leave-dialog" role="alertdialog" aria-modal="true" aria-labelledby="chat-dialog-title" aria-describedby="chat-dialog-text"><form method="dialog"><span class="eyebrow">NOT SAVED</span><h2 id="chat-dialog-title">Leave this chat?</h2><p id="chat-dialog-text">Its latest messages aren’t saved in this browser, so they will be gone. Export the chat as Markdown to keep them.</p><div class="leave-actions"><button value="export" class="primary">Export and leave</button><button value="discard">Leave without saving</button><button value="stay">Keep chatting</button></div></form></dialog><dialog id="history-dialog" class="leave-dialog" role="alertdialog" aria-modal="true" aria-labelledby="history-dialog-title" aria-describedby="history-dialog-text"><form method="dialog"><span class="eyebrow">DELETE</span><h2 id="history-dialog-title"></h2><p id="history-dialog-text"></p><div class="leave-actions"><button id="history-confirm" value="delete" class="danger"></button><button value="stay" autofocus>Cancel</button></div></form></dialog><dialog id="rename-dialog" class="leave-dialog" role="dialog" aria-modal="true" aria-labelledby="rename-title"><form method="dialog"><span class="eyebrow">HISTORY</span><h2 id="rename-title">Rename chat</h2><label for="rename-text">Title</label><input id="rename-text" maxlength="100" autocomplete="off" required><div class="leave-actions"><button value="save" class="primary">Save</button><button value="stay" formnovalidate>Cancel</button></div></form></dialog><div class="room-layout"><div class="room-side"><details id="chat-history" class="saved-toolbar history-panel"><summary><span class="saved-title">History <span id="history-count" class="count">0</span></span></summary><label class="check switch" for="history-on"><input type="checkbox" role="switch" id="history-on">Save chat history</label><p id="history-note" class="subtle"></p><div id="history-list"></div><p id="history-status" class="subtle" role="status"></p><button type="button" id="history-clear" class="delete-all" hidden>Clear all history</button></details><section class="room-config"><label for="chat-model">Model</label><select id="chat-model"></select><label class="check" for="chat-free-only"><input type="checkbox" id="chat-free-only" checked>Free models only</label><p id="chat-model-help" class="subtle"></p><label for="chat-limit">Output limit per reply (tokens)</label><input id="chat-limit" type="number" min="1" max="32768" step="1" value="1024"><label for="chat-cap">Chat allocation cap (USD)</label><input id="chat-cap" type="number" min="0" step="0.01" value="1"><label for="chat-allocation">Allocation per paid request (USD)</label><input id="chat-allocation" type="number" min="0.01" step="0.01" value="0.10"><p class="subtle">Free ($0) models reserve nothing, so a $0 cap allows free models only. Allocations limit requests, not provider invoices. Set a provider-side hard limit too. Unknown or interrupted usage never refunds an allocation.</p></section></div><section class="conversation"><div class="conversation-bar"><strong id="chat-state">Ready</strong><div class="export-actions"><button id="chat-export" disabled>Export Markdown</button></div></div><div id="chat-meter" class="meter"></div><p id="chat-notice" role="status"></p><p id="chat-blocked" class="start-reason" hidden><span id="chat-blocked-text"></span> <button type="button" id="chat-fix" class="link-button">Go to Connections</button></p><div id="chat-transcript"></div><button type="button" id="chat-jump" class="jump-latest" hidden>↓ Jump to latest</button><form id="chat-form"><label for="chat-text">Your message</label><textarea id="chat-text" rows="3" maxlength="50000" placeholder="Ask anything…" aria-describedby="chat-keys"></textarea><div class="actions"><button id="chat-send" class="primary">Send</button><button type="button" id="chat-stop" disabled>Stop</button></div><p id="chat-keys" class="subtle">Enter sends, Shift+Enter starts a new line.</p></form></section></div>`;
 const box=$('#chat-transcript'),follower=follow(box,{onChange:on=>{$('#chat-jump').hidden=on;},reduceMotion:()=>matchMedia('(prefers-reduced-motion: reduce)').matches});
 $('#chat-jump').onclick=()=>follower.jump();$('#chat-jump').addEventListener('wheel',e=>{e.preventDefault();box.scrollBy({top:e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?box.clientHeight:1)});},{passive:false});
 const selected=()=>{try{return JSON.parse($('#chat-model').value);}catch{return null;}};
 const value=(provider,model)=>JSON.stringify({provider,model});
 // The model is fixed once the chat has started: everything so far was said to that model, and stays with it.
 function refreshModels(){
  const select=$('#chat-model'),locked=chat.model;select.disabled=$('#chat-free-only').disabled=!!locked;
  if(locked){select.replaceChildren(new Option(`${locked.label} · ${locked.via}`,value(locked.provider,locked.model)));$('#chat-model-help').textContent='This chat stays with one model. Start a new chat to use another.';return;}
  const all=[...catalogs].flatMap(([provider,models])=>models.map(m=>({...m,provider}))),free=$('#chat-free-only').checked,shown=free?all.filter(m=>m.free):all,agents=loadAgents(),groups=[];
  const group=(label,options)=>{if(!options.length)return;const g=document.createElement('optgroup');g.label=label;g.append(...options);groups.push(g);};
  for(const provider of catalogs.keys())group(providerName(provider),shown.filter(m=>m.provider===provider).map(m=>new Option(modelLabel(m),value(provider,m.id))));
  group('External agents (Eureka)',agents.map(a=>new Option(`${a.label} (${a.nodeId})`,value('eureka',a.id))));select.replaceChildren(...groups);
  const pick=pickDefault(shown,[...working.values()]);if([...select.options].some(o=>o.value===chosen))select.value=chosen;else if(pick)select.value=value(pick.provider,pick.id);
  $('#chat-model-help').textContent=shown.length||agents.length?'':all.length?'No free models connected. Clear “Free models only” to see all of them.':'Connect a provider and fetch its models first.';
  if(!limitTouched)$('#chat-limit').value=String(defaultLimit(selected()?.provider));
 }
 // Why the next message can't be sent, or '' when it can.
 function blocker(){const m=chat.model;if(!m)return selected()?'':catalogs.size?'Choose a model to start.':'No models connected yet. Connect a provider to start.';
  if(m.provider==='eureka')return loadAgents().some(a=>a.id===m.model)?'':`${m.label} is no longer an allowed agent. Allow it again to continue.`;
  return catalogs.has(m.provider)?'':`Connect ${m.via} to continue this chat.`;}
 // Bodies are kept in step with their message; only the reply that is streaming is redrawn as it grows, so earlier text stays selectable.
 function article(m){
  const el=document.createElement('article'),agent=chat.model?.provider==='eureka';el.className=`message ${!m.memberId?'from-you':agent?'from-agent':'from-model'}${m.status==='streaming'?' is-speaking':''}`;el.dataset.initial=(m.speaker||'?').trim().charAt(0).toUpperCase();
  const title=document.createElement('strong');title.textContent=m.speaker;el.append(title);
  if(m.memberId){const status=document.createElement('small');status.textContent=m.status==='error'?'failed':m.status;el.append(status);}
  if(m.provenance?.kind==='eureka'){const badge=document.createElement('small');badge.className='agent-badge';badge.textContent=`External agent ${m.provenance.nodeId} · reply signed by its pinned key · its claims are not verified`;el.append(badge);}
  if(m.sent){const note=document.createElement('p');note.className='subtle sent-note';note.textContent=describeChatSent(m.sent,`${m.sent.to} (${m.sent.nodeId})`);el.append(note);}
  if(m.reasoning){const details=document.createElement('details');details.open=openReasoning.has(m.id);details.ontoggle=()=>details.open?openReasoning.add(m.id):openReasoning.delete(m.id);const summary=document.createElement('summary');summary.className='subtle';summary.textContent='Model reasoning';const body=document.createElement('div');body.className='message-text';body.textContent=m.reasoning;details.append(summary,body);el.append(details);}
  if(m.text||m.status!=='error'){const text=document.createElement('div');text.className='message-text markdown';if(m.text)renderMarkdown(text,m.text);else text.textContent=m.status==='streaming'?'Waiting for response…':'Stopped before any text arrived.';el.append(text);}
  if(m.status==='error'){const failed=document.createElement('div');failed.className='turn-failed';const why=document.createElement('p');why.textContent=m.error||'This reply failed.';failed.append(why);if(runner.retryable(m)){const retry=document.createElement('button');retry.textContent='Retry';retry.onclick=()=>attempt(()=>runner.retry(limit()));failed.append(retry);}el.append(failed);}
  return el;
 }
 function drawControls(){const active=runner.active,why=active?'':blocker();
  $('#chat-state').textContent=active?'Replying…':'Ready';$('#chat-send').disabled=active||!!why;$('#chat-stop').disabled=!active;$('#new-chat').disabled=active;$('#chat-export').disabled=active||!chat.messages.length;
  $('#chat-blocked').hidden=!why;$('#chat-blocked-text').textContent=why;$('#chat-notice').textContent=[notice,saveProblem].filter(Boolean).join(' ');for(const b of host.querySelectorAll('#chat-history button'))b.disabled=active;
  const used=usageTotals(chat).model;$('#chat-meter').textContent=`Allocated: $${chat.budget.reserved.toFixed(2)} / $${(chat.budget.cap||0).toFixed(2)}${used?.reported?` · ${used.input} in / ${used.output} out tokens`:''} · Provider billing may differ`;}
 function render(){refreshModels();
  if(chat.messages.length)box.replaceChildren(...chat.messages.map(article));
  else{const empty=document.createElement('div');empty.className='empty-room';const mark=document.createElement('span');mark.textContent='✳';const h=document.createElement('h2');h.textContent='Just the two of you.';const p=document.createElement('p');p.textContent='Pick a model, then say hello.';empty.append(mark,h,p);box.replaceChildren(empty);}
  drawControls();follower.update();}
 function stream(m){box.lastElementChild?.replaceWith(article(m));follower.update();}
 const limit=()=>Number($('#chat-limit').value);
 function readBudget(){Object.assign(chat.budget,{cap:Number($('#chat-cap').value),perTurn:Number($('#chat-allocation').value)});}
 // A refused message changes nothing: the reason shows, and the text stays in the box.
 async function attempt(action){readBudget();notice='';try{await action();return true;}catch(e){notice=e.message;render();return false;}}
 function start(){runner=new ChatRunner(chat,{generate,keyFor,isFree,onChange:()=>{render();save();},onStream:m=>{stream(m);saveTimer??=setTimeout(save,1500);}});}
 // History. Work on the store runs one step at a time, so a delete can't be overtaken by a save that was already on its way.
 let queue=Promise.resolve(),saveTimer=null,saved='',saveProblem='',historyItems=[];
 const channel=globalThis.BroadcastChannel?new BroadcastChannel('collaboration.chats'):null,tell=message=>channel?.postMessage(message);
 const enqueue=work=>{const next=queue.then(work);queue=next.catch(()=>{});return next;};
 const mark=c=>{const last=c.messages.at(-1);return last?`${c.id} ${last.id} ${last.status}`:'';};
 const UNAVAILABLE='Chat history isn’t available in this browser right now, so this chat isn’t being saved. Export it to keep it.';
 function save(){clearTimeout(saveTimer);saveTimer=null;const c=chat,active=runner.active;if(!c.messages.length||c.detached)return queue;
  return enqueue(async()=>{if(!historyOn()||c.detached)return;const at=mark(c);
   try{let result=await saveChat(c,limit());
    if(result.outcome==='conflict'){c.id=crypto.randomUUID();delete c.rev;c.title=`${result.title||'Chat'} (this tab)`;result=await saveChat(c,limit());if(c===chat)notice='This chat was also continued in another tab. Both versions are kept in your history.';}
    if(result.outcome==='deleted'){detach(c);return;}
    c.rev=result.rev;if(c===chat){saved=at.replace(/^\S+/,c.id);saveProblem='';}}
   catch{if(c===chat)saveProblem=UNAVAILABLE;}
   if(c===chat)drawControls();if(!active||!historyItems.some(x=>x.id===c.id))await refreshHistory();tell({type:'changed'});});}
 function detach(c){c.detached=true;if(c!==chat)return;saved='';notice='This chat was deleted in another tab, so it’s no longer being saved. Export it to keep it.';drawControls();}
 async function refreshHistory(){try{historyItems=await listChats();drawHistory();}catch{historyItems=[];drawHistory();$('#history-status').textContent='Chat history isn’t available in this browser right now.';}}
 const when=new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'});
 function drawHistory(){const on=historyOn(),active=runner.active,list=$('#history-list'),focus=list.contains(document.activeElement)?[document.activeElement.dataset.chat,document.activeElement.dataset.action]:null;
  $('#history-on').checked=on;$('#history-count').textContent=String(historyItems.length);$('#history-note').textContent=`${on?'':'Off: new messages aren’t saved. Chats already saved stay until you delete them. '}History stays only in this browser, on this device, unencrypted. API keys are never saved.`;
  $('#history-status').textContent=historyItems.length?'':'No saved chats yet.';$('#history-clear').hidden=!historyItems.length;$('#history-clear').disabled=active;
  list.replaceChildren(...historyItems.map(item=>{const row=document.createElement('div'),here=item.id===chat.id;row.className=`history-row${here?' is-current':''}`;
   const button=(action,text,label,run)=>{const b=document.createElement('button');b.type='button';b.className=`history-${action}`;b.dataset.chat=item.id;b.dataset.action=action;b.textContent=text;b.disabled=active;if(label){b.title=label;b.setAttribute('aria-label',`${label}: ${item.title}`);}b.onclick=run;return b;};
   const open=button('open','','',()=>openChat(item.id)),title=document.createElement('strong'),meta=document.createElement('small'),time=document.createElement('time');if(here)open.setAttribute('aria-current','true');
   title.textContent=item.title;time.dateTime=new Date(item.updated).toISOString();time.textContent=when.format(item.updated);meta.append(`${item.model.label||item.model.model} · `,time);open.append(title,meta);
   row.append(open,button('rename','✎','Rename',()=>rename(item)),button('delete','×','Delete',()=>removeChat(item)));return row;}));
  if(focus)[...list.querySelectorAll('button')].find(b=>b.dataset.chat===focus[0]&&b.dataset.action===focus[1])?.focus();}
 function showChat(next,settings){chat=next;notice='';saveProblem='';exported=null;openReasoning.clear();start();if(settings){$('#chat-cap').value=chat.budget.cap;$('#chat-allocation').value=chat.budget.perTurn;if(chat.maxTokens)$('#chat-limit').value=chat.maxTokens;}render();drawHistory();follower.jump(false);}
 function startBlank(){if(chat.model)chosen=value(chat.model.provider,chat.model.model);readBudget();saved='';showChat(blankChat(chat.budget));}
 async function openChat(id){if(runner.active||id===chat.id||!await leave())return;let found=null;try{found=await enqueue(()=>loadChat(id));}catch{}
  if(runner.active)return;if(!found){notice='That chat could not be opened. It may have been deleted.';drawControls();refreshHistory();return;}
  saved=mark(found);showChat(found,true);if(matchMedia('(max-width:1100px)').matches)$('#chat-view .conversation').scrollIntoView();}
 const historyFocus=()=>$('#history-list button')||$('#history-on');
 async function rename(item){const dialog=$('#rename-dialog'),input=$('#rename-text');input.value=item.title;const choice=await new Promise(resolve=>{dialog.addEventListener('close',()=>resolve(dialog.returnValue),{once:true});openModal(dialog,{fallback:historyFocus});input.select();});
  if(choice!=='save'||!input.value.trim())return;await change(()=>renameChat(item.id,input.value));}
 function confirmDelete(title,text,action){const dialog=$('#history-dialog');$('#history-dialog-title').textContent=title;$('#history-dialog-text').textContent=text;$('#history-confirm').textContent=action;return new Promise(resolve=>{dialog.addEventListener('close',()=>resolve(dialog.returnValue==='delete'),{once:true});openModal(dialog,{fallback:historyFocus});});}
 async function change(work,message){try{await enqueue(work);if(message)tell(message);else tell({type:'changed'});await refreshHistory();return true;}catch{await refreshHistory();$('#history-status').textContent='That didn’t work. Browser storage may be unavailable.';return false;}}
 async function removeChat(item){const here=item.id===chat.id;if(!await confirmDelete(`Delete “${item.title}”?`,`This permanently deletes the chat from this browser. This can’t be undone.${here?' It’s open in this tab and will close.':''}`,'Delete chat'))return;
  if(await change(()=>deleteChat(item.id),{type:'deleted',id:item.id})&&chat.id===item.id&&!runner.active)startBlank();}
 $('#history-clear').onclick=async()=>{const n=historyItems.length;if(!await confirmDelete('Clear all history?',`This permanently deletes ${n===1?'the saved chat':`all ${count(n,'saved chat')}`} from this browser. This can’t be undone. Rooms, connections and settings are kept.${historyItems.some(x=>x.id===chat.id)?' The chat open in this tab will close.':''}`,'Clear all history'))return;
  const open=chat.rev!==undefined;if(await change(clearChats,{type:'deleted'})&&open&&!runner.active)startBlank();};
 $('#history-on').onchange=()=>{const on=$('#history-on').checked;try{setHistoryOn(on);}catch{$('#history-status').textContent='This setting could not be changed. Browser storage may be unavailable.';$('#history-on').checked=historyOn();return;}drawHistory();if(on)save();drawControls();};
 if(channel)channel.onmessage=({data})=>{if(data?.type==='deleted'&&chat.rev!==undefined&&(!data.id||data.id===chat.id))detach(chat);refreshHistory();};
 addEventListener('storage',e=>{if(e.key===historyKey||e.key===null){drawHistory();drawControls();}});
 async function send(){const input=$('#chat-text'),text=input.value;if(runner.active||blocker())return;const fresh=!chat.model;
  if(fresh){const pick=selected(),agent=pick.provider==='eureka'&&loadAgents().find(a=>a.id===pick.model);chat.model={...pick,label:agent?agent.label:pick.model,via:agent?`External agent ${agent.nodeId}`:providerName(pick.provider)};}
  const sending=attempt(()=>runner.send(text,limit()));
  // runner.active is set as soon as the message is accepted, before the first await.
  if(runner.active){input.value='';follower.jump(false);}else if(fresh)chat.model=null;
  await sending;if(!chat.messages.length)render();}
 $('#chat-form').onsubmit=e=>{e.preventDefault();send();};
 $('#chat-text').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();send();}});
 $('#chat-stop').onclick=()=>runner.stop();
 function exportChat(){download(chatMarkdown(chat),'chat-transcript.md');exported=chat.messages.at(-1)?.id;}
 $('#chat-export').onclick=exportChat;
 // Only a chat that history isn't keeping can be lost: history is off, saving failed, or it was deleted in another tab.
 const atRisk=()=>chat.messages.length>0&&(!historyOn()||!!saveProblem||!!chat.detached)&&(runner.active||saved!==mark(chat)&&exported!==chat.messages.at(-1).id);
 function ask(){const dialog=$('#chat-dialog');return new Promise(resolve=>{dialog.addEventListener('close',()=>resolve(dialog.returnValue),{once:true});openModal(dialog,{fallback:()=>$('#chat-text')});});}
 async function leave(){await queue;if(!atRisk())return true;const choice=await ask();if(choice==='export')exportChat();return choice==='export'||choice==='discard';}
 $('#new-chat').onclick=async()=>{if(!runner.active&&await leave()){startBlank();$('#chat-text').focus();}};
 $('#chat-model').addEventListener('change',()=>{chosen=$('#chat-model').value;refreshModels();drawControls();});$('#chat-free-only').onchange=()=>{refreshModels();drawControls();};$('#chat-limit').oninput=()=>{limitTouched=true;};
 for(const id of ['#chat-cap','#chat-allocation'])$(id).oninput=()=>{readBudget();drawControls();};
 for(const id of ['#chat-cap','#chat-allocation','#chat-limit'])$(id).addEventListener('change',()=>{if(!runner.active)save();});
 $('#chat-fix').onclick=()=>{document.dispatchEvent(new CustomEvent('open-view',{detail:'connections'}));$('#providers button')?.focus();};
 // Connections and agents change in other views, so the picker is refreshed whenever they do and on every visit.
 const refresh=()=>{refreshModels();drawControls();};for(const type of ['catalogs-changed','agents-changed'])document.addEventListener(type,refresh);document.addEventListener('view-changed',e=>{if(e.detail==='chat'){refresh();follower.update();}});
 addEventListener('beforeunload',e=>{if(atRisk()){e.preventDefault();e.returnValue='';}});
 // Open on a wide screen; on a phone it starts folded, so the chat isn't pushed down.
 $('#chat-history').open=matchMedia('(min-width:701px)').matches;start();render();drawHistory();refreshHistory();
}
