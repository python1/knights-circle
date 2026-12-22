// Chat: a one-on-one conversation with a single model from any connected provider, or an allowed external agent.
import {ChatRunner,blankChat,defaultLimit,chatGrants,agentSystem,describeChatSent} from './chat.js';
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
 host.innerHTML=`<div class="room-heading"><div><span class="eyebrow">ONE ON ONE</span><h1>Your chat.</h1><p>Pick one model and talk it through together.</p></div><button id="new-chat">New chat</button></div><dialog id="chat-dialog" class="leave-dialog" role="alertdialog" aria-modal="true" aria-labelledby="chat-dialog-title" aria-describedby="chat-dialog-text"><form method="dialog"><span class="eyebrow">NOT SAVED</span><h2 id="chat-dialog-title">Start a new chat?</h2><p id="chat-dialog-text">Chats aren’t saved in this browser, so this one will be gone. Export it as Markdown to keep it.</p><div class="leave-actions"><button value="export" class="primary">Export and start new</button><button value="discard">Discard this chat</button><button value="stay">Keep chatting</button></div></form></dialog><div class="room-layout"><div class="room-side"><section class="room-config"><label for="chat-model">Model</label><select id="chat-model"></select><label class="check" for="chat-free-only"><input type="checkbox" id="chat-free-only" checked>Free models only</label><p id="chat-model-help" class="subtle"></p><label for="chat-limit">Output limit per reply (tokens)</label><input id="chat-limit" type="number" min="1" max="32768" step="1" value="1024"><label for="chat-cap">Chat allocation cap (USD)</label><input id="chat-cap" type="number" min="0" step="0.01" value="1"><label for="chat-allocation">Allocation per paid request (USD)</label><input id="chat-allocation" type="number" min="0.01" step="0.01" value="0.10"><p class="subtle">Free ($0) models reserve nothing, so a $0 cap allows free models only. Allocations limit requests, not provider invoices. Set a provider-side hard limit too. Unknown or interrupted usage never refunds an allocation.</p><p class="subtle">Chats stay in this tab and are gone when you reload or close it.</p></section></div><section class="conversation"><div class="conversation-bar"><strong id="chat-state">Ready</strong><div class="export-actions"><button id="chat-export" disabled>Export Markdown</button></div></div><div id="chat-meter" class="meter"></div><p id="chat-notice" role="status"></p><p id="chat-blocked" class="start-reason" hidden><span id="chat-blocked-text"></span> <button type="button" id="chat-fix" class="link-button">Go to Connections</button></p><div id="chat-transcript"></div><button type="button" id="chat-jump" class="jump-latest" hidden>↓ Jump to latest</button><form id="chat-form"><label for="chat-text">Your message</label><textarea id="chat-text" rows="3" maxlength="50000" placeholder="Ask anything…" aria-describedby="chat-keys"></textarea><div class="actions"><button id="chat-send" class="primary">Send</button><button type="button" id="chat-stop" disabled>Stop</button></div><p id="chat-keys" class="subtle">Enter sends, Shift+Enter starts a new line.</p></form></section></div>`;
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
  $('#chat-blocked').hidden=!why;$('#chat-blocked-text').textContent=why;$('#chat-notice').textContent=notice;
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
 function start(){runner=new ChatRunner(chat,{generate,keyFor,isFree,onChange:render,onStream:stream});}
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
 const unexported=()=>chat.messages.length>0&&exported!==chat.messages.at(-1).id;
 function ask(){const dialog=$('#chat-dialog');return new Promise(resolve=>{dialog.addEventListener('close',()=>resolve(dialog.returnValue),{once:true});openModal(dialog,{fallback:()=>$('#chat-text')});});}
 $('#new-chat').onclick=async()=>{if(runner.active)return;if(unexported()){const choice=await ask();if(choice==='export')exportChat();else if(choice!=='discard')return;}
  if(chat.model)chosen=value(chat.model.provider,chat.model.model);readBudget();chat=blankChat(chat.budget);notice='';exported=null;openReasoning.clear();start();render();follower.jump(false);$('#chat-text').focus();};
 $('#chat-model').addEventListener('change',()=>{chosen=$('#chat-model').value;refreshModels();drawControls();});$('#chat-free-only').onchange=()=>{refreshModels();drawControls();};$('#chat-limit').oninput=()=>{limitTouched=true;};
 for(const id of ['#chat-cap','#chat-allocation'])$(id).oninput=()=>{readBudget();drawControls();};
 $('#chat-fix').onclick=()=>{document.dispatchEvent(new CustomEvent('open-view',{detail:'connections'}));$('#providers button')?.focus();};
 // Connections and agents change in other views, so the picker is refreshed whenever they do and on every visit.
 const refresh=()=>{refreshModels();drawControls();};for(const type of ['catalogs-changed','agents-changed'])document.addEventListener(type,refresh);document.addEventListener('view-changed',e=>{if(e.detail==='chat'){refresh();follower.update();}});
 addEventListener('beforeunload',e=>{if(runner.active||unexported()){e.preventDefault();e.returnValue='';}});
 start();render();
}
