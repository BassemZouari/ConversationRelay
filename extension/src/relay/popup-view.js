'use strict';
// Conversation Relay popup view.
//
// Presents the one status that RelayStatus derives from the tab state the
// inherited popup already fetches (display()). Presentation only: it shows or
// hides the inherited action buttons, whose handlers send the commands, and it
// never sends a command or authorizes anything itself.
(() => {
  const $ = id => document.getElementById(id);
  const card = $('relayCard');
  if (!card || !window.RelayStatus || typeof display !== 'function') return;
  const say = value => (typeof uiText === 'function' ? uiText(value) : value);
  const clean = value => (typeof cleanUiText === 'function' ? cleanUiText(value) : String(value || '').trim());
  const ui = {
    headline: $('relayHeadline'), count: $('relayCount'), detail: $('relayDetail'), reason: $('relayReason'),
    next: $('relayNext'), track: $('relayTrack'), fill: $('relayTrackFill'), stopNote: $('relayStopNote'),
    announcer: $('relayAnnouncer'), title: $('relayTargetTitle'), note: $('relayTargetNote'),
    settings: $('relaySettings'), summary: $('relaySettingsSummary'), actions: card.querySelector('.relay-actions'),
  };
  const buttons = { start: $('toggleTab'), pause: $('pauseTab'), resume: $('resumeTab'), stop: $('stopTab'), adjustLimit: $('relayAdjustLimit') };
  // The card action that last received focus, until focus moves to anything else.
  let actionFocus = null;
  document.addEventListener('focusin', event => {
    actionFocus = Object.values(buttons).includes(event.target) ? event.target : null;
  });
  const setText = (node, text) => { if (node && node.textContent !== text) node.textContent = text; };
  const show = (node, visible) => { if (node && node.hidden === visible) node.hidden = !visible; };

  // States that the inherited popup recognizes from local caches and page
  // proofs, not from the worker state alone. Its headline is the evidence.
  const REVIEWS = [
    ['Waiting for a new chat reply', 'awaiting-new-reply', 'Waiting for a new reply'],
    ['ChatGPT delivery error · continuation blocked', 'delivery-error', 'ChatGPT reported a delivery error'],
    ['Continuation needs review', 'processed-recovery', 'Needs your review'],
    ['ChatGPT error · HANDOFF review backup ready', 'review-backup', 'HANDOFF review backup ready'],
  ];
  function reviewContext() {
    const shown = $('tabStatus')?.textContent || '';
    for (const [key, reason, title] of REVIEWS) {
      if (shown === clean(say(key))) return { reason, title, detail: $('detailStatus')?.textContent || '' };
    }
    return null;
  }
  function unavailableContext() {
    const shown = $('tabStatus')?.textContent || '';
    if (shown === say('Open a ChatGPT tab')) return { noChatGPT: true, error: 'not-chatgpt' };
    if (shown === say('Unable to load tab state')) return { error: 'state-unavailable' };
    return null;
  }

  function countText(r) {
    const { count, max, unlimited } = r.progress;
    if (unlimited) return `${count} sent`;
    if (max === null) return '';
    if (count === 0 && (r.phase === 'off' || r.phase === 'watching' || r.phase === 'unsupported')) return `Max ${max}`;
    return `${count} of ${max} sent`;
  }

  function settingsSummary(s) {
    const settings = s?.settings;
    if (!settings) return '';
    const phrase = String(settings.phrase ?? '').trim() || 'Continue';
    const limit = settings.unlimited ? 'no limit' : `max ${settings.maxContinues}`;
    return `“${phrase}” · ${RelayStatus.seconds(Number(settings.delayMs) || 5000)} · ${limit}`;
  }

  let lastAnnounced = null, firstRender = true, settingsDefaulted = false, targetRoute = null;
  function render() {
    const state = typeof lastDisplayedState !== 'undefined' ? lastDisplayedState : null;
    const unavailable = state ? null : unavailableContext();
    if (!state && !unavailable) return;
    const r = RelayStatus.derive(state, { now: Date.now(), review: state ? reviewContext() : null, route: targetRoute, ...(unavailable || {}) });

    // A blocked send's inherited recovery steps are shown inline, not behind a
    // Details toggle, whenever they exist.
    if (state && typeof statusNoticeOpen !== 'undefined' && typeof syncStatusNoticeDetails === 'function' && !statusNoticeOpen) {
      statusNoticeOpen = true;
      syncStatusNoticeDetails(state);
    }

    card.dataset.tone = r.tone;
    card.dataset.phase = r.phase;
    setText(ui.headline, r.title);
    setText(ui.count, state ? countText(r) : '');
    const callout = r.attention && r.detail;
    setText(ui.detail, callout ? '' : r.detail);
    show(ui.detail, !callout && !!r.detail);
    setText(ui.reason, callout ? r.detail : '');
    show(ui.reason, !!callout);
    setText(ui.next, r.next || '');
    show(ui.next, !!r.next);

    const c = r.countdown;
    show(ui.track, !!c);
    if (c) {
      const fraction = Math.max(0, Math.min(1, c.remainingMs / Math.max(1, c.totalMs)));
      ui.fill.style.width = `${(fraction * 100).toFixed(1)}%`;
      ui.track.toggleAttribute('data-frozen', !!c.frozen);
    }

    // Exactly the controls the model enables; their handlers stay inherited.
    // An inherited handler may disable its own button while it waits (Resume
    // does), which drops focus to the body; the action that had focus is then
    // still the one whose replacement should receive it (UX-SPEC A4).
    const active = document.activeElement;
    const focused = Object.values(buttons).includes(active) ? active :
      (!active || active === document.body) ? actionFocus : null;
    const busy = typeof toggleBusy !== 'undefined' && toggleBusy;
    for (const [name, button] of Object.entries(buttons)) show(button, !!r.controls[name] && !!state);
    if (!busy) setText(buttons.start, say(state?.lastExplicitStopAt ? 'Start again' : 'Start continuing'));
    show(ui.stopNote, !!r.controls.stop && !!state);
    if (focused && focused.hidden) {
      const replacement = Object.values(buttons).find(button => !button.hidden && !button.disabled);
      (replacement || card).focus({ preventScroll: true });
    }

    if (state) {
      setText(ui.summary, settingsSummary(state));
      // Open the message settings once when the popup opens on a conversation
      // that is off, so the message and delay can be checked before starting.
      if (!settingsDefaulted) { settingsDefaulted = true; if (r.phase === 'off') ui.settings.open = true; }
    }

    // Announce phase changes, not countdown ticks; not on first render.
    const key = `${r.phase}|${r.reason}|${r.phase === 'countdown' ? '' : r.title}`;
    if (key !== lastAnnounced) {
      if (!firstRender) setText(ui.announcer, [r.title, r.detail, r.next].filter(Boolean).join('. '));
      lastAnnounced = key;
    }
    firstRender = false;
  }

  // Run after every inherited display() call (polling, command responses,
  // language changes). display is a global function declaration, so its
  // callers in other scripts resolve this wrapper.
  const inheritedDisplay = display;
  display = function relayDisplay(...args) {
    const result = inheritedDisplay.apply(this, args);
    try { render(); } catch (error) { console.warn('[Relay] status view failed', error); }
    return result;
  };
  card.tabIndex = -1;

  // Navigation only: open the limits and put the cursor on the maximum.
  buttons.adjustLimit?.addEventListener('click', () => {
    ui.settings.open = true;
    const max = $('maxContinues');
    max?.focus();
    max?.select?.();
  });

  // The conversation title and whether it is in a project.
  async function renderTarget() {
    if (!Number.isInteger(typeof tabId !== 'undefined' ? tabId : null)) return;
    try {
      const tab = await chrome.tabs.get(tabId);
      const title = String(tab.title || '').replace(/\s*[-|·–—]\s*ChatGPT\s*$/i, '').trim();
      const conversation = /\/c\/[0-9a-f-]{36}/i.test(tab.url || '');
      const route = /^https:\/\/chatgpt\.com\/uc\//i.test(tab.url || '') ? 'unsupported' : null;
      if (route !== targetRoute) { targetRoute = route; render(); }
      setText(ui.title, title && title !== 'ChatGPT' ? title : (conversation ? 'Untitled conversation' : 'New chat'));
      show(ui.note, /^https:\/\/chatgpt\.com\/g\/g-p-[^/]+\/c\//.test(tab.url || ''));
    } catch (_error) { /* the tab closed */ }
  }
  const tabStatus = $('tabStatus');
  if (tabStatus) {
    new MutationObserver(() => {
      if (typeof lastDisplayedState === 'undefined' || !lastDisplayedState) {
        render();
        if (unavailableContext()?.noChatGPT) setText(ui.title, 'No ChatGPT conversation in this tab');
      }
    }).observe(tabStatus, { childList: true, characterData: true, subtree: true });
  }
  chrome.tabs.onUpdated.addListener((id, changes) => {
    if (id === (typeof tabId !== 'undefined' ? tabId : null) && (changes.title || changes.url)) void renderTarget();
  });
  const started = Date.now();
  const waitForTab = setInterval(() => {
    if (Number.isInteger(typeof tabId !== 'undefined' ? tabId : null)) { clearInterval(waitForTab); void renderTarget(); }
    else if (Date.now() - started > 10000) clearInterval(waitForTab);
  }, 100);

  // Countdown seconds and bar between worker updates.
  setInterval(() => {
    if (card.dataset.phase === 'countdown') { try { render(); } catch (_error) { /* next tick */ } }
  }, 250);
  render();
})();
