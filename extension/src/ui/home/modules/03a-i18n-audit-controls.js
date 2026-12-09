/* Optional, local i18n key-usage audit controls; never Send/HANDOFF. */
(()=>{'use strict';
const BASE='cs3:i18n-audit:';
const CONTROL=BASE+'control',PREFIX=BASE+'sample:';
const ONE_HOUR=60*60*1000;
const $=id=>document.getElementById(id);
const toggle=$('i18nAuditToggle'),download=$('i18nAuditDownload'),clear=$('i18nAuditClear');
if(!toggle||!download||!clear)return;
let busy=false;
const getControl=async()=>(await chrome.storage.local.get(CONTROL))[CONTROL]||null;
const isActive=c=>c?.enabled===true&&c.expiresAt>Date.now()&&Date.now()-c.startedAt<2*ONE_HOUR;
function status(message){const el=$('debugCopyStatus');if(el)el.textContent=message;}
async function refresh(){try{toggle.textContent=isActive(await getControl())?'Stop i18n usage audit':'Start i18n usage audit'}catch(_e){toggle.textContent='Start i18n usage audit'}}
async function storageKeys(){
 if(typeof chrome.storage.local.getKeys==='function')return await chrome.storage.local.getKeys();
 return Object.keys(await chrome.storage.local.get(null));
}
async function samples(){
 const keys=(await storageKeys()).filter(k=>k.startsWith(PREFIX));
 if(!keys.length)return [];
 // Avoid reading unrelated extension data or large unrelated DEBUG reports.
 const items=await chrome.storage.local.get(keys);
 return keys.map(k=>items[k]).filter(x=>x&&typeof x.runId==='string'&&Array.isArray(x.localeKeys));
}
function summarize(data,runId){
 const merged=new Map();let inspected=0,lastAt=0;
 for(const sample of data){
  if(sample.runId!==runId)continue;
  inspected++;lastAt=Math.max(lastAt,Number(sample.updatedAt)||0);
  for(const row of sample.localeKeys.slice(0,2000)){
   if(!row||typeof row.key!=='string'||typeof row.language!=='string')continue;
   // Only aggregate static key names, never a dynamic variable's contents.
   const id=row.language+'\u0000'+row.key,old=merged.get(id)||{
    language:row.language,key:row.key,hits:0,methods:[],sourceTextFallback:false};
   old.hits+=Math.max(0,Math.min(100000,Number(row.count)||0));
   for(const v of row.methods||[])if(typeof v==='string'&&!old.methods.includes(v))old.methods.push(v);
   old.sourceTextFallback ||= row.sourceTextFallback===true;
   merged.set(id,old);
  }
 }
 return {schema:'chatsequel-i18n-key-usage-v1',version:chrome.runtime.getManifest().version,
  runId,capturedAt:new Date().toISOString(),lastSampleAt:lastAt?new Date(lastAt).toISOString():null,
  contexts:inspected,uniqueLanguageKeys:merged.size,
  warning:'Observed use does not prove other keys are unused. No messages, variable values or conversation identifiers collected.',
  keys:[...merged.values()].sort((a,b)=>a.language.localeCompare(b.language)||a.key.localeCompare(b.key))};
}
function saveJson(value){
 const blob=new Blob([JSON.stringify(value,null,2)+'\n'],{type:'application/json'});
 const url=URL.createObjectURL(blob);
 try{const anchor=document.createElement('a');anchor.href=url;anchor.download='Conversation-Relay-i18n-usage-'+Date.now()+'.json';anchor.click()}
 finally{setTimeout(()=>URL.revokeObjectURL(url),60000)}
}
async function withBusy(work){if(busy)return;busy=true;[toggle,download,clear].forEach(x=>x.disabled=true);
 try{await work()}catch(e){status('i18n audit: '+String(e?.message||e))}
 finally{busy=false;[toggle,download,clear].forEach(x=>x.disabled=false);await refresh()}}
toggle.addEventListener('click',()=>void withBusy(async()=>{
 const old=await getControl();
 if(isActive(old)){
  await chrome.storage.local.set({[CONTROL]:{...old,enabled:false,endedAt:Date.now()}});
  await new Promise(resolve=>setTimeout(resolve,350));
  status('i18n usage audit stopped. Export JSON to review observed keys.');
 }else{
  const id=Date.now().toString(36)+'-'+crypto.randomUUID();const now=Date.now();
  await chrome.storage.local.set({[CONTROL]:{enabled:true,id,startedAt:now,expiresAt:now+ONE_HOUR}});
  status('i18n usage audit started locally for one hour. Browse the extension and then export JSON.');
 }
}));
download.addEventListener('click',()=>void withBusy(async()=>{
 const current=await getControl();
 if(!current?.id){status('Start an i18n usage audit first.');return}
 const all=await samples(),report=summarize(all,current.id);
 saveJson(report);status('i18n usage audit JSON exported: '+report.uniqueLanguageKeys+' observed keys across '+report.contexts+' contexts.');
}));
clear.addEventListener('click',()=>void withBusy(async()=>{
 const now=Date.now(),old=await getControl();
 const keys=(await storageKeys()).filter(k=>k.startsWith(PREFIX));
 await chrome.storage.local.set({[CONTROL]:{enabled:false,id:old?.id||'',startedAt:now,expiresAt:now,endedAt:now,cleared:true}});
 if(keys.length)await chrome.storage.local.remove(keys);
 status('i18n audit data deleted locally.');
}));
chrome.storage.onChanged?.addListener((changes,area)=>{if(area==='local'&&changes[CONTROL])void refresh()});
void refresh();
})();
