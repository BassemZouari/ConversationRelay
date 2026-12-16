'use strict';
// Conversation Relay mode control: Standard, Timing or Smart for the current
// conversation. Uses the inherited popup's document-bound `request` and
// `tabId`. The worker owns the setting (CS3_SC_* in
// src/smartcontinue/engine/timing.js) and rechecks it before Send.
(() => {
  const $ = id => document.getElementById(id);
  const group = $('relayModeGroup');
  if (!group || typeof request !== 'function' || !window.RelayStatus) return;
  const radios = Array.from(group.querySelectorAll('input[name=relayMode]'));
  const threshold = $('relayTimingThreshold'), timingField = $('relayTimingField');
  const allow = $('relayPauseUnclear'), uncertainField = $('relayUncertainField');
  const description = $('relayModeDescription'), status = $('scContinuationStatus');
  const THRESHOLDS = [3000, 5000, 10000, 15000, 20000, 30000, 60000];
  const DEFAULT_THRESHOLD = 10000;
  for (const ms of THRESHOLDS) {
    const option = document.createElement('option');
    option.value = String(ms);
    option.textContent = RelayStatus.seconds(ms);
    threshold.append(option);
  }
  threshold.value = String(DEFAULT_THRESHOLD);

  const describe = mode => mode === 'smart'
    ? 'Reads each finished reply on this device and keeps going unless it needs you. Questions, requests for approval, blockers and finished work pause.'
    : mode === 'timing'
      ? `Continues after longer replies. Pauses when a reply finishes in under ${RelayStatus.seconds(Number(threshold.value))}.`
      : 'Continues after every finished reply.';
  const selected = () => radios.find(radio => radio.checked)?.value || 'standard';
  const setStatus = text => { if (status.textContent !== text) status.textContent = text; };

  function present(mode) {
    for (const radio of radios) radio.checked = radio.value === mode;
    timingField.hidden = mode !== 'timing';
    uncertainField.hidden = mode !== 'smart';
    description.textContent = describe(mode);
  }

  let conversation = null, revision = 0;
  function apply(r) {
    if (r.thresholdMs) threshold.value = String(r.thresholdMs);
    allow.checked = r.pauseUnclear === true;
    present(r.mode === 'smart' ? 'smart' : r.mode === 'timing' ? 'timing' : 'standard');
  }

  async function load(error = '') {
    const mine = ++revision;
    conversation = null;
    group.disabled = true; threshold.disabled = true; allow.disabled = true;
    const r = await request('CS3_SC_TIMING_GET').catch(e => ({ ok: false, error: String(e) }));
    if (mine !== revision) return;
    if (!r?.ok) { setStatus(`Mode unavailable: ${r?.error || 'no response'}`); return; }
    conversation = r.conversation;
    apply(r);
    const ready = !!conversation;
    group.disabled = !ready; threshold.disabled = !ready; allow.disabled = !ready;
    setStatus(error || (ready ? '' : 'Modes are saved per conversation. Send a first message, then choose one.'));
  }

  // A pending countdown can be held by the newly saved policy.
  function pendingHere() {
    const s = typeof lastDisplayedState !== 'undefined' ? lastDisplayedState : null;
    return !!(s?.enabled && s.pending && !s.pending.claimedAt && s.conversation === conversation);
  }

  // Arrow keys move through radios one change at a time; save only the last.
  let saveTimer = null;
  function scheduleSave() {
    present(selected());
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void save(), 150);
  }
  async function save() {
    if (!conversation) return;
    const mine = ++revision;
    const mode = selected();
    setStatus('Saving…');
    const command = mode === 'smart'
      ? request('CS3_SC_SMART_SET', { pauseUnclear: allow.checked, expectedConversation: conversation })
      : request('CS3_SC_TIMING_SET', { thresholdMs: mode === 'timing' ? Number(threshold.value) : 0, expectedConversation: conversation });
    const r = await command.catch(e => ({ ok: false, error: String(e) }));
    if (mine !== revision) return;
    if (!r?.ok) { await load(`Mode could not be saved: ${r?.error || 'no response'}`); return; }
    apply(r);
    setStatus(pendingHere() ? 'Saved. Relay will check this mode before sending.' : 'Saved.');
  }

  for (const radio of radios) radio.addEventListener('change', scheduleSave);
  threshold.addEventListener('change', scheduleSave);
  allow.addEventListener('change', scheduleSave);
  present('standard');
  chrome.tabs.onUpdated.addListener((id, changes) => {
    if (id === (typeof tabId !== 'undefined' ? tabId : null) && changes.url) void load();
  });
  // tabId is resolved asynchronously by the inherited startup module.
  const started = Date.now();
  const wait = setInterval(() => {
    if (Number.isInteger(typeof tabId !== 'undefined' ? tabId : null)) { clearInterval(wait); void load(); }
    else if (Date.now() - started > 10000) { clearInterval(wait); setStatus('Open a ChatGPT conversation to choose a mode.'); }
  }, 150);
})();
