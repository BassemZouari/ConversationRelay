'use strict';
// These helpers consolidate identical structural predicates. They NEVER
// authorize navigation, Send, automatic restart or draft replacement.
function cs3NewHandoffOpenCountdown(at){
 return {phase:'wait-open',waitStartedAt:at,openNotBefore:at+HANDOFF_OPEN_MS,
  dueAt:at+HANDOFF_OPEN_MS,remainingMs:HANDOFF_OPEN_MS};
}
function cs3KnownHandoffDraftConflict(value){
 return ['composer-already-contains-user-text',
  'prior-handoff-draft-not-proven-safe-to-replace',
  'composer-contains-previous-handoff'].includes(value);
}
function cs3NoHandoffNavigationOrSend(h){
 return !h.openedAt&&!h.targetTabId&&!h.draftReadyAt&&!h.sendingAt&&!h.sentAt;
}
