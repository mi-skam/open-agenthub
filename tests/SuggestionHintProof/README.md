# The suggestion hint moves nothing (#703)

Proves, against a real backend and the live Claude CLI producing its own next-prompt prediction,
that the composer's hint ("→ or Tab to accept suggestion") coming and going moves nothing: the
form, the card, the text field, the control row and every control in it keep their left, top,
width and height. It also checks that the hint is a `role="status"` inside the row, overlaps no
control, is drawn without an ellipsis (only "→ or Tab" below a 520 px composer), and that every
control passes the hit test from `../WorkspaceFrameProof/composer-controls.cjs` (44 px on touch,
24 px with a mouse) in both states.

## Rig

The rig of `../ComposerStopProof`:

```bash
tests/ComposerStopProof/rig.sh <pod-ip>
node ~/rig/run/api.mjs alice POST /api/sessions '{"agent":"claude","mode":"interactive","autoApprove":true,"uiMode":"terminal"}'
tests/ComposerStopProof/live-agent.sh <sessionId>
```

The Claude driver enables the CLI's prediction for interactive sessions. Claude offers one only
once the conversation has a turn, so the script sends turns from the composer until the grey
prediction shows.

## Run

```bash
CDP=http://<browser-pod>:9222 UI_HOST=<pod-ip> SESSION=<id> OUT=<dir> SIDE=after \
  node tests/SuggestionHintProof/hint-layout.cjs
```

For each of 1440×900 (mouse) and 390×844 (touch) in light and dark it writes a screenshot with the
hint and one after Escape dismissed it, and `<SIDE>.json` with both layouts and the shifts. With
Vite serving main (`SIDE=before`) the field, card and form move by 16 px and the run fails.
`WIDTHS=1440` or `SCHEMES=dark` narrow the run. The script exits non-zero when any check fails.
