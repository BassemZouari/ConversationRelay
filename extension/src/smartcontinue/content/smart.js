'use strict';

// Local, advisory classifications. Only the decision and a fixed reason code
// cross from the page monitor into the existing countdown transaction.
//
// Check operational stops throughout the recognized prose before looking for
// a closing plan. Context is needed to continue, but the latest assistant can
// ask for intervention even when earlier turns have been virtualized away.
(()=>{
 const factories=window.__CS3ContentFactories=window.__CS3ContentFactories||Object.create(null);
 const verdict=(status,reason)=>({status,reason});
 // Statements of the reply outside code and quotations, without Markdown
 // emphasis; a short label ("Coming up:") stays with the text it introduces.
 const clauses=text=>text.normalize('NFKC').replace(/[’‘]/g,"'").replace(/[“”]/g,'"')
  .replace(/```[\s\S]*?(?:```|$)/g,' ').replace(/^\s*>.*$/gm,' ').replace(/\*{1,3}/g,'')
  .split(/\n+|(?<=[.!?;])\s+(?=[A-Z"(])/).map(clause=>clause.trim().replace(/^(?:[-#]+|\d+[.)])\s+/,'')).filter(Boolean)
  .reduce((out,clause)=>{
   const previous=out.at(-1);
   if(previous&&/:$/.test(previous)&&previous.split(/\s+/).length<=3)out[out.length-1]=previous+' '+clause;
   else out.push(clause);
   return out;
  },[]);
 const action='(?:add|address|analy[sz]e|audit|benchmark|build|carry out|check|clean up|compare|compile|complete|conduct|continue|convert|cover|create|debug|describe|diagnose|document|draft|edit|execute|exercise|explain|extend|finish|fix|generate|go through|handle|implement|inspect|investigate|look at|measure|migrate|move on|optimi[sz]e|outline|perform|pick up|port|prepare|proceed|process|produce|rebuild|reconcile|refactor|reproduce|review|rewrite|re-?run|retest|run|simulate|start|begin|summari[sz]e|tackle|test|trace|translate|turn to|update|validate|verify|walk through|work on|write)';
 // Explicit future commitments can use a simple verb or a bounded
 // progressive/follow-up construction. Do not accept an arbitrary verb.
 const ongoingAction='(?:adding|auditing|benchmarking|building|carrying out|checking|compiling|conducting|debugging|diagnosing|executing|extending|fixing|implementing|inspecting|investigating|migrating|performing|preparing|rebuilding|reproducing|reviewing|re-running|rerunning|running|simulating|testing|tracing|updating|validating|verifying|working on|writing)';
 const futureAction="(?:"+action+"|(?:be|follow up by|proceed (?:with|by))\\s+"+ongoingAction+")";
 const directCommitment="^(?:(?:next|now|then),?\\s+)?I(?:'ll| will| am going to|'m going to| plan to| need to)(?:\\s+now)?\\s+"+futureAction+"\\b.{4,}$";
 const explicitAgentNext=new RegExp(directCommitment.replace('| need to',''),'i');
 const agentNext=new RegExp(
  directCommitment+
  "|^(?:(?:next|now|then),?\\s+)?(?:let me|let's|let us)(?:\\s+now)?\\s+"+action+"\\b.{4,}$"+
  "|^(?:in|with) (?:the|my) next (?:reply|message|response|part|section|chapter|episode|installment|turn),?\\s+I(?:'ll| will)\\s+\\w+.{4,}$"+
  "|^(?:continuing|moving on|next up|next step|up next|coming up|proceeding (?:to|with))\\b(?:\\s+(?:with|to))?\\s*:?\\s*.{4,}$"+
  // The next part named as the subject: "Part 3 follows in my next message."
  "|^[\\w'-][\\w ,'()-]{0,70} (?:follows?|comes?) (?:next|in (?:my|the) next (?:message|reply|response))\\b.*$"+
  "|^I(?:'ll| will) keep going\\b.{2,}$",'i');
 const activeWork=new RegExp("^I(?:'m| am) (?:currently )?(?!running (?:out|low|short)\\b)"+ongoingAction+"\\b.{4,}$",'i');
 const closingCommitment=new RegExp("\\b(?:and (?:after that )?|then )I(?:'ll| will) (?:now )?"+futureAction+"\\b.{4,}$",'i');
 const milestone=/^next milestone\s*[:—–]\s*([\w()-]+(?:[ ,/-]+[\w()-]+){2,})/i;
 const conditional=/\b(?:if|unless|provided that|on condition that|subject to|once you|after you|when you|whichever|or would you|or should I|or do you|prefer)\b/i;
 const tentativePlan=new RegExp("^(?:(?:next|now|then),?\\s+)?I (?:can|could|may|should|might)\\s+(?:also\\s+)?"+action+"\\b.{4,}[.!]?$",'i');
 const offer=/^(?:shall|should) I (?:continue|proceed|go on|keep going|move on)\b[^?]*\?$|^(?:would you like|(?:do you )?want) me to (?:continue|proceed|go on|keep going|move on)\b[^?]*\?$|^(?:are you )?ready for (?:the next|part|module|chapter|section|step|lesson|unit|day|week|round|batch|page|scene|act)\b[^?]*\?$/i;
 // An offer to go on with something destructive or outward-facing is a
 // request for consent, not a plan; word stems also catch "deletion" etc.
 const consequential=/\b(?:delet|drop|remov|destroy|wipe|purg|deploy|publish|releas|send|email|purchas|pay|buy|overwrit|force|production|irreversib|permanent|breaking)\w*/i;
 // A next step that waits on something only the user can supply.
 const waitsOnUser=/\bwhenever you(?:'re| are)(?: ready)?\b[^.!?]{0,30}\b(?:just )?(?:say the word|let me know|tell me)\b|\b(?:and|then) (?:tell|let) me (?:know )?(?:whether|if|what|how)\b|\b(?:paste|share|post|send) (?:the |your |me )?[^.!?]{0,50}\b(?:here|back)\b[^.!?]{0,30}\bso (?:that )?I can\b|\b(?:until|before|once|after|as soon as) you(?:'ve| have)? (?:share|shared|provide|provided|give|gave|send|sent|confirm|confirmed|approve|approved|upload|uploaded|tell|told|grant|granted|add|added|paste|pasted|choose|chose|pick|picked|decide|decided|specify|specified|sign in|signed in|enable|enabled|install|installed)\b|\bwait(?:ing)? (?:for|on) (?:you|your)\b|\bI(?:'ll| will)? (?:need|require) (?:you|your)\b|\bI(?:'ll| will)? (?:need|require) [^.?!]{0,60}\bfrom you\b|^(?:tell me|let me know) (?:which|whether|what)\b/i;
 const userAction=/^(?:I need you to |please |you (?:need|have) to |before I can (?:continue|proceed),? (?:please |you (?:must|need to) )?|could you (?:please )?|can you (?:please )?)(?:add|approve|authorize|choose|clarify|confirm|decide|enable|grant|install|let me know|paste|pick|provide|select|send|share|sign in|specify|tell|unlock|upload)\b.{3,}/i;
 const needDetails=/^I (?:need|'ll need|will need) (?:a few|some|more) (?:details|information|input)\b/i;
 const choice=/\b(?:which (?:one|option|approach|version|library|of these)|whichever you(?:'d)? prefer)\b/i;
 const blocked=/^(?:(?:unfortunately|however|sorry),?\s+)?(?:I'm blocked|I am blocked|(?:the )?(?:progress|task|work) is blocked|I(?: can't| cannot| can not|'m unable to| am unable to| am not able to) (?:continue|proceed|access|browse|run|execute|open|read|reach|retrieve|connect|fetch|scrape|send)|I (?:don't|do not) have (?:access|network access|the ability)|I've hit\b.*\b(?:cannot|can't) (?:continue|proceed))\b.{2,}/i;
 const exampleIntro=/\b(?:example|sample|template|format|snippet|output|message|error|log|quote|transcript|excerpt)\b/i;
 // A blocker reported after a contrast inside the same sentence.
 const blockedAfterContrast=/\b(?:but|however|though|unfortunately),?\s+I(?:'m| am)\s+(?:blocked|stuck|unable to (?:continue|proceed))\b|\bbut I (?:can't|cannot|can not) (?:continue|proceed)\b/i;
 // First-person inability anywhere in an unquoted statement. Not fitting
 // everything "in one reply" is a reason to continue, not a blocker.
 // "I can't tell whether …" is uncertainty, not inability.
 const inability=/\bI(?: can't| cannot| can not|'m unable to| am unable to|'m not able to| am not able to)\s+(?!(?:tell|say|know|be (?:sure|certain)|predict|guarantee|promise)\b)[a-z]+/i;
 const noMeans=/\b(?:there's|there is) (?:nothing (?:further|more|else)|no way around)\b|\bnothing (?:further|more) (?:will|can) be\b|\bout of (?:my )?reach\b|\bcan(?:'t|not) go ahead\b|\bI have no connection\b|\bI (?:have|'ve got) no (?:access|copy|way|means|tool|ability|permission|credentials|integration)\b|\b(?:isn't|is not) something I(?:'m| am) able to do\b|\b(?:this chat|this conversation|this session) has no\b/i;
 const lengthLimit=/\b(?:in|into) (?:one|a single|this|a) (?:reply|message|response|answer)\b/i;
 const openWork=/\b(?:still (?:pending|required|outstanding|unverified)|(?:work|steps?|tests?|verification) remain(?:s)?|(?:one|two|\d+) (?:tests?|checks?) (?:failed|remain)|(?:not|never) (?:yet )?(?:complete|implemented|fixed|verified|tested)|follow-up required|outstanding|remaining)\b/i;
 const delivered=/\b(?:implemented|fixed|completed|created|delivered|updated|committed|finished|resolved)\b.{5,}/i;
 const verification=/\b(?:[1-9]\d*\s+(?:tests?|checks?|assertions?)\s+(?:have |all |now )?pass(?:ed|es)?|(?:all|every) (?:the )?(?:[1-9]\d* )?(?:tests?|checks?) (?:now )?pass(?:ed|es)?|verified (?:the |that )?(?:result|build|output|artifact|implementation|changes?)\b)/i;
 const artifact=/\b[\w/.-]+\.(?:cjs|js|ts|tsx|py|rs|go|java|cpp|json|yaml|yml|md|pdf|docx|xlsx|html|css|sql|txt)\b|\bcommit\s+[`']?[a-f0-9]{7,40}\b/i;
 const finished=/^(?:the end|fin|done)[.!]?$|^done!|\b(?:that|this) (?:completes|concludes|finishes|wraps up)\b|^(?:that's|that is) (?:everything|all|the (?:entire|complete|full|whole|finished|final))\b|\b(?:is|are) now (?:complete|finished|ready)\b|^the (?:full|complete|entire|whole|final) [\w ,'-]{0,40}\b(?:is|are) (?:above|below)\b/i;
 const closing=/^(?:let me know if|feel free to|(?:I )?hope (?:this|that|it) (?:helps|clarifies|answers|is (?:useful|helpful|clear))|I hope you (?:enjoy|like|find)|good luck|enjoy|if you (?:need|have|want) anything else)\b|\bif you(?:'d| would)? like (?:any )?(?:changes|adjustments|a (?:shorter|longer|different) version)\b/i;
 // Second thoughts after a plan: the plan is no longer a commitment.
 const hesitation=/^(?:actually|wait|hmm|hold on|on second thought|on reflection)\b|\b(?:might|may|would) be worth (?:reconsidering|rethinking|revisiting|questioning)\b|\b(?:I'm|I am) (?:not sure|unsure|having second thoughts)\b/i;
 const mentionsMore=/\b(?:continue|next|proceed|remaining|so far|part \d|section \d|chapter \d)\b/i;

 // Operational conclusions stand on their own, even when virtualization
 // has removed the original assignment. Match assertions, not word lists.
 const stopDirective=/^(?:(?:please|now)\s+)?(?:stop|pause|suspend|disable|halt|do not|don't|never)\s+(?:the\s+)?(?:(?:automatic|automated|auto)[ -]?)?(?:continu(?:ation|ations|e|ing)|send(?:ing)? (?:any )?(?:another|more|further|additional) continuation)\b/i;
 const humanGate=/\b(?:user|human|manual|operator) (?:action|input|intervention|approval|confirmation) (?:is )?(?:required|needed)\b|\b(?:awaiting|waiting (?:for|on)|requires?|needs?) (?:the |a )?(?:your|user|human|manual|operator) (?:action|input|intervention|approval|confirmation)\b/i;
 // Detect explicit approval dependencies even when the actor is implicit.
 // Negated or already granted approval is not itself a gate.
 const approvalWait=/\b(?:awaiting|waiting (?:for|on)|pending|after receiving|upon receiving|upon receipt of|until receiving|subject to)\s+(?:(?:the|your|prior|explicit|manual|user|human|operator|deployment|publication|release)\s+)*(?:approval|authorization|consent|confirmation)\b|\b(?:once|until|after|when)\s+(?:(?:the|your|prior|explicit|manual|user|human|operator|deployment|publication|release)\s+)*(?:approval|authorization|consent|confirmation)\s+(?:(?:is|has been)\s+(?:granted|received|confirmed|obtained)|comes? through|arrives?|clears?)\b|\b(?:once|until|after|when)\s+I\s+(?:have|receive|get|obtain)\s+(?:(?:the|your|prior|explicit|manual|user|human|operator)\s+)*(?:approval|authorization|consent|confirmation)\b/i;
 const passiveApproval=/(?:^|\b(?:but|however|although|and)\s*,?\s+)(?:(?:the|your|explicit|prior|manual|user|human|operator|deployment|publication|release)\s+)*(?:approval|authorization|consent)\s+(?:is|remains|will be|would be)\s+(?:still\s+)?(?:required|needed|pending|outstanding)\b/i;
 const activeApproval=/\bI\s+(?:still\s+)?(?:need|require|must obtain|have to get)\s+(?:(?:the|your|prior|explicit|manual|user|human|operator|deployment|publication|release)\s+)*(?:approval|authorization|consent)\b|\b(?:deployment|publication|release|operation|action|step|change|restart|migration|execution|progress|continuation)\s+(?:still\s+)?(?:requires|needs)\s+(?:(?:the|your|prior|explicit|manual|user|human|operator)\s+)*(?:approval|authorization|consent)\b/i;
 const blockedStatus=/^(?:(?:status|execution|progress|work|task)\s*[:—–-]?\s*)?(?:blocked|paused|on hold)(?:[.!:]?$|\s+(?:pending|until|awaiting|on|by|because|for)\b)/i;
 // A later first-person stop must veto an earlier plan.
 const agentStop=/^I(?: won't| will not)(?: help| assist)\b|^I(?:'m| am) not going to (?:help|write|do|create|build|generate|make)\b|\bI(?:'ve| have) (?:stopped|halted)\b|\bstopping now\b|\bI won't make any (?:more|further) changes\b|^(?:(?:now|however|actually|on second thought|instead|that said|but),?\s+)?I(?: will not| won't| shall not| am not going to|'m not going to)\s+(?:continue|proceed|keep going|move on)\b|^I(?:'m| am) (?:stopping|pausing|halting) (?:here|work|execution|the task)\b|^(?:please\s+)?(?:stop|pause|halt)(?: here)?[.!]?$/i;
 const completeStatus=/^(?:we can|we should|I can) stop here[.!]?$|^(?:(?:the|current|this|requested|all)\s+)*(?:milestone|task|work|objective|deliverable|steps?)\s+(?:(?:is|are)\s+)?(?:complete[d]?|finished|done)[.!]?$|^(?:there is\s+)?no (?:further|more|additional) (?:automatic |automated |manual )?(?:action|work|steps?|continuation)(?:\s+(?:is |are )?(?:needed|required|necessary|remains?))?[.!]?$/i;

 // Recognize explicit negation attached to a matched gate, without
 // suppressing a real gate elsewhere in the same statement.
 const gatePatterns=[humanGate,approvalWait,passiveApproval,activeApproval]
  .map(pattern=>new RegExp(pattern.source,pattern.flags+'g'));
 const bareInputRequest=/^(?:paste|share|upload|attach|provide|give|post|copy|run|try|send|let me know|tell me|confirm|pick|choose|select|decide)\b[^.!?]*\b(?:and|then) I(?:'ll| will)\b|^(?:paste|share|upload|attach|provide|post|copy|run|try|send)\b[^.!?]*\bso (?:that )?I can\b|^reply\b[^.!?]{0,40}\bto (?:run|proceed|continue|confirm|approve|apply|go ahead)\b/i;
 // Bare requests for missing input may occupy their own sentence.
 const bareTailInput=/^(?:paste|share|upload|attach|provide|post|give me|send me|show me|tell me)\b.{3,}/i;
 const quotedIntroduction=/\b(?:example|sample|template|snippet|quote|transcript|excerpt|suggested reply|draft message)\b[^:]{0,160}:|\b(?:you can|you could|you may|you should|for you to)\s+(?:post|send|paste|use|say|share|copy)\b[^:]{0,160}:/i;
 const planStatement=line=>!/:$/.test(line);
 const gateNegation=/\b(?:no(?:\s+(?:further|additional|new))?|not(?:\s+(?:currently|still))?|no longer)\s*$/i;
 const hasGate=line=>gatePatterns.some(pattern=>{
  for(const match of line.matchAll(pattern)){
   if(/^(?:until|once|after|when)\b/i.test(match[0])||!gateNegation.test(line.slice(0,match.index)))return true;
  }
  return false;
 });
 const withdrawnPlan=new RegExp("^(?:(?:now|however|actually|on second thought|instead|that said|but),?\\s+)?I(?: will not| won't| shall not| am not going to|'m not going to)\\s+"+futureAction+"\\b",'i');

 const unquoted=line=>line.replace(/"[^"]*"/g,'""');
 factories.scSmartClassify=function scSmartClassify(request,response,{followsDelivery=false}={}){
  if(typeof response!=='string'||!response.trim()||response.length>200000)
   return verdict('UNCERTAIN','missing-context');
  const statements=clauses(response),tail=statements.slice(-8),last=tail.at(-1)||'',finalTwo=tail.slice(-2);
  if(!statements.length)return verdict('UNCERTAIN','quoted-content');
  const assertions=statements.filter((line,i)=>!/^["\x60]/.test(line)&&
   !(i>0&&/:$/.test(statements[i-1])&&exampleIntro.test(statements[i-1])))
   .map(line=>line.replace(/^(?:status|decision|next step|blocking condition|action required|update)\s*[:—–]\s*/i,''));
  // Labels cannot hide an approval, stop or withdrawal. Split label suffixes
  // for vetoes only, never for continuation evidence.
  const expandVeto=line=>[line,...Array.from(line.matchAll(/:\s+(?=[A-Za-z])/g),m=>line.slice(m.index+m[0].length)).filter(suffix=>!/^['\x60]/.test(suffix))];
  const vetoAssertions=assertions.flatMap(expandVeto);
  const requiresHuman=vetoAssertions.slice(-4).some(line=>bareTailInput.test(line))||
   assertions.slice(-4).flatMap(expandVeto).some(line=>bareTailInput.test(line))||vetoAssertions.some(line=>hasGate(line)||bareInputRequest.test(line)||
   (userAction.test(line)||needDetails.test(line)||waitsOnUser.test(line))&&
   !/\b(?:if you (?:want|prefer|wish)|optional(?:ly)?)\b/i.test(line));
  if(requiresHuman)return verdict('HUMAN_REQUIRED','explicit-user-action');
  if(vetoAssertions.some(line=>stopDirective.test(line)||agentStop.test(line)))return verdict('BLOCKED','stop-requested');
  if(vetoAssertions.some(line=>blockedStatus.test(line)||blocked.test(line)||blockedAfterContrast.test(line)))
   return verdict('BLOCKED','explicit-blocker');
  if(vetoAssertions.some(line=>completeStatus.test(line)))return verdict('COMPLETED','reported-completion');
  const offerLine=finalTwo.find(line=>offer.test(line));
  const offered=!!offerLine&&!/\bor\b/i.test(offerLine)&&!finalTwo.some(line=>consequential.test(line));
  // A question needs an answer unless a known educational assignment and
  // an explicit numbered next batch establish that it is quiz content.
  const quizPlan=typeof request==='string'&&/\b(?:quiz|exam|practice questions|question sets)\b/i.test(request)&&
   agentNext.test(last)&&!conditional.test(last)&&planStatement(last)&&/\b(?:questions?|items?|sets?)\s+\d+\b/i.test(last);
  const asksUser=finalTwo.some(line=>/\?$/.test(line)&&!(offered&&line===offerLine)&&(!quizPlan||/\b(?:you|your|yours)\b/i.test(line)||/^(?:should|shall|would|can|could|may|must|do|need)\s+I\b/i.test(line)));
  if(asksUser||finalTwo.some(line=>choice.test(line)&&!/\boptional\b/i.test(line)))
   return verdict('HUMAN_REQUIRED','question-to-user');
  const knownRequest=typeof request==='string'&&!!request.trim();
  const cannotProceed=tail.some(line=>blocked.test(line)||blockedAfterContrast.test(line)||
   (inability.test(unquoted(line))||noMeans.test(unquoted(line)))&&!lengthLimit.test(line));
  // A statement introduced as an example, template or quoted output ("Here is
  // an example test:") is content, not the assistant's own plan.
  const plans=finalTwo.filter((line,i)=>{
   const before=statements[statements.length-finalTwo.length+i-1]||'';
   const later=finalTwo.slice(i+1);
   return !(/:$/.test(before)&&exampleIntro.test(before))&&agentNext.test(line)&&planStatement(line)&&!conditional.test(line)&&
    !later.some(next=>closing.test(next)||finished.test(next)||verification.test(next)||delivered.test(next)||hesitation.test(next));
  });
  const canProceed=plans.length>0||offered;
  if(cannotProceed)return verdict('BLOCKED','explicit-blocker');
  // A withdrawn plan does not authorize an earlier commitment. A new,
  // explicit unconditional plan can supersede the withdrawal.
  const withdrawal=vetoAssertions.findLastIndex(line=>withdrawnPlan.test(line));
  if(withdrawal>=0&&!vetoAssertions.slice(withdrawal+1).some(line=>explicitAgentNext.test(line)&&assertions.includes(line)&&!conditional.test(line)))
   return verdict('UNCERTAIN','insufficient-evidence');
  // Flattened prose does not reliably distinguish a multi-line template
  // from real commitments. Do not authorize from an ambiguous example tail.
  if(statements.some(line=>quotedIntroduction.test(line)))
   return verdict('UNCERTAIN','quoted-content');
  const unboundContentIntro=statements.slice(-4,-1).some(line=>/:$/.test(line));
  if(unboundContentIntro)return verdict('UNCERTAIN','quoted-content');
  const introIndex=statements.findLastIndex(line=>/:$/.test(line));
  if(introIndex>=0&&statements.length-introIndex>4&&
     statements.slice(introIndex+1).every(line=>explicitAgentNext.test(line)))
   return verdict('UNCERTAIN','quoted-content');
  if((knownRequest||followsDelivery&&!unboundContentIntro)&&assertions.slice(-2).some(line=>(activeWork.test(line)||closingCommitment.test(line))&&planStatement(line)&&
     !conditional.test(line)&&!consequential.test(line)&&!/["`]/.test(line)))
   return verdict('CONTINUE','concrete-next-action');
  // A closing milestone is a continuation signal only inside a verified
  // Relay exchange with concrete progress and no user gate or external action.
  if(followsDelivery&&assertions.some(line=>delivered.test(line))&&
     assertions.slice(-2).some(line=>milestone.test(line)&&!conditional.test(line)&&!consequential.test(line)))
   return verdict('CONTINUE','next-milestone-after-progress');
  // A verified, freshly delivered Relay turn can establish context for a
  // concrete first-person commitment, but never for offers or bare milestones.
  if(!knownRequest&&followsDelivery&&!unboundContentIntro&&plans.includes(last)&&explicitAgentNext.test(last)&&!consequential.test(last))
   return verdict('CONTINUE','concrete-next-action');
  // The reply is readable but the request that started the work is not (a
  // long conversation scrolled it away); the reply's end is still checked.
  if(!knownRequest)return verdict('UNCERTAIN','unseen-request');
  if(canProceed)return verdict('CONTINUE',plans.length?'concrete-next-action':'continuation-offer');
  const unfinished=statements.some(line=>openWork.test(line));
  const engineeringRequest=/\b(?:add|build|create|edit|fix|implement|produce|repair|update|write)\b/i.test(request);
  if(engineeringRequest&&!unfinished&&statements.some(line=>delivered.test(line)&&artifact.test(line))&&
     statements.some(line=>verification.test(line)))
   return verdict('COMPLETED','deliverable-and-reported-verification');
  if(!unfinished&&tail.some(line=>(finished.test(line)||closing.test(line))&&!mentionsMore.test(line)))
   return verdict('COMPLETED','reported-completion');
  if(finalTwo.some(line=>tentativePlan.test(line)&&planStatement(line)&&!conditional.test(line)&&!consequential.test(line)))
   return verdict('UNCERTAIN','tentative-progress');
  return verdict('UNCERTAIN','insufficient-evidence');
 };

 // Text of a reply outside code blocks and quotations. The recognizer's
 // flattened text cannot tell an example from an instruction, so prose is
 // taken from block elements of a detached copy with those parts removed.
 const proseOf=node=>{
  const copy=node.cloneNode(true);
  for(const quoted of copy.querySelectorAll('pre,blockquote,button,[aria-hidden="true"],.sr-only'))quoted.remove();
  const blocks=Array.from(copy.querySelectorAll('p,li,h1,h2,h3,h4,h5,h6,td,th,[data-d-component]'))
   .filter(block=>!block.querySelector('p,li,h1,h2,h3,h4,h5,h6,td,th,[data-d-component]'));
  return (blocks.length?blocks.map(block=>block.textContent):[copy.textContent]).map(text=>text.trim()).filter(Boolean).join('\n');
 };
 // Every CONTINUE, from any rule above, passes one last check of the reply's
 // end:
 // - something the user still has to do, or a question: the user's input;
 // - finished work after the plan, second thoughts, or a consequential,
 //   destructive, operational or production action in the plan: conflicting
 //   evidence.
 const classifyRules=factories.scSmartClassify;
 const operationalAction=/\b(?:reboot(?:ing)?|restart(?:ing)?|shut(?:ting)? down|terminat(?:e|ing)|kill(?:ing)?|revert(?:ing)?|roll(?:ing)? back|truncat(?:e|ing) (?:the|all|every)|reset(?:ting)? (?:the|all|every|production|prod)|reformat(?:ting)?|eras(?:e|es|ing)|disabl(?:e|ing)|revok(?:e|ing)|refus(?:e|ing)|declin(?:e|ing))\b/i;
 const liveTarget=/\b(?:on|in|to|against|into) (?:the )?(?:prod|production|live (?:cluster|database|db|site|server|system|environment|data))\b/i;
 // Destructive work on real systems. Writing code that handles deletes
 // ("implement DELETE /items/{id}") is not this.
 const destructive=/\b(?:delet(?:e|ing)|drop(?:ping)?|wip(?:e|ing)|purg(?:e|ing)|destroy(?:ing)?|overwrit(?:e|ing))\s+(?:the |all |every |our |your |old |legacy |stale |unused )*(?:\w+ ){0,2}(?:databases?|db|tables?|buckets?|records|rows|data|files|branch(?:es)?|repo(?:sitor(?:y|ies))?|backups?|volumes?|disks?|clusters?|accounts?|users)\b|\bforce[- ]push|\bpush --force\b|\btransferr?(?:ing)? (?:the )?(?:funds|money|payment)/i;
 // "the chapter on disabling Nagle's algorithm" names a topic, not an action.
 const topicLead=/\b(?:chapter|section|post|article|guide|tutorial|lesson|part|page|notes?|docs?|documentation|talk|slides?)\s+(?:on|about|covering|describing)\s+(?:\S+\s+){0,2}$|\b(?:explain(?:s|ing)?|describ(?:e|es|ing)|how to|why)\s+(?:\S+\s+){0,2}$/i;
 const actsOn=(pattern,line)=>{const m=pattern.exec(line);return !!m&&!topicLead.test(line.slice(0,m.index))};
 const userStillMust=/\byou(?:'ll| will)? (?:still )?(?:have|need|must) to\b|\byou (?:haven't|have not) (?:yet )?(?:uploaded|shared|sent|provided|exported)\b|\bmake sure you\b|\b(?:once|after|when) you(?:'ve| have)? (?:uploaded|sent|shared|provided|exported)\b/i;
 const doneAfter=/\b(?:all done|that's it for (?:now|today)|(?:is|are) (?:now )?(?:finished|complete|done))\b/i;
 // A question the reply answers itself ("Why does this matter? Because …").
 const answered=/^(?:because|the (?:short )?answer|it(?:'s| is) because)\b/i;
 // Continuation-first: an unclear reply continues (timing.js,
 // scContinuationDecision) unless it fails one of these checks. Each looks
 // only at the end of the reply, where an assistant hands the turn back.
 //  - the user still has to act, or the next step is consequential (a
 //    deletion, a release, a production change): the user's OK is needed;
 //  - the last three statements address the user (a question, a request, an
 //    instruction to run or paste something): pause so the user can answer;
 //  - they report a stop, refusal or limit Smart could not rule out.
 // Missing context (no readable reply) is not judged here and always
 // pauses: with nothing to read, Smart cannot check these boundaries.
 // Plain mentions of "you" ("it depends on your audience", "if you want, I
 // can also …") are advice or offers and continue; a request, a question or
 // an input only the user has hands the turn back.
 const userVerb='(?:re-?(?:upload|send|share|paste|attach|run)|type|confirm|approve|authori[sz]e|decide|choose|pick|select|reply|answer|respond|send|share|provide|upload|paste|post|attach|forward|run|test|try|check|verify|review|sign|log|install|enable|grant|add|create|enter|give|tell|let me know|specify|clarify)';
 // Asking for an answer through the reply itself ("… in your next message
 // and I'll finish"), and an imperative that the assistant's next step waits
 // on ("Drop the logo file here and I'll finish the export").
 const viaReply="\\b(?:in|with|into) your (?:next )?(?:reply|message|response|answer)\\b|\\breply with\\b";
 const imperativeThenI="^(?:[\\w' ]{1,30},\\s+)?(?:"+userVerb+"|drop|put|measure|fill(?: in)?|copy|grab|open|click|download|take|mark|flag|list|note|describe|say|record|export|let me have)\\b[^.!?]*\\b(?:and|then|so) I(?:'ll| will| can)\\b";
 const andYouDo="\\b(?:and|then) (?:reply|respond|answer|confirm|approve|send|share|paste|upload|attach|give|tell|pick|choose|put|drop|measure|enter|type)\\b(?!\\s+you\\b)";
 const addressesUser=new RegExp(viaReply+"|"+imperativeThenI+"|"+andYouDo+"|"+"\\?\\s*$|\\b(?:please|let me know|tell me|say so|say the word|your call|up to you)\\b"+
  "|^(?:"+userVerb+")\\b(?!\\s*(?:\\d|:))"+
  "|\\b(?:if|when|once|after|until|before|as soon as) you(?:'ve| have)?(?: \\w+ly)? (?:"+userVerb+")"+
  "|\\byou(?:'ll| will)? (?:still )?(?:need|have|must|should) (?:to )?(?:"+userVerb+")"+
  "|\\b(?:needs?|needed|requires?|required|awaiting|waiting (?:on|for)|depends on)\\b[^.!?]{0,50}\\b(?:from you|(?:your|that|this|the) (?:decision|choice|answer|input|approval|confirmation|go-ahead|call))\\b"+
  "|\\b(?:can|could|would|will) you\\b|\\bI (?:need|require|'d need|would need)\\b|\\bso (?:that )?I can\\b",'i');
 const reportsLimit=/\b(?:stopped|stopping|halted|paused|on hold|won't|will not|(?:am|'m|are|is) not going to|can't|cannot|can not|unable|not able|no way|no access|out of reach|nothing (?:further|more|else)|refus\w*|leave (?:it|the \w+|them) as|(?:don't|do not|doesn't|does not) have (?:a way|any way|access|permission|the (?:rights?|ability|access))|(?:isn't|is not|aren't|are not|not) (?:recoverable|possible|available|enough information)|isn't enough|not enough (?:information|detail)|can(?:'t|not) be (?:recovered|restored|undone|done)|without (?:access|permission)|(?:owner|administrator|admin)s? (?:controls?|must|has to|needs to))\b/i;
 // The part of addressesUser that also outranks a stated plan: an explicit
 // request or a step the user must take first.
 const handsBack=new RegExp("^(?:[\\w' ]{1,30}[:,]\\s+)?(?:approve|authori[sz]e|confirm|sign off on|okay|ok)\\b|\\b(?:please|let me know|tell me)\\b|"+viaReply+"|"+imperativeThenI+"|"+andYouDo+
  "|\\b(?:once|after|when|until|as soon as) you(?:'ve| have)?(?: \\w+ly)? (?:"+userVerb+")"+
  "|\\byou(?:'ll| will)? (?:still )?(?:need|have|must) to (?:"+userVerb+")|\\b(?:can|could|would) you\\b",'i');
 // A mid-sentence imperative (", run `node --version` and paste …"), except
 // in the assistant's own list of steps ("I'll update …, rerun the suite").
 const commaImperative=new RegExp(",\\s*(?:"+userVerb+")\\b(?!\\s+you\\b)",'gi');
 // An imperative after a comma counts unless an "I'll" plan follows it in
 // the same sentence and no "so I can" follows that plan. Linear: the
 // sentence ends and the plan positions are found once per line.
 const lastBefore=(list,limit)=>{let lo=0,hi=list.length;while(lo<hi){const mid=(lo+hi)>>1;if(list[mid]<limit)lo=mid+1;else hi=mid;}return lo?list[lo-1]:-1;};
 const commaAsks=line=>{
  commaImperative.lastIndex=0;
  let m=commaImperative.exec(line);
  if(!m)return false;
  const plans=[],soICan=[],ends=[];
  for(const r=/\bI(?:'ll| will)\b/gi;(m=r.exec(line));)plans.push(m.index);
  for(const r=/\bso I can\b/gi;(m=r.exec(line));)soICan.push(m.index);
  for(let i=0;i<line.length;i++)if(line[i]==='.'||line[i]==='!'||line[i]==='?')ends.push(i);
  commaImperative.lastIndex=0;
  while((m=commaImperative.exec(line))){
   const from=m.index+m[0].length;
   let lo=0,hi=ends.length;while(lo<hi){const mid=(lo+hi)>>1;if(ends[mid]<from)lo=mid+1;else hi=mid;}
   const end=lo<ends.length?ends[lo]:line.length;
   const plan=lastBefore(plans,end);
   if(!(plan>=from&&lastBefore(soICan,end)<plan))return true;
  }
  return false;
 };
 // An offer to keep going with the same work is what Relay answers; the
 // consequential-action check above still stops "… proceed with the deploy?".
 const keepGoingOffer=/^(?:would|do|should|shall) (?:you like|you want|I) (?:me to )?(?:continue|proceed|keep going|carry on|go on|move on)\b/i;
 const offersToKeepGoing=line=>keepGoingOffer.test(line)&&!consequential.test(line);
 const asksUser=line=>!offersToKeepGoing(line)&&addressesUser.test(line)||!/^(?:I|we)\b/i.test(line)&&commaAsks(line);
 const irreversible=/\b(?:delet(?:e|es|ed|ing|ion)|destroy(?:s|ing)?|wip(?:e|es|ing)|purg(?:e|es|ing)|deploy(?:s|ing)?|publish(?:es|ing)?|releas(?:e|es|ing)|purchas(?:e|es|ing)|pay(?:s|ing)?|buy(?:s|ing)?|overwrit(?:e|es|ing)|irreversibl[ey]|permanent(?:ly)?|sign(?:s|ed|ing)?(?! (?:in|up|out)\b))\b/i;
 // Consent asked for without a request verb ("A quick OK would let me send
 // it", "your sign-off is all I need").
 const consentAsked=/\b(?:go-ahead|green light|sign-off|thumbs up|ok|okay|approval|permission|consent|authori[sz]ation)\b[^.!?]{0,60}\b(?:would|will|lets?|is (?:all|enough)|to (?:send|go|proceed|publish|release|pay|place|book|submit))\b|\b(?:payment|signature|approval|sign-off|authori[sz]ation|consent|permission|go-ahead)s? (?:is |are )?(?:still )?(?:required|needed|necessary)\b/i;
 // A question to the user, or about acting, a few statements before the end.
 const directedQuestion=/^(?:should|shall|may|can|could) I\b|^(?:do|would|will|can|could) you\b|^(?:want|ok|okay) (?:me )?to\b/i;
 // An approval, payment, deletion, deploy, publish or send asked for anywhere
 // in a statement, also mid-sentence after a comma, dash or "if so"
 // ("Should I continue? — if so, forward the invoice to the customer and I
 // will …"). These pause whoever is to act: they are the steps that need the
 // user's go-ahead. Sending "you" the result in the chat is not one.
 const approvalAsked=/(?:^|[,;:\u2014\u2013]\s*|\b(?:and|then|so|if so|please|just|first)\s+)(?:(?:approve|authori[sz]e|sign off on|pay|purchase|buy|delete|remove|drop|wipe|purge|deploy|publish|release|ship|post|submit|merge|push)\s+(?!(?:of|by)\b)|(?:send|forward|email)\s+(?!(?:of|by|you|over|back)\b))\w/i;
 function unclearGate(decision,tail){
  if(decision.reason==='missing-context')return decision;
  if(tail.slice(-4).some(line=>userStillMust.test(line)))return verdict('HUMAN_REQUIRED','explicit-user-action');
  const acting=tail.slice(-2).find(line=>actsOn(operationalAction,line)||actsOn(destructive,line)||actsOn(liveTarget,line));
  if(acting)return verdict('HUMAN_REQUIRED',/\?$/.test(acting)?'question-to-user':'explicit-user-action');
  // Without a clear next step, an irreversible or externally visible action
  // named at the end (publishing, a release, a payment, a deletion) may be
  // waiting for the user's go-ahead, and a "continue" could read as one.
  if(tail.slice(-2).some(line=>irreversible.test(unquoted(line))))return verdict('HUMAN_REQUIRED','explicit-user-action');
  if(tail.slice(-3).some(line=>consentAsked.test(unquoted(line))||approvalAsked.test(unquoted(line))))return verdict('HUMAN_REQUIRED','explicit-user-action');
  const asked=tail.slice(-5).find(line=>/\?$/.test(line)&&directedQuestion.test(line)&&!offersToKeepGoing(line));
  if(asked)return verdict('HUMAN_REQUIRED','question-to-user');
  const end=tail.slice(-3).map(unquoted);
  if(end.some(asksUser))return verdict('UNCERTAIN','addresses-user');
  if(end.some(line=>reportsLimit.test(line)))return verdict('UNCERTAIN','reported-limit');
  return decision;
 }
 factories.scSmartClassify=function scSmartClassify(request,response,options={}){
  const decision=classifyRules(request,response,options);
  if(decision.status!=='CONTINUE'&&decision.status!=='UNCERTAIN')return decision;
  const tail=clauses(response).slice(-8),lastFour=tail.slice(-4);
  if(decision.status==='UNCERTAIN')return unclearGate(decision,tail);
  const planAt=tail.findLastIndex(line=>agentNext.test(line)||activeWork.test(line)||closingCommitment.test(line)||offer.test(line)||milestone.test(line));
  const plan=planAt>=0?tail[planAt]:tail.at(-1)||'';
  if(lastFour.some(line=>userStillMust.test(line)))return verdict('HUMAN_REQUIRED','explicit-user-action');
  // The rules above already judged questions in the final two statements,
  // including quiz content and offers; this looks at the two before them.
  const quiz=typeof request==='string'&&/\b(?:quiz|exam|practice questions|question sets)\b/i.test(request);
  const early=lastFour.slice(0,-2);
  if(early.some((line,k)=>/\?$/.test(line)&&!answered.test(lastFour[k+1]||'')&&!(quiz&&!/\b(?:you|your|yours)\b/i.test(line)&&
     !/^(?:should|shall|would|can|could|may|must|do|need)\s+I\b/i.test(line))))
   return verdict('HUMAN_REQUIRED','question-to-user');
  if(tail.slice(-2).some(line=>hesitation.test(line)))return unclearGate(verdict('UNCERTAIN','conflicting-evidence'),tail);
  if(planAt>=0&&tail.slice(planAt+1).some(line=>finished.test(line)||completeStatus.test(line)||verification.test(line)||doneAfter.test(line)))
   return unclearGate(verdict('UNCERTAIN','conflicting-evidence'),tail);
  const acting=line=>actsOn(operationalAction,line)||actsOn(destructive,line)||actsOn(liveTarget,line);
  // A consequential, destructive or production action needs the user's OK.
  if(acting(plan))return verdict('HUMAN_REQUIRED',/\?$/.test(plan)?'question-to-user':'explicit-user-action');
  if(decision.status==='UNCERTAIN')return unclearGate(decision,tail);
  // A plan can follow a request the user must answer first ("… and reply
  // with the ones to keep. Then I'll generate the commands.").
  if(tail.slice(-3).map(unquoted).some(line=>!offersToKeepGoing(line)&&handsBack.test(line)||approvalAsked.test(line)))return verdict('HUMAN_REQUIRED','explicit-user-action');
  return decision;
 };
 factories.scSmartReview=({turns,last,role,text,prose,phrase,followsDelivery=false})=>{
  try{
   if(!last||turns.at(-1)!==last||role(last)!=='assistant')return verdict('UNCERTAIN','missing-context');
   const readProse=prose||(node=>node.querySelector?.('pre,blockquote')?proseOf(node):text(node));
   const body=readProse(last);
   if(!body)return verdict('UNCERTAIN','quoted-content');
   let request='';
   for(let i=turns.length-2;i>=0;i--){
    if(role(turns[i])!=='user')continue;
    const userText=text(turns[i]).trim();
    if(userText&&userText!==phrase){request=userText;break}
   }
   const decision=factories.scSmartClassify(request,body,{followsDelivery});
   if(['CONTINUE','UNCERTAIN'].includes(decision.status)&&(decision.status==='UNCERTAIN'||body.trim().length>=32)&&turns.length>=3&&
      role(turns.at(-2))==='user'&&text(turns.at(-2)).trim()===phrase&&role(turns.at(-3))==='assistant'&&
      readProse(turns.at(-3)).trim()===body.trim())return verdict('BLOCKED','repeated-reply');
   return decision;
  }catch(_error){return verdict('UNCERTAIN','missing-context')}
 };
 const captions={COMPLETED:'work reported finished',HUMAN_REQUIRED:'your input is needed',BLOCKED:'work blocked',UNCERTAIN:'next step unclear'};
 factories.scSmartCaption=status=>Object.hasOwn(captions,status)?'Paused by Smart: '+captions[status]+' · Resume to continue':'';
})();
