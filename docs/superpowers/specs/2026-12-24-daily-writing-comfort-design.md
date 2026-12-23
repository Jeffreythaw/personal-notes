# Daily writing comfort

**Intent:** make everyday Burmese and English note writing in WE Notes more comfortable. Offline, no new dependencies.

## Goals
1. Word count segments Burmese correctly (`Intl.Segmenter`), and recounts after typing pauses instead of on every keystroke. Cursor position stays immediate.
2. `- [ ]` / `- [x]` render as checkboxes in Preview. Clicking one changes that line in the source, so undo and autosave work as usual.
3. A heading outline, opened from the Command Palette and the View menu, reusing the existing picker. Choosing a heading jumps to it. Headings inside code blocks are excluded.
4. `⌘+`, `⌘−`, `⌘0` change the editor font size within the existing 10–32 range, remembered like the Settings value. `⌘0` returns to 13.

**Non-goals:** UI redesign, notebook-wide speed work, tags, graph view.
**Anti-goals:** changing note text other than the clicked checkbox marker; line endings or encoding changing.

## Approaches
- **Extend the existing editor, picker and Settings (chosen):** small changes, same look.
- Add a persistent outline sidebar and a markdown-it task-list plugin: more UI and a new dependency for the same result.

## Left to the builder
File layout, shortcut for the outline (none by default), checkbox styling.
