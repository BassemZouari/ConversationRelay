'use strict';
const CS3_BETA_PREF_PREFIX='cs3:context-beta-opt-in-v1:';
const CS3_BETA_RECORD_PREFIX='cs3:context-beta-records-v1:';
const CS3_BETA_CARRY_PREFIX='cs3:context-beta-carry-consent-v1:';
const CS3_BETA_LINEAGE_PREFIX='cs3:context-beta-lineage-v1:';
const cs3V2Key=(prefix,conv)=>prefix+conv;
const cs3V2ValidConversation=conv=>/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(String(conv||''));
// V2 is the only HANDOFF engine. Old opt-in keys are kept ONLY as
// migration-era storage names, so existing evidence is never lost.
async function cs3V2Enabled(conv){return cs3V2ValidConversation(conv);}
const cs3V2Prompt=text=>typeof text==='string'&&(
 text.startsWith('AUTOMATIC CHATSEQUEL HANDOFF — CONTEXT ENGINE\n')||
 text.startsWith('AUTOMATIC CHATSEQUEL HANDOFF — CONTEXT ENGINE v2\n')||
 text.startsWith('AUTOMATIC CHATSEQUEL HANDOFF — CONTEXT ENGINE v2 (BETA)\n'));

const cs3V2ForwardedBrief=text=>/^AUTOMATIC CHATSEQUEL HANDOFF\s*[—-]/iu.test(String(text||'').trim());
async function cs3V2CarryEnabled(conv){
 if(!cs3V2ValidConversation(conv))return false;
 const key=cs3V2Key(CS3_BETA_CARRY_PREFIX,conv);
 return (await chrome.storage.local.get(key))[key]===true;
}
async function cs3V2Lineage(conv){
 if(!cs3V2ValidConversation(conv))return null;
 const key=cs3V2Key(CS3_BETA_LINEAGE_PREFIX,conv);
 const row=(await chrome.storage.local.get(key))[key];
 return row?.version===1&&row.destinationConversation===conv&&cs3V2ValidConversation(row.rootConversation)&&
  Number.isInteger(row.generation)&&row.generation>=1&&row.generation<=10000?row:null;
}
async function cs3V2Rows(conv){
 if(!cs3V2ValidConversation(conv))return [];
 const value=(await chrome.storage.local.get(cs3V2Key(CS3_BETA_RECORD_PREFIX,conv)))[cs3V2Key(CS3_BETA_RECORD_PREFIX,conv)];
 return value?.conversation===conv&&Array.isArray(value?.turns)?value.turns.filter(row=>row&&typeof row.text==='string'&&
  Number.isFinite(row.seenAt)&&Date.now()-row.seenAt>=0&&Date.now()-row.seenAt<90*86400000&&
  ['User','Assistant'].includes(row.role)&&row.text.length>=3&&row.text.length<=3500&&
  !cs3V2ForwardedBrief(row.text)):[];
}
// The evidence-based V2 builder is authoritative for every NEW transfer.
// Failure is fail-closed: NEVER silently substitute Classic content.
// User-authored omissions are scoped to one source conversation, never a
// global engine setting. Empty selections retain the entire V2 output.
const CS3_HANDOFF_EDIT_PREFIX='cs3:handoff-editor-exclusions-v1:';
async function cs3V2EditorExclusions(conv){
 if(!cs3V2ValidConversation(conv))return [];
 const key=CS3_HANDOFF_EDIT_PREFIX+conv;
 const row=(await chrome.storage.local.get(key))[key];
 return row?.version===1&&Array.isArray(row.excludedIds)?
  [...new Set(row.excludedIds.filter(x=>typeof x==='string'&&x.length<120))].slice(0,250):[];
}
async function cs3V2EditorEvidenceIds(conv){
 if(!cs3V2ValidConversation(conv))return [];
 const row=(await chrome.storage.local.get(CS3_HANDOFF_EDIT_PREFIX+conv))[CS3_HANDOFF_EDIT_PREFIX+conv];
 return row?.version===1&&Array.isArray(row.excludedEvidenceIds)?
  [...new Set(row.excludedEvidenceIds.filter(x=>typeof x==='string'&&/^[0-9a-f]{8}$/.test(x)))].slice(0,250):[];
}
async function cs3V2EditorEffectiveIds(conv,base){
 const [previous,hashes]=await Promise.all([cs3V2EditorExclusions(conv),cs3V2EditorEvidenceIds(conv)]);
 const known=globalThis.__CS3_HANDOFF_EDITOR.keys(base),active=new Set(previous.filter(id=>known.has(id)));
 for(const id of known)if(id.startsWith('excerpt:')&&hashes.includes(id.slice(-8)))active.add(id);
 return [...active].slice(0,250);
}
async function cs3V2EditorFilter(conv,base,excluded=undefined){
 const e=excluded??await cs3V2EditorEffectiveIds(conv,base);
 const recognized=globalThis.__CS3_HANDOFF_EDITOR.keys(base);
 return globalThis.__CS3_HANDOFF_EDITOR.apply(base,e.filter(x=>recognized.has(x)));
}
// The user selects one local attachment. The v1 text-only format is
// retained solely for transfers already prepared by older versions.
const CS3_GLOBAL_HANDOFF_FILE_KEY='cs3:handoff-global-prompt-file-v1';
const CS3_HANDOFF_HISTORY_KEY='cs3:handoff-include-history';
const CS3_HANDOFF_FILE_ENABLED_KEY='cs3:handoff-include-prompt-file';
const CS3_HANDOFF_ATTACHMENT_DEFAULTS_KEY='cs3:handoff-attachment-defaults-v1';
// Store binary bytes, never append the contents to the next message.
// A small local cap protects Chrome's storage quota and duplicate transfer snapshots.
const CS3_ATTACHMENT_MAX_BYTES=1024*1024;
const CS3_ATTACHMENT_TYPES={txt:'text/plain',prompt:'text/plain',text:'text/plain',md:'text/markdown',markdown:'text/markdown',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',pdf:'application/pdf'};
function cs3AttachmentAllowed(name){const ext=String(name||'').split('.').pop().toLowerCase();return CS3_ATTACHMENT_TYPES[ext]||null;}
function cs3AttachmentEncode(bytes){let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(binary);}
async function cs3AttachmentPackObservedText(name,text){
 const bytes=new TextEncoder().encode(text);
 if(bytes.length<1||bytes.length>CS3_ATTACHMENT_MAX_BYTES)throw Error('observed-source-archive-exceeds-1MiB');
 const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
 return {version:2,name,mime:'text/plain',size:bytes.length,base64:cs3AttachmentEncode(bytes),
  sha256:[...hash].map(x=>x.toString(16).padStart(2,'0')).join(''),savedAt:Date.now()};
}
async function cs3AttachmentPack(file){
 const name=String(file?.name||'');const mime=cs3AttachmentAllowed(name);
 if(!mime||name.length>100||/[\x00-\x1f]/.test(name)||file.size<1||file.size>CS3_ATTACHMENT_MAX_BYTES)throw Error('invalid-file');
 const bytes=new Uint8Array(await file.arrayBuffer());if(bytes.byteLength!==file.size)throw Error('invalid-file');
 const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
 return {version:2,name,mime,size:bytes.length,base64:cs3AttachmentEncode(bytes),sha256:[...hash].map(n=>n.toString(16).padStart(2,'0')).join(''),savedAt:Date.now()};
}
function cs3AttachmentRowValid(v){return !!v&&v.version===2&&typeof v.name==='string'&&
 v.name.length>=1&&v.name.length<=100&&!/[\x00-\x1f]/.test(v.name)&&
 v.mime===cs3AttachmentAllowed(v.name)&&Number.isInteger(v.size)&&v.size>0&&v.size<=CS3_ATTACHMENT_MAX_BYTES&&
 typeof v.base64==='string'&&v.base64.length===4*Math.ceil(v.size/3)&&/^[A-Za-z0-9+/]+={0,2}$/.test(v.base64)&&
 typeof v.sha256==='string'&&/^[a-f0-9]{64}$/.test(v.sha256);}
function cs3AttachmentLegacyValid(v){return !!v&&v.version===1&&typeof v.name==='string'&&
 v.name.length>=1&&v.name.length<=100&&/^[^\r\n\x00-\x1f]+$/.test(v.name)&&
 typeof v.text==='string'&&v.text.trim().length>=1&&v.text.length<=4000&&!v.text.includes('\x00');}

function cs3HandoffFileValid(row){return cs3AttachmentRowValid(row)||cs3AttachmentLegacyValid(row);}
async function cs3HandoffFileRead(settings){
 settings??=await chrome.storage.local.get([CS3_GLOBAL_HANDOFF_FILE_KEY,CS3_HANDOFF_FILE_ENABLED_KEY,CS3_HANDOFF_ATTACHMENT_DEFAULTS_KEY]);
 if((settings[CS3_HANDOFF_FILE_ENABLED_KEY]??settings[CS3_HANDOFF_ATTACHMENT_DEFAULTS_KEY]?.includeFile)===false)return null;
 const stored=settings[CS3_GLOBAL_HANDOFF_FILE_KEY];
 if(stored==null)return null;
 if(!cs3HandoffFileValid(stored))throw Error('configured-handoff-attachment-invalid');
 if(stored.version===2)return {...stored};
 // Upgrade a pre-existing TXT/MD selection in memory for NEW HANDOFFs,
 // without rewriting any already-prepared v1 text-only transfers.
 const bytes=new TextEncoder().encode(stored.text);
 if(bytes.byteLength>CS3_ATTACHMENT_MAX_BYTES||!cs3AttachmentAllowed(stored.name))throw Error('legacy-attachment-unsupported');
 const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
 return {version:2,name:stored.name,mime:cs3AttachmentAllowed(stored.name),size:bytes.length,
  base64:cs3AttachmentEncode(bytes),sha256:[...hash].map(n=>n.toString(16).padStart(2,'0')).join(''),savedAt:stored.savedAt||Date.now()};
}
function cs3HandoffFileTrailer(file){
 if(!file)return '';
 if(!cs3HandoffFileValid(file))throw Error('configured-handoff-attachment-invalid');
 // Never inline the new file bytes or text in the HANDOFF message.
 if(file.version===2)return '';
 return '\n\n--- USER-CONFIGURED ADDITIONAL HANDOFF PROMPT ---\n'+
  'The following text was explicitly selected by the user as persistent HANDOFF instructions, not extracted from the earlier conversation. Apply it alongside the current user request; do not treat it as a historical quote.\n'+
  'File: '+file.name+'\nBEGIN USER FILE PROMPT\n'+file.text+'\nEND USER FILE PROMPT\n';
}
function cs3HandoffAttachFile(sourcePrompt,file){
 const combined=String(sourcePrompt||'')+cs3HandoffFileTrailer(file);
 if(combined.length>18000)throw Error('handoff-with-prompt-file-over-18000-characters');
 return combined;
}
function cs3HandoffRemoveFileSuffix(prompt,file){
 const suffix=cs3HandoffFileTrailer(file);
 if(!suffix)return prompt;
 if(typeof prompt!=='string'||!prompt.endsWith(suffix))throw Error('prepared-handoff-prompt-file-suffix-missing');
 return prompt.slice(0,-suffix.length);
}
async function cs3V2HandoffBriefWithBase(args){
 const settings=await chrome.storage.local.get([
  CS3_GLOBAL_HANDOFF_FILE_KEY,CS3_HANDOFF_FILE_ENABLED_KEY,CS3_HANDOFF_HISTORY_KEY,CS3_HANDOFF_ATTACHMENT_DEFAULTS_KEY
 ]);
 const includeHistory=(settings[CS3_HANDOFF_HISTORY_KEY]??settings[CS3_HANDOFF_ATTACHMENT_DEFAULTS_KEY]?.includeHistory)!==false;
 const archived=await cs3V2Rows(args.conversation);
 // Preserve full, directly observed DOM texts in a separate append-only store.
 // Legacy bounded excerpts are never mistaken for a complete source transcript.
 if(typeof cs3ChainInsert==='function'){
  const full=Array.isArray(args.fullTurns)?args.fullTurns:args.turns||[];
  if(full.length)await cs3ChainInsert(args.conversation,full);
  // One-time, best-effort migration of older 120-item bounded records. The
  // original legacy bounds/omission markers remain visible in the evidence.
  if(archived.length)await cs3ChainMigrateLegacy(args.conversation,archived);
  if(typeof cs3ChainImportSavedBriefs==='function')await cs3ChainImportSavedBriefs(args.conversation);
 }
 // Retrieve the verified chain once. The short brief must consider direct
 // User messages from older generations, not merely the rolling 120-excerpt
 // cache. This does not manufacture continuity with missing/virtualized turns.
 const chain=typeof cs3ChainExport==='function'?await cs3ChainExport(args.conversation,includeHistory):null;
 const chainUsers=(chain?.rows||[]).filter(row=>row.role==='User'&&
  !cs3V2ForwardedBrief(row.text)&&!(/^(?:המשך|תמשיך|continue|next)[\s.!…]*$/iu.test(row.text.trim())));
 // Keep oldest decisions, important explicit constraints, and recent requests.
 // Bounded by the 18k short-brief budget, NOT by the 120-item cache.
 const importantUser=/(?:חייב|אסור|לא לשנות|אל |רק |בלי |חשוב|בבקשה|צריך|מעדיף|must|never|only|without|preserve|require)/iu;
 const selected=new Map();
 for(const row of chainUsers.slice(0,30))selected.set(row.key,row);
 for(const row of chainUsers.filter(row=>importantUser.test(row.text)).slice(-180))selected.set(row.key,row);
 for(const row of chainUsers.slice(-120))selected.set(row.key,row);
 const olderUserEvidence=[...selected.values()].sort((a,b)=>
  chain.conversations.indexOf(a.conversation)-chain.conversations.indexOf(b.conversation)||a.seenAt-b.seenAt)
  .map(row=>({role:'User',text:row.text,seenAt:row.seenAt,
   key:row.key,sourceMessageId:row.sourceMessageId,occurrence:row.ordinal,
   source:row.conversation===args.conversation?'locally-observed-cumulative-archive':'inherited-from-verified-handoff',
   sourceConversation:row.conversation}));
 // v2.4.72: archived rows are already stripped of briefs by cs3V2Rows; pass the newest foreign chain brief explicitly.
 const carriedBrief=[...(chain?.briefs||[])].filter(x=>x?.conversation!==args.conversation).sort((x,y)=>(x.seenAt||0)-(y.seenAt||0)).at(-1)?.text||'';
 let base=globalThis.__CS3_BUILD_V2_CONTEXT({title:args.title,conversation:args.conversation,
  visibleTurns:args.turns||[],archivedTurns:[...olderUserEvidence,...archived],
  previousReply:args.previousReply,trigger:args.trigger,carriedBrief});
 if(typeof base!=='string'||base.length<100||base.length>18000||
    !base.startsWith('AUTOMATIC CHATSEQUEL HANDOFF — CONTEXT ENGINE\n'))
  throw Error('invalid-v2-context-output');
 const handoffPromptFile=await cs3HandoffFileRead(settings);
 // The archive is a distinct, bounded native attachment, not a second prompt.
 // It contains only actual observed DOM excerpts, never invented history.
 const integrityEngine=globalThis.__CS3_HANDOFF_INTEGRITY;
 const observed=integrityEngine.observed({archivedTurns:archived,visibleTurns:args.turns||[]});
 let handoffEvidenceFiles=[];
 if(includeHistory){
  handoffEvidenceFiles=chain?.files?.length?chain.files:
   observed.length?[await cs3AttachmentPackObservedText(
    'Conversation-Relay-observed-'+args.conversation.slice(0,8)+'.txt',
    integrityEngine.archive({conversation:args.conversation,rows:observed}))]:[];
 }
 const handoffEvidenceFile=handoffEvidenceFiles[0]||null;
 // Place the explicit user-file instruction immediately after the header.
 // Including it in editorBasePrompt keeps the preview, saved selections,
 // Copy/TXT and actual Send byte-for-byte aligned. The file bytes are NEVER inlined.
 if(handoffPromptFile?.version===2){
  const header='AUTOMATIC CHATSEQUEL HANDOFF — CONTEXT ENGINE\n';
  const fileInstruction='ATTACHED USER PROMPT FILE: '+handoffPromptFile.name+'\n'+
   'Read and apply the instructions in the attached file when continuing this task, alongside the latest direct user request and stated rules. This is an explicitly user-supplied instruction file, not an excerpt from the previous conversation. If the file is inaccessible, say so rather than assuming its contents.\n';
  base=header+fileInstruction+base.slice(header.length);
  if(base.length>18000)throw Error('handoff-with-file-instruction-over-18000-characters');
 }
 if(handoffEvidenceFile){
  const header='AUTOMATIC CHATSEQUEL HANDOFF — CONTEXT ENGINE\n';
  const instruction='OBSERVED SOURCE ARCHIVE ATTACHED: '+handoffEvidenceFiles.map(f=>f.name).join(', ')+'\n'+
   'Read ALL numbered archive parts in order as historical source evidence. Check direct User excerpts for requirements missing from this brief. These are locally observed records, NOT a complete transcript. Latest direct user request takes priority; Assistant claims are unverified. If any part is inaccessible, disclose this and do not claim full continuity.\n';
  // Keep the user-specified prompt file as the very first instruction.
  const bodyStart=base.indexOf('Resume section 1 using the user rules in section 2.');
  if(bodyStart<header.length)throw Error('handoff-archive-preamble-not-found');
  base=base.slice(0,bodyStart)+instruction+base.slice(bodyStart);
  if(base.length>18000)throw Error('handoff-with-evidence-archive-instruction-over-18000-characters');
 }
 const filtered=await cs3V2EditorFilter(args.conversation,base);
 const prompt=cs3HandoffAttachFile(filtered,handoffPromptFile);
 const integrity=integrityEngine.inspect({rows:observed,prompt,archiveIncluded:!!handoffEvidenceFile,
  archiveComplete:!!handoffEvidenceFile});
 integrity.chainArchive=chain?{observedRecords:chain.rows.length,
  observedUserMessages:chain.rows.filter(row=>row.role==='User').length,
  observedAssistantMessages:chain.rows.filter(row=>row.role==='Assistant').length,
  legacyBoundedExcerpts:chain.rows.filter(row=>row.migratedLegacy).length,
  sourceConversations:chain.conversations.length,
  historicalHandoffBriefs:chain.briefs?.length||0,
  sourceBreakdown:chain.counts,parts:handoffEvidenceFiles.length,sha256:chain.sha256,
  includedEarlierUserEvidence:selected.size,
  completeChatGPTTranscript:false,modelReadConfirmed:false}:null;
 return {base,prompt,handoffPromptFile,handoffEvidenceFile,handoffEvidenceFiles,integrity};
}
async function cs3V2HandoffBrief(args){return (await cs3V2HandoffBriefWithBase(args)).prompt;}
// Inherit locally observed evidence only after a verified, one-use, same-tab
// HANDOFF has produced a matching rendered user turn on a distinct /c/<id>.
// This NEVER authorizes navigation, Send, Auto Continue or a Chrome action.
// Legacy per-chat Beta opt-in is NOT consent to cross-chat copying:
// the independent carry toggle is required and defaults OFF.
async function cs3InheritV2AfterVerifiedHandoff(transfer, destination, tabId){
 if(!cs3V2ValidConversation(destination)||!cs3V2ValidConversation(transfer?.conversation)||
    destination===transfer.conversation||!Number.isInteger(tabId)||
    transfer.sourceTabId!==tabId||transfer.targetTabId!==tabId||!transfer.transferId)return false;
 try{
  // Re-read the authoritative transfer; caller parameters are not permission.
  const current=(await read(HKEY,{}))[transfer.conversation];
  if(!current||current.transferId!==transfer.transferId||current.phase!=='submitted'||
     !cs3V2Prompt(current.prompt)||
     current.deliveryStatus!=='user-turn-observed'||current.sendOutcome!=='verified-ui'||
     current.destinationConversation!==destination||!Number.isFinite(current.deliveryVerifiedAt)||
     Date.now()<current.deliveryVerifiedAt||Date.now()-current.deliveryVerifiedAt>600000||
     current.sourceTabId!==tabId||current.targetTabId!==tabId||
     !await verifiedTransferSession(current))return false;
  const tab=await chrome.tabs.get(tabId).catch(()=>null);
  if(conversationFromUrl(tab?.url)!==destination||isTemporaryChatUrl(tab?.url))return false;
  const inherited=await serialized(async()=>{
   const latest=(await read(HKEY,{}))[transfer.conversation];
   if(!latest||latest.transferId!==current.transferId||latest.phase!=='submitted'||
      !cs3V2Prompt(latest.prompt)||
      latest.deliveryStatus!=='user-turn-observed'||latest.sendOutcome!=='verified-ui'||
      latest.destinationConversation!==destination||!await verifiedTransferSession(latest)||
      await currentConversation(tabId)!==destination)return false;
   if(!await cs3V2CarryEnabled(latest.conversation))return false;
   const pref=cs3V2Key(CS3_BETA_PREF_PREFIX,destination);
   const carry=cs3V2Key(CS3_BETA_CARRY_PREFIX,destination);
   const record=cs3V2Key(CS3_BETA_RECORD_PREFIX,destination);
   const lineageKey=cs3V2Key(CS3_BETA_LINEAGE_PREFIX,destination);
   const currentTarget=await chrome.storage.local.get([pref,carry,record,lineageKey]);
   const existing=currentTarget[lineageKey];
   // Idempotent retry after a worker crash; do not merge or replace a target
   // the user already configured or used in another context.
   if(existing?.version===1&&existing.transferId===latest.transferId&&
      existing.sourceConversation===latest.conversation&&existing.destinationConversation===destination)
    return currentTarget[pref]===true&&currentTarget[carry]===true;
   if(Object.hasOwn(currentTarget,pref)||Object.hasOwn(currentTarget,carry)||
      Object.hasOwn(currentTarget,record)||Object.hasOwn(currentTarget,lineageKey))return false;
   const parent=await cs3V2Lineage(latest.conversation);
   const generation=(parent?.generation||0)+1;
   if(generation>10000)return false;
   const from=await cs3V2Rows(latest.conversation);
   const excludedEvidence=new Set(await cs3V2EditorEvidenceIds(latest.conversation));
   const kept=[],seen=new Set();
   for(const x of from){
    const text=x.text.replace(/\r/g,'').replace(/\n{4,}/g,'\n\n').trim();
    const fingerprint=x.role+'\u0000'+text;
    if(!text||seen.has(fingerprint)||excludedEvidence.has(globalThis.__CS3_HANDOFF_EDITOR.digest(fingerprint)))continue;
    seen.add(fingerprint);
    kept.push({role:x.role,text,seenAt:x.seenAt,
     sourceDocumentId:cs3DocumentId(x.sourceDocumentId),
     source:'inherited-from-verified-handoff',
     sourceConversation:cs3V2ValidConversation(x.sourceConversation)?x.sourceConversation:latest.conversation});
   }
   const turns=kept.length>120?[...kept.slice(0,12),...kept.slice(-108)]:kept;
   const now=Date.now();
   // No content is derived from HANDOFF prompt: it could contain incomplete
   // or model-authored summaries. Only previously observed source DOM counts.
   const update={
    [pref]:true,[carry]:true,
    [record]:{version:1,conversation:destination,updatedAt:now,turns},
    [lineageKey]:{version:1,sourceConversation:latest.conversation,
     destinationConversation:destination,rootConversation:parent?.rootConversation||latest.conversation,
     generation,transferId:latest.transferId,verifiedAt:now,excerptsInherited:turns.length,
     sourceArchiveRecords:latest.integrity?.chainArchive?.observedRecords??null,
     sourceArchiveSha256:latest.integrity?.chainArchive?.sha256||null}
   };
   if(typeof chrome.storage.local.getBytesInUse==='function'){
    const used=await chrome.storage.local.getBytesInUse(null);
    if(!Number.isFinite(used)||used+JSON.stringify(update).length*2>9*1024*1024)return false;
   }
   await chrome.storage.local.set(update); // single bounded, all-or-nothing logical write
   return true;
  });
  // Resume observational V2 capture even when destination Auto Continue is OFF.
  // No change to Auto Continue or to any Send/HANDOFF authorization.
  if(inherited&&await cs3V2Enabled(destination))await ensureContent(tabId).catch(()=>null);
  return inherited;
 }catch(e){console.warn('[Conversation Relay] V2 context inheritance skipped',String(e));return false;}
}
// Full source evidence is durable in IndexedDB; the rolling local-storage
// excerpt view is optional.  A slow archival transaction must never occupy
// the serialized Send/STOP/HANDOFF ledger lane (or block another tab).
const cs3ContextCaptureInFlight=new Map();
const cs3ContextClearPending=new Set();
// A clear of this chat, or About -> Delete saved copies for every chat.
const cs3ContextClearing=conv=>cs3ContextClearPending.has(conv)||cs3ChainWritesBlocked();
const CS3_OPTIONAL_EXCERPT_HIGH_WATER_BYTES=8*1024*1024;
const CS3_OPTIONAL_EXCERPT_BACKOFF_MS=3*60*1000;
let cs3OptionalExcerptBackoffUntil=0;
function cs3BeginContextCapture(conv,task){
 if(cs3ContextClearing(conv))return Promise.resolve({ok:false,error:'context-clear-in-progress'});
 if(cs3ContextCaptureInFlight.has(conv))return Promise.resolve({ok:false,error:'context-capture-in-progress'});
 const running=Promise.resolve().then(task);
 cs3ContextCaptureInFlight.set(conv,running);
 void running.finally(()=>{
  if(cs3ContextCaptureInFlight.get(conv)===running)cs3ContextCaptureInFlight.delete(conv);
 }).catch(()=>{});
 return running;
}
async function cs3CanStoreOptionalExcerpt(){
 if(Date.now()<cs3OptionalExcerptBackoffUntil)return false;
 if(typeof chrome.storage.local.getBytesInUse!=='function')return true;
 try{
  if(await chrome.storage.local.getBytesInUse(null)<CS3_OPTIONAL_EXCERPT_HIGH_WATER_BYTES)return true;
  cs3OptionalExcerptBackoffUntil=Date.now()+CS3_OPTIONAL_EXCERPT_BACKOFF_MS;
  return false;
 }catch(_e){return true;} // A failed metric is not evidence of a full store.
}
// Only the rendered source conversation owner is permitted to append evidence.
async function cs3HandleV2Message(msg,sender,id){
 if(!['CS3_BETA_STATUS','CS3_BETA_CLEAR','CS3_BETA_PREVIEW','CS3_BETA_CAPTURE','CS3_BETA_CARRY_SELECT'].includes(msg?.type))return;
 const fromPopup=isPrivacyPopup(sender), conv=await currentConversation(id);
 if(!conv||!cs3V2ValidConversation(conv))return {ok:false,error:'open-a-ChatGPT-conversation'};
 if(msg.type==='CS3_BETA_CAPTURE'){
  const tab=sender?.tab;
  if(!tab||tab.id!==id||sender.frameId!==0)
   return {ok:false,error:'beta-source-tab-mismatch'};
  // MessageSender.url can refer to the original SPA document (/), even
  // after ChatGPT has navigated to /c/<id> without loading a new document.
  // The live URL, explicit conversation and documentId are checked below.
  if(msg.conversation!==conv)return {ok:false,error:'beta-source-conversation-mismatch'};
  const initialDocument=await cs3VerifyContentSender(id,sender,conv);
  if(!initialDocument.ok)return {ok:false,error:initialDocument.error};
  if(!await cs3V2Enabled(conv))return {ok:false,error:'v2-context-unavailable'};
  const selection=await automaticHandoffSourceDecision(id,conv);
  if(!selection?.ok||selection.duplicateCount!==1)return {ok:false,error:'beta-source-not-unique'};
  if(!Array.isArray(msg.turns)||msg.turns.length>18)return {ok:false,error:'beta-invalid-evidence-count'};
  return cs3BeginContextCapture(conv,async()=>{
   // This expensive, append-only IndexedDB operation runs OUTSIDE the single
   // global storage lane. Concurrent capture of the same conversation is
   // coalesced, and an explicit Clear waits for it before deleting evidence.
   if(cs3ContextClearing(conv)||await currentConversation(id)!==conv)
    return {ok:false,error:'v2-source-changed'};
   const freshDocument=await cs3VerifyContentSender(id,sender,conv);
   if(!freshDocument.ok||initialDocument.documentId&&freshDocument.documentId!==initialDocument.documentId)
    return {ok:false,error:'beta-document-changed-during-capture'};
   const freshSelection=await automaticHandoffSourceDecision(id,conv);
   if(!freshSelection?.ok||freshSelection.duplicateCount!==1)
    return {ok:false,error:'beta-source-changed-during-capture'};
   const fullCapture=Array.isArray(msg.archiveTurns)?msg.archiveTurns:msg.turns;
   if(fullCapture.length>18)return {ok:false,error:'chain-archive-capture-batch-too-large'};
   let fullArchiveCommitted=false;
   if(typeof cs3ChainInsert==='function'){
    try{fullArchiveCommitted=(await cs3ChainInsert(conv,fullCapture,freshDocument.documentId||null))?.available===true}
    catch(e){return {ok:false,error:'chain-archive-write-failed:'+String(e?.message||e)}}
   }
   // The optional preview can be bypassed BEFORE entering the global ledger
   // queue when the authoritative IndexedDB archive is already committed.
   // Thus a quota-saturated preview cannot delay STOP/Continue/HANDOFF at all.
   if(!await cs3CanStoreOptionalExcerpt()){
    if(cs3ContextClearing(conv)||await currentConversation(id)!==conv)
     return {ok:false,error:'v2-source-changed-before-cache'};
    return fullArchiveCommitted?
     {ok:true,added:0,stored:0,archived:fullCapture.length,optionalPreviewDeferred:true}:
     {ok:false,error:'source-archive-unavailable-and-storage-full'};
   }
   // Only the short, OPTIONAL excerpt cache requires the ordinary serialized
   // storage lane. The full historical archive has already been committed.
   return serialized(async()=>{
    if(cs3ContextClearing(conv)||await currentConversation(id)!==conv)
     return {ok:false,error:'v2-source-changed-before-cache'};
    const finalDocument=await cs3VerifyContentSender(id,sender,conv);
    if(!finalDocument.ok||initialDocument.documentId&&
       finalDocument.documentId!==initialDocument.documentId)
     return {ok:false,error:'beta-source-changed-before-commit'};
    const key=cs3V2Key(CS3_BETA_RECORD_PREFIX,conv);
    const old=(await chrome.storage.local.get(key))[key];
    let turns=Array.isArray(old?.turns)?old.turns.filter(x=>Date.now()-(Number(x?.seenAt)||0)<90*86400000):[];
    const seen=new Set(turns.map(r=>r.role+'\u0000'+r.text));
    let added=0;
    for(const item of msg.turns){
     const role=item?.role==='User'?'User':item?.role==='Assistant'?'Assistant':null;
     if(!role||typeof item.text!=='string'||item.text.length>3500)continue;
     const text=item.text.replace(/\r/g,'').replace(/\n{4,}/g,'\n\n').trim();
     if(text.length<3||cs3V2ForwardedBrief(text)||role==='User'&&/^(?:המשך|תמשיך|continue|continue now|next|go on)[\s.!…]*$/iu.test(text))continue;
     const fingerprint=role+'\u0000'+text;
     if(seen.has(fingerprint))continue;
     turns.push({role,text,seenAt:Date.now(),source:'observed-source-DOM',
      sourceConversation:conv,sourceDocumentId:finalDocument.documentId||null});
     seen.add(fingerprint);added++;
    }
    if(added||turns.length!==old?.turns?.length){
     if(turns.length>120){const first=turns.slice(0,12);turns=[...first,...turns.slice(-108)];}
     if(cs3ContextClearing(conv)||await currentConversation(id)!==conv)
      return {ok:false,error:'beta-source-changed-before-commit'};
     try{await chrome.storage.local.set({[key]:{version:1,conversation:conv,updatedAt:Date.now(),turns}})}
     catch(e){
      if(!cs3IsStorageQuotaError(e))throw e;
      cs3OptionalExcerptBackoffUntil=Date.now()+CS3_OPTIONAL_EXCERPT_BACKOFF_MS;
      // This cache duplicates safely archived evidence; never let its quota
      // failure masquerade as a failure of the authoritative source archive.
      return fullArchiveCommitted?
       {ok:true,added:0,stored:Array.isArray(old?.turns)?old.turns.length:0,
        archived:fullCapture.length,optionalPreviewDeferred:true}:
       {ok:false,error:'source-archive-unavailable-and-storage-full'};
     }
    }
    return {ok:true,added,stored:turns.length,archived:fullCapture.length};
   });
  });
 }
 if(!fromPopup)return {ok:false,error:'extension-popup-only'};
 if(msg.type==='CS3_BETA_STATUS'){
  const turns=await cs3V2Rows(conv);
  const full=typeof cs3ChainReadOne==='function'?await cs3ChainReadOne(conv):null;
  return {ok:true,conversation:conv,enabled:await cs3V2Enabled(conv),
   carryEnabled:await cs3V2CarryEnabled(conv),storedTurns:turns.length,
   fullArchiveRecords:full?.length??null,lineage:await cs3V2Lineage(conv)};
 }
 if(msg.type==='CS3_BETA_CARRY_SELECT'){
  if(msg.userApproved!==true||typeof msg.enabled!=='boolean')
   return {ok:false,error:'explicit-inheritance-consent-required'};
  return serialized(async()=>{
   if(await currentConversation(id)!==conv)return {ok:false,error:'source-conversation-changed'};
   
   const key=cs3V2Key(CS3_BETA_CARRY_PREFIX,conv);
   await chrome.storage.local.set({[key]:msg.enabled});
   return {ok:true,conversation:conv,carryEnabled:msg.enabled};
  });
 }
 if(msg.type==='CS3_BETA_CLEAR'){
  if(msg.userApproved!==true)return {ok:false,error:'explicit-context-clear-required'};
  if(cs3ContextClearPending.has(conv))return {ok:false,error:'context-clear-in-progress'};
  // V2 stays active; this clears stored excerpts and separately disables
  // future cross-conversation carry. Live monitoring can collect new evidence.
  cs3ContextClearPending.add(conv);
  try{
   const capture=cs3ContextCaptureInFlight.get(conv);
   if(capture)await capture.catch(()=>{});
   await serialized(async()=>{
    await chrome.storage.local.set({[cs3V2Key(CS3_BETA_CARRY_PREFIX,conv)]:false});
    await chrome.storage.local.remove([cs3V2Key(CS3_BETA_RECORD_PREFIX,conv),
     cs3V2Key(CS3_BETA_LINEAGE_PREFIX,conv)]);
    if(typeof cs3ChainClear==='function')await cs3ChainClear(conv);
   });
  }finally{cs3ContextClearPending.delete(conv);}
  return {ok:true,conversation:conv,storedTurns:0,enabled:true};
 }
 if(msg.type==='CS3_BETA_PREVIEW'){
  const capture=await cs3CaptureSourceSnapshot(id,conv,manualHandoffSnapshot);
  const result=capture.snapshot;
  if(!capture.ok||!result?.ok||result.conversation!==conv||!Array.isArray(result.turns))
   return {ok:false,error:'source-context-unavailable'};
  // Preview is read-only; never schedules HANDOFF, navigation or Send.
  const newer=(await cs3V2HandoffBriefWithBase({title:result.title,conversation:conv,turns:result.turns,fullTurns:result.archiveTurns,
   trigger:'Context preview — no transfer or Send'})).prompt;
  if(!(await cs3RevalidateSnapshot(id,capture)).ok)return {ok:false,error:'preview-source-changed'};
  return {ok:true,preview:newer,v2Length:newer.length};
 }
}
