 'use strict';
// A passive independent recorder. Does not send ChatGPT prompts and cannot
// change continuation/HANDOFF state. No conversation text or URLs are recorded.
(()=>{
 try{window.__CS3NightTraceStop?.()}catch(_e){}
 window.__CS3NightTraceStarted=true;
 let active=true;
 const listeners=[];
 const on=(target,name,callback,options)=>{
  target.addEventListener(name,callback,options);
  listeners.push([target,name,callback,options]);
 };
 let lastSent=0,lastTick=Date.now(),lastStage='',lastMonitorAt=0;
 function status(){
  if(!active)return null;
  try{
   if(!chrome.runtime?.id){stop();return null}
   const s=window.__CS3_MONITOR_NOTICE_STATUS;
   return s?.version===chrome.runtime.getManifest().version?s:null;
  }catch(_e){stop();return null}
 }
 function report(kind,extra={}){
  const s=status();
  if(!s)return;
  const now=Date.now();
  const stage=typeof s.stage==='string'&&/^[a-z0-9-]{1,72}$/.test(s.stage)?s.stage:'';
  const payload={type:'CS3_NIGHT_TRACE',kind,visible:!document.hidden,focused:document.hasFocus(),
   stage,discarded:document.wasDiscarded===true,
   monitorAgeMs:Number.isFinite(s.at)?Math.max(0,now-s.at):null,...extra};
  lastSent=now;lastStage=stage;lastMonitorAt=s.at||lastMonitorAt;
  try{chrome.runtime.sendMessage(payload).catch(()=>{})}catch(_e){}
 }
 function onMonitor(){
  const s=status();if(!s)return;
  const stage=String(s.stage||'');
  if(stage!==lastStage&&Date.now()-lastSent>12000)report('monitor-stage');
 }
 on(window,'cs3:monitor-notice',onMonitor);
 const timer=setInterval(()=>{
  const now=Date.now(),gap=now-lastTick;lastTick=now;
  if(!status())return;
  if(gap>150000)report('timer-gap',{gapMs:gap});
  if(now-lastSent>=60000)report('content-heartbeat');
 },10000);
 for(const name of ['visibilitychange','freeze','resume','pageshow','pagehide']){
  on((name==='freeze'||name==='resume'||name==='visibilitychange'?document:window),name,()=>report(name==='visibilitychange'?'visibility':name));
 }
 on(window,'focus',()=>report('focus'));
 on(window,'blur',()=>report('blur'));
 if(document.wasDiscarded===true){
  // The monitor may initialize after this script: report once on first monitor event.
  on(window,'cs3:monitor-notice',()=>report('discarded-at-load'),{once:true});
 }
 function stop(){
  if(!active)return;
  active=false;
  clearInterval(timer);
  for(const [target,name,callback,options] of listeners)
   target.removeEventListener(name,callback,options);
  listeners.length=0;
  window.__CS3NightTraceStarted=false;
  if(window.__CS3NightTraceStop===stop)delete window.__CS3NightTraceStop;
 }
 window.__CS3NightTraceStop=stop;
})();
