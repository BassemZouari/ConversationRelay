'use strict';
// Context Engine v2: conservative, deterministic user-setting ledger.
// This module never reads storage, navigates, authorizes Send, or invents summaries.
(()=>{
 const clean=x=>String(x??'').replace(/\r/g,'').replace(/\s+/gu,' ').trim();
 const canonKey=x=>clean(x).toLocaleLowerCase().replace(/[\u200e\u200f\u202a-\u202e]/gu,'')
  .replace(/[.,!?…:;()"'״׳]/gu,'').replace(/[־–—_\-]+/gu,' ').replace(/\s+/gu,' ').trim();
 const directivePattern=/(?:^|\n)\s*(?:please\s+)?(?:set|change|update|switch)\s+(?:the\s+)?([a-z][a-z0-9 _-]{2,64}?)\s+to\s+([^\n]{1,150})\s*(?=\n|$)/iu;
 const hePattern=/(?:^|\n)\s*(?:בבקשה\s+)?(?:הגדר|הגדירי|קבע|קבעי|שנה|שני|עדכן|עדכני|החלף|החליפי)\s+(?:את\s+)?([\p{L}\p{N} _־-]{3,70}?)\s+ל[־\s]?([^\n]{2,150})\s*(?=\n|$)/u;
 function setting(text){
  const value=String(text??'');
  // Evidence inference is allowed only on a short standalone user instruction;
  // never parse quoted blocks or whole pasted documents as authoritative policy.
  if(value.length>260||/```|^\s*>/m.test(value))return null;
  const match=directivePattern.exec(value)||hePattern.exec(value);
  if(!match)return null;
  const key=canonKey(match[1]);
  const v=clean(match[2]).replace(/[.!…;]+$/gu,'').trim();
  if(key.length<3||key.length>65||v.length<1||v.length>140||/\b(?:and|then)\s+(?:send|post|delete)\b/i.test(v))return null;
  // Remember the exact source span. When this keyed setting is replaced,
  // other independent lines from the same user turn must not disappear.
  return {key,value:v,directiveStart:match.index,directiveEnd:match.index+match[0].length};
 }
 // A direct User turn may contain several independent SET lines. The old
 // single-match parser only indexed the first key, allowing a later update
 // of a sibling key to leave an obsolete value in the HANDOFF brief.
 // Parse bounded, standalone source lines, never fenced/quoted content.
 function settings(text){
  const raw=String(text??'');
  if(raw.length>1200||/```|^\s*>/m.test(raw))return [];
  const lines=raw.split(/\r?\n/u),found=[];
  for(const line of lines){
   const directive=setting(line);
   if(directive)found.push({...directive,sourceLine:line.trim()});
  }
  // Preserve the original strict whole-turn semantics for a lone SET.
  if(found.length<2){
   const one=setting(raw);
   return one?[{...one,sourceLine:raw.trim()}]:[];
  }
  return found;
 }
 // A revocation is recognized only when the User directly names a keyed setting.
 // These are not generic free-form policy cancellations: never guess which
 // historical sentence was meant or interpret an Assistant quote as consent.
 const englishRevocation=/(?:^|\n)\s*(?:please\s+)?(?:cancel|remove|delete|revoke|drop)\s+(?:the\s+)?(?:(?:setting|rule)\s+(?:for\s+)?)?([a-z][a-z0-9 _-]{2,64}?)\s+(?:setting|rule)\s*[.!…]?\s*(?=\n|$)/iu;
 const englishUnset=/(?:^|\n)\s*(?:please\s+)?unset\s+(?:the\s+)?(?:setting\s+(?:for\s+)?)?([a-z][a-z0-9 _-]{2,64}?)\s*[.!…]?\s*(?=\n|$)/iu;
 const hebrewRevocation=/(?:^|\n)\s*(?:בבקשה\s+)?(?:בטל|בטלי|הסר|הסירי|מחק|מחקי)\s+(?:את\s+)?(?:ההגדרה|הגדרת|הכלל|כלל)\s+([\p{L}\p{N} _־-]{3,70}?)\s*[.!…]?\s*(?=\n|$)/u;
 function revocation(text){
  const raw=String(text??'');
  if(raw.length>260||/```|^\s*>/m.test(raw))return null;
  const match=englishRevocation.exec(raw)||englishUnset.exec(raw)||hebrewRevocation.exec(raw);
  if(!match)return null;
  const key=canonKey(match[1]);
  if(key.length<3||key.length>65)return null;
  return {key,directiveStart:match.index,directiveEnd:match.index+match[0].length};
 }
 // A short turn with one keyed action keeps the original strict parser.
 // A longer (but bounded) turn can also contain one explicit standalone
 // keyed line alongside independent constraints; index that line separately
 // so a later edit or cancellation cannot leave its obsolete value behind.
 // Multiple keyed lines are always ordered as separate source events.
 function mixedKeyedActions(text){
  const raw=String(text??'');
  if(raw.length>1200||/```|^\s*>/m.test(raw))return [];
  const found=[];
  for(const line of raw.split(/\r?\n/u)){
   const set=setting(line);
   if(set){found.push({...set,kind:'set',sourceLine:line.trim()});continue;}
   const cancel=revocation(line);
   if(cancel)found.push({...cancel,kind:'revoke',sourceLine:line.trim()});
  }
  return found.length>=2||(found.length===1&&raw.length>260)?found:[];
 }
 // Free-form revocations require a literal quotation after an explicit
 // instruction/rule/policy label.  A pronoun, semantic near match or implied
 // negation cannot cancel a policy. Never parse Markdown quotes or code.
 const freeformEnglish=/(?:^|\n)\s*(?:please\s+)?(?:cancel|revoke|withdraw|remove)\s+(?:the\s+)?(?:instruction|rule|policy)\s*:\s*([^\n]{10,190})\s*(?=\n|$)/iu;
 const freeformHebrew=/(?:^|\n)\s*(?:בבקשה\s+)?(?:בטל|בטלי|הסר|הסירי)\s+(?:את\s+)?(?:ההוראה|הכלל|המדיניות)\s*:\s*([^\n]{10,190})\s*(?=\n|$)/u;
 const freeformCanon=x=>clean(x).replace(/^["'“”‘’«»]+|["'“”‘’«»]+$/gu,'').trim()
  .replace(/[.!?…;]+$/gu,'').trim().toLocaleLowerCase();
 const isDirectFreeformRule=text=>/^(?:never|always|do not|don't|only|please|keep|preserve|avoid|require|use|must)\b/iu.test(text)
  ||/^(?:אסור|לעולם|תמיד|אל\s|רק\s|בלי\s|שמור|שמרי|הקפד|הקפידי|אני מבקשת|אני מבקש)/u.test(text);
 function freeformCancellation(text){
  const raw=String(text??'');
  if(raw.length>260||/```|^\s*>/m.test(raw))return null;
  const match=freeformEnglish.exec(raw)||freeformHebrew.exec(raw);
  if(!match)return null;
  const original=clean(match[1]);
  const norm=freeformCanon(original);
  if(norm.length<10||norm.length>180||!isDirectFreeformRule(norm)||/\b(?:previous|above|earlier|that|this)\s+(?:rule|policy|instruction)\b/i.test(norm))return null;
  return {norm,original};
 }
 const sourceLines=text=>String(text??'').split(/\r?\n/u).map(x=>x.trim()).filter(Boolean);
 const lineEligible=(line)=>line.length>=10&&line.length<=190&&
  !/^(?:>|```|`|"|“|\[|#|\/\/)/u.test(line)&&isDirectFreeformRule(line);
 const isClarification=text=>/\b(?:instead of|rather than|no longer|from now on|correction|i changed|i meant)\b|(?:במקום|מעכשיו|מעתה|לא צריכה|לא צריך|לא צריכים|תיקון:|שיניתי|התכוונתי)/iu.test(String(text||''));
 const activeHasSource=(map,source)=>[...map.values()].some(v=>v.sourceRow===source);
 function buildState(turns,options={}){
  // The short brief receives evidence from the destination conversation and
  // older captured archives. A foreign archived User directive is historical
  // evidence, never authority to set, revoke or reactivate an active key.
  // Keep direct no-option ledger callers backward compatible.
  const destination=String(options?.conversation||'');
  const keyedAuthority=item=>{
   if(!destination)return true;
   const source=String(item?.sourceConversation||item?.conversation||'');
   if(source===destination)return true;
   return /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(source)&&
    item?.origin==='observed DOM in earlier verified HANDOFF chain, source conversation '+source;
  };
  const active=new Map(),revoked=new Map(),superseded=[],clarifications=[],inactiveSources=[],retained=[];
  const freeformRevoked=new Map(),freeformMasked=new Map(),freeformSuppressedCancels=new Set();
  const rows=Array.isArray(turns)?turns:[];
  for(let i=0;i<rows.length;i++){
   const item=rows[i];
   if(item?.role!=='User'||typeof item.text!=='string')continue;
   const authorized=keyedAuthority(item);
   const mixed=authorized?mixedKeyedActions(item.text):[];
   const parsed=authorized&&!mixed.length?settings(item.text):[];
   const singleCancel=authorized&&!mixed.length&&!parsed.length?revocation(item.text):null;
   const actions=mixed.length?mixed:parsed.length?parsed.map(x=>({...x,kind:'set'})):
    singleCancel?[{...singleCancel,kind:'revoke'}]:[];
   // A single explicit action in a long turn is also source-line based:
   // the entire source turn must not be replayed when that action changes.
   const multi=mixed.length>0;
   // Replaced or canceled directives can share a User turn with independent
   // instructions. Preserve only those independent source spans, verbatim.
   const retainOtherLines=(previous,reason='superseded')=>{
    const source=previous.sourceRow;
    const start=previous.directiveStart,end=previous.directiveEnd;
    if(Number.isInteger(start)&&Number.isInteger(end)&&start>=0&&end>start&&end<=source.text.length){
     const remaining=(source.text.slice(0,start)+source.text.slice(end)).trim();
     if(remaining.length>=2){
      retained.push({...source,sourceRow:source,text:remaining,
       evidenceSeed:String(source.evidenceSeed||source.role+'\u0000'+source.text)+'\u0000remaining-after-'+(reason==='superseded'?'setting':'revocation')+':'+previous.key,
       partialExcerpt:true,partialReason:reason});
     }
    }
   };
   // Process keyed SET and exact-key CANCEL operations in source order.
   // A whole mixed-action turn is never quoted as an active setting: each
   // directive has independent evidence and the remaining rules are retained.
   for(const action of actions){
    const candidate=multi?{...item,text:action.sourceLine,
     partialExcerpt:true,partialReason:'individual-setting',
     evidenceSeed:String(item.evidenceSeed||item.role+'\u0000'+item.text)+'\u0000keyed-action:'+action.kind+':'+action.key+':'+(action.value||'')}:item;
    if(action.kind==='set'){
     const priorRevocation=revoked.get(action.key);
     if(priorRevocation){
      inactiveSources.push(priorRevocation.sourceRow);
      if(!priorRevocation.multiSetting)retainOtherLines(priorRevocation,'revocation');
      revoked.delete(action.key);
     }
     const prev=active.get(action.key);
     if(prev){
      inactiveSources.push(prev.sourceRow);
      if(!prev.multiSetting)retainOtherLines(prev);
     }
     if(prev&&prev.value!==action.value){
      superseded.push({older:prev,newer:{...item,...action,sourceRow:item},key:action.key});
     }
     if(prev)active.delete(action.key);
     active.set(action.key,{...candidate,...action,sourceRow:item,multiSetting:multi});
    }else{
     // An unmatched cancellation cannot remove another exact key.
     const prior=active.get(action.key),oldRevocation=revoked.get(action.key);
     if(prior||oldRevocation){
      if(prior){
       inactiveSources.push(prior.sourceRow);
       if(!prior.multiSetting)retainOtherLines(prior,'revoked');
       active.delete(action.key);
      }
      if(oldRevocation){
       inactiveSources.push(oldRevocation.sourceRow);
       if(!oldRevocation.multiSetting)retainOtherLines(oldRevocation,'revocation');
      }
      revoked.set(action.key,{...candidate,...action,sourceRow:item,multiSetting:multi});
     }
    }
   }
   if(multi){
    // The original source turn contains line-scoped keyed actions, including
    // possibly an obsolete SET or CANCEL; never replay the entire turn through
    // the generic supporting-context or preferences selection.
    inactiveSources.push(item);
    const independent=sourceLines(item.text).filter(line=>!setting(line)&&!revocation(line)).join('\n');
    if(independent.length>=2)retained.push({...item,sourceRow:item,text:independent,
     evidenceSeed:String(item.evidenceSeed||item.role+'\u0000'+item.text)+'\u0000independent-of-mixed-keyed-actions',
     partialExcerpt:true,partialReason:'individual-setting'});
   }
   // A literal free-form cancellation is permitted only when its quoted
   // content exactly matches an earlier direct User directive in this same
   // source conversation.  A later direct restatement reactivates it.
   const sourceConversation=x=>String(x?.sourceConversation||x?.conversation||'');
   // The current chat may cancel a verbatim rule from a *verified inherited*
   // HANDOFF ancestor. A coincidentally identical rule in a foreign archive
   // is not authorization to cancel it. The builder assigns this origin only
   // to a source-marked inherited row with a valid conversation UUID.
   const inheritedFromHandoff=previous=>{
    const source=sourceConversation(previous);
    return /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(source)&&
     previous.origin==='observed DOM in earlier verified HANDOFF chain, source conversation '+source;
   };
   const sharesSourceOrInheritedChain=previous=>
    (sourceConversation(previous)&&sourceConversation(previous)===sourceConversation(item))||
    (sourceConversation(item)&&inheritedFromHandoff(previous));
   // The same source authority boundary used by exact-key settings must also
   // guard literal free-form cancellations. An unrelated archived user turn
   // cannot revoke instructions carried by an inherited HANDOFF chain.
   const cancellation=keyedAuthority(item)?freeformCancellation(item.text):null;
   if(cancellation){
    const older=rows.slice(0,i).filter(prev=>prev?.role==='User'&&typeof prev.text==='string'&&
     sharesSourceOrInheritedChain(prev)&&prev.text.length<=1200&&
     !/```|^\s*>/m.test(prev.text)&&sourceLines(prev.text).some(line=>
      lineEligible(line)&&freeformCanon(line)===cancellation.norm));
    if(older.length){
     for(const source of older){
      if(!freeformMasked.has(source))freeformMasked.set(source,new Set());
      freeformMasked.get(source).add(cancellation.norm);
     }
     const previousCancel=freeformRevoked.get(cancellation.norm);
     if(previousCancel)freeformSuppressedCancels.add(previousCancel);
     freeformRevoked.set(cancellation.norm,item);
    }
   }else if(keyedAuthority(item)&&item.text.length<=1200&&!/```|^\s*>/m.test(item.text)){
    // A user can restate an exact, canceled rule alongside independent
    // instructions. A one-line-only check left an obsolete cancellation
    // visible next to its newer, active replacement. Treat only literal,
    // standalone directive lines as restatements; never guess synonyms.
    // The new statement must be from the cancellation's source conversation
    // or a later observed turn in that cancellation's verified HANDOFF chain.
    // Unrelated archived text cannot silently reactivate a revoked rule.
    const canReactivate=prior=>{
     const earlier=sourceConversation(prior),current=sourceConversation(item);
     return !!earlier&&!!current&&(earlier===current||
      (inheritedFromHandoff(prior)&&
       (item.origin==='current visible source DOM'||inheritedFromHandoff(item))));
    };
    for(const line of sourceLines(item.text)){
     if(!lineEligible(line))continue;
     const norm=freeformCanon(line),prior=freeformRevoked.get(norm);
     if(prior&&canReactivate(prior)){
      freeformSuppressedCancels.add(prior);
      freeformRevoked.delete(norm);
     }
    }
   }
   if(isClarification(item.text))clarifications.push(item);
  }
  // Suppress obsolete free-form lines from every presentation pathway, not
  // just RULES. Preserve unrelated lines as partial original evidence.
  const freeformRetained=[];
  for(const [source,removed] of freeformMasked){
   inactiveSources.push(source);
   const remaining=sourceLines(source.text).filter(line=>!removed.has(freeformCanon(line))).join('\n');
   // Keyed-setting rows and existing partial retained rows will be masked
   // when displayed, so do not add an extra duplicate excerpt.
   if(remaining.length>=2&&!activeHasSource(active,source)&&!retained.some(r=>r.sourceRow===source)){
    freeformRetained.push({...source,sourceRow:source,text:remaining,
     partialExcerpt:true,partialReason:'freeform-revoked',
     evidenceSeed:String(source.evidenceSeed||source.role+'\u0000'+source.text)+'\u0000remaining-after-freeform-revocation'});
   }
  }
  for(const row of freeformSuppressedCancels)inactiveSources.push(row);
  // Keep the complete explicitly keyed setting ledger. The short brief's
  // section budget, rather than an arbitrary eight-key cap, decides which
  // source quotations can be displayed. Superseded rows remain excluded.
  return {active:[...active.values()],revoked:[...revoked.values()],freeformRevoked:[...freeformRevoked.values()],
   freeformMasked,freeformRetained,freeformSuppressedCancels,superseded:superseded.slice(-5),inactiveSources,
   retained:retained.reverse(),clarifications:clarifications.slice(-7)};
 }
 globalThis.__CS3_BETA_BUILD_STATE=buildState;
})();
