'use strict';
// limited to an exact SHA-256 match with a canonical, saved *other* transfer.
// Park that older prompt locally (with a user-visible copy/download affordance)
// BEFORE allowing the current transfer to replace the verified unchanged text.
// Only search the structured HANDOFF preamble. The attachment instructions may
// push the source URL well beyond a fixed 2,400-character prefix.
function cs3HandoffPreambleSourceIds(text){
 // Chrome/ChatGPT can rehydrate the *same* generated draft as rich text,
 // inserting bidi controls or a decorative link glyph before its URL. The
 // content agent already canonicalizes those for HANDOFF recognition; the
 // worker must do the same when checking the one source URL. Never rewrite
 // the saved text itself: backup and replacement use its exact raw bytes.
 const normalized=String(text||'').replace(/[\u200E\u200F\u2060]/g,'')
  .replace(/(Prior conversation URL:\s*)(?:(?:🔗|🌐|↗)\uFE0F?\s*)+(?=https:\/\/chatgpt\.com\/c\/)/g,'$1')
  .replace(/[\u200B-\u200D\uFEFF]/g,'').replace(/\s+/g,' ').trim();
 if(!/^AUTOMATIC CHATSEQUEL HANDOFF(?:\s|\s*[—-])/i.test(normalized))return [];
 const start=normalized.indexOf('Prior conversation URL:');
 if(start<0||start>12000)return [];
 const sectionBreaks=[' 2. RULES',' 2. USER',' 3. WORK'].map(x=>normalized.indexOf(x)).filter(n=>n>=0);
 if(sectionBreaks.length&&start>Math.min(...sectionBreaks))return [];
 const endCandidates=sectionBreaks.filter(n=>n>=start);
 const end=endCandidates.length?Math.min(...endCandidates):Math.min(normalized.length,18000);
 const preamble=normalized.slice(0,end);
 return [...preamble.matchAll(/Prior conversation URL:\s*https:\/\/chatgpt\.com\/c\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?=\s|$)/gi)].map(m=>m[1].toLowerCase());
}
async function cs3ParkExactPriorHandoffDraft(h,reply){
 const fingerprint=reply?.staleHandoffFingerprint;
 if(!/^[0-9a-f]{64}$/.test(fingerprint||'')||
    !Number.isInteger(reply?.staleDraftLength)||reply.staleDraftLength<90||
    reply.staleDraftLength>18000||typeof reply.staleDraftText!=='string'||
    reply.staleDraftText.length!==reply.staleDraftLength)return null;
 // v2.4.17.2: a verified AUTOMATIC platform-limit transfer may displace ONLY a
 // recognizable Conversation Relay-generated HANDOFF draft (see
 // cs3ParkAutomaticGeneratedHandoffDraft: durable park first, exact raw-byte
 // recheck, live session, no Send witness). Any other draft still blocks.
 const manualSource=h?.source==='manual-user-request'&&h.manualConsentVersion===1;
 const automaticSource=!manualSource&&cs3IsAutomaticHandoffSource(h?.source);
 if(!manualSource&&!automaticSource)return null;
 if(cs3HandoffHasSendWitness(h))return null;
 // MUST match the content agent's canonical form; preserve the exact
 // editor text in the backup and re-check it byte-for-byte before replacement.
 const canon=text=>String(text||'').replace(/[\u200E\u200F\u2060]/g,'')
  .replace(/(Prior conversation URL:\s*)(?:(?:🔗|🌐|↗)\uFE0F?\s*)+(?=https:\/\/chatgpt\.com\/c\/)/g,'$1')
  .replace(/[\u200B-\u200D\uFEFF]/g,'').replace(/\s+/g,' ').trim();
 if(await cs3ManualDraftFingerprint(canon(reply.staleDraftText))!==fingerprint)return null;
 if(automaticSource)return cs3ParkAutomaticGeneratedHandoffDraft(h,reply);
 // v2.4.52: HANDOFF NOW must work without a second manual approval. A same-tab attempt that failed
 // before Send leaves its OWN unsent, recognizable generated HANDOFF in the fresh composer (text only,
 // the file was never attached). When that draft names EXACTLY this source conversation, no Send
 // witness exists, no earlier transfer of this source reached Send, and the live session is verified,
 // the exact text is parked durably FIRST and the content agent replaces it only if the raw bytes
 // are still identical. Typed drafts, other sources and native attachments remain blocked.
 if(manualSource&&Number.isInteger(h.sourceTabId)&&h.sourceTabId===h.targetTabId&&
    await verifiedTransferSession(h)){
  const ownIds=cs3HandoffPreambleSourceIds(reply.staleDraftText);
  if(ownIds.length===1&&ownIds[0]===h.conversation){
   const audit=await read(CS3_HANDOFF_SOURCE_DEBUG_KEY,[]);
   const priorReachedSend=(Array.isArray(audit)?audit:[]).some(row=>
    row?.sourceConversation===h.conversation&&row.sourceTabId===h.sourceTabId&&
    row.transferId!==h.transferId&&
    (row.lastKnownPhase==='submitted'||row.lastSendOutcome!=null||row.lastDeliveryStatus!=null));
   const rawHash=await cs3ManualDraftFingerprint(reply.staleDraftText);
   if(!priorReachedSend&&/^[0-9a-f]{64}$/.test(rawHash))return serialized(async()=>{
    const latest=(await read(HKEY,{}))[h.conversation];
    if(!latest||latest.phase!=='drafting'||latest.transferId!==h.transferId||
       latest.prompt!==h.prompt||latest.targetTabId!==h.targetTabId||
       latest.sourceTabId!==h.sourceTabId||cs3HandoffHasSendWitness(latest)||
       !await verifiedTransferSession(latest)||await emergencyStopped(h.sourceTabId))return null;
    const at=Date.now(),saved=await read(CS3_PARKED_HANDOFF_DRAFTS_KEY,[]);
    const rows=(Array.isArray(saved)?saved:[]).filter(x=>
     typeof x?.prompt==='string'&&Number.isFinite(x.savedAt)&&at>=x.savedAt&&at-x.savedAt<30*86400000);
    const entry={prompt:reply.staleDraftText,conversation:h.conversation,
     transferId:'auto-own-source-'+rawHash.slice(0,20),savedAt:at,
     parkedForConversation:h.conversation,previousPhase:'not-established',
     source:'automatic-own-source-unsent-handoff-draft'};
    const deduped=rows.filter(x=>!(x.transferId===entry.transferId&&x.conversation===entry.conversation));
    deduped.push(entry);
    await write(CS3_PARKED_HANDOFF_DRAFTS_KEY,deduped.slice(-CS3_PARKED_HANDOFF_DRAFTS_LIMIT));
    return {fingerprint:rawHash,transferId:latest.transferId,explicitUserApproval:true,
     automaticParkedReplacement:true};
   });
  }
 }
 // An explicit manual restart from the SAME source conversation overwrites
 // HKEY[conversation]. Its prior prompt is retained in previousPromptBackup,
 // not as a second HKEY entry. Reuse that existing backup; never infer
 // ownership from a HANDOFF header, source URL, or a loosely matching prefix.
 const priorText=h.previousPromptBackup;
 // The previous transfer may have been AUTOMATIC, while the new HANDOFF NOW
 // is manual. Only an explicitly archived, same-source PRE-SEND failure may
 // authorize replacement. A matching prompt/header alone is not authority.
 // In particular, a previous submitted transfer must NEVER be overwritten.
 const safeReviewedPrevious=async()=>{
  if(h.source!=='manual-user-request'||h.manualConsentVersion!==1||
     h.previousSourceTabId!==h.sourceTabId||h.targetTabId!==h.sourceTabId||
     !Number.isFinite(h.manuallyRestartedPreNavigationAt)||
     h.manuallyRestartedPreNavigationAt<h.preparedAt||
     h.manuallyRestartedPreNavigationAt>Date.now()||
     typeof h.previousTransferId!=='string'||!h.previousTransferId||
     typeof priorText!=='string'||cs3HandoffHasSendWitness(h))return null;
  const archive=await read(HREVIEW_ARCHIVE,{}),now=Date.now();
  return (Array.isArray(archive?.[h.conversation])?archive[h.conversation]:[]).find(row=>{
   const old=row?.record;
   return row.decision==='explicit-manual-restart-before-navigation'&&
    Number.isFinite(row.reviewedAt)&&row.reviewedAt<=now&&now-row.reviewedAt<86400000&&
    old?.conversation===h.conversation&&old.sourceTabId===h.sourceTabId&&
    old.targetTabId===h.sourceTabId&&old.transferId===h.previousTransferId&&
    old.prompt===priorText&&['failed','stopped'].includes(old.phase)&&
    (old.source==='manual-user-request'||cs3IsAutomaticHandoffSource(old.source))&&
    !cs3HandoffHasSendWitness(old)&&!old.draftReadyAt;
  })||null;
 };
 const safePrevious=await safeReviewedPrevious();
 const previousOwned=reply.previousOwnedDraft;
 const ownerProofMatches=async(old)=>!!(previousOwned&&old&&
   typeof old.prompt==='string'&&old.transferId===previousOwned.transferId&&
   await cs3ManualDraftFingerprint(old.prompt)===previousOwned.promptHash);
 if(safePrevious&&typeof priorText==='string'&&priorText.length>=90&&priorText.length<=18000&&
    h.source==='manual-user-request'&&h.previousSourceTabId===h.sourceTabId&&
    Number.isFinite(h.manuallyRestartedPreNavigationAt)&&
    h.manuallyRestartedPreNavigationAt>=h.preparedAt&&
    h.manuallyRestartedPreNavigationAt<=Date.now()&&
    (await cs3ManualDraftFingerprint(canon(priorText))===fingerprint||
     (h.previousTransferId===previousOwned?.transferId&&
      await cs3ManualDraftFingerprint(priorText)===previousOwned.promptHash))){
  return serialized(async()=>{
   const latest=(await read(HKEY,{}))[h.conversation];
   const verifiedAgain=await safeReviewedPrevious();
   if(!verifiedAgain||verifiedAgain.reviewedAt!==safePrevious.reviewedAt||
      verifiedAgain.record?.transferId!==safePrevious.record?.transferId||
      !latest||latest.phase!=='drafting'||latest.transferId!==h.transferId||
      latest.targetTabId!==h.targetTabId||latest.prompt!==h.prompt||
      latest.previousPromptBackup!==priorText||
      await emergencyStopped(h.sourceTabId))return null;
   const now=Date.now();
   const existing=await read(CS3_PARKED_HANDOFF_DRAFTS_KEY,[]);
   const rows=(Array.isArray(existing)?existing:[]).filter(x=>
    x?.prompt&&Number.isFinite(x.savedAt)&&now-x.savedAt>=0&&now-x.savedAt<30*86400000);
   const priorId='prior-same-source-'+fingerprint.slice(0,20);
   const entry={prompt:reply.staleDraftText,conversation:h.conversation,
    transferId:priorId,savedAt:now,parkedForConversation:h.conversation,
    previousPhase:'failed',source:'verified-reviewed-unsent-prior-prompt-backup'};
   const deduped=rows.filter(x=>!(x.transferId===priorId&&x.conversation===h.conversation));
   deduped.push(entry);
   await write(CS3_PARKED_HANDOFF_DRAFTS_KEY,deduped.slice(-CS3_PARKED_HANDOFF_DRAFTS_LIMIT));
   return {fingerprint,transferId:h.transferId};
  });
 }
 // Several failed same-tab attempts can leave an older, unchanged ChatGPT
 // composer draft. The immediately preceding prompt backup is then NOT the
 // draft on screen. Match historical, explicitly reviewed pre-navigation
 // attempts of this SAME conversation by exact SHA-256, without granting
 // ownership based on a HANDOFF-looking header or a loosely matching prefix.
 if(h.source==='manual-user-request'&&h.previousSourceTabId===h.sourceTabId&&
    Number.isFinite(h.manuallyRestartedPreNavigationAt)&&
    h.manuallyRestartedPreNavigationAt>=h.preparedAt&&
    h.manuallyRestartedPreNavigationAt<=Date.now()){
  const archive=await read(HREVIEW_ARCHIVE,{});
  const historicRows=Array.isArray(archive?.[h.conversation])?archive[h.conversation]:[];
  const matching=[];
  const currentTime=Date.now();
  for(const row of historicRows){
   const old=row?.record;
   if(row?.decision!=='explicit-manual-restart-before-navigation'||
      !old||old.conversation!==h.conversation||old.sourceTabId!==h.sourceTabId||
      old.targetTabId!==h.targetTabId||
      !(old.source==='manual-user-request'||cs3IsAutomaticHandoffSource(old.source))||
      !['failed','stopped'].includes(old.phase)||
      old.sendingAt||old.sentAt||old.sendAuthorizedAt||old.sendClickAcknowledgedAt||
      old.deliveryVerifiedAt||old.draftReadyAt||
      !Number.isFinite(row.reviewedAt)||row.reviewedAt>currentTime||
      currentTime-row.reviewedAt>24*3600000||
      typeof old.prompt!=='string'||old.prompt.length<90||old.prompt.length>18000)continue;
   if(await cs3ManualDraftFingerprint(canon(old.prompt))===fingerprint||
      await ownerProofMatches(old))
    matching.push({row,old});
  }
  if(matching.length){
   // Never authorize if the archived source proof changes while awaiting
   // the SHA digest or storage writes. Preserve the full unsent draft first.
   const chosen=matching.sort((a,b)=>b.row.reviewedAt-a.row.reviewedAt)[0];
   return serialized(async()=>{
    const latest=(await read(HKEY,{}))[h.conversation];
    if(!latest||latest.phase!=='drafting'||latest.transferId!==h.transferId||
       latest.targetTabId!==h.targetTabId||latest.prompt!==h.prompt||
       await emergencyStopped(h.sourceTabId))return null;
    const checked=await read(HREVIEW_ARCHIVE,{});
    const still=(Array.isArray(checked?.[h.conversation])?checked[h.conversation]:[])
     .some(x=>x?.decision===chosen.row.decision&&
       x.reviewedAt===chosen.row.reviewedAt&&x.record?.transferId===chosen.old.transferId&&
       x.record?.prompt===chosen.old.prompt&&x.record?.phase===chosen.old.phase&&
       x.record?.sourceTabId===chosen.old.sourceTabId);
    if(!still)return null;
    const at=Date.now();
    const existing=await read(CS3_PARKED_HANDOFF_DRAFTS_KEY,[]);
    const rows=(Array.isArray(existing)?existing:[]).filter(x=>
     x?.prompt&&Number.isFinite(x.savedAt)&&at-x.savedAt>=0&&at-x.savedAt<30*86400000);
    const priorId='archived-same-source-'+fingerprint.slice(0,20);
    const entry={prompt:reply.staleDraftText,conversation:h.conversation,
     transferId:priorId,savedAt:at,parkedForConversation:h.conversation,
     previousPhase:chosen.old.phase,source:'verified-reviewed-unsent-attempt'};
    const deduped=rows.filter(x=>!(x.transferId===priorId&&x.conversation===h.conversation));
    deduped.push(entry);
    await write(CS3_PARKED_HANDOFF_DRAFTS_KEY,deduped.slice(-CS3_PARKED_HANDOFF_DRAFTS_LIMIT));
    return {fingerprint,transferId:h.transferId};
   });
  }
 }
 // A user-requested manual restart may encounter a hydrated, unsent HANDOFF
 // created by an older extension version, before exact ownership markers were
 // available. Do not strand the user: the current user click permits replacing
 // ONLY a generated HANDOFF for this SAME conversation and only after proving
 // that the immediately preceding transfer was a recorded PRE-SEND failure.
 // Park the entire displaced text durably before writing anything. Never treat
 // this as permission for automatic background HANDOFFs, other conversations,
 // arbitrary drafts, or any transfer with a possible Send witness.
 if(h.source==='manual-user-request'&&h.manualConsentVersion===1&&
    h.previousSourceTabId===h.sourceTabId&&
    Number.isFinite(h.manuallyRestartedPreNavigationAt)&&
    h.manuallyRestartedPreNavigationAt>=h.preparedAt&&
    h.manuallyRestartedPreNavigationAt<=Date.now()&&
    !cs3HandoffHasSendWitness(h)&&
    typeof h.previousTransferId==='string'&&
    typeof h.previousPromptBackup==='string'&&
    h.previousPromptBackup.length>=90){
  const stale=canon(reply.staleDraftText);
  const prefix=/^AUTOMATIC CHATSEQUEL HANDOFF(?:\s|\s*[—-])/i.test(stale);
  // The transferred excerpts can legitimately quote the same URL repeatedly.
  // Authenticate the metadata line at the TOP of the generated handoff,
  // not every historic quotation inside its 17K-character body.
  const header=stale.slice(0,1100);
  const sourceMatches=[...header.matchAll(/Prior conversation URL:\s*https:\/\/chatgpt\.com\/c\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?=\s|$)/gi)];
  if(prefix&&sourceMatches.length===1&&sourceMatches[0][1].toLowerCase()===h.conversation){
   const history=await read(HREVIEW_ARCHIVE,{});
   const rows=Array.isArray(history?.[h.conversation])?history[h.conversation]:[];
   const prior=rows.find(row=>row?.decision==='explicit-manual-restart-before-navigation'&&
     row.record?.transferId===h.previousTransferId&&
     row.record?.conversation===h.conversation&&
     row.record?.sourceTabId===h.sourceTabId&&
     row.record?.targetTabId===h.sourceTabId&&
     row.record?.source==='manual-user-request'&&
     ['failed','stopped'].includes(row.record.phase)&&
     typeof row.record.prompt==='string'&&
     row.record.prompt===h.previousPromptBackup&&
     !cs3HandoffHasSendWitness(row.record)&&!row.record.draftReadyAt&&
     Number.isFinite(row.reviewedAt)&&Date.now()-row.reviewedAt>=0&&
     Date.now()-row.reviewedAt<24*3600000);
   if(prior){
    return serialized(async()=>{
     const latest=(await read(HKEY,{}))[h.conversation];
     if(!latest||latest.phase!=='drafting'||latest.transferId!==h.transferId||
        latest.targetTabId!==h.targetTabId||latest.sourceTabId!==h.sourceTabId||
        latest.prompt!==h.prompt||latest.previousTransferId!==h.previousTransferId||
        await emergencyStopped(h.sourceTabId))return null;
     const again=await read(HREVIEW_ARCHIVE,{});
     if(!(Array.isArray(again?.[h.conversation])&&again[h.conversation].some(row=>
       row?.decision==='explicit-manual-restart-before-navigation'&&
       row.record?.transferId===prior.record.transferId&&
       row.record?.prompt===prior.record.prompt&&
       row.record?.phase===prior.record.phase&&
       row.reviewedAt===prior.reviewedAt)))return null;
     const at=Date.now();
     const existing=await read(CS3_PARKED_HANDOFF_DRAFTS_KEY,[]);
     const parked=(Array.isArray(existing)?existing:[]).filter(x=>
       x?.prompt&&Number.isFinite(x.savedAt)&&at>=x.savedAt&&at-x.savedAt<30*86400000);
     const entry={prompt:reply.staleDraftText,conversation:h.conversation,
       transferId:'same-source-pre-send-'+fingerprint.slice(0,20),savedAt:at,
       parkedForConversation:h.conversation,previousPhase:prior.record.phase,
       source:'explicit-manual-restart-matching-source-unsent-draft'};
     const deduped=parked.filter(x=>x.transferId!==entry.transferId||x.conversation!==entry.conversation);
     deduped.push(entry);
     await write(CS3_PARKED_HANDOFF_DRAFTS_KEY,deduped.slice(-CS3_PARKED_HANDOFF_DRAFTS_LIMIT));
     return {fingerprint,transferId:h.transferId};
    });
   }
  }
 }
 // v2.3.8 — Last-resort recovery for a same-source HANDOFF draft after
 // repeated, provably pre-Send manual retries. An older UI draft can outlive
 // the exact previous transfer record. The user must have separately approved
 // replacing THAT unsent HANDOFF in the source popup, rather than merely
 // clicking HANDOFF NOW. Never use this path for automatic transfers.
 if(h.source==='manual-user-request'&&h.manualConsentVersion===1&&
    h.priorDraftReplacementConsentVersion===1&&
    h.previousSourceTabId===h.sourceTabId&&h.targetTabId===h.sourceTabId&&
    typeof h.previousTransferId==='string'&&h.previousTransferId&&
    typeof h.previousPromptBackup==='string'&&
    Number.isFinite(h.manuallyRestartedPreNavigationAt)&&
    h.manuallyRestartedPreNavigationAt>=h.preparedAt&&
    Date.now()-h.manuallyRestartedPreNavigationAt>=0&&
    Date.now()-h.manuallyRestartedPreNavigationAt<15*60000&&
    !cs3HandoffHasSendWitness(h)){
  const stale=canon(reply.staleDraftText);
  const header=stale.slice(0,1800);
  const sameSource=[...header.matchAll(/Prior conversation URL:\s*https:\/\/chatgpt\.com\/c\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?=\s|$)/gi)];
  const expectedSource=sameSource.length===1&&sameSource[0][1].toLowerCase()===h.conversation;
  // Never replace arbitrary editor text or a HANDOFF belonging to another chat.
  if(/^AUTOMATIC CHATSEQUEL HANDOFF(?:\s|\s*[—-])/i.test(stale)&&expectedSource){
   const sourceRows=await read(CS3_HANDOFF_SOURCE_DEBUG_KEY,[]);
   const priorProof=(Array.isArray(sourceRows)?sourceRows:[]).some(row=>
    row?.sourceTabId===h.sourceTabId&&row.sourceConversation===h.conversation&&
    row.transferId===h.previousTransferId&&row.navigationMode==='direct-same-tab'&&
    row.lastKnownPhase==='failed'&&cs3KnownHandoffDraftConflict(row.lastFailureCode)&&
    Number.isFinite(row.recordedAt)&&Date.now()-row.recordedAt>=0&&
    Date.now()-row.recordedAt<24*3600000&&
    row.lastSendOutcome==null&&
    row.lastDeliveryStatus==null);
   if(priorProof)return serialized(async()=>{
    const latest=(await read(HKEY,{}))[h.conversation];
    if(!latest||latest.phase!=='drafting'||latest.transferId!==h.transferId||
       latest.sourceTabId!==h.sourceTabId||latest.targetTabId!==h.targetTabId||
       latest.prompt!==h.prompt||latest.priorDraftReplacementConsentVersion!==1||
       latest.previousTransferId!==h.previousTransferId||
       cs3HandoffHasSendWitness(latest)||await emergencyStopped(h.sourceTabId))return null;
    // Store the COMPLETE editor text before permitting a one-time replacement.
    const at=Date.now(),old=await read(CS3_PARKED_HANDOFF_DRAFTS_KEY,[]);
    const rows=(Array.isArray(old)?old:[]).filter(x=>x?.prompt&&
      Number.isFinite(x.savedAt)&&at>=x.savedAt&&at-x.savedAt<30*86400000);
    const record={prompt:reply.staleDraftText,conversation:h.conversation,
     transferId:'manual-reviewed-stale-'+fingerprint.slice(0,20),savedAt:at,
     parkedForConversation:h.conversation,previousPhase:'failed',
     source:'explicit-user-approved-same-source-unsent-draft'};
    rows.push(record);
    await write(CS3_PARKED_HANDOFF_DRAFTS_KEY,rows.slice(-CS3_PARKED_HANDOFF_DRAFTS_LIMIT));
    return {fingerprint,transferId:h.transferId};
   });
  }
 }
 // v2.3.10: a new, explicitly confirmed HANDOFF NOW can encounter a
 // ChatGPT-hydrated unsent HANDOFF draft whose historical transfer record was
 // pruned or lost across updates. The prior record is not a prerequisite for
 // replacing text which the user *separately approved* at initiation, provided
 // its current visible bytes prove this is a Conversation Relay HANDOFF from EXACTLY
 // the same source conversation. No background, cross-conversation or ordinary
 // user-authored text is eligible. The full stale editor text is durably
 // parked and revalidated by the content script before a single replacement.
 if(h.source==='manual-user-request'&&h.manualConsentVersion===1&&
    h.priorDraftReplacementConsentVersion===1&&
    h.sourceTabId===h.targetTabId&&Number.isInteger(h.sourceTabId)&&
    Number.isFinite(h.manualConfirmedAt)&&Number.isFinite(h.preparedAt)&&
    h.manualConfirmedAt>=h.preparedAt&&h.manualConfirmedAt-h.preparedAt<60000&&
    Date.now()>=h.manualConfirmedAt&&Date.now()-h.manualConfirmedAt<15*60000&&
    !cs3HandoffHasSendWitness(h)){
  const stale=canon(reply.staleDraftText);
  // Self-contained because this recovery block is also regression-tested in isolation.
  const preambleEnd=[' 2. RULES',' 2. USER',' 3. WORK']
   .map(marker=>stale.indexOf(marker)).filter(i=>i>=0);
  const preamble=stale.slice(0,preambleEnd.length?Math.min(...preambleEnd):18000);
  const ids=[...preamble.matchAll(/Prior conversation URL:\s*https:\/\/chatgpt\.com\/c\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?=\s|$)/gi)]
   .map(m=>m[1].toLowerCase());
  if(/^AUTOMATIC CHATSEQUEL HANDOFF(?:\s|\s*[—-])/i.test(stale)&&
     ids.length===1&&ids[0]===h.conversation&&
     await verifiedTransferSession(h)){
   // Never infer that a historical Send was safe to repeat: a prior submitted
   // or uncertain delivery in this same source/tab needs separate user review.
   const audit=await read(CS3_HANDOFF_SOURCE_DEBUG_KEY,[]);
   if((Array.isArray(audit)?audit:[]).some(row=>
      row?.sourceConversation===h.conversation&&row.sourceTabId===h.sourceTabId&&
      row.transferId!==h.transferId&&
      (row.lastKnownPhase==='submitted'||row.lastSendOutcome!=null||
       row.lastDeliveryStatus!=null)))return null;
   return serialized(async()=>{
    const latest=(await read(HKEY,{}))[h.conversation];
    if(!latest||latest.phase!=='drafting'||latest.transferId!==h.transferId||
       latest.sourceTabId!==h.sourceTabId||latest.targetTabId!==h.targetTabId||
       latest.prompt!==h.prompt||latest.priorDraftReplacementConsentVersion!==1||
       cs3HandoffHasSendWitness(latest)||
       !await verifiedTransferSession(latest)||await emergencyStopped(latest.sourceTabId))return null;
    const at=Date.now(),saved=await read(CS3_PARKED_HANDOFF_DRAFTS_KEY,[]);
    const rows=(Array.isArray(saved)?saved:[]).filter(x=>
     x?.prompt&&Number.isFinite(x.savedAt)&&at>=x.savedAt&&at-x.savedAt<30*86400000);
    const entry={prompt:reply.staleDraftText,conversation:h.conversation,
     transferId:'confirmed-same-source-'+fingerprint.slice(0,20),savedAt:at,
     parkedForConversation:h.conversation,previousPhase:'not-established',
     source:'fresh-explicit-manual-consent-same-source-draft'};
    const deduped=rows.filter(x=>!(x.transferId===entry.transferId&&x.conversation===entry.conversation));
    deduped.push(entry);
    await write(CS3_PARKED_HANDOFF_DRAFTS_KEY,deduped.slice(-CS3_PARKED_HANDOFF_DRAFTS_LIMIT));
    return {fingerprint,transferId:latest.transferId};
   });
  }
 }
 // Explicitly reviewed, foreign-source *generated* HANDOFF: Chrome can
 // restore an older draft into the otherwise fresh ChatGPT home composer.
 // This path does NOT infer ownership from the header. The user separately
 // consents to parking any existing generated HANDOFF, including from another
 // source; preserve it durably and require a raw byte-for-byte target recheck.
 // Automatic transfers, arbitrary user drafts and native attachments remain
 // ineligible. A stale ordinary message cannot be converted by this branch.
 if(h.source==='manual-user-request'&&h.manualConsentVersion===1&&
    h.priorDraftReplacementConsentVersion===1&&
    h.sourceTabId===h.targetTabId&&Number.isInteger(h.sourceTabId)&&
    Number.isFinite(h.manualConfirmedAt)&&Number.isFinite(h.preparedAt)&&
    h.manualConfirmedAt>=h.preparedAt&&h.manualConfirmedAt-h.preparedAt<60000&&
    Date.now()>=h.manualConfirmedAt&&Date.now()-h.manualConfirmedAt<15*60000&&
    !cs3HandoffHasSendWitness(h)&&await verifiedTransferSession(h)){
  const ids=cs3HandoffPreambleSourceIds(reply.staleDraftText);
  // A single independently identifiable source is required. If it matches
  // this source, the stricter paths above should have been preferred.
  // v2.4.30: also accept a generated HANDOFF whose single source is THIS conversation. After a failed
  // attempt in the same tab, Chrome/ChatGPT keeps that attempt's own unsent draft in the fresh composer; the
  // stricter provenance paths above cannot prove it (no session claim survives the failed navigation) and
  // the user was left with a button that could never succeed. The exact text is still parked durably first,
  // consent + no-Send-witness + verified session are still required, and the agent re-checks the raw hash.
  if(ids.length===1){
   const rawHash=await cs3ManualDraftFingerprint(reply.staleDraftText);
   if(/^[0-9a-f]{64}$/.test(rawHash))return serialized(async()=>{
    const latest=(await read(HKEY,{}))[h.conversation];
    if(!latest||latest.phase!=='drafting'||latest.transferId!==h.transferId||
       latest.prompt!==h.prompt||latest.targetTabId!==h.targetTabId||
       latest.sourceTabId!==h.sourceTabId||
       latest.priorDraftReplacementConsentVersion!==1||
       cs3HandoffHasSendWitness(latest)||
       !await verifiedTransferSession(latest)||await emergencyStopped(h.sourceTabId))return null;
    const at=Date.now(),saved=await read(CS3_PARKED_HANDOFF_DRAFTS_KEY,[]);
    const rows=(Array.isArray(saved)?saved:[]).filter(x=>
     typeof x?.prompt==='string'&&Number.isFinite(x.savedAt)&&
     at>=x.savedAt&&at-x.savedAt<30*86400000);
    const entry={prompt:reply.staleDraftText,conversation:ids[0],
     transferId:'approved-cross-source-'+rawHash.slice(0,20),savedAt:at,
     parkedForConversation:h.conversation,previousPhase:'not-established',
     source:'explicit-user-approved-other-source-unsent-handoff'};
    const deduped=rows.filter(x=>x.transferId!==entry.transferId||
     x.conversation!==entry.conversation);
    deduped.push(entry);
    await write(CS3_PARKED_HANDOFF_DRAFTS_KEY,
     deduped.slice(-CS3_PARKED_HANDOFF_DRAFTS_LIMIT));
    // The content agent independently checks the exact raw hash and active
    // transfer authorization before replacing the saved editor text.
    return {fingerprint:rawHash,transferId:latest.transferId,
     explicitUserApproval:true};
   });
  }
 }
 const items=await read(HKEY,{});
 const candidates=Object.entries(items).filter(([key,other])=>
  key===other?.conversation&&other.conversation!==h.conversation&&
  typeof other.prompt==='string'&&other.prompt.length>=90&&other.prompt.length<=18000&&
  ['submitted','failed','stopped'].includes(other.phase));
 const matched=[];
 for(const [,old] of candidates){
  if(await cs3ManualDraftFingerprint(canon(old.prompt))===fingerprint)matched.push(old);
 }
 if(matched.length!==1)return null;
 const previous=matched[0];
 // A second active transfer in this same tab is a conflict, not a stale draft.
 if(Object.entries(items).some(([key,other])=>key===other?.conversation&&
   other.conversation!==h.conversation&&other.sourceTabId===h.targetTabId&&
   other.targetTabId===h.targetTabId&&
   !['submitted','failed','stopped'].includes(other.phase)))return null;
 return serialized(async()=>{
  const latestRecords=await read(HKEY,{});
  const latest=latestRecords[h.conversation],old=latestRecords[previous.conversation];
  if(!latest||latest.phase!=='drafting'||latest.transferId!==h.transferId||
     latest.targetTabId!==h.targetTabId||!old||
     old.transferId!==previous.transferId||old.prompt!==previous.prompt||
     Object.entries(latestRecords).some(([key,other])=>key===other?.conversation&&
      other.conversation!==h.conversation&&other.sourceTabId===h.targetTabId&&
      other.targetTabId===h.targetTabId&&
      !['submitted','failed','stopped'].includes(other.phase))||
     await emergencyStopped(h.sourceTabId))return null;
  const at=Date.now();
  const existing=await read(CS3_PARKED_HANDOFF_DRAFTS_KEY,[]);
  const rows=(Array.isArray(existing)?existing:[]).filter(x=>
   x?.prompt&&Number.isFinite(x.savedAt)&&at-x.savedAt>=0&&at-x.savedAt<30*86400000);
  const entry={prompt:reply.staleDraftText,conversation:old.conversation,
   transferId:old.transferId,savedAt:at,parkedForConversation:h.conversation,
   previousPhase:old.phase};
  // Repeated retries must not create multiple copies.
  const deduped=rows.filter(x=>!(x.transferId===entry.transferId&&x.conversation===entry.conversation));
  deduped.push(entry);
  await write(CS3_PARKED_HANDOFF_DRAFTS_KEY,deduped.slice(-CS3_PARKED_HANDOFF_DRAFTS_LIMIT));
  return {fingerprint,transferId:h.transferId};
 });
}
// v2.4.17.2: Chrome/ChatGPT can restore an older, UNSENT generated HANDOFF into
// the fresh home composer. Requiring the user to go back and approve that made
// automatic HANDOFF stall. For a verified automatic source we now (1) require a
// recognizable generated HANDOFF with exactly one identifiable source URL,
// (2) require live session binding + current automatic consent + no Send
// witness, (3) durably park the EXACT text, and only then (4) let the content
// agent replace it if the raw bytes are still identical. Anything else (typed
// text, native attachments, unknown drafts) is untouched and still blocks.
async function cs3ParkAutomaticGeneratedHandoffDraft(h,reply){
 if(!Number.isInteger(h.sourceTabId)||h.sourceTabId!==h.targetTabId)return null;
 if(!await verifiedTransferSession(h)||!await handoffHasConsent(h))return null;
 const ids=cs3HandoffPreambleSourceIds(reply.staleDraftText);
 if(ids.length!==1)return null;
 const rawHash=await cs3ManualDraftFingerprint(reply.staleDraftText);
 if(!/^[0-9a-f]{64}$/.test(rawHash))return null;
 return serialized(async()=>{
  const latest=(await read(HKEY,{}))[h.conversation];
  if(!latest||latest.phase!=='drafting'||latest.transferId!==h.transferId||
     latest.prompt!==h.prompt||latest.targetTabId!==h.targetTabId||
     latest.sourceTabId!==h.sourceTabId||cs3HandoffHasSendWitness(latest)||
     !await verifiedTransferSession(latest)||await emergencyStopped(h.sourceTabId))return null;
  const at=Date.now(),saved=await read(CS3_PARKED_HANDOFF_DRAFTS_KEY,[]);
  const rows=(Array.isArray(saved)?saved:[]).filter(x=>
   typeof x?.prompt==='string'&&Number.isFinite(x.savedAt)&&at>=x.savedAt&&at-x.savedAt<30*86400000);
  const entry={prompt:reply.staleDraftText,conversation:ids[0],
   transferId:'auto-generated-handoff-'+rawHash.slice(0,20),savedAt:at,
   parkedForConversation:h.conversation,previousPhase:'not-established',
   source:'automatic-recognized-generated-unsent-handoff'};
  const deduped=rows.filter(x=>x.transferId!==entry.transferId||x.conversation!==entry.conversation);
  deduped.push(entry);
  await write(CS3_PARKED_HANDOFF_DRAFTS_KEY,deduped.slice(-CS3_PARKED_HANDOFF_DRAFTS_LIMIT));
  return {fingerprint:rawHash,transferId:latest.transferId,explicitUserApproval:true,
   automaticParkedReplacement:true};
 });
}
// Diagnostic-only, bounded metadata for the exact rejected composer. Never
// expose text, hashes, transfer IDs, URLs or attachment contents in DEBUG.
async function cs3DraftRefusalEvidence(h,reply){
 const t=reply?.staleDraftText;
 const present=typeof t==='string',len=present?t.length:0;
 const canon=text=>String(text||'').replace(/[\u200E\u200F\u2060]/g,'')
  .replace(/(Prior conversation URL:\s*)(?:(?:🔗|🌐|↗)\uFE0F?\s*)+(?=https:\/\/chatgpt\.com\/c\/)/g,'$1')
  .replace(/[\u200B-\u200D\uFEFF]/g,'').replace(/\s+/g,' ').trim();
 const c=canon(t),urls=cs3HandoffPreambleSourceIds(c);
 const archive=await read(HREVIEW_ARCHIVE,{});
 const rows=Array.isArray(archive?.[h?.conversation])?archive[h.conversation]:[];
 const previous=rows.filter(row=>row?.record?.transferId===h?.previousTransferId);
 const exact=previous.filter(row=>row?.decision==='explicit-manual-restart-before-navigation'&&
   row.record?.conversation===h.conversation&&row.record?.sourceTabId===h.sourceTabId&&
   row.record?.targetTabId===h.sourceTabId&&row.record?.source==='manual-user-request'&&
   ['failed','stopped'].includes(row.record.phase)&&
   row.record?.prompt===h.previousPromptBackup&&
   !cs3HandoffHasSendWitness(row.record)&&!row.record.draftReadyAt&&
   Number.isFinite(row.reviewedAt)&&Date.now()>=row.reviewedAt&&Date.now()-row.reviewedAt<86400000);
 let hashMatches=null;
 if(present&&len>=90&&len<=18000&&/^[0-9a-f]{64}$/.test(reply?.staleHandoffFingerprint||''))
   hashMatches=(await cs3ManualDraftFingerprint(c))===reply.staleHandoffFingerprint;
 return {phase:'prior-handoff-proof',length:len,
   textPresent:present,lengthMatch:len===reply?.staleDraftLength,
   validLength:len>=90&&len<=18000,canonicalHashMatches:hashMatches,
   recognizedHeader:/^AUTOMATIC CHATSEQUEL HANDOFF(?:\s|\s*[—-])/i.test(c),
   headerUrlCount:urls.length,headerSourceMatches:urls.length===1&&urls[0]===h?.conversation,
   manualSource:h?.source==='manual-user-request',manualConsent:h?.manualConsentVersion===1,
   previousSourceMatches:h?.previousSourceTabId===h?.sourceTabId,
   previousTransferRecorded:typeof h?.previousTransferId==='string',
   previousBackupRecorded:typeof h?.previousPromptBackup==='string',
   reviewTimestampValid:Number.isFinite(h?.manuallyRestartedPreNavigationAt)&&
    h.manuallyRestartedPreNavigationAt>=h.preparedAt&&h.manuallyRestartedPreNavigationAt<=Date.now(),
   sendWitness:cs3HandoffHasSendWitness(h),
   archivedRows:Math.min(rows.length,999),matchingPreviousRows:Math.min(previous.length,99),
   strictProvenanceRows:Math.min(exact.length,99),
   ownClaimPresent:!!reply?.previousOwnedDraft,
   replacementConsent:h?.priorDraftReplacementConsentVersion===1,
   sessionVerified:await verifiedTransferSession(h),
   sameTab:h?.sourceTabId===h?.targetTabId,
   manualConfirmationRecent:Number.isFinite(h?.manualConfirmedAt)&&
    Number.isFinite(h?.preparedAt)&&h.manualConfirmedAt>=h.preparedAt&&
    h.manualConfirmedAt-h.preparedAt<60000&&Date.now()-h.manualConfirmedAt>=0&&
    Date.now()-h.manualConfirmedAt<15*60000};
}
// Bounded READ-ONLY target-tab lookup for HANDOFF draft insertion and the
// pre-dispatch Send gate. Chrome timeouts are UNKNOWN, not proof that a tab was
// closed. Do not time out the actual draft write or one-use Send mutation:
// a late reply may reflect a write/click that already happened.
async function cs3BoundedHandoffDraftTargetTabGet(id,timeoutMs=2500){
 let timer=null;
 const timeoutError=new Error('handoff-draft-target-tab-lookup-timeout');
 try{
  const tab=await Promise.race([
   Promise.resolve().then(()=>chrome.tabs.get(id)),
   new Promise((_resolve,reject)=>{timer=setTimeout(()=>reject(timeoutError),timeoutMs)})
  ]);
  if(!tab||tab.id!==id||typeof tab.url!=='string'||!tab.url)
   throw new Error('handoff-draft-target-tab-identity-unverified');
  return tab;
 }catch(error){
  if(typeof storageQueueDiagnostics!=='undefined'){
   if(error===timeoutError)storageQueueDiagnostics.handoffDraftTargetTabLookupTimeouts++;
   else storageQueueDiagnostics.handoffDraftTargetTabLookupErrors++;
  }
  throw error;
 }finally{if(timer!==null)clearTimeout(timer)}
}
// v2.4.63: every pre-WRITE wait in drafting (fresh-chat navigation, handoff agent install, target
// document binding) shares the same 90 s window as the retryable WRITE branch. Before, these three waits
// retried forever with no visible failure. The failure text is the exact "Draft not ready after 90s: <code>"
// form that 02c reviewable recovery (CS3_TRANSIENT_TARGET_PROBE_ERRORS) already accepts. Nothing is typed.
async function cs3PreWriteDraftWait(conv,h,error){
 const now=Date.now(),since=h.openedAt||h.preparedAt||now;
 if(now-since>HANDOFF_DRAFT_MAX_WAIT_MS){
  await markHandoff(conv,'drafting',{phase:'failed',error:'Draft not ready after 90s: '+error+'; text preserved; see DEBUG',
   draftLastError:error,draftLastAttemptAt:now},h.transferId);
  return;
 }
 await markHandoff(conv,'drafting',{draftLastError:error,draftLastAttemptAt:now},h.transferId);
}
// Serialize draft attempts: page-load events and both page agents can request
// the same operation concurrently. Keep the target tab and saved prompt stable.
async function placeHandoffDraft(conv){
 const candidate=(await read(HKEY,{}))[conv];
 if(candidate&&await emergencyStopped(candidate.sourceTabId))return;
 if(handoffDraftInFlight.has(conv))return handoffDraftInFlight.get(conv);
 const task=(async()=>{
  let h=(await read(HKEY,{}))[conv];if(h?.phase!=='drafting'||!Number.isInteger(h.targetTabId))return;
  if(await stopInactiveAutomaticHandoff(h))return;
  if(!await verifiedTransferSession(h)||h.sourceTabId!==h.targetTabId||h.conversation!==conv){await markHandoff(conv,'drafting',{phase:'failed',error:'HANDOFF source/tab binding missing; saved context preserved'},h.transferId);return;}
  const target=h.targetTabId;
  let tab;
  try{tab=await cs3BoundedHandoffDraftTargetTabGet(target)}catch(_e){
   // A stalled/rejected read does NOT prove a closed tab. Keep the prompt
   // intact and retry only the read-only preflight on the next page tick.
   // After the ordinary 90s draft window, fail visibly without inserting.
   const now=Date.now(),since=h.openedAt||h.preparedAt||now;
   if(now-since>HANDOFF_DRAFT_MAX_WAIT_MS){
    await markHandoff(conv,'drafting',{phase:'failed',
     error:'HANDOFF target tab could not be verified within 90s; text preserved; no draft inserted',
     draftLastError:'handoff-target-tab-unverified',draftLastAttemptAt:now},h.transferId);
   }else{
    await markHandoff(conv,'drafting',{draftLastError:'handoff-target-tab-unverified',
     draftLastAttemptAt:now,draftAttempts:(h.draftAttempts||0)+1},h.transferId);
   }
   return;
  }
  // chrome.tabs.update() may still be committing the navigation. Never
  // deliver a write request to the original conversation's old document.
  // Keep the HANDOFF in drafting so the new-page load/tick can retry safely.
  if(isTemporaryChatUrl(tab.url)){
   // Fail closed: this URL is NOT a saved chat. Keep the existing HANDOFF
   // prompt in durable storage for explicit recovery; never type or send it.
   await markHandoff(conv,'drafting',{phase:'failed',
    error:'Temporary Chat target rejected; HANDOFF prompt preserved; return to the source chat',
    draftLastError:'temporary-chat-target-rejected',draftLastAttemptAt:Date.now()},h.transferId);
   return;
  }
  if(!isFreshChatUrl(tab.url)){
   await cs3PreWriteDraftWait(conv,h,'waiting-for-fresh-chat-navigation');return;
  }
  if(await stopInactiveAutomaticHandoff(h))return;
  if(!await installHandoffAgent(target)){
   await cs3PreWriteDraftWait(conv,h,'waiting-for-handoff-agent');return;
  }
  try{
   if(await stopInactiveAutomaticHandoff((await read(HKEY,{}))[conv]))return;
   const targetDocument=await cs3BoundTargetDocument(target,h.targetDocumentId);
   if(!targetDocument.ok){
    await cs3PreWriteDraftWait(conv,h,targetDocument.error||'document-identity-unavailable');
    return;
   }
   let reply=await cs3SendToTargetDocument(target,{type:'CS3_HANDOFF_WRITE',conversation:conv,transferId:h.transferId,prompt:h.prompt,attachment:[h.handoffPromptFile,...(h.handoffEvidenceFiles?.length?h.handoffEvidenceFiles:[h.handoffEvidenceFile])].filter(x=>x?.version===2),sourceMode:h.sourceMode||null},targetDocument.documentId);
   if(!reply?.ok&&reply?.error==='composer-contains-previous-handoff'){
    const permission=await cs3ParkExactPriorHandoffDraft(h,reply);
    if(permission){
     // Re-read every transfer fence after parking and before the only replacement.
     const now=(await read(HKEY,{}))[conv];
     if(now?.phase==='drafting'&&now.transferId===h.transferId&&
        !await emergencyStopped(h.sourceTabId)){
      reply=await cs3SendToTargetDocument(target,{type:'CS3_HANDOFF_WRITE',
       conversation:conv,transferId:h.transferId,prompt:h.prompt,attachment:[h.handoffPromptFile,...(h.handoffEvidenceFiles?.length?h.handoffEvidenceFiles:[h.handoffEvidenceFile])].filter(x=>x?.version===2),sourceMode:h.sourceMode||null,
       replaceKnownDraft:permission},targetDocument.documentId);
     }
    }else {
     const refusal=await cs3DraftRefusalEvidence(h,reply);
     reply={ok:false,error:'prior-handoff-draft-not-proven-safe-to-replace',retryable:false,
      draftCollisionProbe:refusal};
    }
   }
   if(!reply?.ok){
    const error=reply?.error||'no-agent-response';
    // A populated *new-chat* composer is a durable conflict, not a transient
    // loading delay. Repeating the same write every 1-2 seconds cannot solve
    // it and can overload the worker. Preserve it for explicit user approval.
    if(cs3KnownHandoffDraftConflict(error)){
     await markHandoff(conv,'drafting',{phase:'failed',
      error:error==='prior-handoff-draft-not-proven-safe-to-replace'?
       'An existing HANDOFF draft could not be proven safe to replace. The existing text was preserved; inspect DEBUG draftCollisionProbe before another retry.':
       'Target composer contains another draft; user review required before replacement',
      draftConflictBlocked:true,draftLastError:error,
      draftCollisionProbe:reply?.draftCollisionProbe||null,
      draftLastAttemptAt:Date.now(),draftAttempts:(h.draftAttempts||0)+1,
      ...(error==='composer-already-contains-user-text'&&!h.autoDraftResolveTriedAt?{autoDraftResolveTriedAt:Date.now()}:{})},h.transferId);
     // v2.4.33: AUTOMATIC resolution of an unrelated draft in the fresh new-chat composer
     // (ChatGPT restores unsent drafts into the home composer). Runs ONCE per transfer and ONLY for
     // composer-already-contains-user-text (never for a previous-HANDOFF draft). It reuses the manual
     // approval routine, so the existing text is first saved durably (Saved displaced draft, up to 16,
     // 30 days) and only replaced if still byte-for-byte unchanged. Any failure leaves the manual button.
     if(error==='composer-already-contains-user-text'&&!h.autoDraftResolveTriedAt){
      try{
       const st=await cs3TargetDraftConflictStatus(target,false);
       if(st?.ok){
        const resolved=await cs3ApproveConflictingTargetDraft(target,
         {fingerprint:st.fingerprint,length:st.length,transferId:st.transferId});
        if(resolved?.ok)return;
       }
      }catch(_e){/* Fall back to the manual Save existing draft & continue button. */}
     }
     return;
    }
    if(reply?.retryable){
     const since=h.openedAt||h.preparedAt||Date.now();
     if(Date.now()-since>HANDOFF_DRAFT_MAX_WAIT_MS){
      await markHandoff(conv,'drafting',{phase:'failed',error:'Draft not ready after 90s: '+error+'; text preserved; see DEBUG',
       draftLastError:error,draftLastAttemptAt:Date.now(),draftCollisionProbe:reply?.draftCollisionProbe||null},h.transferId);
     }else{
      await markHandoff(conv,'drafting',{draftLastError:error,draftLastAttemptAt:Date.now(),draftAttempts:(h.draftAttempts||0)+1,
       draftCollisionProbe:reply?.draftCollisionProbe||null},h.transferId);
     }
     return;
    }
    await markHandoff(conv,'drafting',{phase:'failed',error:'Draft could not be placed: '+error,
     draftLastError:error,draftLastAttemptAt:Date.now(),
     draftCollisionProbe:reply?.draftCollisionProbe||null},h.transferId);return;
   }
   // A delayed response from a replaced document is not proof that the new
   // document contains the draft. The old document may have vanished mid-await.
   const validatedTarget=await cs3BoundTargetDocument(target,targetDocument.documentId);
   if(!validatedTarget.ok){
    // v2.4.62: a transient identity PROBE failure after a successful WRITE is not evidence that the
    // document changed. Stay in drafting: the next WRITE is idempotent (the agent answers
    // alreadyPresent for the exact prompt and never retypes it). Same 90 s cap as the retryable branch.
    if(validatedTarget.transient===true&&validatedTarget.error!=='target-document-not-fresh'&&
       Date.now()-(h.openedAt||h.preparedAt||Date.now())<=HANDOFF_DRAFT_MAX_WAIT_MS){
     await markHandoff(conv,'drafting',{draftLastError:validatedTarget.error,draftLastAttemptAt:Date.now(),
      draftAttempts:(h.draftAttempts||0)+1},h.transferId);
     return;
    }
    await markHandoff(conv,'drafting',{phase:'failed',error:'Target document changed during draft preparation; context preserved'},h.transferId);
    return;
   }
   // Never start the 15 second timer merely because insertion was attempted.
   // The content script verified both the exact prompt and an active Send button.
   const next=await markHandoff(conv,'drafting',{phase:'wait-send',dueAt:Date.now()+HANDOFF_SEND_MS,remainingMs:HANDOFF_SEND_MS,draftReadyAt:Date.now(),draftLastError:'',
    targetDocumentId:validatedTarget.documentId||null,
    ...(reply.replacedKnownHandoff?{priorHandoffDraftParked:true,priorHandoffDraftReplacedAt:Date.now()}: {})},h.transferId);
   if(next)scheduleHandoff(next);
  }catch(e){
   await markHandoff(conv,'drafting',{draftLastError:'agent-message-error: '+String(e).slice(0,160),draftLastAttemptAt:Date.now()},h.transferId);
  }
 })();
 handoffDraftInFlight.set(conv,task);
 try{return await task}finally{if(handoffDraftInFlight.get(conv)===task)handoffDraftInFlight.delete(conv)}
}
// User-initiated conflict resolution for an already navigated same-tab target.
// This path NEVER uses source-page text, an old backup, or a guessed prompt:
// the popup shows the live target draft length/fingerprint, and the worker
// backs up the EXACT current target text BEFORE replacing it. No send here.
// Reloading an unpacked extension may lose storage.session even while Chrome
// preserves the same physical fresh-chat tab, unsent composer and LOCAL HKEY.
// A new user click on the *exact* current draft may renew a recent FAILED
// manual transfer only when independent pre-navigation evidence proves the
// original tab/window/conversation/transfer identity. This never auto-sends.
async function cs3ReviewedFailedTargetRenewal(h,id,tab){
 const now=Date.now();
 const manualOk=h?.source==='manual-user-request'&&h.manualConsentVersion===1;
 if(!h||h.phase!=='failed'||!(manualOk||cs3IsAutomaticHandoffSource(h.source))||
    h.sourceTabId!==id||h.targetTabId!==id||
    !cs3KnownHandoffDraftConflict(h.draftLastError)||
    cs3HandoffHasSendWitness(h)||h.stopReason||h.stoppedAt||
    !Number.isFinite(h.preparedAt)||!Number.isFinite(h.openedAt)||
    h.openedAt<h.preparedAt||h.openedAt>now||now-h.openedAt>6*3600000||
    !tab||!Number.isInteger(tab.windowId)||
    !isFreshChatUrl(tab.url)||isTemporaryChatUrl(tab.url))return false;
 const journal=await read(CS3_HANDOFF_SOURCE_DEBUG_KEY,[]);
 return (Array.isArray(journal)?journal:[]).some(row=>
  row?.sourceTabId===id&&row.sourceConversation===h.conversation&&
  row.transferId===h.transferId&&row.sourceKind===h.source&&
  row.navigationMode==='direct-same-tab'&&row.lastKnownPhase==='failed'&&
  row.lastFailureCode===h.draftLastError&&
  Number.isFinite(row.recordedAt)&&row.recordedAt>=h.preparedAt&&
  row.recordedAt<=now&&Math.abs(row.recordedAt-h.openedAt)<120000&&
  Number.isFinite(row.lastSeenAt)&&row.lastSeenAt<=now&&
  now-row.lastSeenAt<=6*3600000&&
  row.sourceSnapshot?.sourceWindowId===tab.windowId&&
  row.sourceSnapshot?.sessionBindingVerified===true&&
  row.sourceSnapshot?.sourceConversationVerified===true&&
  row.sourceSnapshot?.foregroundVerified===true);
}
const cs3TargetDraftResolutionInFlight=new Set();
async function cs3TargetDraftConflictStatus(id,includeText=false){
 const h=await lookupHandoff(id);
 if(!h||!['drafting','failed'].includes(h.phase)||
    h.sourceTabId!==id||h.targetTabId!==id||
    !h.transferId||!h.prompt||!h.openedAt||
    h.draftReadyAt||h.sendingAt||h.sendAuthorizedAt||h.sentAt||
    h.sendClickAcknowledgedAt||
    !cs3KnownHandoffDraftConflict(h.draftLastError))
  return {ok:false,error:'no-reviewable-target-draft-conflict'};
 const tab=await chrome.tabs.get(id).catch(()=>null);
 if(!tab||!isFreshChatUrl(tab.url)||isTemporaryChatUrl(tab.url))
  return {ok:false,error:'not-the-original-new-chat-target'};
 // An extension Reload can clear storage.session while preserving a FAILED
 // target draft in storage.local. A NEW explicit popup confirmation may
 // renew only this recent, already-navigated, never-sent manual transfer.
 const sessionBound=await verifiedTransferSession(h);
 const canRenew=!sessionBound&&
  (await cs3ReviewedFailedTargetRenewal(h,id,tab)||
   (h.source==='manual-user-request'&&h.manualConsentVersion===1&&
    Number.isFinite(h.openedAt)&&Date.now()>=h.openedAt&&
    Date.now()-h.openedAt<=30*60000));
 if((!sessionBound&&!canRenew)||await emergencyStopped(id)||
    (h.source==='manual-user-request'&&await manualHandoffWasStopped(h)))
  return {ok:false,error:'handoff-consent-or-session-lost'};
 if(!await installHandoffAgent(id))return {ok:false,error:'handoff-agent-unavailable'};
 const snapshot=await cs3SendBoundTabMessage(id,{type:'CS3_HANDOFF_CONFLICT_SNAPSHOT',
  includeText}).catch(()=>null);
 if(!snapshot?.ok)return {ok:false,error:snapshot?.error||'target-draft-unavailable'};
 const normalize=text=>String(text).replace(/[\u200B-\u200D\uFEFF]/g,'').replace(/\s+/g,' ').trim();
 if(!/^[a-f0-9]{64}$/.test(snapshot.rawFingerprint||''))return {ok:false,error:'draft-fingerprint-missing'};
 if(snapshot.fingerprint===await cs3ManualDraftFingerprint(normalize(h.prompt)))
  return {ok:false,error:'target-already-contains-current-handoff'};
 return {ok:true,sourceConversation:h.conversation,transferId:h.transferId,
  fingerprint:snapshot.rawFingerprint,length:snapshot.length,kind:snapshot.kind,
  ...(includeText?{text:snapshot.text}:{})};
}
async function cs3ApproveConflictingTargetDraft(id,msg){
 if(cs3TargetDraftResolutionInFlight.has(id))return {ok:false,error:'draft-resolution-already-in-progress'};
 cs3TargetDraftResolutionInFlight.add(id);
 try{
  const expectedFingerprint=msg.fingerprint;
  if(!/^[a-f0-9]{64}$/.test(expectedFingerprint||'')||
     !Number.isInteger(msg.length)||msg.length<1||msg.length>65536||
     typeof msg.transferId!=='string')return {ok:false,error:'invalid-draft-approval'};
  const initial=await cs3TargetDraftConflictStatus(id,true);
  if(!initial.ok||initial.transferId!==msg.transferId||
     initial.fingerprint!==expectedFingerprint||initial.length!==msg.length||
     typeof initial.text!=='string'||initial.text.length!==initial.length)
   return {ok:false,error:'target-draft-changed-or-session-lost'};
  const conv=initial.sourceConversation;
  const h=(await read(HKEY,{}))[conv];
  if(!h||h.transferId!==initial.transferId||
     !['drafting','failed'].includes(h.phase)||
     h.sendAuthorizedAt||h.sendingAt||h.sentAt||h.draftReadyAt)
   return {ok:false,error:'handoff-changed-before-approval'};
  const tab=await chrome.tabs.get(id).catch(()=>null);
  if(!tab||!isFreshChatUrl(tab.url)||isTemporaryChatUrl(tab.url))
   return {ok:false,error:'target-navigation-changed'};
  // Store locally and await the write. No text is overwritten unless the
  // durable copy has succeeded; never mix this with the source HANDOFF backup.
  const at=Date.now();
  const parsed=(/^Prior conversation URL:\s*https:\/\/chatgpt\.com\/c\/([a-f0-9-]{36})/mi.exec(initial.text)||[])[1]||'';
  const saved=await read(CS3_DISPLACED_TARGET_DRAFTS_KEY,[]);
  const kept=(Array.isArray(saved)?saved:[]).filter(x=>x?.prompt&&
   x.parkedForTransferId!==h.transferId&&Date.now()-x.savedAt<30*86400000);
  const savedRow={prompt:initial.text,conversation:parsed,
   transferId:'displaced:'+h.transferId,savedAt:at,
   parkedForConversation:conv,parkedForTransferId:h.transferId,
   targetTabId:id,displacedFromTarget:true,previousPhase:h.phase};
  await write(CS3_DISPLACED_TARGET_DRAFTS_KEY,[...kept,savedRow].slice(-16));
  const sessionBound=await verifiedTransferSession(h);
  if(!sessionBound){
   // This is not session inference. The popup user explicitly approved this
   // exact target text and transfer, within 30 minutes of the original
   // navigation. Never rebind an automatic or previously attempted Send.
   const manualRenew=h.source==='manual-user-request'&&h.manualConsentVersion===1&&
      at-h.openedAt<=30*60000;
   if(!(h.source==='manual-user-request'&&h.manualConsentVersion===1||cs3IsAutomaticHandoffSource(h.source))||
      !Number.isFinite(h.openedAt)||at-h.openedAt<0||
      !(manualRenew||await cs3ReviewedFailedTargetRenewal(h,id,tab))||
      !await bindTransferSession(h))
    return {ok:false,error:'cannot-renew-manual-session-binding',backupSaved:true};
  }
  // A fresh, explicit click is required. Bind it to this exact transfer and
  // target tab; never reinterpret the old automatic lease as renewed consent.
  const patch={phase:'drafting',draftConflictBlocked:false,draftLastError:'',
   draftApprovedReplacementAt:at,
   ...(cs3IsAutomaticHandoffSource(h.source)?{
    draftApprovedReplacementConsentVersion:1,
    draftApprovedReplacementTransferId:h.transferId,
    draftApprovedReplacementTargetTabId:id}:{}),
   ...(h.source==='manual-user-request'?{manualConfirmedAt:at,manualConsentVersion:1}: {})};
  const renewed=await markHandoff(conv,h.phase,patch,h.transferId);
  if(!renewed)return {ok:false,error:'handoff-changed-after-backup',backupSaved:true};
  if(!await handoffHasConsent(renewed)||await emergencyStopped(id))
   return {ok:false,error:'handoff-consent-revoked',backupSaved:true};
  const targetDocument=await cs3BoundTargetDocument(id,h.targetDocumentId);
  if(!targetDocument.ok)return {ok:false,error:targetDocument.error,backupSaved:true};
  const response=await cs3SendToTargetDocument(id,{type:'CS3_HANDOFF_WRITE',
   conversation:conv,transferId:h.transferId,prompt:h.prompt,attachment:[h.handoffPromptFile,...(h.handoffEvidenceFiles?.length?h.handoffEvidenceFiles:[h.handoffEvidenceFile])].filter(x=>x?.version===2),sourceMode:h.sourceMode||null,
   replaceKnownDraft:{fingerprint:expectedFingerprint,transferId:h.transferId,
    explicitUserApproval:true}},targetDocument.documentId).catch(e=>({ok:false,error:String(e)}));
  if(!response?.ok){
   // The displaced text is already backed up. Keep the conflict code so the
   // user can press "Save existing draft & continue" again instead of the
   // button disappearing after one failed attempt. Still no automatic retry.
   await markHandoff(conv,'drafting',{phase:'failed',
    error:'Approved draft replacement not verified: '+(response?.error||'no-response'),
    draftLastError:cs3KnownHandoffDraftConflict(response?.error)?response.error:'prior-handoff-draft-not-proven-safe-to-replace',
    draftReplacementLastError:String(response?.error||'no-response').slice(0,160),
    draftConflictBlocked:true},h.transferId);
   return {ok:false,error:response?.error||'draft-replacement-not-verified',backupSaved:true};
  }
  if(!(await cs3BoundTargetDocument(id,targetDocument.documentId)).ok){
   await markHandoff(conv,'drafting',{phase:'failed',error:'Target document changed during approved draft replacement'},h.transferId);
   return {ok:false,error:'target-document-changed',backupSaved:true};
  }
  const next=await markHandoff(conv,'drafting',{phase:'wait-send',
   dueAt:Date.now()+HANDOFF_SEND_MS,remainingMs:HANDOFF_SEND_MS,
   draftReadyAt:Date.now(),draftLastError:'',targetDocumentId:targetDocument.documentId||null,
   priorHandoffDraftParked:true,priorHandoffDraftReplacedAt:Date.now()},h.transferId);
  if(!next)return {ok:false,error:'handoff-changed-after-writing',backupSaved:true};
  scheduleHandoff(next);
  return {ok:true,phase:'wait-send',backupSaved:true,handoff:next};
 }finally{cs3TargetDraftResolutionInFlight.delete(id)}
}
// Repair the exact pre-0.3.103 navigation race once, in the same verified tab.
// Only the already-opened fresh composer may receive the saved draft.
const navigationRaceRecoveryInFlight=new Map();
async function recoverNavigationRaceDraft(id){
 if(navigationRaceRecoveryInFlight.has(id))return navigationRaceRecoveryInFlight.get(id);
 const work=(async()=>{
  const h=await lookupHandoff(id);
  if(!h||h.phase!=='failed'||h.error!=='Draft could not be placed: handoff-not-authorized-for-this-tab'||
     (h.navigationRaceRepairAttempts||0)>=1||h.sourceTabId!==id||h.targetTabId!==id||
     !h.transferId||!await verifiedTransferSession(h))return false;
  const tab=await chrome.tabs.get(id).catch(()=>null);
  if(!tab||!isFreshChatUrl(tab.url))return false;
  if(!await installHandoffAgent(id))return false;
  const inspect=await cs3SendBoundTabMessage(id,{type:'CS3_HANDOFF_AGENT_INSPECT'}).catch(()=>null);
  if(!inspect?.ok||!inspect.fresh||!inspect.composerFound||!inspect.formFound||
     inspect.editorValueLength!==0||inspect.securityBarrier)return false;
  // Verify there is no user-owned draft, attachment, or ongoing generation.
  let composerProof;
  try{composerProof=(await cs3ExecuteBoundPageScript({target:{tabId:id},func:handoffRestartComposerProbe}))?.[0]?.result}
  catch(_e){return false}
  if(!composerProof?.ok)return false;
  if(!isFreshChatUrl((await chrome.tabs.get(id).catch(()=>null))?.url))return false;
  const next=await markHandoff(h.conversation,'failed',{phase:'drafting',openedAt:Date.now(),
   error:null,draftLastError:'',navigationRaceRepairAttempts:1,navigationRaceRepairedAt:Date.now()},h.transferId);
  if(!next)return false;
  await placeHandoffDraft(h.conversation);
  return true;
 })();
 navigationRaceRecoveryInFlight.set(id,work);
 try{return await work}finally{if(navigationRaceRecoveryInFlight.get(id)===work)navigationRaceRecoveryInFlight.delete(id)}
}
async function sendHandoffDraft(conv){
 if(handoffSendInFlight.has(conv))return handoffSendInFlight.get(conv);
 const work=performHandoffSend(conv);
 handoffSendInFlight.set(conv,work);
 try{return await work}finally{
  if(handoffSendInFlight.get(conv)===work)handoffSendInFlight.delete(conv);
 }
}
async function performHandoffSend(conv){
 const h=(await read(HKEY,{}))[conv];if(h?.phase!=='sending')return;
 // Best-effort write for failure paths: a storage error here must not escape
 // the worker as an unhandled rejection and must not mask the original error.
 const safeMark=async(allowedPhase,patch)=>{
  try{return await markHandoff(conv,allowedPhase,patch,h.transferId)}catch(_e){return null}
 };
 // A prior worker may already have consumed the one-use Send authorization.
 // Never enter the click path a second time for an uncertain attempt.
 if(h.sendAuthorizedAt||h.sendClickAcknowledgedAt||
    ['unverified','verifying-ui'].includes(h.sendOutcome))return;
 if(await emergencyStopped(h.sourceTabId))return;
 if(!await handoffHasConsent(h)){
  await safeMark('sending',{phase:'failed',error:'Auto Continue was disabled before sending; no new Send was initiated'});
  return;
 }
 if(!await verifiedTransferSession(h)||h.sourceTabId!==h.targetTabId||h.conversation!==conv){await safeMark('sending',{phase:'failed',error:'HANDOFF source/tab binding missing; saved context preserved'});return;}
 const target=h.targetTabId;
 if(!Number.isInteger(target)){
  // No tab to click in, so nothing could have been sent. Fail visibly instead
  // of leaving the transfer parked in 'sending'.
  await safeMark('sending',{phase:'failed',sendOutcome:'not-clicked',deliveryStatus:'not-clicked',
   error:'HANDOFF target tab missing; message NOT sent. Saved draft retained for review.',
   sendAttemptResult:'invalid-target-tab-before-send'});
  return;
 }
 // Flips to true immediately before the one-use Send request is dispatched.
 // Only an exception after that point leaves the delivery outcome unknown.
 let sendDispatched=false;
 try{
  const t=await cs3BoundedHandoffDraftTargetTabGet(target);
  if(isTemporaryChatUrl(t.url))throw new Error('temporary-chat-target-rejected');
  if(!isFreshChatUrl(t.url))throw new Error('handoff-target-not-a-regular-fresh-chat');
  if(!await installHandoffAgent(target))throw new Error('target-agent-unavailable');
  const targetProof=await cs3BoundTargetDocument(target,h.targetDocumentId);
  if(!targetProof.ok)throw new Error('handoff-target-document-changed-before-send');
  // Installing the agent awaits Chrome. STOP/Disable may have succeeded during
  // that wait and cleared its temporary session veto. Re-check durable consent.
  if(await emergencyStopped(h.sourceTabId)||!await handoffHasConsent(h))return;
  // (Redundant full-storage re-read removed: the arming markHandoff below is
  // fenced on the exact 'sending' phase and transfer ID and returns null otherwise.)
  // Persist the source's exact pre-click authorization and settings. A
  // later /c/ route may rebind this physical tab to a different conversation.
  const consentCapturedAt=Date.now();
  const consentRow=(await read(SKEY,{}))[String(h.sourceTabId)];
  const sourceAutoCarryProof=verifiedAutoHandoffRunConsent(
   {...h,phase:'submitted',sentAt:consentCapturedAt},consentRow);
  const armed=await markHandoff(conv,'sending',{
   preSendConsentAt:consentCapturedAt,preSendAutoCarryEligible:sourceAutoCarryProof,
   // v2.4.57: an explicit HANDOFF NOW carries Auto Continue into the new chat ONLY when it was
   // already ON (not paused) in the source tab when HANDOFF NOW was clicked; resumeAutoContinue is
   // captured at that click (the same-tab row here is already the unbound new-chat page). A HANDOFF
   // from an OFF tab stays OFF (operator 26/11: auto-continue turned itself on after a manual HANDOFF).
   // A later user Stop/Disable still vetoes this one-use carry at completion.
   preSendManualCarryEligible:h.source==='manual-user-request'&&h.resumeAutoContinue===true,
   preSendVisibleCount:Number.isSafeInteger(h.sourceVisibleCount)&&h.sourceVisibleCount>=0?
    h.sourceVisibleCount:await cs3HandoffSourceVisibleCount(h.sourceTabId,conv),
   preSendSettings:consentRow?.settings||await settings(),
   sendOutcome:'unverified',deliveryStatus:'not-yet-verified'},h.transferId);
  if(!armed)return;
  // Armed but nothing dispatched yet. STOP is rejected while 'sending'
  // ('already-sent-or-uncertain') and the gate above blocks 'unverified' rows,
  // so a silent return here would strand the transfer. No Send was initiated:
  // fail it visibly and keep the saved draft.
  if(await emergencyStopped(target)||!await handoffHasConsent(h)){
   await safeMark('sending',{phase:'failed',sendOutcome:'not-clicked',deliveryStatus:'not-clicked',
    error:'HANDOFF stopped or Auto Continue disabled before Send; message NOT sent. Saved draft retained for review.',
    sendAttemptResult:'stopped-or-consent-lost-before-dispatch'});
   return;
  }
  // The authorization is one-use. Even if this request fails because the
  // page navigated, its outcome remains UNKNOWN. Never send the prompt twice.
  let r=null,sendError=null;
  sendDispatched=true;
  try{r=await cs3SendToTargetDocument(target,{type:'CS3_HANDOFF_SEND',
   conversation:conv,transferId:h.transferId,prompt:h.prompt,attachment:[h.handoffPromptFile,...(h.handoffEvidenceFiles?.length?h.handoffEvidenceFiles:[h.handoffEvidenceFile])].filter(x=>x?.version===2),sourceMode:h.sourceMode||null},targetProof.documentId);}
  catch(e){sendError=String(e)}
  const acknowledged=r?.ok===true&&r?.clicked===true;
  const current=(await read(HKEY,{}))[conv];
  // An explicit pre-authorization security rejection PROVES the page did
  // not click. Only then may the countdown rearm. A lost response, a stale
  // authorization, or a rejection after authorization remains uncertain.
  if(r?.preAuthorization===true&&['handoff-attachment-not-verified','handoff-chat-mode-not-verified','invalid-handoff-attachment'].includes(r?.error)&&
     current?.phase==='sending'&&current.transferId===h.transferId&&
     !current.sendAuthorizedAt&&!acknowledged){
   await markHandoff(conv,'sending',{phase:'failed',sendOutcome:'not-clicked',deliveryStatus:'not-clicked',
    error:r.error==='invalid-handoff-attachment'?
     'HANDOFF attachment metadata invalid; message NOT sent. Saved draft retained for review.':
     'HANDOFF file or Chat/Work mode not verified; message NOT sent. Saved draft retained for review.',
    sendAttemptResult:(r.error==='invalid-handoff-attachment'?'invalid-attachment-before-authorization':'attachment-missing-before-authorization')+(r.detail?' ['+String(r.detail).slice(0,80)+']':'')},h.transferId);
   return;
  }
  if(r?.preAuthorization===true&&['security-verification-required','foreign-continuation-extension'].includes(r?.error)&&
     current?.phase==='sending'&&current.transferId===h.transferId&&
     !current.sendAuthorizedAt&&!acknowledged){
   const due=Date.now()+10000,foreign=r.error==='foreign-continuation-extension';
   const waiting=await markHandoff(conv,'sending',{
    phase:'wait-send',sendingAt:null,dueAt:due,remainingMs:10000,
    sendOutcome:foreign?'pre-send-coexistence-wait':'pre-send-security-wait',deliveryStatus:'not-clicked',
    sendAttemptResult:foreign?'foreign-extension-before-authorization':'security-rejected-before-authorization'},h.transferId);
   if(waiting)scheduleHandoff(waiting);
   return;
  }
  if(current?.phase==='sending'&&current.transferId===h.transferId){
   await markHandoff(conv,'sending',{
    sendOutcome:'unverified',deliveryStatus:'not-yet-verified',
    sendClickAcknowledgedAt:acknowledged?Date.now():null,
    sendAttemptResult:acknowledged?'click-acknowledged':
     (r?.error||sendError?'click-unconfirmed':'no-click-acknowledgement')},h.transferId);
  }
  // Passive URL+DOM observations only. This NEVER invokes Send again.
  cs3ObserveSubmittedDestinationLater(target);

 }catch(e){
  if(!sendDispatched){
   // The exception happened before any Send request was dispatched (target
   // rejected, agent unavailable, document changed, storage/consent error...).
   // Nothing was clicked, so this is a definite, user-visible failure.
   const reason=String(e?.message||e).slice(0,120);
   await safeMark('sending',{phase:'failed',sendOutcome:'not-clicked',deliveryStatus:'not-clicked',
    error:'HANDOFF aborted before Send; message NOT sent. Saved draft retained for review.',
    sendAttemptResult:'pre-send-error:'+reason});
   return;
  }
  // A worker exception after the Send claim must not create a safe retry.
  await safeMark('sending',{sendOutcome:'unverified',
   deliveryStatus:'not-yet-verified',sendAttemptResult:'worker-error-after-claim'});
 }
}
// Coalesce timer, popup, alarm and page-agent advances for the same transfer.
// Concurrent calls must not pile up expensive storage/DOM probes or retry a
// one-time Send authorization. All durable phase checks remain in the worker.
