'use strict';
const CS3_TERMINAL_ERROR_HANDOFF_SOURCE='verified-terminal-response-failure';
function cs3IsAutomaticHandoffSource(source){
 return source==='verified-platform-limit-alert'||source===CS3_TERMINAL_ERROR_HANDOFF_SOURCE;
}

// Recovery eligibility only. No Chrome APIs, storage writes, or Send calls.
// Date.now is read ONLY for the original historical time-window guards.
// A FAILED transfer that never clicked Send can recover in bounded attempts.
// Only the verified platform-limit + occupied-target-composer failure qualifies:
// retrying an uncertain Send could duplicate a message. The original failed
// record stays preserved until the new attempt is atomically prepared.
// One conservative witness gate shared by both manual draft-conflict restart paths.
// Any evidence of draft completion, possible Send/delivery or explicit Stop
// disqualifies reconstruction. Missing fields mean only "no recorded witness",
// never affirmative evidence that a Send succeeded or failed.
// A prepared draft alone is not evidence that a Send was attempted.
// Keep that distinction for explicit CLEAR, while recovery remains stricter.
function cs3HandoffHasSendAttemptWitness(h){
 return !!(h?.sendingAt||h?.sentAt||h?.sendAuthorizedAt||
  h?.sendClickAcknowledgedAt||h?.deliveryVerifiedAt||h?.requestKey||
  h?.sendAttemptResult||h?.sendOutcome||h?.deliveryStatus);
}
// v2.4.50: the worker writes this exact combination ONLY when the in-page agent explicitly rejected the transfer BEFORE the
// one-use Send authorization existed (mode / attachment verification), i.e. Send was provably never clicked. Previously the
// mere presence of draftReadyAt / sendingAt / sendOutcome:'not-clicked' counted as a possible send and permanently blocked
// every restart and every new HANDOFF NOW ("handoff-may-have-been-sent"). Every positive send/authorization/delivery/stop
// field must still be absent, and the failure text/result must be one of the exact pre-authorization rejections.
function cs3ProvenNotClickedPreAuthorizationFailure(h){
 if(!h||h.phase!=='failed'||h.sendOutcome!=='not-clicked'||h.deliveryStatus!=='not-clicked')return false;
 if(h.sentAt||h.sendAuthorizedAt||h.sendClickAcknowledgedAt||h.deliveryVerifiedAt||h.requestKey||h.stoppedAt||h.stopReason)return false;
 if(!/^(?:attachment-missing|invalid-attachment)-before-authorization(?: \[[^\]]{0,80}\])?$/.test(String(h.sendAttemptResult||'')))return false;
 return h.error==='HANDOFF file or Chat/Work mode not verified; message NOT sent. Saved draft retained for review.'||
  h.error==='HANDOFF attachment metadata invalid; message NOT sent. Saved draft retained for review.';
}
function cs3HandoffHasSendWitness(h){
 if(cs3ProvenNotClickedPreAuthorizationFailure(h))return false;
 return !!(h?.draftReadyAt||cs3HandoffHasSendAttemptWitness(h));
}
function cs3UnsafeHandoffDeliveryWitness(h){
 return !!(cs3HandoffHasSendWitness(h)||h.stopReason||h.stoppedAt);
}
// Validate only the saved source/context binding, not live foreground consent.
function cs3BoundHandoffPrompt(h,conv){
 return typeof h?.prompt==='string'&&h.prompt.length>=100&&h.prompt.length<=18000&&
  h.prompt.startsWith('AUTOMATIC CHATSEQUEL HANDOFF')&&
  h.prompt.includes('\nPrior conversation URL: https://chatgpt.com/c/'+conv+'\n');
}
// Restart only provably unsent transfers. Three bounded attempts survive
// worker restarts; uncertain delivery and explicit Stop never qualify.
const MAX_SAFE_HANDOFF_AUTO_RESTARTS=3;
function cs3ValidRecoveryPrompt(h){
 return typeof h.prompt==='string'&&h.prompt.length>=50&&h.prompt.length<=18000;
}
function cs3AutoRestartBudgetAvailable(h){
 return (h.autoRestartAttempts||0)<MAX_SAFE_HANDOFF_AUTO_RESTARTS;
}

function failedBeforeHandoffSend(h){
 return /^(?:Draft could not be placed: |Draft not ready after 90s: )composer-already-contains-user-text(?:;|$)/.test(h?.error||'')&&
  !cs3HandoffHasSendWitness(h);
}
// Pre-navigation verification failures are safe to reconstruct ONLY from the
// original source tab after a NEW live DOM/composer/platform-limit check.
// The former target is never reused and all send/draft phases are excluded.
function safeVerifiedPreNavigationFailure(h){
 return h?.phase==='failed'&&h.source==='verified-platform-limit-alert'&&
  cs3NoHandoffNavigationOrSend(h)&&
  !h.stopReason&&Number.isInteger(h.sourceTabId)&&Number.isFinite(h.preparedAt)&&
  cs3ValidRecoveryPrompt(h)&&
  cs3AutoRestartBudgetAvailable(h)&&
  (/^Source composer not safe for navigation: .+; HANDOFF text preserved$/.test(h.error||'')||
   /^Source composer could not be verified before navigation; text preserved: /.test(h.error||''));
}
function safeAutomaticHandoffFailure(h){
 return h?.phase==='failed'&&h.source==='verified-platform-limit-alert'&&
  cs3ValidRecoveryPrompt(h)&&
  (failedBeforeHandoffSend(h)||safeVerifiedPreNavigationFailure(h))&&
  cs3AutoRestartBudgetAvailable(h);
}
// A temporary disable can turn a FAILED, never-sent transfer into STOPPED.
// That is not an explicit STOP. Do not replay its old draft/target: only
// start a newly bound transfer after inspecting the CURRENT original chat.
function safeAutomaticStoppedHandoff(h){
 return h?.phase==='stopped'&&h.source==='verified-platform-limit-alert'&&
  h.stopReason==='tab-disabled'&&h.stoppedDuringPhase==='failed'&&
  cs3ValidRecoveryPrompt(h)&&
  failedBeforeHandoffSend(h)&&cs3AutoRestartBudgetAvailable(h);
}
// A historical pre-navigation STOP caused solely by focus/source selection
// can be restarted without a click. Never include explicit STOP, Disable,
// a possible navigation/draft or an uncertain Send. Require fresh platform
// limit, foreground and a new full 30s wait. An OLD missing session
// binding is NOT authorization to reuse the old transfer; rebuild from live DOM.
function safeAutomaticFocusStoppedHandoff(h){
 return h?.phase==='stopped'&&h.source==='verified-platform-limit-alert'&&
  ['automatic-handoff-source-not-selected',
   'handoff-source-lost-foreground-before-navigation',
   'automatic-handoff-expired-without-foreground',
   // v1.0.81 could STOP at the last navigation gate because its worker
   // required a Start new chat button beside the visible red limit strip.
   // v1.0.82 fixed the detector, but left that OLD safe pre-navigation STOP
   // terminal. Rebuild only from fresh live DOM evidence, never reuse a Send.
   'platform-limit-no-longer-verified'].includes(h.stopReason)&&
  ['wait-open','opening'].includes(h.stoppedDuringPhase)&&
  cs3NoHandoffNavigationOrSend(h)&&
  cs3ValidRecoveryPrompt(h)&&
  cs3AutoRestartBudgetAvailable(h);
}
// A live transfer that is waiting for focus can also lose its session binding
// across an extension reload. Recover by generating a NEW transfer identity
// only after reading fresh platform-limit and composer evidence in the source.
function safeAutomaticWaitingHandoff(h){
 return h?.phase==='wait-foreground'&&h.source==='verified-platform-limit-alert'&&
  cs3NoHandoffNavigationOrSend(h)&&
  !h.stopReason&&cs3ValidRecoveryPrompt(h)&&
  cs3AutoRestartBudgetAvailable(h);
}
// A previously clicked HANDOFF NOW may have its session binding erased
// by extension reload. It can be rebuilt only from the focused SAME source,
// if a live PLATFORM limit is verified. It must still be strictly pre-nav
// and pre-send, with no subsequent explicit Stop. No old draft is replayed.
function safeUnboundManualPlatformWait(h,id){
 return h?.phase==='wait-foreground'&&h.source==='manual-user-request'&&
  h.sourceTabId===id&&!h.stopReason&&!h.openedAt&&!h.targetTabId&&
  !h.draftReadyAt&&!h.sendingAt&&!h.sentAt&&
  cs3ValidRecoveryPrompt(h)&&
  (h.manualSessionRenewals||0)<1;
}
// A real Stop remains final for automation. A deliberate, *new* Restart click
// is different: it can re-prepare a prior navigation failure from the original
// chat if the prior transfer provably never reached Send. This never replays
// its old prompt; restartFailedHandoff freshly extracts this tab's visible DOM.
function reviewableStoppedPreSendFailure(h){
 return h?.phase==='stopped'&&h.source==='verified-platform-limit-alert'&&
  h.stopReason==='explicit-user-stop'&&h.stoppedDuringPhase==='failed'&&
  !h.sentAt&&!h.sendingAt&&!h.draftReadyAt&&
  /^(?:Draft could not be placed: |Draft not ready after 90s: )(?:handoff-not-authorized-for-this-tab|composer-already-contains-user-text|waiting-for-fresh-chat-navigation)(?:;|$)/.test(h.error||'');
}
// v1.1.1 could re-prepare an explicitly clicked Restart as an *automatic*
// transfer, then STOP it at Count>Maximum before any navigation or Send.
// A later explicit click may restart only that exact, proven pre-navigation
// failure. No watcher or automatic retry may use this escape hatch.
function reviewableStoppedMaximumAfterManualRecovery(h,id,conv){
 return h?.phase==='stopped'&&h.source==='verified-platform-limit-alert'&&
  h.stopReason==='configured-maximum-reached'&&h.stoppedDuringPhase==='wait-open'&&
  h.sourceTabId===id&&h.conversation===conv&&h.manualSourceRecovery===true&&
  h.restartSourceVerification==='manual-restart-prior-limit-and-live-source'&&
  cs3NoHandoffNavigationOrSend(h)&&
  Number.isFinite(h.preparedAt)&&Date.now()-h.preparedAt>=0&&Date.now()-h.preparedAt<=48*60*60*1000&&
  typeof h.prompt==='string'&&h.prompt.startsWith('AUTOMATIC CHATSEQUEL HANDOFF')&&
  h.prompt.includes('\nPrior conversation URL: https://chatgpt.com/c/'+conv+'\n');
}
// v1.1.31: After a reviewed Restart, a foreground-only gate in v1.1.30
// could STOP the transfer at the opening phase even though Chrome had NOT
// navigated the source tab. A NEW explicit popup click may replace only this
// exact pre-navigation stop, with the latest source DOM/composer re-verified.
// Old lease / transfer IDs are never reused and no watcher can auto-restart.
function cs3ReviewedManualFocusStopBeforeNavigation(h,id,conv){
 return !!h&&h.phase==='stopped'&&h.source==='manual-user-request'&&
  h.stopReason==='manual-source-not-foreground-at-navigation'&&
  ['wait-open','opening'].includes(h.stoppedDuringPhase)&&
  h.sourceTabId===id&&h.conversation===conv&&Number.isInteger(id)&&
  typeof h.transferId==='string'&&h.transferId.length>0&&
  cs3NoHandoffNavigationOrSend(h)&&!cs3HandoffHasSendWitness(h)&&
  Number.isFinite(h.preparedAt)&&Date.now()-h.preparedAt>=0&&
  Date.now()-h.preparedAt<=48*60*60*1000&&cs3BoundHandoffPrompt(h,conv);
}
// Explicit Restart for a same-tab, manually stopped HANDOFF that never
// started navigation, draft preparation, or Send. A Stop must NEVER become
// unattended restart consent; only a new popup click can use this predicate.
function cs3RestartableStoppedManualBeforeNavigation(h,id,conv){
 return !!h&&h.phase==='stopped'&&h.source==='manual-user-request'&&
  h.conversation===conv&&h.sourceTabId===id&&Number.isInteger(id)&&
  ['explicit-user-stop','manual-source-not-foreground-at-navigation'].includes(h.stopReason)&&
  ['wait-open','paused','opening'].includes(h.stoppedDuringPhase)&&
  !h.openingAt&&cs3NoHandoffNavigationOrSend(h)&&
  !cs3HandoffHasSendWitness(h)&&cs3BoundHandoffPrompt(h,conv)&&
  Number.isFinite(h.preparedAt)&&Date.now()>=h.preparedAt&&
  Date.now()-h.preparedAt<=48*60*60*1000;
}
// A manual transfer can enter `drafting` before Chrome actually changes the
// source URL. When its one-use consent expires, the saved record is STOPPED
// with `openedAt`, despite there being no verified target or draft. Permit a
// NEW, user-reviewed HANDOFF NOW from the still-open original conversation.
// Never auto-restart, reuse the old transfer, or infer successful delivery.
function cs3StoppedManualUnnavigatedSourceRecoveryProof(h,id,conv){
 return !!h&&h.phase==='stopped'&&h.source==='manual-user-request'&&
  h.stopReason==='manual-consent-expired-or-unverified'&&
  h.stoppedDuringPhase==='drafting'&&h.conversation===conv&&
  h.sourceTabId===id&&h.targetTabId===id&&Number.isInteger(id)&&
  typeof h.transferId==='string'&&!!h.transferId&&
  h.draftLastError==='waiting-for-fresh-chat-navigation'&&
  Number(h.draftAttempts||0)===0&&!h.draftReadyAt&&
  !cs3HandoffHasSendWitness(h)&&
  Number.isFinite(h.preparedAt)&&Number.isFinite(h.openedAt)&&
  h.openedAt>=h.preparedAt&&Date.now()>=h.preparedAt&&
  Date.now()-h.preparedAt<=48*60*60*1000&&
  cs3BoundHandoffPrompt(h,conv);
}
// v1.1.11: The user can press Browser Back AFTER a failed target-draft
// collision. They are then back in the ORIGINAL conversation, on the SAME
// physical tab. The normal limit banner may no longer be rendered. This
// specific proven pre-Send failure may be restarted only by a NEW explicit
// popup click, never by the unattended watcher and never by replaying Send.
// v2.4.16: the "prior HANDOFF draft not proven safe to replace" failure is a
// pre-Send draft conflict exactly like the two older messages. Its persisted
// error text was never accepted by the restart proofs, so Review / Restart was
// permanently refused. Accept ONLY these exact persisted messages.
function cs3IsPreSendDraftConflictError(error){
 const e=String(error||'');
 return e==='Target composer contains another draft; user review required before replacement'||
  e==='An existing HANDOFF draft could not be proven safe to replace. The existing text was preserved; inspect DEBUG draftCollisionProbe before another retry.';
}
// v2.4.41: the draft (text + native attachment) was placed in the fresh chat but
// ChatGPT's native Send control never became usable, so the transfer failed with
// `send-button-not-ready` BEFORE any Send authorization. The user then pressed
// Browser Back, leaving a failed same-tab record that no earlier proof accepted.
// Accept ONLY this exact persisted error, with every delivery/Stop witness absent.
// A NEW explicit popup click is still required; no watcher may retry it.
function cs3SameTabFailedSendButtonRestartProof(h,id,conv){
 if(!h||h.phase!=='failed'||
    !(h.source==='verified-platform-limit-alert'||h.source==='manual-user-request')||
    h.stopReason||h.stoppedAt||
    h.conversation!==conv||h.sourceTabId!==id||h.targetTabId!==id||
    !Number.isInteger(id)||typeof h.transferId!=='string'||!h.transferId||
    !Number.isFinite(h.preparedAt)||!Number.isFinite(h.openedAt)||
    !Number.isFinite(h.draftLastAttemptAt)||h.openedAt<h.preparedAt||
    h.draftLastAttemptAt<h.openedAt||h.draftLastAttemptAt>Date.now()||
    Date.now()<h.preparedAt||Date.now()-h.preparedAt>48*60*60*1000)return false;
 if(!cs3BoundHandoffPrompt(h,conv))return false;
 // draftReadyAt, sendingAt, sentAt, authorization, delivery proof, Stop: all must be absent.
 if(cs3UnsafeHandoffDeliveryWitness(h))return false;
 return Number(h.draftAttempts)>0&&h.draftLastError==='send-button-not-ready'&&
  /^Draft not ready after 90s: send-button-not-ready(?:;|$)/.test(h.error||'');
}
function cs3SameTabFailedDraftRestartProof(h,id,conv){
 if(!h||h.phase!=='failed'||h.source!=='verified-platform-limit-alert'||
    h.conversation!==conv||h.sourceTabId!==id||h.targetTabId!==id||
    !Number.isInteger(id)||typeof h.transferId!=='string'||!h.transferId||
    !Number.isFinite(h.preparedAt)||!Number.isFinite(h.openedAt)||
    !Number.isFinite(h.draftLastAttemptAt)||h.draftLastAttemptAt<h.openedAt||
    h.draftLastAttemptAt<h.preparedAt||h.draftLastAttemptAt>Date.now()||
    h.openedAt<h.preparedAt||Date.now()-h.preparedAt<0||
    Date.now()-h.preparedAt>48*60*60*1000)return false;
 if(!cs3BoundHandoffPrompt(h,conv))return false;
 // A missing sendingAt is NOT enough: check every available delivery witness.
 if(cs3UnsafeHandoffDeliveryWitness(h))return false;
 const known=cs3KnownHandoffDraftConflict(h.draftLastError);
 return known&&h.draftConflictBlocked===true&&Number(h.draftAttempts)>0&&
   (cs3IsPreSendDraftConflictError(h.error)||
    /^Draft (?:not ready after 90s|could not be placed): composer-already-contains-user-text(?:;|$)/.test(h.error||'')||
    h.error==='HANDOFF source/tab binding missing; saved context preserved');
}
// A manual HANDOFF can fail after navigation BEFORE draft readiness and Send.
// Unlike the stopped case, the user may simply press Browser Back without
// clicking Stop. Only a NEW, explicitly reviewed popup HANDOFF NOW action can
// reconstruct it. Never let the watcher auto-retry or reuse the target draft.
function cs3SameTabFailedManualDraftRecoveryProof(h,id,conv){
 if(!h||h.phase!=='failed'||h.source!=='manual-user-request'||
    h.stopReason||h.stoppedAt||h.conversation!==conv||
    h.sourceTabId!==id||h.targetTabId!==id||!Number.isInteger(id)||
    typeof h.transferId!=='string'||!h.transferId||
    !Number.isFinite(h.preparedAt)||!Number.isFinite(h.openedAt)||
    !Number.isFinite(h.draftLastAttemptAt)||
    h.openedAt<h.preparedAt||h.draftLastAttemptAt<h.openedAt||
    h.draftLastAttemptAt>Date.now()||Date.now()<h.preparedAt||
    Date.now()-h.preparedAt>48*60*60*1000||
    !cs3BoundHandoffPrompt(h,conv)||cs3HandoffHasSendWitness(h))return false;
 return h.draftConflictBlocked===true&&Number(h.draftAttempts)>0&&
   cs3KnownHandoffDraftConflict(h.draftLastError)&&
   cs3IsPreSendDraftConflictError(h.error);
}
// A user may Stop a failed manual HANDOFF, press Browser Back, and click
// HANDOFF NOW again. The Stop must never grant unattended retry consent.
// A NEW popup click may reconstruct the transfer only from a verified original
// conversation in the SAME physical tab, with no draft-ready/Send witness.
function cs3SameTabStoppedManualDraftRecoveryProof(h,id,conv){
 if(!h||h.phase!=='stopped'||h.source!=='manual-user-request'||
    h.stopReason!=='explicit-user-stop'||h.stoppedDuringPhase!=='failed'||
    h.conversation!==conv||h.sourceTabId!==id||h.targetTabId!==id||
    !Number.isInteger(id)||!Number.isFinite(h.preparedAt)||
    !Number.isFinite(h.openedAt)||h.openedAt<h.preparedAt||
    !Number.isFinite(h.draftLastAttemptAt)||h.draftLastAttemptAt<h.openedAt||
    Date.now()<h.preparedAt||Date.now()-h.preparedAt>48*60*60*1000||
    typeof h.transferId!=='string'||!h.transferId||
    !cs3BoundHandoffPrompt(h,conv)||cs3HandoffHasSendWitness(h))return false;
 return h.draftConflictBlocked===true&&Number(h.draftAttempts)>0&&
   cs3KnownHandoffDraftConflict(h.draftLastError)&&
   cs3IsPreSendDraftConflictError(h.error);
}
// Explicit same-physical-tab recovery after target draft readiness timed out.
// The transfer is known to have failed before any draft-ready or Send witness.
// Browser Back can hide the old platform-limit banner. Only a NEW popup click
// may start a freshly bound transfer after the live source and safe composer
// have been re-verified. Never retry the old target or its Send action.
function cs3SameTabUnconfirmedAttachmentRestartProof(h,id,conv){
 return !!h&&h.phase==='failed'&&h.source==='verified-platform-limit-alert'&&
  h.conversation===conv&&Number.isInteger(id)&&h.sourceTabId===id&&
  h.targetTabId===id&&typeof h.transferId==='string'&&!!h.transferId&&
  Number.isFinite(h.preparedAt)&&Number.isFinite(h.openedAt)&&
  Number.isFinite(h.draftLastAttemptAt)&&h.openedAt>=h.preparedAt&&
  h.draftLastAttemptAt>=h.openedAt&&h.draftLastAttemptAt<=Date.now()&&
  Date.now()>=h.preparedAt&&Date.now()-h.preparedAt<=48*60*60*1000&&
  Number(h.draftAttempts)>0&&h.draftLastError==='composer-not-loaded'&&
  /^Draft not ready after 90s: handoff-attachments-not-yet-confirmed; text preserved; see DEBUG$/.test(h.error||'')&&
  !cs3UnsafeHandoffDeliveryWitness(h)&&cs3BoundHandoffPrompt(h,conv);
}

// A manual HANDOFF that timed out while confirming native attachments was never
// draft-ready and never authorized to Send. A NEW, explicitly reviewed HANDOFF
// NOW click from the original conversation in the same physical tab may retry.
// This does not permit automatic retries, target-composer clearing or Send replay.
function cs3SameTabPreAuthorizationRejectionRecoveryProof(h,id,conv){
 return !!h&&h.source==='manual-user-request'&&h.conversation===conv&&Number.isInteger(id)&&
  h.sourceTabId===id&&h.targetTabId===id&&typeof h.transferId==='string'&&!!h.transferId&&
  Number.isFinite(h.preparedAt)&&Date.now()>=h.preparedAt&&Date.now()-h.preparedAt<=48*60*60*1000&&
  cs3ProvenNotClickedPreAuthorizationFailure(h)&&cs3BoundHandoffPrompt(h,conv);
}
function cs3SameTabFailedManualAttachmentRecoveryProof(h,id,conv){
 if(!(!!h&&h.phase==='failed'&&h.source==='manual-user-request'&&
  !h.stoppedAt&&!h.stopReason&&h.conversation===conv&&Number.isInteger(id)&&
  h.sourceTabId===id&&h.targetTabId===id&&typeof h.transferId==='string'&&!!h.transferId&&
  Number.isFinite(h.preparedAt)&&Number.isFinite(h.openedAt)&&
  Number.isFinite(h.draftLastAttemptAt)&&h.openedAt>=h.preparedAt&&
  h.draftLastAttemptAt>=h.openedAt&&h.draftLastAttemptAt<=Date.now()&&
  Date.now()>=h.preparedAt&&Date.now()-h.preparedAt<=48*60*60*1000))return false;
 // Exact v2.4.14 failure: zero draft attempts, no Send, and a pre-draft
 // attachment collision. The existing HANDOFF is never replayed; a fresh
 // user-reviewed click from the verified original source is mandatory.
 const zeroCollision=cs3ZeroPreDraftAttachmentAttempts(h)&&h.draftConflictBlocked!==true&&
  h.draftLastError==='target-has-different-or-partial-attachments'&&
  h.error==='Draft could not be placed: target-has-different-or-partial-attachments';
 const nativeTimeout=Number(h.draftAttempts)>0&&
  h.draftLastError==='native-attachment-upload-still-pending'&&
  h.error==='Draft not ready after 90s: native-attachment-upload-still-pending; text preserved; see DEBUG';
 // v2.4.30: post-insert text verification failed. The draft was never confirmed (no draftReadyAt),
 // never authorized to Send; a NEW reviewed click may rebuild it.
 const draftVerify=!h.draftReadyAt&&!h.sendingAt&&!h.sentAt&&!h.sendAuthorizedAt&&
  h.draftLastError==='draft-verification-failed'&&h.error==='Draft could not be placed: draft-verification-failed';
 return (zeroCollision||nativeTimeout||draftVerify)&&!cs3HandoffHasSendWitness(h)&&cs3BoundHandoffPrompt(h,conv);
}

// Historical pre-draft rejects sometimes persisted the error/timestamp without
// persisting draftAttempts. Treat a MISSING count as zero ONLY in the exact
// pre-draft attachment failure path (all other safety/provenance guards remain).
// A positive, negative, malformed, or non-numeric explicit count is not proof.
function cs3ZeroPreDraftAttachmentAttempts(h){
 return !!h&&(h.draftAttempts===undefined||h.draftAttempts===null||
  h.draftAttempts===0||h.draftAttempts==='0');
}

// Explicit same-tab restart after a pre-draft native attachment collision.
// The historical target was opened, but attachment inspection failed before
// the first draft attempt. Only Browser Back to the original source and a NEW
// popup approval may initiate fresh context capture and navigation. This is
// not an automatic retry and never reuses old Send/draft authorization.
function cs3SameTabFailedPreDraftAttachmentRecoveryProof(h,id,conv){
 return !!h&&h.phase==='failed'&&h.source==='verified-platform-limit-alert'&&
  h.conversation===conv&&Number.isInteger(id)&&h.sourceTabId===id&&h.targetTabId===id&&
  typeof h.transferId==='string'&&!!h.transferId&&
  Number.isFinite(h.preparedAt)&&Number.isFinite(h.openedAt)&&
  Number.isFinite(h.draftLastAttemptAt)&&h.openedAt>=h.preparedAt&&
  h.draftLastAttemptAt>=h.openedAt&&h.draftLastAttemptAt<=Date.now()&&
  Date.now()>=h.preparedAt&&Date.now()-h.preparedAt<=48*60*60*1000&&
  h.draftConflictBlocked!==true&&
  // v2.4.16.48: also the exact native-upload-verification timeout (positive
  // attempts, never draft-ready, no Send witness). A NEW reviewed click only.
  ((cs3ZeroPreDraftAttachmentAttempts(h)&&
    h.draftLastError==='target-has-different-or-partial-attachments'&&
    h.error==='Draft could not be placed: target-has-different-or-partial-attachments')||
   (Number(h.draftAttempts)>0&&!h.draftReadyAt&&!h.sendingAt&&!h.sentAt&&
    h.draftLastError==='native-attachment-upload-still-pending'&&
    h.error==='Draft not ready after 90s: native-attachment-upload-still-pending; text preserved; see DEBUG')||
   // v2.4.23: a transient target-document probe failure (before v2.4.21 it was terminal). The new chat
   // never received a draft (no draftReadyAt / send witness), so a NEW reviewed click may rebuild it.
   // v2.4.30: draft text verification failed before draft-ready / Send authorization.
   (!h.draftReadyAt&&!h.sendingAt&&!h.sentAt&&!h.sendAuthorizedAt&&
    h.draftLastError==='draft-verification-failed'&&h.error==='Draft could not be placed: draft-verification-failed')||
   (!h.draftReadyAt&&!h.sendingAt&&!h.sentAt&&!h.sendAuthorizedAt&&
    CS3_TRANSIENT_TARGET_PROBE_ERRORS.includes(h.draftLastError)&&
    new RegExp('^(?:Draft could not be placed: |Draft not ready after 90s: )'+h.draftLastError+'(?:;|$)').test(h.error||'')))&&
  !cs3UnsafeHandoffDeliveryWitness(h)&&cs3BoundHandoffPrompt(h,conv);
}
const CS3_TRANSIENT_TARGET_PROBE_ERRORS=['target-document-not-fresh','document-identity-unavailable','document-route-race',
 'document-not-chatgpt-main-frame','waiting-for-fresh-chat-navigation','waiting-for-handoff-agent',
 // v2.4.29: native upload dispatched but not confirmed in time (never draft-ready, never authorized to Send)
 'handoff-attachments-not-yet-confirmed'];

// A matching saved HANDOFF is historical evidence only, not automatic consent.
// It may be used as a manual context fallback when ChatGPT virtualizes all
// Assistant turns, but NEVER to change tabs, override a draft or retry Send.
function savedSourceContextMatches(h,conv){
 // Historical V2/Beta and Classic prompts may remain in the recovery journal.
 // They are source-bound backups only, not fresh proof and not new generators.
 return h?.conversation===conv&&cs3BoundHandoffPrompt(h,conv)&&
  (h.prompt.includes('LATEST VISIBLE ASSISTANT PROGRESS')||
   (cs3V2Prompt(h.prompt)&&
    h.prompt.includes('LATEST ASSISTANT PROGRESS')));
}

// A stale canonical HANDOFF can outlive its physical source tab. Another tab
// must not steal a live, already-drafted or possibly-sent transfer. Rebind only
// when the original Chrome tab is closed and the workflow is either still
// waiting to navigate or failed because chrome.tabs.get could not find it.
// Never replay the old prompt; generate a new context in the verified tab.
function orphanBeforeNavigation(h,id,conv){
 if(!h||h.conversation!==conv||h.sourceTabId===id||
    !Number.isInteger(h.sourceTabId)||h.source!=='verified-platform-limit-alert'||
    h.openedAt||h.targetTabId||h.draftReadyAt||h.sendingAt||h.sentAt||
    h.stoppedAt||h.stopReason||typeof h.transferId!=='string'||
    typeof h.prompt!=='string'||h.prompt.length<50)return false;
 // If the source tab vanished after the 30s countdown, advanceHandoff
 // stamps 'opening' then fails chrome.tabs.get without navigating anywhere.
 // This exact error is equally strong evidence of no draft or Send.
 const failedToFindSource=h.phase==='failed'&&
  /^Source tab unavailable; HANDOFF text preserved:/.test(h.error||'');
 const stillWaiting=h.phase==='wait-open'&&!h.openingAt&&
  !h.skipOpenDelay&&!h.openNowRequestedAt;
 return stillWaiting||failedToFindSource;
}
// Review eligibility only. `openingAt` records an attempted navigation gate,
// NOT a target created in Chrome. An explicit STOP on an orphan whose tab is
// now gone must not deadlock the current source conversation. Never permit an
// implicit retry, an established target (openedAt/targetTabId), prepared draft,
// Send witness, expired record, or a cross-conversation takeover.
// v2.4.16.52: a FAILED pre-Send transfer whose Chrome tab is gone can outlive the
// 48h restart window. It then blocks every new HANDOFF in the conversation
// ("owned by another tab") yet can neither be restarted nor cleared. With NO draft-ready,
// Send, authorization, delivery or Stop witness, archiving it cannot cause a duplicate
// Send. It is offered only as an explicit popup action; the record is archived, never lost.
function cs3StaleFailedPreSendArchivable(h,id,conv){
 return !!h&&h.phase==='failed'&&h.conversation===conv&&
  Number.isInteger(id)&&Number.isInteger(h.sourceTabId)&&h.sourceTabId!==id&&
  !cs3UnsafeHandoffDeliveryWitness(h)&&!h.completedAt&&!h.sentAt&&!h.submittedAt&&
  !cs3ReviewableClosedDraftFailure(h,id,conv);
}
function cs3ClosedStoppedBeforeSendReview(h,id,conv){
 return !!h&&h.phase==='stopped'&&h.stopReason==='explicit-user-stop'&&
  (h.source==='manual-user-request'||cs3IsAutomaticHandoffSource(h.source))&&
  ['failed','opening','wait-open','wait-foreground','paused'].includes(h.stoppedDuringPhase)&&
  h.conversation===conv&&Number.isInteger(id)&&Number.isInteger(h.sourceTabId)&&
  h.sourceTabId!==id&&typeof h.transferId==='string'&&!!h.transferId&&
  !h.openedAt&&!h.targetTabId&&!h.draftReadyAt&&
  !cs3HandoffHasSendWitness(h)&&
  Number.isFinite(h.preparedAt)&&Date.now()>=h.preparedAt&&
  Date.now()-h.preparedAt<=48*60*60*1000&&cs3BoundHandoffPrompt(h,conv);
}

function stoppedUnsentOrphan(h,id,conv,{automatic=false}={}){
 if(!h||h.conversation!==conv||h.sourceTabId===id||
    h.phase!=='stopped'||h.source!=='verified-platform-limit-alert'||
    !Number.isInteger(h.sourceTabId)||typeof h.transferId!=='string'||!h.transferId||
    typeof h.prompt!=='string'||h.prompt.length<100||h.prompt.length>18000||
    !h.prompt.startsWith('AUTOMATIC CHATSEQUEL HANDOFF')||
    !h.prompt.includes('\nPrior conversation URL: https://chatgpt.com/c/'+conv+'\n')||
    !Number.isFinite(h.preparedAt)||Date.now()<h.preparedAt||
    Date.now()-h.preparedAt>48*60*60*1000||
    // Conservative no-Send gate: a missing 'sendingAt' alone is not proof.
    cs3HandoffHasSendWitness(h)||
    !['failed','wait-open','wait-foreground','opening','drafting','paused'].includes(h.stoppedDuringPhase))return false;
 // An explicit Stop never becomes automatic permission, even if the tab is
 // subsequently enabled. Only an actual popup Restart click may authorize it.
 if(automatic)return h.stopReason==='auto-continue-inactive';
 return true;
}

function canManuallyReviewSubmitted(h,sourceStatus){
 return h?.phase==='submitted'&&h.source==='verified-platform-limit-alert'&&
  sourceStatus==='closed'&&h.stopReason!=='explicit-user-stop'&&
  cs3ValidRecoveryPrompt(h)&&
  Number.isInteger(h.sourceTabId)&&Number.isFinite(h.preparedAt);
}


// A failed target-drafting attempt may outlive its Chrome tab. Unlike
// 'submitted', this exact class has no Send authorization or draft-ready
// witness. It can be restarted ONLY after a fresh popup click in the REAL
// original conversation. Never infer consent from enabled Auto Continue.
// Keep the eligibility predicate aligned with the actual failure strings
// emitted by 03-handoff-execution.js. v1.1.4 changed its conflict failure
// to "Target composer contains another draft; ...", but the v1.1.5
// recovery gate accepted ONLY the legacy "Draft not ready after 90s" form.
// The result is explicit diagnostics, NOT a permission to auto-navigate.
function cs3ClosedDraftFailureReason(h,id,conv){
 if(!h||h.phase!=='failed'||h.conversation!==conv)return 'not-the-same-failed-conversation';
 if(h.sourceTabId===id||!Number.isInteger(h.sourceTabId)||
    h.targetTabId!==h.sourceTabId||!Number.isFinite(h.openedAt))return 'not-a-closed-target-drafting-transfer';
 if(!(h.source==='manual-user-request'||cs3IsAutomaticHandoffSource(h.source)))return 'unsupported-source';
 if(!cs3BoundHandoffPrompt(h,conv))
  return 'source-prompt-not-bound-to-current-conversation';
 if(!Number.isFinite(h.preparedAt)||Date.now()<h.preparedAt||
    Date.now()-h.preparedAt>48*60*60*1000)return 'old-transfer-outside-recovery-window';
 // Fail closed if there is ANY recorded sign that draft creation succeeded,
 // a Send was authorized or attempted, delivery was tracked, or user stopped.
 if(cs3UnsafeHandoffDeliveryWitness(h))
  return 'possible-send-or-explicit-stop';
 const last=String(h.draftLastError||'');
 const knownDraftConflict=cs3KnownHandoffDraftConflict(last);
 const legacy=/^(?:Draft not ready after 90s: |Draft could not be placed: )composer-already-contains-user-text(?:;|$)/.test(h.error||'')&&
  last==='composer-already-contains-user-text';
 // v1.1.3: after 37 failed target-composer attempts the extension lost its
 // ephemeral session binding. placeHandoffDraft overwrote the final *error*
 // with this exact binding-loss string while durable draftLastError/attempt
 // time still proved a PRE-SEND occupied-composer failure. v1.1.6 did not
 // recognize it, hiding manual Restart after the original tab was closed.
 // This exception does NOT treat an arbitrary lost binding as recoverable:
 // require a timestamped conflict attempt after target navigation, a known
 // precise draft conflict, and every no-Send/no-Stop guard above. Never auto-
 // restart and never reuse the old transfer ID or old target draft.
 const lostBindingAfterConflict=
  h.error==='HANDOFF source/tab binding missing; saved context preserved'&&
  h.draftConflictBlocked!==false&&knownDraftConflict&&
  Number(h.draftAttempts)>0&&Number.isFinite(h.draftLastAttemptAt)&&
  h.draftLastAttemptAt>=h.openedAt&&h.draftLastAttemptAt>=h.preparedAt&&
  h.draftLastAttemptAt<=Date.now();
 const conflict=Number(h.draftAttempts)>0&&typeof h.error==='string'&&!!h.error.trim()&&
  (h.draftConflictBlocked===true||
   /^(?:Draft not ready after 90s: |Draft could not be placed: )/.test(h.error)||
   lostBindingAfterConflict)&&knownDraftConflict;
 // v2.3.100 covered this zero-attempt error ONLY in its same-physical-tab
 // recovery path. After the source Chrome tab closes, the canonical record
 // still blocks the single new copy of the conversation. This read-only
 // exception requires the exact pre-draft failure, navigation chronology,
 // source kind and explicit absence of draft-ready/Send/Stop witnesses.
 // It does not authorize automatic takeover or replay the old Send.
 const zeroAttemptAttachmentFailure=
  // The exact pre-draft attachment rejection is emitted for manual and
  // automatic HANDOFF alike. Only the already-supported source kinds may
  // enter this explicit review path; all no-Send/chronology guards apply.
  (h.source==='manual-user-request'||cs3IsAutomaticHandoffSource(h.source))&&
  h.targetTabId===h.sourceTabId&&
  typeof h.transferId==='string'&&!!h.transferId&&
  cs3ZeroPreDraftAttachmentAttempts(h)&&h.draftConflictBlocked!==true&&
  h.draftLastError==='target-has-different-or-partial-attachments'&&
  h.error==='Draft could not be placed: target-has-different-or-partial-attachments'&&
  Number.isFinite(h.draftLastAttemptAt)&&
  Number.isFinite(h.openedAt)&&h.openedAt>=h.preparedAt&&
  h.draftLastAttemptAt>=h.openedAt&&h.draftLastAttemptAt<=Date.now();
 if(!legacy&&!conflict&&!zeroAttemptAttachmentFailure)
  return 'failure-is-not-verified-target-draft-conflict';
 return null;
}
function cs3ReviewableClosedDraftFailure(h,id,conv){
 return cs3ClosedDraftFailureReason(h,id,conv)===null;
}

// v2.4.48: an AUTOMATIC (verified platform-limit) HANDOFF that STOPPED before it ever navigated, in the SAME physical tab
// (typical: the user was away, a DEBUG/storage stall delayed it, or the banner vanished). Review/Restart showed
// "Restart is not verified safe" because the popup preflight only knew the MANUAL-transfer proofs, and the worker's
// orphan proof requires a DIFFERENT (closed) tab. Nothing was opened, drafted, authorized or sent, so a NEW explicit popup
// click may rebuild it from this live tab (old backup preserved). Never reached by a watcher; any Send witness refuses.
function cs3SameTabAutomaticStoppedNoNavigationProof(h,id,conv){
 return !!h&&h.phase==='stopped'&&h.source==='verified-platform-limit-alert'&&
  h.conversation===conv&&Number.isInteger(id)&&h.sourceTabId===id&&
  !h.openedAt&&!h.targetTabId&&!h.draftReadyAt&&!h.sendingAt&&!h.sentAt&&
  !h.sendAuthorizedAt&&!h.sendClickAcknowledgedAt&&!h.deliveryVerifiedAt&&
  Number(h.draftAttempts||0)===0&&
  !cs3HandoffHasSendWitness(h)&&cs3BoundHandoffPrompt(h,conv)&&
  Number.isFinite(h.preparedAt)&&Date.now()>=h.preparedAt&&
  Date.now()-h.preparedAt<=48*60*60*1000;
}
