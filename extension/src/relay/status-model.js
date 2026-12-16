'use strict';
// Conversation Relay status model.
//
// One pure derivation from the worker's tab state to the single automation
// phase that every Relay surface presents. It never reads storage, never
// talks to the worker and never authorizes anything: controls it enables are
// still rechecked by the worker transaction that handles them.
//
// Phases, in priority order (the first that applies wins):
//   unavailable   no usable worker answer for this tab
//   blocked       duplicate-send protection holds an uncertain earlier Send
//   transfer      a HANDOFF to a new chat is active or needs review
//   verification  ChatGPT's security check is holding automation
//   limit         the configured maximum was reached
//   review        an earlier attempt was settled; a person must authorize anew
//   confirming    a Send was clicked and is awaiting proof of delivery
//   sending       a Send is claimed and about to be clicked
//   paused        held by the user, Timing or Smart (see pauseSource)
//   composer      waiting for the composer to become empty before sending
//   countdown     a continuation is scheduled
//   unsupported   enabled in a logged-out chat, where nothing is sent
//   watching      enabled, waiting for ChatGPT to finish a reply
//   off           not continuing this conversation
(function (root) {
  const SMART = Object.freeze({
    'explicit-user-action': 'The reply asks you to do something first.',
    'question-to-user': 'The reply ends with a question for you.',
    'reported-completion': 'The reply says the work is finished.',
    'explicit-blocker': 'The reply says the work is blocked.',
    'stop-requested': 'The reply explicitly asks Relay to stop continuing.',
    'repeated-reply': 'The assistant repeated the same reply after a continuation.',
    'deliverable-and-reported-verification': 'The reply reports finished and verified work.',
    'missing-context': 'Smart could not see enough of the conversation to decide.',
    'conflicting-evidence': 'The reply gives conflicting signals about what comes next.',
    'insufficient-evidence': 'The reply does not state a clear next step.',
    'quoted-content': 'The reply contains quoted or code text that Smart does not interpret.',
    'tentative-progress': 'The reply suggests another step without committing to it.',
    'unseen-request': 'Smart could not see the request this work started from.',
    'addresses-user': 'The reply ends by asking or telling you something.',
    'reported-limit': 'The reply ends by reporting a stop or limit.',
  });
  const SMART_CONTINUED = Object.freeze({
    'concrete-next-action': 'Smart found a concrete next step.',
    'next-milestone-after-progress': 'The reply reports progress and identifies the next milestone.',
    'continuation-offer': 'Smart read the reply as an offer to keep going.',
    CONTINUE: 'Smart found a concrete next step.',
    UNCERTAIN: 'The next step was unclear, so Relay kept going.',
  });
  // The first countdown after an explicit Start, which supplied what the mode
  // could not tell from the reply alone (timing.js, scActivationGrant).
  const STARTED = Object.freeze({
    timing: 'You started Relay here; Timing measures the replies after this one.',
  });
  const seconds = ms => {
    const s = Math.max(0, Math.round(ms / 1000));
    return s >= 60 && s % 60 === 0 ? `${s / 60} min` : `${s} s`;
  };
  const TIMING = Object.freeze({
    short: t => `The last reply finished in under ${seconds(t)}.`,
    unknown: () => 'The last reply time could not be measured.',
    'threshold-overlap': t => `The last reply time was too close to ${seconds(t)} to decide.`,
  });
  const HANDOFF_TITLES = Object.freeze({
    failed: 'HANDOFF failed', stopped: 'HANDOFF stopped',
    'wait-foreground': 'HANDOFF waiting', drafting: 'Preparing the new chat',
    'wait-send': 'HANDOFF ready to send', sending: 'Sending the HANDOFF',
  });

  const finite = v => typeof v === 'number' && Number.isFinite(v);
  const phrase = s => {
    const text = String(s?.settings?.phrase ?? '').trim();
    return text || 'Continue';
  };
  const limitOf = s => ({
    count: Number.isSafeInteger(s?.count) ? s.count : 0,
    max: Number.isSafeInteger(s?.settings?.maxContinues) ? s.settings.maxContinues : null,
    unlimited: s?.settings?.unlimited === true,
  });

  function derive(state, ctx = {}) {
    const now = finite(ctx.now) ? ctx.now : Date.now();
    const s = state && typeof state === 'object' ? state : null;
    const base = {
      phase: 'unavailable', tone: 'neutral', title: '', detail: '', reason: '',
      pauseSource: null, attention: false, countdown: null, next: '',
      progress: limitOf(s), conversation: s?.conversation || null,
      controls: { start: false, pause: false, resume: false, stop: false, adjustLimit: false },
    };
    if (!s || ctx.error) {
      return { ...base, title: ctx.noChatGPT ? 'Open a ChatGPT conversation' : 'Relay cannot reach this tab',
        detail: ctx.noChatGPT ? 'Relay works in ChatGPT conversation tabs.' : 'Reload the ChatGPT tab, then open Relay again.',
        reason: ctx.noChatGPT ? 'not-chatgpt' : String(ctx.error || 'no-state') };
    }
    const progress = base.progress;
    const enabled = s.enabled === true;
    const p = s.pending && typeof s.pending === 'object' ? s.pending : null;
    const maxed = !progress.unlimited && progress.max !== null && progress.count >= progress.max;
    const on = { ...base.controls, pause: enabled && !s.paused, resume: enabled && !!s.paused, stop: enabled };
    const result = (phase, tone, title, detail, extra = {}) =>
      ({ ...base, phase, tone, title, detail, controls: on, ...extra });

    if (s.sendSafetyBlock) {
      const both = enabled && maxed;
      return result('blocked', 'critical', 'Holding to prevent a duplicate',
        'An earlier Send could not be confirmed. Relay will not send again until it is resolved.' +
        (both ? ` The limit of ${progress.max} is also reached.` : ''),
        { reason: String(s.sendSafetyBlock.reason || 'unconfirmed-send'), attention: true });
    }
    if (s.handoff) {
      const h = s.handoff;
      const title = HANDOFF_TITLES[h.phase] || 'HANDOFF to a new chat';
      const failed = h.phase === 'failed' || h.phase === 'stopped';
      return result('transfer', failed ? 'critical' : 'attention', title,
        failed ? 'The saved context is kept. Review it under Schedule and HANDOFF.' :
          'Relay is moving this work to a new chat. Pause or Stop are available.',
        { reason: String(h.phase || 'handoff'), attention: failed });
    }
    if (s.securityHold) {
      return result('verification', 'attention', 'Waiting for ChatGPT verification',
        s.securityManualPause ? 'Your pause is kept. Resume when the check is complete.' :
          'Complete any check on the page. Relay retries automatically when it is safe.',
        { reason: 'security-hold', attention: true, controls: { ...on, pause: true, resume: true } });
    }
    if (enabled && maxed) {
      return result('limit', 'attention', 'Limit reached',
        // The count is already on the progress line; the detail says what to do.
        'Raise the maximum to continue.',
        // Pause and Resume change nothing while the maximum holds sending.
        { reason: 'maximum-reached', attention: true, controls: { ...on, pause: false, resume: false, adjustLimit: true } });
    }
    if (ctx.review) {
      return result('review', 'attention', String(ctx.review.title || 'Needs your review'), String(ctx.review.detail || ''),
        { reason: String(ctx.review.reason || 'review'), attention: true });
    }
    if (enabled && p?.claimedAt && p.phase === 'clicked') {
      return result('confirming', 'active', 'Confirming delivery',
        'Waiting for ChatGPT to accept the message. A duplicate will not be sent.', { reason: 'awaiting-confirmation' });
    }
    if (enabled && !s.paused && p?.claimedAt) {
      return result('sending', 'active', 'Sending', `Sending “${phrase(s)}”.`, { reason: 'claimed' });
    }
    if (enabled && s.paused) {
      const saved = p && !p.claimedAt && finite(p.pauseRemainingMs) ? Math.max(0, p.pauseRemainingMs) : null;
      // Resume restarts a Smart or Timing hold from the current delay setting,
      // whatever time was saved (06-user-controls-and-settings.js).
      const full = Math.max(1000, Math.min(86400000, Number(s.settings?.delayMs) || 5000));
      const remaining = saved !== null && (p.smartPause || p.timingPause) ? full : saved;
      const resumeNext = remaining !== null ? `Resume starts a ${seconds(remaining)} countdown, then sends “${phrase(s)}”.` :
        'Resume to continue this conversation.';
      if (p?.smartPause) {
        return result('paused', 'attention', 'Paused by Smart',
          SMART[p.smartPauseReason] || 'Smart could not confirm a clear next step.',
          { reason: String(p.smartPauseReason || p.smartPause), pauseSource: 'smart', attention: true, next: resumeNext });
      }
      if (p?.timingPause) {
        const explain = TIMING[p.timingPause] || TIMING.unknown;
        return result('paused', 'attention', 'Paused by Timing', explain(p.timingThresholdMs || 0),
          { reason: String(p.timingPause), pauseSource: 'timing', attention: true, next: resumeNext });
      }
      return result('paused', 'attention', 'Paused',
        // Whole seconds, as the in-page pill shows the same frozen time.
        remaining !== null ? `Resume to continue with ${Math.ceil(remaining / 1000)} s left.` : 'Resume to continue this conversation.',
        { reason: 'user-pause', pauseSource: 'user',
          countdown: remaining !== null ? { remainingMs: remaining, totalMs: Number(s.settings?.delayMs) || remaining, frozen: true } : null });
    }
    if (enabled && p?.phase === 'waiting-for-empty-composer') {
      return result('composer', 'attention', 'Waiting for an empty message box',
        'Relay sends only when the ChatGPT message box is empty. Clear or send your draft.', { reason: 'composer-not-empty' });
    }
    if (enabled && p) {
      const total = Math.max(1000, Number(s.settings?.delayMs) || 5000);
      const remaining = finite(p.dueAt) ? Math.max(0, p.dueAt - now) : total;
      const continued = p.smartDecision === 'CONTINUE' && SMART_CONTINUED[p.smartDecisionReason] || SMART_CONTINUED[p.smartDecision];
      const note = continued || STARTED[p.activationStart];
      const smartNote = note ? ` ${note}` : '';
      return result('countdown', 'active', remaining > 0 ? `Continuing in ${Math.ceil(remaining / 1000)} s` : 'Continuing now',
        `Sends “${phrase(s)}”.${smartNote}`,
        { reason: 'scheduled', countdown: { dueAt: p.dueAt, remainingMs: remaining, totalMs: total, frozen: false } });
    }
    // A logged-out chat (chatgpt.com/uc/...) has no saved conversation. The engine
    // only binds /c/ conversations, so it never sends there; say so rather than
    // claim to be watching. Same route rule as SmartContinue 2.4.72-sc.5.
    // Off there too: Start could not work, so it is not offered.
    if (ctx.route === 'unsupported') {
      return result('unsupported', enabled ? 'attention' : 'neutral', 'Not continued in this chat',
        'Relay continues conversations saved to a ChatGPT account. Nothing is sent in a logged-out chat.',
        { reason: 'unsupported-route', attention: enabled, controls: { ...base.controls, stop: enabled } });
    }
    if (enabled) {
      return result('watching', 'active', 'Watching this conversation',
        `Sends “${phrase(s)}” ${seconds(Number(s.settings?.delayMs) || 5000)} after ChatGPT finishes a reply.`, { reason: 'watching' });
    }
    return { ...base, phase: 'off', tone: 'neutral', title: 'Off',
      detail: s.lastExplicitStopAt ? 'Stopped. Relay will not continue until you start it again.' : 'Relay is not continuing this conversation.',
      reason: s.lastExplicitStopAt ? 'stopped' : 'off', controls: { ...base.controls, start: true } };
  }

  root.RelayStatus = Object.freeze({ derive, SMART, SMART_CONTINUED, TIMING, seconds });
})(typeof globalThis !== 'undefined' ? globalThis : this);
