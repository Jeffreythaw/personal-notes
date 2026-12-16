# Personal Notes

Personal Notes is an offline macOS app for organizing plain Markdown files and editing them with Sublime-style keyboard shortcuts.

## Download and open

Download the [Apple silicon ZIP](https://github.com/Jeffreythaw/personal-notes/releases/latest) for macOS 13 or later. Extract it, launch **Personal Notes.app**, and select **Open Folder…** to start a notebook. An empty folder works. A new note named `Work/Meeting notes` creates the subfolder and saves `Meeting notes.md`.

The download is ad hoc signed. The download has no Apple notarization. [Apple explains first-launch alerts](https://support.apple.com/en-us/102445). You can also build the app from the source below.

The left sidebar shows the folder structure. Tabs retain each open note's selection and undo history. The right pane renders Markdown alongside the source. Edits autosave after a short pause. If another application changes a note on disk after you open it, Personal Notes reports the conflict and keeps the editor contents available to copy. After saving a separate copy, run **Reload Note from Disk…** from the Command Palette to reopen the version on disk. The app remembers the notebook folder across launches.

| Shortcut | Action |
| --- | --- |
| ⌘O | Open Notebook Folder |
| ⌘N | Create Note |
| ⌘P | Quick Open by filename |
| ⌘⇧P | Command Palette |
| ⌘D | Select the current word or add its next occurrence |
| ⌘⇧L | Select all occurrences of the selected text |
| ⌘L | Select line |
| ⌥ + drag | Column selection |
| ⌘F | Find and replace in the current note |
| ⌘⇧F | Search across notes |
| ⌘G | Go to line |
| ⌘⇧V | Toggle Preview |
| ⌘S | Save |
| ⌘W | Close Tab |

## Build and verify

Run `./build.sh /absolute/path/to/new-build-folder` from this directory with Node.js, npm, and Xcode available. It writes a ZIP containing a locally signed app for the build machine's architecture. The code targets macOS 13 or later. The shipped build was compiled and exercised on Apple silicon.

Extract the ZIP, then run `"/absolute/path/to/extracted-folder/Personal Notes.app/Contents/MacOS/PersonalNotes" --smoke-test` to exercise the native window, keyboard events, preview, and Markdown file operations against temporary sample files.

The desktop shell and picker use Swift/AppKit and WebKit. CodeMirror 6 handles source editing, while markdown-it renders the preview with raw HTML disabled. Version 0.1.0 displays Markdown image alt text in the preview.

## License

[MIT](LICENSE). Third-party license notices ship inside the app bundle.
