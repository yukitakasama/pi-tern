# Changelog

## 0.2.0 — 2026-12-31

Composer polish, motion and dialog fidelity.

- **Slash-command popup**: typing `/` in the composer opens Tern's native `omp.autocomplete` overlay anchored at the caret (the same component omp uses). Lists pi-tern's built-in commands plus pi's extension commands, prompt templates and skills, with fuzzy matching, highlight marks, ↑/↓ selection, Tab to complete, Enter to complete and run, Esc to dismiss, and click / double-click support.
- **Layout motion**: `main`'s transcript and the dock's composer stage are `transition="layout"` containers; messages, replies, blocks, tools and the composer carry stable `motionKey`s, so new content fades in and pushed content glides (200 ms, honours Reduce Motion).
- **Thinking**: live rate (`rate` node, tok/s) beside the elapsed timer; streaming state clears on `thinking_end`; `at`/`took`/`interrupted` on replies.
- **Working row**: muted shimmer spans with omp's `palette`, indeterminate `progress` while compacting, Stop/Cancel label.
- **Tool presenters**: bash output previews its tail inside the fold and shows everything when open; edit/write stay expanded while their body grows and fold once settled.
- **Dock dialogs**: `select` / `confirm` / `input` / `editor` extension dialogs now render like omp's `omp.dock.dialog` over the folded composer, using Tern's native `list`, `input` and `editor`; select supports click and keyboard selection.
- **Fix**: restored sessions no longer duplicate tool cards into the previous reply; tool targets prefer human-sensible args; queued messages accept `{message}` objects.

## 0.1.0 — 2026-12-31

- Initial release: `pi --mode rpc` driven over the Tern Surface Protocol with omp's chat/composer roles (`window`, transcript, tool cards, thinking, working row, composer bar, model picker, extension UI, `--continue` restore, OSC 7501 status).
