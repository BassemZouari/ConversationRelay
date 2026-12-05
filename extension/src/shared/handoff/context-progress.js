'use strict';
// Context Engine v2 Beta phase 3: claim-aware progress evidence selection.
// No storage, Chrome actions, LLM calls, or inference that work is complete.
(()=>{
 const trim=x=>String(x??'').replace(/\r/g,'').trim();
 // Shared with the HANDOFF context composer: a pure continuation cue is not
 // a new user task. Keep qualifiers (e.g. "continue fixing uploads") intact.
 const isContinue=s=>/^(?:(?:בבקשה|please)\s+)?(?:המשך|תמשיך|בוא\s+נמשיך|בואו\s+נמשיך|(?:let['’]s\s+)?continue(?:\s+now)?|go\s+on|next|proceed|weiter|продолжай|продолжить|続けて|continua|suite)(?:\s+(?:בבקשה|please))?[\s.!…]*$/iu.test(trim(s));
 const cleanText=s=>trim(s).replace(/\s+/gu,' ').slice(0,850);
 // Request starters must be alternatives OUTSIDE the Hebrew tav-prefix branch.
 // Otherwise "אנא תקן" and "אני רוצה" are silently missed.
 const beginsTask=/(?:^(?:בוא(?:ו)?|ת(?:בנה|בני|קן|תקן|כין|כיני|וסיף|וסיפי|בדוק|בדקי|שפר|שפרי)|תקן|תמשיך|צריך|אני\s+רוצה|אני\s+מבקש(?:ת)?|אנא|אפשר|נא)(?=\s|$|[:.,!])|^(?:please\s+)?(?:fix|add|build|create|implement|check|verify|review|improve|continue|make|update|remove|find|test)\b|^i\s+(?:want|need|would like)\b)/iu;
 const issue=/(?:\b(?:still\s+(?:doesn['’]?t|isn['’]?t|not)|not\s+working|fails?\s+again|failed\s+again|broken|doesn['’]?t\s+work|lost\s+(?:my|the)\s+(?:draft|context))\b|(?:עדיין לא|לא עובד|לא עובדת|לא הצליח|לא הצליחה|נכשל שוב|שוב נתקע|עדיין תקוע|לא תמיד (?:עובד|עובדת|זוכר|נשמר)|עדיין (?:שולח|נשלח|מופיע|מופיעים).{0,60}כפול|חסרה|חסר מידע|נעלם|נעלמו|הבעיה לא נפתרה))/iu;
 const assistantDone=/(?:^(?:בוצע[.!:]?|תוקן[.!:]?|(?:השלמתי|תיקנתי|הכנתי|מימשתי|הוספתי|שיפרתי|עדכנתי|סיימתי)(?=\s|$|[:.,!]))|^(?:i\s+(?:fixed|implemented|completed|prepared|added|updated|finished|built)\b|implemented[:.!]?|completed[:.!]?|fixed[:.!]?))/iu;
 const proposed=/(?:^(?:השלב הבא|בהמשך העבודה|הצעד הבא|המשך העבודה|הפעולה הבאה|המלצה להמשך|next (?:action|step)|recommended next step|what's next)\s*[:—–-])/iu;
 const negatedDone=/(?:לא\s+(?:השלמתי|תיקנתי|סיימתי|מימשתי)|(?:not|haven['’]?t)\s+(?:completed|fixed|finished|implemented))/iu;
 const stripFormat=s=>trim(s).replace(/^#{1,5}\s*/u,'').replace(/^[-*]\s*/u,'').trim();
 function sourceLine(row){
  // Test at most the beginning of the original excerpt, and never interpret
  // code snippets, markdown quotations, or forwarded HANDOFF as user intent.
  const raw=trim(row.text);
  if(!raw||raw.startsWith('```')||raw.startsWith('>')||raw.startsWith('AUTOMATIC CHATSEQUEL HANDOFF'))return '';
  const lines=raw.split('\n').slice(0,9).map(stripFormat).filter(Boolean);
  return lines.find(s=>s.length>2&&!/^\|/.test(s)&&!/^\[/.test(s)&&!/^[-=]{3,}$/.test(s))||'';
 }
 function nextStepExcerpt(row){
  // The assistant's proposal is NEVER a direct user instruction.
  if(row.role!=='Assistant'||typeof row.text!=='string')return null;
  const raw=trim(row.text);
  if(raw.length>8500||raw.includes('AUTOMATIC CHATSEQUEL HANDOFF'))return null;
  const lines=raw.split('\n');
  for(let i=0;i<lines.length;i++){
   const line=stripFormat(lines[i]);
   if(!line||line.startsWith('>')||line.startsWith('```'))continue;
   if(proposed.test(line)){
    const next=line.replace(proposed,'').trim()||stripFormat(lines[i+1]||'');
    if(next.length>3&&next.length<=650&&!next.startsWith('```')){
     return {...row,text:line+(line.endsWith(':')&&next&&!line.includes(next)?' '+next:''),sourceRow:row};
    }
   }
  }
  return null;
 }
 function buildProgress(rows,options={}){
  const input=Array.isArray(rows)?rows:[];
  const userRequests=[],userReportedIssues=[],assistantCompletionClaims=[],assistantProposedNext=[];
  for(const row of input){
   if(!row||typeof row.text!=='string'||!['User','Assistant'].includes(row.role))continue;
   const raw=trim(row.text);
   if(raw.length<3||raw.length>8500||isContinue(raw))continue;
   const first=sourceLine(row);if(!first)continue;
   if(row.role==='User'){
    // Only short direct requests. A long pasted article containing instructions
    // is not automatically promoted to the user's active task.
    if(raw.length<=750&&beginsTask.test(first))userRequests.push({...row,sourceRow:row});
    if(raw.length<=850&&issue.test(cleanText(raw.slice(0,700))))userReportedIssues.push({...row,sourceRow:row});
   }else{
    // A claim about completion is explicitly NOT proof of a changed file,
    // an executed command, a delivered artifact, or a successful test.
    const lead=raw.split('\n').slice(0,6).map(stripFormat).filter(Boolean);
    if(lead.some(line=>line.length<=300&&assistantDone.test(line)&&!negatedDone.test(line)))assistantCompletionClaims.push({...row,sourceRow:row});
    const suggestion=nextStepExcerpt(row);if(suggestion)assistantProposedNext.push(suggestion);
   }
  }
  // The bounded recent-only API remains for compatibility. V2 relevance
  // selector needs older eligible evidence to choose from too.
  if(options?.all===true)return {userRequests,userReportedIssues,assistantCompletionClaims,assistantProposedNext};
  return {userRequests:userRequests.slice(-4),userReportedIssues:userReportedIssues.slice(-4),
   assistantCompletionClaims:assistantCompletionClaims.slice(-3),assistantProposedNext:assistantProposedNext.slice(-3)};
 }
 globalThis.__CS3_BETA_BUILD_PROGRESS=buildProgress;
 globalThis.__CS3_BETA_IS_CONTINUE=isContinue;
})();
