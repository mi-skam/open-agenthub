# The suggestion and its accept button move nothing (#703)

Proves, against a real backend and the live Claude CLI producing its own next-prompt prediction,
that a suggestion coming and going moves nothing: the form, the card, the text field, the control
row and every control in it keep their left, top, width and height. It also checks that:

- the suggestion is one line, and its accept button "Tab: accept" sits inside the field and is not
  cut off;
- the button is out of the tab order and passes a pixel-by-pixel hit test (44 px on touch, 24 px
  with a mouse);
- the field is described by "Suggested message: …" and one `role="status"` carries the
  instruction, and both are empty once the suggestion is dismissed;
- a tap (or a mouse click) puts the suggestion into the draft and sends nothing;
- every row control passes the hit test from `../WorkspaceFrameProof/composer-controls.cjs`.

## Rig

The rig of `../ComposerStopProof`:

```bash
tests/ComposerStopProof/rig.sh <pod-ip>
node ~/rig/run/api.mjs alice POST /api/sessions '{"agent":"claude","mode":"interactive","autoApprove":true,"uiMode":"terminal"}'
tests/ComposerStopProof/live-agent.sh <sessionId>
```

Start the backend with `Dictation__BrowserSpeechRecognition=true`, so the row carries the
microphone, and give the session a long model name (`update sessions set model_name=… where id=…`
in the rig's Postgres), so the row is as full as it gets on a phone; pass `EXPECT_MIC=1` to
require the microphone. The Claude driver enables the CLI's prediction for interactive sessions. Claude offers one only
once the conversation has a turn, so the script sends turns from the composer until the grey
prediction shows.

## Run

```bash
CDP=http://<browser-pod>:9222 UI_HOST=<pod-ip> SESSION=<id> OUT=<dir> SIDE=after \
  node tests/SuggestionHintProof/hint-layout.cjs
```

For each of 1440×900 (mouse), 390×844 and 360×780 (touch) in light and dark it writes a screenshot
with the suggestion, one after Escape dismissed it and one after the tap, and `<SIDE>.json` with
both layouts and the shifts. With Vite serving main (`SIDE=before`) the field, card and form move
by 16 px and the run fails.
`WIDTHS=1440` or `SCHEMES=dark` narrow the run. The script exits non-zero when any check fails.
