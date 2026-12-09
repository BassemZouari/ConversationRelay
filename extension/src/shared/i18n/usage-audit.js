/* Conversation Relay i18n usage audit — opt-in, local-only, key-only telemetry. */
(()=>{'use strict';
const CONTROL='cs3:i18n-audit:control';
const PREFIX='cs3:i18n-audit:sample:';
const TTL=2*60*60*1000;
const INTERVAL=12000;
const MAX_KEYS=1800;
const allowed=/^(?:en|he|de|ru|es|fr|it|pl|th|pt_BR|id|tr|vi|zh_CN|zh_TW|hi|ja|ko|ar|fa)$/;
let control=null,active=false,entries=new Map(),dirty=false,timer=0,flushing=false;
let lastSaved=0,revision=0;
const randomId=()=>{
 try{return crypto.randomUUID()}catch(_e){return String(Date.now())+'-'+Math.random().toString(36).slice(2)}
};
const clientId=randomId();
// Each run has its own key: a new audit cannot overwrite earlier run data.
const sampleKey=runId=>PREFIX+runId+':'+clientId;
function valid(c){return c&&c.enabled===true&&typeof c.id==='string'&&/^[a-zA-Z0-9-]{8,90}$/.test(c.id)&&
  Number.isFinite(c.startedAt)&&Date.now()>=c.startedAt-60000&&Date.now()-c.startedAt<TTL&&c.expiresAt>Date.now()}
function setControl(c){
 const wasActive=active,oldId=control?.id;
 const next=valid(c);
 if(wasActive&&(!next||c.id!==oldId)&&c?.cleared!==true)void flush();
 control=c;active=!!next;
 if(!active&&timer){clearTimeout(timer);timer=0}
 if(!active||c?.id!==oldId){entries=new Map();dirty=false;revision++;}
}
function record(language,key,kind,sourceTextFallback){
 if(active&&!valid(control))setControl({...control,enabled:false});
 if(!active||!allowed.test(language)||typeof key!=='string')return;
 // Never capture interpolated values or unknown page/chat text.
 if(!Object.hasOwn(window.__CS3_I18N_PACKS?.[language]||{},key))return;
 if(!['exact','template','prefix','countdown','format'].includes(kind))return;
 if(entries.size>=MAX_KEYS&&!entries.has(language+'\u0000'+key))return;
 const index=language+'\u0000'+key;
 const previous=entries.get(index)||{language,key,count:0,methods:[],sourceTextFallback:false};
 previous.count=Math.min(previous.count+1,100000);
 if(!previous.methods.includes(kind))previous.methods.push(kind);
 previous.sourceTextFallback ||= Boolean(sourceTextFallback&&language!=='en');
 entries.set(index,previous);dirty=true;revision++;
 if(!timer)timer=setTimeout(()=>{timer=0;void flush()},INTERVAL);
}
async function flush(){
 if(flushing||!dirty||!control?.id)return;
 flushing=true;
 const runId=control.id,startedAt=control.startedAt,atRevision=revision;
 try{
  // Each context writes one record per audit run, avoiding cross-tab races.
  const now=Date.now();
  const sample={runId,createdAt:startedAt,updatedAt:now,localeKeys:[...entries.values()]};
  await chrome.storage.local.set({[sampleKey(runId)]:sample});
  if(revision===atRevision&&control?.id===runId)dirty=false;
  lastSaved=now;
 }catch(_e){/* optional telemetry must never affect UI or sending */}
 finally{flushing=false;if(dirty&&active&&!timer)timer=setTimeout(()=>{timer=0;void flush()},INTERVAL)}
}
async function initialize(){try{
 const c=(await chrome.storage.local.get(CONTROL))[CONTROL];setControl(c);
 }catch(_e){/* fail closed */}}
const onChange=(changes,area)=>{if(area==='local'&&changes[CONTROL])setControl(changes[CONTROL].newValue)};
chrome.storage.onChanged?.addListener(onChange);
window.addEventListener?.('pagehide',()=>{if(active)void flush()});
window.CS3_I18N_USAGE_AUDIT={record,get active(){return active},get bufferedKeys(){return entries.size},get lastSaved(){return lastSaved}};
void initialize();
})();
