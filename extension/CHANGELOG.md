# Conversation Relay changelog

## 0.2.0-dev.8 (proposed public development preview)

- Prepare a separate keyless distribution with updated branding and proposed MIT license.
- Incorporate the dev.6 Timing binding and Smart reliability changes and dev.7 Smart phrasing and renderer label-cache optimization.
- Omit unused legacy assets and backup source from this distribution.

## 0.2.0-dev.4

- Smart recognizes explicit stops, blockers, completion and requests for intervention even when the initial assignment has scrolled out of view. A repeated assistant reply after a continuation pauses the countdown.
- The saved Smart opt-in allows tentative next steps. Missing evidence and replies without a next step pause.
- Relay rechecks the selected policy when a reply changes, when claiming the countdown and before authorizing a click.
- Timing observes changes to native generation controls and accepts the completed marker on a bound assistant turn. Sampling interruptions widen the measured interval and earn no generation time.

## 0.2.0-dev.3

- Delivery recovery shows the message recorded for the earlier attempt and reports any rejection in the recovery panel.
- Skipping an old attempt preserves an unsent draft, pauses Relay, and leaves the continuation count unchanged.

## 0.2.0-dev.2

- Timing keeps a measured reply bound to the same connected origin when ChatGPT adds transcript UI after its reply controls. Changed or unavailable evidence still pauses Timing.

## 0.2.0-dev.1

- Redesigned the toolbar popup around the current conversation: what Relay is doing, why, and what happens next, with only the controls that apply.
- Mode is now a Standard, Timing or Smart choice for each conversation. A change applies from the next reply and never alters a running countdown.
- Paused states say what Resume will do. The limit state offers Change maximum and Stop.
- Smart continues more often when a reply states a clear next step, and still pauses for questions, blockers and finished work.
- Restyled the in-page chip and notices so that they read on both ChatGPT themes. Off is now neutral instead of red, and pause and limit messages fit beside their actions.
- On the page, only the Continue now button sends early; clicking the countdown text no longer does. Buttons follow the popup's order: Pause or Resume, Stop, Continue now.
- Countdowns show whole seconds, and the page hides buttons that cannot work in the current state.
- New Relay icon.
- In a logged-out ChatGPT chat, the popup now says that Relay does not continue there, instead of showing it as watching or offering Start. Relay never sent in those chats.
- Relay no longer watches ChatGPT's network traffic for usage figures, and uses less page time while it runs.

## 0.1.0-dev.1

- Established a separate local development identity and reproducible packages.
- Retained ordinary and project conversation recognition, continuation modes, and delivery controls.
- Replaced inherited product identification and removed vendor promotion and support links.
