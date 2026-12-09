# Conversation Relay localization architecture — v1.0.84 (STAGED)

The 15 supported languages have one canonical JavaScript file each:

```
src/shared/i18n/en.js
src/shared/i18n/he.js
src/shared/i18n/de.js
src/shared/i18n/ru.js
src/shared/i18n/es.js
src/shared/i18n/fr.js
src/shared/i18n/pt_BR.js
src/shared/i18n/id.js
src/shared/i18n/tr.js
src/shared/i18n/vi.js
src/shared/i18n/zh_CN.js
src/shared/i18n/ja.js
src/shared/i18n/ko.js
src/shared/i18n/ar.js
src/shared/i18n/fa.js
src/shared/i18n/runtime.js  # Language-independent translation functions
```

Each `<locale>.js` owns four dictionaries for **that locale only**:

1. `window.__CS3_I18N_PACKS[locale]` — interface messages, 874 exact keys (as of v2.0.82).
2. `window.CS3_TEACH_STRINGS[locale]` — Teach Conversation Relay picker, labels and overlays.
3. `window.CS3_PRIVACY_STRINGS[locale]` — in-extension privacy summary.
4. `window.CS3_COUNTDOWN_TEMPLATES[locale]` — exceptional countdown grammar, if needed.

`en.js` also initializes the unchanged shared `CS3_TEACH_STRINGS.order` list. `runtime.js` contains the shared language switching, interpolation, DOM and countdown algorithms but no language dictionaries.

## Rules for future edits

- Edit an existing translation in one `<locale>.js`; never create `packs-auditXX.js`.
- When introducing a new UI string, add its English canonical key to **every** active UI dictionary. Preserve `{count}`, `{seconds}` and all other variable names unchanged.
- For Teach and Privacy strings, add/update the same nested property for all languages.
- Do not repurpose the language dictionaries as ChatGPT platform-control identification lists. The separate `src/shared/chatgpt-ui/labels.js` contains safety-related detection candidates and evidence.
- Keep `_locales/<locale>/messages.json`. Those are Chrome's required manifest translations, not duplicate runtime dictionaries.
- Do not translate technical DEBUG diagnostic payloads; they intentionally remain in English as previously decided.
- All loader lists must remain identical and in the same locale order: `manifest.json`, `pages/home.html`, `pages/privacy.html`, `src/engine/modules/00-foundation-stop-and-storage.js`, and `src/ui/home/modules/05-teach-controls.js`.
- Updating language resources MUST NOT change the HANDOFF/clipboard/continuation code. Run parity tests and full extension Chrome QA before publishing.

## Coverage of this refactor

This migration **only restructures resources**. No translations were rewritten. Each runtime dictionary (including its final override precedence), Teach dictionary, privacy translation and special countdown template is verified to match the previous v1.0.83 semantics.

The previous 13 `packs-*.js`, the standalone Teach translation modules, and the 316 inline locale mutations formerly embedded in `runtime.js` were consolidated. This does not change user settings, stored counts or pending HANDOFF state.

## Archive-header translation keys (v2.3.65)

The new compact HANDOFF archive header adds 12 canonical English keys to each locale.
Each of the 15 currently shipped packs has 1011 UI keys. The original 999 entries
are preserved, with 12 new entries registered in an append-only block. For a new
locale, provide all 1011 keys, plus Teach/privacy/countdown text, and validate
its registration in the runtime and the worker's lazy-loading allowlist.

## Traditional Chinese (Taiwan) enabled in v2.3.68

`zh_TW` is a separate Traditional Chinese locale with 1,011 canonical keys, Teach, Privacy and countdown packs, available in the popup selector. Chrome manifest strings are in `_locales/zh_TW/messages.json`; the content runtime and worker load it on demand. `zh_CN` remains unchanged. `zh_HK` / `zh_Hant` use the Taiwan-language fallback, which may not match Hong Kong vocabulary. Platform control-label candidates are a separate, evidence-based module and are not implicitly asserted as verified by this localization change.

## Polish activated in v2.4.17 Part 92

`pl` provides 1,011 canonical UI keys, Teach/Privacy/Countdown dictionaries and `_locales/pl/messages.json`. Polish archive badges also support 1, 2–4 and 5+ inflections.
