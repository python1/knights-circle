// Chat mode: one person, one model. Messages have the same shape as a room's (a reply has a memberId, yours don't), so the budget, usage and export code is shared.
import {reserveTurn} from './memory.js';
import {isLocal} from './endpoints.js';
export const defaultLimit=provider=>isLocal(provider)?2048:1024;
export function blankChat(budget={}){return {id:crypto.randomUUID(),model:null,messages:[],budget:{cap:budget.cap??1,perTurn:budget.perTurn??.1,reserved:0}};}
// The conversation as the model sees it. Failed replies are left out, and messages in a row from one side are joined: many local chat templates insist on strict turns.
export function chatHistory(chat){
  const out=[];
  for(const m of chat.messages){if(!m.text.trim()||m.status==='error'||m.status==='streaming')continue;
    const role=m.memberId?'assistant':'user',last=out.at(-1);if(last?.role===role)last.content+=`\n\n${m.text}`;else out.push({role,content:m.text});}
  return out;
}
// An external agent gets this chat and nothing else: no Verified Memory, and it can't propose any.
export const chatGrants={transcript:'all',memory:false,propose:false};
export const agentSystem='This is a one-on-one chat with one person, not a room with other participants. The whole chat follows. Answer the latest message.';
export function describeChatSent(sent,to){const total=sent.of+1;return `Sent to ${to}: ${sent.trimmed?`the first message and the last ${sent.messages} of ${total} (trimmed to fit)`:total===1?'your message':`all ${total} messages in this chat`}, no Verified Memory.`;}
const MAX_CHARS=200000;
export class ChatRunner{
  /** isFree(model) says whether a reply reserves nothing. onChange: messages were added or finished. onStream: the current reply grew. */
  constructor(chat,{generate,keyFor=()=>undefined,isFree=()=>false,onChange=()=>{},onStream=()=>{}}){Object.assign(this,{chat,generate,keyFor,isFree,onChange,onStream});this.controller=null;}
  get active(){return !!this.controller;}
  stop(){this.controller?.abort();}
  // Everything that can refuse a message is checked before it joins the chat, so a refused one stays in the text box.
  allocate(extra,maxTokens){
    const c=this.chat;if(this.active)throw new Error('Wait for the reply, or stop it first.');if(!c.model)throw new Error('Choose a model first.');
    if(!Number.isInteger(maxTokens)||maxTokens<1||maxTokens>32768)throw new Error('Output limit must be a whole number from 1 to 32,768.');
    if(c.messages.reduce((n,m)=>n+m.text.length,extra)>MAX_CHARS)throw new Error('This chat has reached its safety limit. Export it and start a new chat.');
    reserveTurn(c,c.model,this.isFree(c.model),{zeroCap:'This chat’s cap is $0, so only free models can reply. Raise the cap, or start a new chat with a free model.',capReached:'Chat allocation cap reached. No request was sent. Raise the cap to continue.'});
  }
  async send(text,maxTokens){const said=text.trim();if(!said)throw new Error('Write a message first.');this.allocate(said.length,maxTokens);
    this.chat.messages.push({id:crypto.randomUUID(),speaker:'You',text:said,status:'complete',at:Date.now()});await this.reply(maxTokens);}
  retryable(m){return !this.active&&m.status==='error'&&this.chat.messages.at(-1)===m;}
  async retry(maxTokens){const m=this.chat.messages.at(-1);if(!m||!this.retryable(m))return;this.allocate(0,maxTokens);this.chat.messages.pop();await this.reply(maxTokens);}
  async reply(maxTokens){
    const c=this.chat,{provider,model,label}=c.model,messages=chatHistory(c),controller=this.controller=new AbortController();
    const reply={id:crypto.randomUUID(),memberId:'model',speaker:label||model,text:'',status:'streaming',at:Date.now(),usage:{}};c.messages.push(reply);this.onChange();
    try{
      for await(const event of this.generate({provider,model,key:this.keyFor(provider),messages,maxTokens,signal:AbortSignal.any([controller.signal,AbortSignal.timeout(provider==='eureka'?180000:120000)])})){
        if(event.sent)reply.sent=event.sent;if(event.provenance)reply.provenance=event.provenance;if(event.usage)Object.assign(reply.usage,event.usage);
        if(event.reasoning)reply.reasoning=(reply.reasoning||'')+event.reasoning;if(event.text)reply.text+=event.text;
        if(reply.text.length>250000)throw new Error('Response exceeded the safety limit.');this.onStream(reply);}
      if(!reply.text.trim())throw new Error(reply.reasoning?'This model spent its output limit on reasoning before answering. Raise the output limit, then retry.':'This model returned no text. Retry, or start a new chat with another model.');
      reply.status='complete';
    }catch(e){if(controller.signal.aborted)reply.status='interrupted';else{reply.status='error';reply.error=e.name==='TimeoutError'?'The model took too long to answer. Retry, or start a new chat with another model.':e.message;}}
    finally{this.controller=null;this.onChange();}
  }
}
