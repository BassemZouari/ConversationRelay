'use strict';
// HANDOFF title carry: the NEW chat gets the SOURCE chat's title (for example a
// title the user renamed by hand) instead of ChatGPT's auto-generated one.
// Best effort and fully isolated: nothing here may change HANDOFF phase/outcome.
// ChatGPT auto-titles a chat after its first assistant reply and would overwrite
// an earlier rename, so the attempts are spread over time and each one first
// checks whether the auto title already exists. Bounded; never retries forever.
// v2.4.66: each attempt is scheduled by an in-memory timer (fast path while the worker is alive) AND a
// chrome.alarms backup that survives an MV3 worker suspension. The next attempt index is persisted on the
// transfer (titleCarry.next), so whichever fires first runs it and the other one is a no-op. A rename forced
// before ChatGPT's auto title existed is re-checked once more at +10 min (ChatGPT may overwrite it).
// v2.4.67: the open page keeps its OLD document.title after our PATCH, so a later HANDOFF from the renamed chat
// would read a stale auto title. cs3TitleCarryResolveTitle prefers the title already carried into this chat
// (unless the user renamed it by hand), and EVERY successful rename is re-checked once at +10 min.
const CS3_TITLE_CARRY_DELAYS_MS=[20000,60000,180000,600000];
const CS3_TITLE_CARRY_FORCE_FROM=2;              // from +180 s rename even without an auto title
const CS3_TITLE_CARRY_ALARM_PREFIX='cs3-title-carry:';
const CS3_TITLE_CARRY_ALARM_SLACK_MS=5000;       // a live worker's timer wins; the alarm is the backup
const CS3_TITLE_CARRY_MAX_LEN=200;
const CS3_TITLE_CARRY_INFLIGHT=new Set();        // transferId:attempt currently running in this worker life
// document.title ("X - ChatGPT" / "ChatGPT" / "New chat") -> real title or ''.
function cs3TitleCarryClean(raw){
 if(typeof raw!=='string')return '';
 const t=raw.replace(/\s*[-|]\s*ChatGPT.*$/i,'').replace(/\s+/g,' ').trim().slice(0,CS3_TITLE_CARRY_MAX_LEN);
 if(!t||/^(chatgpt|new chat|chatgpt conversation)$/i.test(t))return '';
 return t;
}
// Title to apply to a new chat. sourceConv may itself be the destination of an earlier transfer whose rename we
// applied; the open page still shows the stale auto title then, so prefer the carried title unless the page title
// is one we never saw ChatGPT generate (= the user renamed the chat by hand after our carry).
function cs3TitleCarryResolveTitle(handoffs,sourceConv,rawSourceTitle){
 const page=cs3TitleCarryClean(rawSourceTitle);
 let p=null;
 for(const r of Object.values(handoffs&&typeof handoffs==='object'?handoffs:{})){
  const c=r?.titleCarry;
  if(!r||r.destinationConversation!==sourceConv||!['applied','already'].includes(c?.status)||typeof c.title!=='string'||!c.title)continue;
  if(!p||(Number(c.at)||0)>(Number(p.titleCarry.at)||0))p=r;
 }
 if(!p)return page;
 const carried=p.titleCarry.title,seen=Array.isArray(p.titleCarry.autoTitles)?p.titleCarry.autoTitles:[];
 return page&&page!==carried&&seen.length&&!seen.includes(page)?page:carried;
}
// Injected into the destination page MAIN world. Returns only
// {ok,status,reason}; the session token never leaves this function.
async function cs3TitleCarryFromPage(destination,title,force){
 const route=/^\/c\/([0-9a-f-]{36})(?:\/|$)/i.exec(location.pathname);
 if(location.origin!=='https://chatgpt.com'||!route||route[1].toLowerCase()!==destination)
  return {ok:false,status:'failed',reason:'wrong-page'};
 async function call(method,path,headers,body,timeoutMs){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{
   const init={method,headers,credentials:'include',cache:'no-store',signal:controller.signal};
   if(body!==undefined){init.body=JSON.stringify(body);init.headers={...headers,'content-type':'application/json'}}
   const response=await fetch(path,init);
   let json=null;
   try{json=await response.json()}catch(_){}
   return {ok:response.ok,status:response.status,json};
  }catch(_){return {ok:false,status:0,json:null}}finally{clearTimeout(timer)}
 }
 let session=(await call('GET','/api/auth/session',{accept:'application/json'},undefined,9000)).json;
 let token=typeof session?.accessToken==='string'?session.accessToken:
  typeof session?.access_token==='string'?session.access_token:null;
 const sessionAccount=typeof session?.account?.id==='string'&&/^[0-9a-f-]{36}$/i.test(session.account.id)?session.account.id:null;
 session=null;
 if(!token)return {ok:false,status:'failed',reason:'session'};
 const headers={accept:'application/json',authorization:'Bearer '+token};
 const cookieId=(document.cookie.match(/(?:^|;\s*)_account=([0-9a-f-]{36})(?:;|$)/i)||[])[1];
 if(cookieId||sessionAccount)headers['ChatGPT-Account-Id']=cookieId||sessionAccount;
 const url='/backend-api/conversation/'+encodeURIComponent(destination);
 try{
  const read=await call('GET',url,headers,undefined,18000);
  if(!read.ok)return {ok:false,status:'failed',reason:'read-http-'+read.status};
  const current=typeof read.json?.title==='string'?read.json.title.trim():'';
  if(current===title)return {ok:true,status:'already',reason:'title-equal'};
  // No auto title yet = first reply not finished: a rename now would be overwritten.
  const untitled=!current||/^new chat$/i.test(current);
  if(!force&&untitled)return {ok:false,status:'pending',reason:'title-not-generated-yet'};
  if(location.pathname.indexOf('/c/'+destination)!==0)return {ok:false,status:'failed',reason:'page-moved'};
  const patch=await call('PATCH',url,headers,{title},18000);
  if(!patch.ok)return {ok:false,status:'failed',reason:'patch-http-'+patch.status};
  const verify=await call('GET',url,headers,undefined,18000);
  if(verify.ok&&typeof verify.json?.title==='string'&&verify.json.title.trim()!==title)
   return {ok:false,status:'failed',reason:'verify-mismatch'};
  return {ok:true,status:'applied',previous:current,reason:untitled?'patched-before-auto-title':verify.ok?'patched-verified':'patched-unverified'};
 }finally{token=null}
}
// Merge into the FRESH record (never a stale copy), fenced by phase + transferId.
async function cs3TitleCarryRecord(conv,transferId,patch){
 try{
  const fresh=(await read(HKEY,{}))[conv];
  if(!fresh||fresh.transferId!==transferId)return null;
  return await markHandoff(conv,'submitted',{titleCarry:{...(fresh.titleCarry||{}),...patch,at:Date.now()}},transferId);
 }catch(error){console.warn('[title-carry] record failed: '+(error?.message||error));return null}
}
// Entry point: called once the destination is verified. Idempotent per transfer.
function cs3TitleCarryAfterVerifiedHandoff(transfer,destination,tabId){
 try{
  if(!transfer?.transferId||!transfer.conversation||!Number.isInteger(tabId)||!cs3V2ValidConversation(destination))return;
  const c=transfer.titleCarry;
  if(['applied','already','skipped-no-title','failed'].includes(c?.status))return;
  const last=CS3_TITLE_CARRY_DELAYS_MS.length-1;
  const next=Math.min(Number.isInteger(c?.next)?c.next:0,last);
  // Already planned in this worker life (timer pending or running): the reconcile path calls this again.
  // (The passed transfer may be a stale copy, so this checks only in-memory state.)
  if([...CS3_TITLE_CARRY_INFLIGHT].some(k=>k.startsWith(transfer.transferId+':')))return;
  void cs3TitleCarrySchedule(transfer.conversation,transfer.transferId,destination,tabId,next)
   .catch(error=>console.warn('[title-carry] schedule failed: '+(error?.message||error)));
 }catch(error){console.warn('[title-carry] schedule failed: '+(error?.message||error))}
}
async function cs3TitleCarrySchedule(sourceConv,transferId,destination,tabId,attempt,fromAttempt=attempt-1,status='pending'){
 const wait=Math.max(1000,CS3_TITLE_CARRY_DELAYS_MS[attempt]-(fromAttempt>=0?CS3_TITLE_CARRY_DELAYS_MS[fromAttempt]:0));
 CS3_TITLE_CARRY_INFLIGHT.add(transferId+':planned:'+attempt);
 // Persist the plan first: the alarm handler has nothing else to go on after a worker restart.
 await cs3TitleCarryRecord(sourceConv,transferId,{status,planned:true,next:attempt,destination,tabId,
  dueAt:Date.now()+wait});
 setTimeout(()=>{void cs3TitleCarryAttempt(sourceConv,transferId,destination,tabId,attempt)
  .catch(error=>console.warn('[title-carry] failed: '+(error?.message||error)))},wait);
 try{await chrome.alarms.create(CS3_TITLE_CARRY_ALARM_PREFIX+sourceConv,{when:Date.now()+wait+CS3_TITLE_CARRY_ALARM_SLACK_MS})}
 catch(error){console.warn('[title-carry] alarm failed: '+(error?.message||error))}
}
async function cs3TitleCarryFinish(sourceConv,transferId,patch){
 await cs3TitleCarryRecord(sourceConv,transferId,{...patch,planned:false,next:null,dueAt:null});
 try{await chrome.alarms.clear(CS3_TITLE_CARRY_ALARM_PREFIX+sourceConv)}catch(_e){}
}
async function cs3TitleCarryAttempt(sourceConv,transferId,destination,tabId,attempt){
 const last=CS3_TITLE_CARRY_DELAYS_MS.length-1;
 const runKey=transferId+':run:'+attempt;
 if(CS3_TITLE_CARRY_INFLIGHT.has(runKey))return;   // timer and alarm both fired in one worker life
 CS3_TITLE_CARRY_INFLIGHT.add(runKey);
 try{
  const all=await read(HKEY,{});
  const h=all[sourceConv];
  if(!h||h.transferId!==transferId||h.destinationConversation!==destination)return;
  // Only the persisted next attempt may run; a late duplicate (timer vs alarm) is a no-op.
  if(h.titleCarry?.planned!==true||h.titleCarry.next!==attempt)return;
  const renamed=h.titleCarry.renamed===true;
  const title=cs3TitleCarryResolveTitle(all,sourceConv,h.sourceTitle);
  if(!title){await cs3TitleCarryFinish(sourceConv,transferId,{status:'skipped-no-title',reason:'source-title-empty',attempts:attempt});return}
  let status='failed',reason='unknown',previous='';
  try{
   const tab=await chrome.tabs.get(tabId).catch(()=>null);
   if(conversationFromUrl(tab?.url)!==destination){reason='destination-tab-not-on-destination'}
   else{
    const res=(await cs3ExecuteBoundPageScript({target:{tabId},world:'MAIN',timeoutMs:60000,
     func:cs3TitleCarryFromPage,args:[destination,title,attempt>=CS3_TITLE_CARRY_FORCE_FROM]}))?.[0]?.result;
    status=res?.status||'failed';reason=res?.reason||'no-result';
    if(typeof res?.previous==='string')previous=res.previous;
   }
  }catch(error){reason='inject-error:'+String(error?.message||error).slice(0,120)}
  const prior=Array.isArray(h.titleCarry.autoTitles)?h.titleCarry.autoTitles:[];
  const autoTitles=(previous&&previous!==title?[...prior.filter(t=>t!==previous),previous]:prior).slice(-5);
  const carry={title,autoTitles};
  if(attempt>=last){
   // Last attempt: a rename that already succeeded stays "applied" whatever this re-check finds.
   if(renamed){
    const rs=status==='already'?'recheck-intact':status==='applied'?reason:'recheck-failed:'+reason;
    await cs3TitleCarryFinish(sourceConv,transferId,{...carry,status:'applied',reason:rs,attempts:attempt+1});return;
   }
   if(status==='applied'||status==='already'){await cs3TitleCarryFinish(sourceConv,transferId,{...carry,status,reason,attempts:attempt+1});return}
   await cs3TitleCarryFinish(sourceConv,transferId,{...carry,status:'failed',reason,attempts:attempt+1});return;
  }
  // Every rename is re-checked once at the last attempt (ChatGPT may overwrite it later).
  const recheck=status==='applied';
  if(status==='already'||(status==='applied'&&!recheck)){
   await cs3TitleCarryFinish(sourceConv,transferId,{...carry,status,reason,attempts:attempt+1});return;
  }
  if(recheck){
   await cs3TitleCarryRecord(sourceConv,transferId,{...carry,status:'applied',renamed:true,reason,attempts:attempt+1});
   await cs3TitleCarrySchedule(sourceConv,transferId,destination,tabId,last,attempt,'applied');return;
  }
  await cs3TitleCarryRecord(sourceConv,transferId,{...carry,lastStatus:status,reason,attempts:attempt+1});
  await cs3TitleCarrySchedule(sourceConv,transferId,destination,tabId,attempt+1);
 }catch(error){console.warn('[title-carry] attempt failed: '+(error?.message||error))}
 finally{CS3_TITLE_CARRY_INFLIGHT.delete(runKey);CS3_TITLE_CARRY_INFLIGHT.delete(transferId+':planned:'+attempt)}
}
// Backup path: the worker was suspended and the in-memory timer is gone.
chrome.alarms.onAlarm.addListener(alarm=>{
 if(typeof alarm?.name!=='string'||!alarm.name.startsWith(CS3_TITLE_CARRY_ALARM_PREFIX))return;
 const conv=alarm.name.slice(CS3_TITLE_CARRY_ALARM_PREFIX.length);
 void (async()=>{
  const h=(await read(HKEY,{}))[conv];
  const c=h?.titleCarry;
  if(!c||c.planned!==true||!Number.isInteger(c.next)||!Number.isInteger(c.tabId)||typeof c.destination!=='string')return;
  if(Number.isFinite(c.dueAt)&&Date.now()<c.dueAt)return;   // stale/early alarm: the planned attempt is not due yet
  await cs3TitleCarryAttempt(conv,h.transferId,c.destination,c.tabId,c.next);
 })().catch(error=>console.warn('[title-carry] alarm attempt failed: '+(error?.message||error)));
});
