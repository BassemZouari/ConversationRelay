'use strict';
// Full-size HANDOFF editor API. Open is read-only and popup-only; Save is a
// deliberate extension-owned content-script action pinned to the live source
// document by the central dispatcher. The page NEVER supplies new prompt text.
function cs3HandoffEditorMayEdit(h,id,conv){
 return !!h&&h.sourceTabId===id&&h.conversation===conv&&
  (['wait-foreground','wait-open'].includes(h.phase)||
   h.phase==='paused'&&['wait-foreground','wait-open'].includes(h.resumePhase))&&
  !h.openingAt&&!h.openedAt&&!h.targetTabId&&!h.draftReadyAt&&
  !h.sendingAt&&!h.sentAt&&!h.sendAuthorizedAt&&!cs3HandoffHasSendWitness(h);
}
async function cs3HandoffEditorBuildPreview(id,conv){
 const capture=await cs3CaptureSourceSnapshot(id,conv,manualHandoffSnapshot);
 const snapshot=capture.snapshot;
 if(!capture.ok||!snapshot?.ok||snapshot.conversation!==conv||!Array.isArray(snapshot.turns))
  return {ok:false,error:'source-context-unavailable'};
 const {base,prompt,integrity,handoffEvidenceFile,handoffEvidenceFiles}=await cs3V2HandoffBriefWithBase({title:snapshot.title,conversation:conv,
  turns:snapshot.turns,fullTurns:snapshot.archiveTurns,trigger:'Context preview — no transfer or Send'});
 if(!(await cs3RevalidateSnapshot(id,capture)).ok)return {ok:false,error:'editor-source-document-changed'};
 return {ok:true,base,prompt,capture,visibleTurns:snapshot.turns.length,integrity,
  archiveName:handoffEvidenceFile?.name||null,archiveBytes:handoffEvidenceFiles?.reduce((n,f)=>n+f.size,0)||0};
}
async function cs3HandleHandoffEditorMessage(msg,sender,id){
 if(!['CS3_HANDOFF_EDITOR_OPEN','CS3_HANDOFF_EDITOR_SAVE','CS3_HANDOFF_ARCHIVE_PART'].includes(msg?.type))return;
 const conv=await currentConversation(id);
 if(!cs3V2ValidConversation(conv)||conv!==msg.pageConversation)
  return {ok:false,error:'editor-must-open-in-source-conversation'};
 // Read-only archive inspection is available only in the exact originating
 // conversation and Chrome document. Never accept a URL or file name from the
 // page, and never use this path to navigate, edit, attach or Send.
 if(msg.type==='CS3_HANDOFF_ARCHIVE_PART'){
  if(!sender?.tab||sender.tab.id!==id||sender.frameId!==0||sender.id!==chrome.runtime.id)
   return {ok:false,error:'archive-content-script-only'};
  if(!Number.isInteger(msg.partIndex)||msg.partIndex<0||msg.partIndex>=8)
   return {ok:false,error:'archive-invalid-part'};
  const records=await read(HKEY,{}),h=records[conv];
  if(msg.transferId!=null&&(typeof msg.transferId!=='string'||h?.transferId!==msg.transferId))
   return {ok:false,error:'archive-transfer-changed'};
  // For an active prepared HANDOFF show the exact bytes that will be sent;
  // a provisional preview reads the currently captured local chain instead.
  const prepared=!!msg.transferId&&h?.conversation===conv&&
   !['failed','stopped'].includes(h.phase);
  const files=prepared
   ?(h.handoffEvidenceFiles?.length?h.handoffEvidenceFiles:[h.handoffEvidenceFile].filter(Boolean))
   :(await cs3ChainExport(conv))?.files||[];
  if(msg.partIndex>=files.length)return {ok:false,error:'archive-part-unavailable'};
  const file=files[msg.partIndex];
  if(!cs3AttachmentRowValid(file))return {ok:false,error:'archive-attachment-invalid'};
  let bytes;
  try{bytes=Uint8Array.from(atob(file.base64),x=>x.charCodeAt(0))}
  catch(_e){return {ok:false,error:'archive-corrupt-base64'}}
  if(bytes.length!==file.size||await cs3ChainHash(new TextDecoder().decode(bytes))!==file.sha256)
   return {ok:false,error:'archive-digest-mismatch'};
  const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  if(await currentConversation(id)!==conv)return {ok:false,error:'archive-conversation-changed'};
  return {ok:true,name:file.name,text,sha256:file.sha256,size:file.size,
   partIndex:msg.partIndex,parts:files.length,
   proof:'locally-stored-sha256-only',delivered:false,modelReadConfirmed:false};
 }
 if(msg.type==='CS3_HANDOFF_EDITOR_OPEN'){
  if(!isPrivacyPopup(sender))return {ok:false,error:'extension-popup-only'};
  const handoffs=await read(HKEY,{}),h=handoffs[conv];
  if(h&&h.sourceTabId!==id&&!['stopped','failed','submitted'].includes(h.phase))
   return {ok:false,error:'handoff-owned-by-another-tab'};
  const archived=await cs3V2Rows(conv);
  const lineage=await cs3V2Lineage(conv);
  const history={archivedExcerpts:archived.length,
   inheritedExcerpts:archived.filter(x=>x.source==='inherited-from-verified-handoff').length,
   distinctSourceConversations:[...new Set(archived.map(x=>x.sourceConversation).filter(cs3V2ValidConversation))],
   generation:lineage?.generation||0,
   disclosure:'Short-brief cache keeps up to 120 excerpts for 90 days; a SEPARATE cumulative IndexedDB archive retains all captured full-text messages, subject to device storage and explicit verified-chain consent. Missing/virtualized earlier messages cannot be retrieved. More than 8 archive parts blocks automatic Send rather than silently omitting data. Brief is limited to 18,000 characters.'};
  const policy=await cs3V2EditorExclusions(conv);
  if(h&&h.sourceTabId===id&&typeof h.prompt==='string'&&cs3V2Prompt(h.prompt)&&
     !['submitted','stopped','failed'].includes(h.phase)){
   const base=h.editorBasePrompt||h.prompt;
   return {ok:true,mode:'prepared',baseText:base,
    editedText:h.prompt,excludedIds:await cs3V2EditorEffectiveIds(conv,base),
    transferId:h.transferId,canSave:cs3HandoffEditorMayEdit(h,id,conv),
    phase:h.phase,conversation:conv,history:{...history,
     delivery:{localArchivePrepared:!!h.handoffEvidenceFiles?.length,
      composerFileChipsVerified:!!h.draftReadyAt&&!!h.handoffEvidenceFiles?.length,
      sendClickAcknowledged:!!h.sendClickAcknowledgedAt,
      destinationRendered:!!h.deliveryVerifiedAt,
      modelReadConfirmed:false},
     integrity:globalThis.__CS3_HANDOFF_INTEGRITY.recheck(h.integrity,h.prompt),
     archiveName:h.handoffEvidenceFile?.name||null,archiveBytes:h.handoffEvidenceFiles?.reduce((n,f)=>n+(f?.size||0),0)||h.handoffEvidenceFile?.size||0}};
  }
  const preview=await cs3HandoffEditorBuildPreview(id,conv);
  if(!preview.ok)return preview;
  return {ok:true,mode:'preview',baseText:preview.base,editedText:preview.prompt,
   excludedIds:await cs3V2EditorEffectiveIds(conv,preview.base),
   transferId:null,canSave:true,phase:'preview',conversation:conv,
   history:{...history,integrity:preview.integrity,
    delivery:{localArchivePrepared:!!preview.archiveName,composerFileChipsVerified:false,
     sendClickAcknowledged:false,destinationRendered:false,modelReadConfirmed:false},
    archiveName:preview.archiveName,archiveBytes:preview.archiveBytes}};
 }
 // Only an actual ChatGPT-tab ISOLATED content script can Save: a stale page
 // is rejected by cs3VerifyBoundContentMutation before reaching this handler.
 if(!sender?.tab||sender.tab.id!==id||sender.frameId!==0||
    sender.id!==chrome.runtime.id||msg.userApproved!==true)
  return {ok:false,error:'editor-confirmed-content-click-required'};
 const exclusions=msg.excludedIds;
 if(!Array.isArray(exclusions)||exclusions.length>250||
    exclusions.some(x=>typeof x!=='string'||x.length>120)||
    typeof msg.expectedBaseText!=='string'||msg.expectedBaseText.length>18000||
    !globalThis.__CS3_HANDOFF_EDITOR.valid(msg.expectedBaseText))
  return {ok:false,error:'invalid-editor-selection'};
 const owner=await automaticHandoffSourceDecision(id,conv);
 if(!owner?.ok||owner.duplicateCount!==1)return {ok:false,error:'editor-source-tab-not-unique'};
 return serialized(async()=>{
  if(await currentConversation(id)!==conv)return {ok:false,error:'editor-source-changed'};
  const currentOwner=await automaticHandoffSourceDecision(id,conv);
  if(!currentOwner?.ok||currentOwner.duplicateCount!==1)return {ok:false,error:'editor-source-not-unique-at-commit'};
  const handoffs=await read(HKEY,{}),h=handoffs[conv];
  const prepared=typeof msg.transferId==='string'&&msg.transferId.length>0;
  let base,edited;
  if(prepared){
   if(!cs3HandoffEditorMayEdit(h,id,conv)||h.transferId!==msg.transferId)
    return {ok:false,error:'handoff-already-opening-or-send-state-uncertain'};
   base=h.editorBasePrompt||h.prompt;
   if(base!==msg.expectedBaseText)return {ok:false,error:'handoff-changed-refresh-editor'};
  }else{
   if(h&&h.sourceTabId===id&&!['stopped','failed','submitted'].includes(h.phase))
    return {ok:false,error:'prepared-handoff-requires-transfer-id'};
   const fresh=await cs3HandoffEditorBuildPreview(id,conv);
   if(!fresh.ok)return fresh;
   base=fresh.base;
   if(base!==msg.expectedBaseText)return {ok:false,error:'source-evidence-changed-refresh-editor'};
  }
  try{edited=globalThis.__CS3_HANDOFF_EDITOR.apply(base,exclusions)}
  catch(e){return {ok:false,error:'invalid-handoff-exclusions:'+String(e?.message||e)}}
  // This permanent user-selected prompt is not removable by source-evidence
  // checkboxes: it is a separate user setting, outside the source transcript.
  const preparedFile=prepared?h.handoffPromptFile:await cs3HandoffFileRead();
  try{edited=cs3HandoffAttachFile(edited,preparedFile)}
  catch(e){return {ok:false,error:String(e?.message||e)}}
  if(edited.length<150||edited.length>18000||!cs3V2Prompt(edited))
   return {ok:false,error:'edited-prompt-out-of-bounds'};
  // Compare-and-swap with the authoritative still-unsent record under the
  // same lock as the HANDOFF state machine. Never touch drafts already opened.
  const policyKey=CS3_HANDOFF_EDIT_PREFIX+conv;
  const parsed=globalThis.__CS3_HANDOFF_EDITOR.parse(base);
  const allKeys=globalThis.__CS3_HANDOFF_EDITOR.keys(base);
  const knownEvidenceIds=new Set(parsed.blocks.flatMap(s=>s.items.map(item=>item.id.slice(-8))));
  const removedEvidence=new Set();
  for(const section of parsed.blocks){
   if(exclusions.includes(section.id))for(const item of section.items)removedEvidence.add(item.id.slice(-8));
   else for(const item of section.items)if(exclusions.includes(item.id))removedEvidence.add(item.id.slice(-8));
  }
  const absentPrevious=msg.resetAll===true?[]:(await cs3V2EditorExclusions(conv)).filter(x=>!allKeys.has(x));
  const absentEvidence=msg.resetAll===true?[]:(await cs3V2EditorEvidenceIds(conv)).filter(x=>!knownEvidenceIds.has(x));
  const savedExclusions=[...new Set([...absentPrevious,...exclusions])];
  const savedEvidence=[...new Set([...absentEvidence,...removedEvidence])];
  if(savedExclusions.length>250||savedEvidence.length>250)
   return {ok:false,error:'editor-exclusion-capacity-exceeded'};
  const update={[policyKey]:{version:1,conversation:conv,
   excludedIds:savedExclusions,excludedEvidenceIds:savedEvidence,
   updatedAt:Date.now(),source:'explicit-editor-click'}};
  if(prepared){
   const next={...h,prompt:edited,editorBasePrompt:base,
    integrity:globalThis.__CS3_HANDOFF_INTEGRITY.recheck(h.integrity,edited),
    editorExcludedIds:exclusions,editedAt:Date.now()};
   for(const [key,row] of Object.entries(handoffs))
    if(row?.conversation===conv&&row?.transferId===h.transferId)handoffs[key]=next;
   update[HKEY]=handoffs;
  }
  if(await currentConversation(id)!==conv)return {ok:false,error:'editor-source-changed-before-save'};
  await chrome.storage.local.set(update);
  return {ok:true,mode:prepared?'prepared':'preview',conversation:conv,
   transferId:prepared?msg.transferId:null,editedText:edited,excludedIds:exclusions,
   info:prepared?'Prepared unsent HANDOFF updated; countdown not restarted.':'Saved for future HANDOFFs in this conversation; no transfer created.'};
 });
}
