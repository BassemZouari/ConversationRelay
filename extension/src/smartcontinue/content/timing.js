'use strict';
// SmartContinue-owned module (not vendor code). Timing mode, content side.
//
// Timing mode is an opt-in, per-conversation rule: "pause instead of
// continuing when the reply to a continuation took less than N seconds".
//
// This file only MEASURES. It never sends, writes storage, uses the network
// or authorizes anything. The worker (src/smartcontinue/engine/timing.js)
// turns the measurement into a veto: it can pause a newly scheduled
// continuation, never start or speed one up. Interrupted sampling increases
// uncertainty, and missing evidence remains unqualified.
//
// Ported from SmartContinue Timing RC3 (2.4.17 base, qualified offline
// 2026-12-01) and adapted to the 2.4.72 runtime and the owned recognizer.
// Injected after recognition.js (see engine/modules/02-content-probes.js);
// wired by one line in content-runtime.js. Hooks are listed in REPLACED.md.
(()=>{
 const F=window.__CS3ContentFactories=window.__CS3ContentFactories||{};

 // The measurement interval of ONE continuation attempt, bound to its origin
 // reply, the confirmed user turn and the next reply. Only intervals between
 // consecutive busy samples contribute to the lower bound. The upper bound
 // spans the last idle sample before generation to the first idle sample
 // after it, so the queue time before generation cannot look like work.
 function createTimingObserver({clock=()=>performance.now(),maxGapMs=5000,maxAgeMs=1800000}={}){
  let active=null,last=null,attempt=0;
  const audit=[];   // bounded metadata-only history for DEBUG; never used for decisions
  const note=(event,fields={})=>{audit.push({attempt,event,...fields});if(audit.length>32)audit.shift()};
  const rejectReasons=new Set(['superseded','conversation-changed','observation-gap','invalid-sample','unbound-user',
   'unbound-reply','origin-identity-lost','no-terminal-evidence','next-send','observer-error','click-threw','no-exact-user-confirmation',
   'generation-not-observed','idle-not-observed','send-unverified','user-unobserved-before-virtualization',
   'manual-input','manual-stop-or-retry','manual-submit','runtime-stopped']);
  const valid=v=>typeof v==='string'&&v.length>0&&v.length<=512;
  function cancel(reason){
   if(active){last={qualified:false,reason};note('rejected',{reason:rejectReasons.has(reason)?reason:'other'})}
   active=null;
  }
  function begin(conversation,origin){
   cancel('superseded');
   attempt++;
   if(!valid(conversation)||!valid(origin)){
    last={qualified:false,reason:'missing-origin-identity'};note('rejected',{reason:'missing-origin-identity'});return false;
   }
   const at=clock();
   if(!Number.isFinite(at))return false;
   active={conversation,origin,at,previous:at,start:at,busy:null,idle:null,busyMs:0,user:null,gaps:0};
   last=null;note('started',{identity:origin.startsWith('dom:')?'local-dom':'native'});return true;
  }
  function check(conversation){
   if(!active)return false;
   if(conversation!==active.conversation){cancel('conversation-changed');return false}
   const now=clock();
   if(!Number.isFinite(now)||now<active.previous||now-active.at>maxAgeMs){
    cancel('observation-gap');return false;
   }
   if(now-active.previous>maxGapMs){
    active.gaps++;
    note('sampling-gap',{gapMs:Math.round(now-active.previous)});
   }
   active.previous=now;return true;
  }
  function sample(conversation,busy){
   if(!check(conversation))return;
   if(typeof busy!=='boolean'){cancel('invalid-sample');return}
   if(busy){
    if(active.busy!==null&&active.idle===null&&active.previous-active.busy<=maxGapMs)
     active.busyMs+=active.previous-active.busy;
    active.busy=active.previous;active.idle=null;
   }else if(active.busy===null)active.start=active.previous;
   else if(active.idle===null)active.idle=active.previous;
  }
  function confirm(conversation,origin,user){
   if(!check(conversation))return false;
   if(origin!==active.origin||!valid(user)||user===origin){cancel('unbound-user');return false}
   active.user=user;note('confirmed');return true;
  }
  function finish(conversation,origin,user,reply,terminal){
   if(!check(conversation))return last;
   if(origin!==active.origin||!active.user||user!==active.user||!valid(reply)||reply===user||reply===origin){
    cancel('unbound-reply');return last;
   }
   if(terminal!==true){cancel('no-terminal-evidence');return last}
   if(active.busy===null||active.idle===null){cancel(active.busy===null?'generation-not-observed':'idle-not-observed');return last}
   const verifiedAfterMs=active.previous-active.at;
   // After any sampling interruption the click and verified terminal are
   // still outer bounds. Never credit the unobserved gap as busy time.
   last={qualified:true,lowerMs:active.busyMs,upperMs:active.gaps?verifiedAfterMs:active.idle-active.start,verifiedAfterMs};
   note('qualified',{lowerMs:last.lowerMs,upperMs:last.upperMs,verifiedAfterMs:last.verifiedAfterMs});
   active=null;return {...last};
  }
  const decision=(threshold,reason,qualified)=>note('worker-observation',{
   thresholdMs:Number.isFinite(threshold)?threshold:0,
   decision:['short','unknown','threshold-overlap'].includes(reason)?reason:reason===null?'scheduled':'other',
   qualified:qualified===true});
  return Object.freeze({begin,sample,confirm,finish,cancel,decision,
   audit:()=>audit.map(x=>({...x})),result:()=>last?{...last}:null,
   binding:()=>active?{conversation:active.conversation,origin:active.origin}:null});
 }

 const CAPTIONS=Object.freeze({
  short:'Paused by Timing: short reply',
  unknown:'Paused by Timing: reply duration not measured',
  'threshold-overlap':'Paused by Timing: reply duration uncertain'});
 F.scTimingObserver=createTimingObserver;
 F.scTimingCaption=reason=>typeof reason==='string'&&Object.hasOwn(CAPTIONS,reason)?CAPTIONS[reason]+' · Resume to continue':'';

 // Runtime adapter. A generation with a matching visible user turn qualifies
 // only after the worker's existing delivery transaction consumed its origin.
 F.scTiming=function scTiming(deps){
  const {conversation,messages,messageRole,messageText,messageId,turnAnchor,timingTurnText,generationProbe,editor,lifecycle,signature,postClickGeneration}=deps;
  const observer=createTimingObserver();
  const EARLY_USER_BIND_MS=9000;
  // Identity: the recognizer's native message id when there is one; otherwise
  // a token local to this document, bound to the same evidence node and
  // readable body. New transcript UI outside the reply cannot change it.
  // The representative wrapper can change when a following turn mounts. Never
  // used for signatures, claims, replay or Send authorization.
  const domTokens=new WeakMap();let domSequence=0;
  const timingId=el=>{
   if(!el?.isConnected)return '';
   const native=typeof messageId==='function'?messageId(el):'';
   if(native&&native.length<=256&&!/[|\s]/.test(native))return 'id:'+native;
   const role=messageRole(el);
   if(role!=='assistant'&&role!=='user')return '';
   const text=role==='assistant'?timingTurnText(el):messageText(el),conv=conversation(),anchor=turnAnchor?.(el);
   if(!text||!conv||!anchor?.isConnected)return '';
   const known=domTokens.get(anchor);
   if(known&&known.role===role&&known.text===text&&known.conv===conv)return known.token;
   const token='dom:'+(++domSequence);
   domTokens.set(anchor,{role,text,conv,token});
   return token;
  };
  const alive=()=>!lifecycle?.stopped;
  let sampler=null,signals=null,attemptContext=null,lastEvidence=null,lastDeliveredReply=null;
  const stopSampler=()=>{
   if(sampler!==null){clearInterval(sampler);sampler=null}
   signals?.disconnect();signals=null;
  };
  const cancel=reason=>{attemptContext=null;observer.cancel(reason);stopSampler()};
  // Sample generation while (and only while) an attempt is measured, so the
  // measurement does not depend on how often the vendor check loop runs.
  const sample=()=>{
   if(!alive()){cancel('runtime-stopped');detach();return}
   if(!observer.binding()||!attemptContext?.clicked){if(!observer.binding())stopSampler();return}
   try{
    const g=generationProbe(),busy=g.stopControls>0||g.streamingMarkers>0;
    if(busy&&!attemptContext.userId)bindUser();
    observer.sample(conversation(),busy);
    if(!observer.binding())stopSampler();
   }catch(_e){cancel('observer-error')}
  };
  const originIndex=(turns,origin)=>{
   const matches=turns.filter(n=>messageRole(n)==='assistant'&&timingId(n)===origin);
   return matches.length===1?turns.indexOf(matches[0]):-1;
  };
  // Capture the user turn at the first positive ordered observation. Later
  // evidence is bound to this turn, even when the previous reply is recycled.
  function bindUser(turns=messages()){
   const binding=observer.binding(),ctx=attemptContext;
   if(!binding||!ctx?.clicked||ctx.userId)return;
   const index=originIndex(turns,binding.origin);
   const user=turns.findLast(turn=>messageRole(turn)==='user');
   if(!user||messageText(user).trim()!==ctx.phrase)return;
   const userId=timingId(user);
   if(!userId||ctx.previousUsers.has(userId))return;
   if(index>=0){
    if(turns[index+1]!==user)return;
   }else{
    // At generation start the UI can unmount all earlier turns in one
    // update. Require the live click witness, a newly observed exact user
    // turn and removal of the old anchor. A terminal-only scan cannot bind.
    // A scroll can remount a historical user/assistant pair with the same
    // prompt while the current reply is generating elsewhere in the chat.
    const tail=turns.at(-1),anchor=turnAnchor(tail);
    const streamingTurn=messageRole(tail)==='assistant'&&turns.at(-2)===user&&
     anchor?.closest?.('[data-message-role="assistant"][data-message-streaming]:not([data-message-streaming="false"]),[data-message-author-role="assistant"][data-is-streaming="true"]');
    if((tail!==user&&!streamingTurn)||ctx.originAnchor?.isConnected||performance.now()-ctx.clickAt>EARLY_USER_BIND_MS||
       generationProbe().stopControls<1||!postClickGeneration?.(binding.conversation,ctx.originSignature))return;
   }
   if(observer.confirm(binding.conversation,binding.origin,userId))ctx.userId=userId;
  }
  function deliveryWitness(claimToken){
   if(!claimToken||attemptContext?.claimToken!==claimToken)return null;
   try{
    bindUser();
    return {userId:attemptContext.userId||null};
   }catch(_e){cancel('observer-error');return null}
  }
  // React can replace a control, reuse the Send button as Stop, or finish a
  // whole stream between two background timer callbacks. Observe the actual
  // signal transitions while the attempt is live. Only the probe's present
  // state contributes evidence; mutation delivery time is not a server clock.
  const signalSelector='button,[data-message-streaming],[data-is-streaming],.result-streaming,[data-message-complete]';
  const signalChange=record=>{
   if(record.type==='attributes')return record.attributeName!=='class'||record.target.matches(signalSelector)||
    /(?:^|\s)result-streaming(?:\s|$)/.test(record.oldValue||'');
   return [...record.addedNodes,...record.removedNodes].some(n=>n.nodeType===1&&
    (n.matches(signalSelector)||n.querySelector(signalSelector)));
  };

  // Called immediately before the vendor clicks Send for a continuation.
  function beforeClick({authorizationType,conversation:conv,signature:originSignature,value,claimToken}){
   attemptContext=null;lastEvidence=null;lastDeliveredReply=null;
   // Resume-at and error-continue sends are not ordinary continuations.
   if(authorizationType!=='CS3_MARK_CLICKED'||!claimToken){cancel('next-send');return}
   try{
    const turns=messages(),origin=turns.at(-1);
    const matches=turns.filter(n=>messageRole(n)==='assistant'&&signature(n)===originSignature);
    if(matches.length!==1||matches[0]!==origin){observer.begin(conv,'');stopSampler();return}
    stopSampler();
    if(observer.begin(conv,timingId(origin))){
     const previousUsers=new Set(turns.filter(n=>messageRole(n)==='user').map(timingId));
     const previousReplies=new Set(turns.filter(n=>messageRole(n)==='assistant').map(timingId));
     attemptContext={originSignature,originAnchor:turnAnchor(origin),claimToken,phrase:value.trim(),userId:null,
      previousUsers,previousReplies,clicked:false,clickAt:null};
     if(typeof MutationObserver!=='undefined'){
      signals=new MutationObserver(records=>{
       if(!observer.binding())return;
       try{
        if(!attemptContext.userId&&records.some(record=>record.type==='childList'))bindUser();
        if(records.some(signalChange))sample();
       }catch(_e){cancel('observer-error')}
      });
      signals.observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeOldValue:true,
       attributeFilter:['data-testid','aria-label','disabled','data-message-streaming','data-is-streaming','data-message-complete','class']});
     }
     sampler=setInterval(sample,500);
    }
   }catch(_e){cancel('observer-error')}
  }
  function afterClick(){
   if(!attemptContext)return;
   attemptContext.clicked=true;
   attemptContext.clickAt=performance.now();
   sample();
  }
  // Called when the vendor is about to report a completed reply (`key`) to the
  // worker. Returns the evidence for exactly that reply, or null.
  function evidenceFor({key,conversation:conv,last,receipt,terminal}){
   try{
    if(conv!==conversation()){cancel('conversation-changed');return null}
    if(lastEvidence?.key===key&&lastEvidence.conversation===conv)return lastEvidence.evidence;
    const binding=observer.binding();
    if(!binding)return {qualified:false,reason:observer.result()?.qualified===false?observer.result().reason:'no-observed-send'};
    if(binding.conversation!==conv){cancel('conversation-changed');return null}
    const turns=messages(),i=originIndex(turns,binding.origin);
    // The origin reply itself (re-observed): not this attempt's reply yet.
    if(i>=0&&turns[i]===last)return null;
    bindUser(turns);
    const {claimToken,userId,originSignature,phrase,previousReplies}=attemptContext;
    const user=turns.at(-2),reply=turns.at(-1),replyId=timingId(reply);
    if(receipt?.claimToken!==claimToken||receipt.conversation!==conv||receipt.originSignature!==originSignature)
     observer.cancel('send-unverified');
    else if(!userId)observer.cancel(i<0?'user-unobserved-before-virtualization':'no-exact-user-confirmation');
    else if(messageRole(user)!=='user'||timingId(user)!==userId||messageText(user).trim()!==phrase||
       reply!==last||messageRole(reply)!=='assistant'||signature(reply)!==key||!replyId||previousReplies.has(replyId))
     observer.cancel('unbound-reply');
    else{
     if(terminal===true)lastDeliveredReply={conversation:conv,key,userId};
     sample();
     observer.finish(conv,binding.origin,userId,replyId,terminal===true);
    }
    const result=observer.result();
    const evidence=result?.qualified?{...result,claimToken,userId}:result;
    stopSampler();attemptContext=null;
    lastEvidence={key,conversation:conv,evidence};
    return evidence;
   }catch(_e){cancel('observer-error');return null}
  }
  function decision(snapshot,key,conv,evidence){
   try{
    const p=snapshot?.pending;
   if(p?.signature===key&&p.conversation===conv&&Number.isFinite(p.timingThresholdMs))
    observer.decision(p.timingThresholdMs,p.timingPause??null,evidence?.qualified===true);
   }catch(_e){}
  }

  // Any manual action during a measured attempt invalidates it: typing in the
  // composer, submitting, or Stop / Retry / Regenerate.
  const inComposer=target=>{const input=editor();return !!input&&(target===input||input.contains(target))};
  const listeners=[
   ['input',event=>{
    if(!alive()){detach();return}
    if(event.isTrusted&&inComposer(event.target)&&window.__CS3_OWNED_CONTINUATION_DRAFT?.phase!=='inserting'&&observer.binding())
     cancel('manual-input');
   }],
   ['keydown',event=>{
    if(!alive()){detach();return}
    if(event.isTrusted&&event.key==='Enter'&&!event.shiftKey&&!event.isComposing&&inComposer(event.target)&&
       !window.__CS3_OWNED_CONTINUATION_DRAFT&&observer.binding())cancel('manual-submit');
   }],
   ['click',event=>{
    if(!alive()){detach();return}
    if(!event.isTrusted||!observer.binding())return;
    if(event.target?.closest?.('button[data-testid="send-button"],form button[type="submit"]'))cancel('manual-submit');
    else if(event.target?.closest?.('button[data-testid="stop-button"],button[aria-label*="Stop" i],button[aria-label*="Regenerate" i],button[aria-label*="Retry" i],button[aria-label*="Try again" i]'))
     cancel('manual-stop-or-retry');
   }],
  ];
  function detach(){for(const [kind,listener] of listeners)document.removeEventListener(kind,listener,true);stopSampler()}
  for(const [kind,listener] of listeners)document.addEventListener(kind,listener,true);

  function followsDeliveredTurn(conv,key,user){
   return !!lastDeliveredReply&&lastDeliveredReply.conversation===conv&&lastDeliveredReply.key===key&&
    messageRole(user)==='user'&&timingId(user)===lastDeliveredReply.userId;
  }
  return Object.freeze({beforeClick,afterClick,deliveryWitness,evidenceFor,followsDeliveredTurn,decision,cancel,
   cachedFor:(key,conv)=>lastEvidence?.key===key&&lastEvidence.conversation===conv?lastEvidence.evidence:null,
   diag:()=>({active:observer.binding()?{origin:observer.binding().origin.startsWith('dom:')?'local-dom':'native'}:null,
    result:observer.result(),audit:observer.audit()})});
 };
})();
