'use strict';
// Isolated evidence-only factory. No send authorization and no persistent state.
(()=>{
 window.__CS3ContentFactories=window.__CS3ContentFactories||Object.create(null);
 window.__CS3ContentFactories.autoContinueReceipt=({state,messageRole,messageText,signature,editor,editorValue})=>{
 function clickedTranscriptReceipt(pending,history,phrase,conv){
  const probe={status:'not-evaluated',turns:Array.isArray(history)?history.length:0,
   originMatch:'none',continuationMatches:0,orderedMatches:0};
  const done=(receipt,status)=>{probe.status=status;state.clickedReconciliationProbe=probe;return receipt;};
  if(pending?.phase!=='clicked'||!pending.claimedAt||pending.conversation!==conv ||
     !Array.isArray(history)||history.length<3||!phrase)return done(null,'invalid-claim-or-history');
  const originSignature=pending.signature;
  if(typeof originSignature!=='string'||!originSignature.startsWith(conv+'|'))return done(null,'origin-signature-invalid');
  const first=originSignature.indexOf('|'),second=originSignature.indexOf('|',first+1);
  const third=originSignature.indexOf('|',second+1);
  if(second<0||third<0)return done(null,'origin-signature-malformed');
  const originalLength=Number(originSignature.slice(second+1,third));
  const originalBody=originSignature.slice(third+1);
  // Stored signatures contain the first and last 160 characters, separated by
  // one pipe. Original answers can themselves contain pipes; anchoring the
  // two ends is intentional. Never compare the joined excerpt as full text.
  const normalize=t=>String(t||'').replace(/[\u200b-\u200d\ufeff]/g,'')
   .replace(/\u00a0/g,' ').replace(/\s+/g,' ').trim();
  const head=normalize(originalBody.slice(0,160));
  const tail=normalize(originalBody.slice(-160));
  const expected=normalize(phrase);
  // Exact user-message surface when a turn wrapper also includes Copy tools.
  const userText=m=>{
   let inner=null;
   try{inner=m.querySelector?.('.whitespace-pre-wrap,[data-testid="user-message"],'+
    '[class*="user-message-bubble"]');}catch(_e){}
   return normalize(inner?messageText(inner):messageText(m));
  };
  const anchors=m=>{
   if(messageRole(m)!=='assistant')return '';
   if(signature(m)===originSignature)return 'exact-signature';
   const text=normalize(messageText(m));
   if(!Number.isFinite(originalLength)||originalLength<192||head.length<100||text.length<150)return '';
   // Exact byte length was the v1.0.20 regression: the same visible answer
   // changes length on remount. Require long independent anchored excerpts.
   const starts=text.startsWith(head.slice(0,96));
   const ends=text.endsWith(tail.slice(-96)) ||
    text.lastIndexOf(tail.slice(-96))>=Math.max(0,text.length-360);
   const ratio=text.length/Math.max(1,originalLength);
   if(starts&&ends&&ratio>0.50&&ratio<1.65)return 'dual-anchor';
   // A trailing action/formatting change may invalidate the tail. A unique
   // 144-character lead AND similar body length AND the exact next user turn
   // and assistant reply are jointly required below. No prefix-only match on
   // short or heavily changed answers.
   if(head.length>=144&&text.startsWith(head.slice(0,144))&&ratio>=0.82&&ratio<=1.18)
    return 'strong-head-close-length';
   return '';
  };
  const matches=[];
  for(let i=0;i+2<history.length;i++){
   const method=anchors(history[i]);
   if(!method)continue;
   probe.originMatch=method;
   if(messageRole(history[i+1])!=='user'||userText(history[i+1])!==expected)continue;
   probe.continuationMatches++;
   if(messageRole(history[i+2])!=='assistant'||!normalize(messageText(history[i+2])))continue;
   matches.push({originIndex:i,userIndex:i+1,replyIndex:i+2,source:'ordered-transcript-post-click',method});
  }
  probe.orderedMatches=matches.length;
  // Do not resolve against multiple indistinguishable visible chains.
  if(matches.length!==1)return done(null,matches.length?'ambiguous-transcript':
   probe.originMatch!=='none'?'origin-visible-but-no-exact-continuation':'origin-not-matched');
  // A later unseen user turn or a live user draft must not be silently
  // attributed to this claim. The matched assistant should be the last
  // recognized assistant, including while it is actively streaming.
  const receipt=matches[0];
  if(history.slice(receipt.replyIndex+1).some(m=>messageRole(m)==='user'))
   return done(null,'later-user-turn-present');
  const input=editor();
  if(!input||editorValue(input).trim())return done(null,'composer-not-empty');
  probe.originMatch=receipt.method;
  return done(receipt,'verified-ordered-transcript');
 }
 return clickedTranscriptReceipt;
 };
})();
