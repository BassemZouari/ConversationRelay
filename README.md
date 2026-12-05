# Conversation Relay

Conversation Relay is a Chromium extension for automatically continuing ChatGPT conversations. Each conversation has independent controls for the continuation message, delay, mode and maximum number of sends.

- **Standard:** continue after a recognized completed response.
- **Smart:** evaluate observed reply text locally with rules for progress, completion, blockers and requests for human action.
- **Timing:** continue according to the observed generation duration, pausing when required evidence is unavailable or ambiguous.
- Pause, resume, stop, continuation limits, duplicate-send protection and uncertain-delivery recovery.
- Optional HANDOFF and diagnostic controls for supported conversations.

## At a glance

**Development preview** · Chromium · JavaScript · MIT

Conversation Relay is designed for explicitly started, bounded continuation sessions. It does not decide the substance of the next task or guarantee that a conversation will complete successfully.

| Mode | Decision basis |
| --- | --- |
| Standard | A recognized completed response. |
| Smart | Local rules applied to observed reply text, including progress, blockers and requests for human action. |
| Timing | Observed generation duration, with pauses when evidence is ambiguous. |

### Continuation control

~~~mermaid
flowchart TD
    A["User starts a bounded session"] --> B["Observe conversation"]
    B --> C{"Mode permits continuation?"}
    C -->|Still generating| D["Wait"]
    D --> B
    C -->|Stop or uncertain evidence| S["Pause or stop"]
    C -->|Yes| E{"Send limits and delivery safeguards"}
    E -->|Not satisfied| S
    E -->|Satisfied| F["Submit configured message"]
    F --> G{"Delivery confirmed?"}
    G -->|Confirmed| B
    G -->|Uncertain| S
~~~

This conceptual diagram omits mode-specific recognition, recovery and diagnostic details. Read the usage and privacy notes before enabling a session. The source preview is not a browser-store release.

[Changelog](extension/CHANGELOG.md) | [License](LICENSE)

## Install from source

This development preview is not a browser-store release. Requires Git and Python 3.12 or later. From a committed checkout, run:

    python -I tools/package.py --target managed

Extract the generated ZIP or use the generated extension directory under dist/0.2.0-dev.8/managed/extension. In a separate Chromium browser profile, open the extensions page, enable Developer mode, select Load unpacked and select that directory. The source manifest is a packaging template, not an installable manifest. The managed package is keyless; browser-assigned unpacked identities may vary.

## Usage and limitations

Open a supported signed-in ChatGPT conversation. Open the extension popup, select the desired mode, message, delay and limit, and explicitly start. Use only one automatic continuation engine in a conversation. Review uncertain delivery before acknowledging it.

Smart is rule-based, not an independent AI model. The extension relies on supported ChatGPT DOM structures and may stop working after site changes. Use conservative limits and do not leave consequential actions unattended.

## Privacy and permissions

The extension reads supported conversation content and can submit your configured continuation message to ChatGPT. Optional HANDOFF and diagnostics can retain conversation excerpts locally or send approved context to ChatGPT. The package includes an in-extension privacy and permissions page. Local browser storage is not guaranteed to be encrypted.

## License

MIT. See LICENSE.
