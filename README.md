# WE Notes

WE Notes is an offline macOS app for organizing plain Markdown files and editing them with Sublime-style keyboard shortcuts.

## Install from source

You need macOS 13 or later, Node.js with npm, and [Apple's Xcode Command Line Tools](https://developer.apple.com/documentation/xcode/installing-the-command-line-tools) or Xcode. Run these commands in Terminal:

```sh
git clone https://github.com/Jeffreythaw/personal-notes.git
cd personal-notes
./install.sh
open "$HOME/Applications/WE Notes.app"
```

WE Notes was previously named Personal Notes. The script builds WE Notes on your Mac for your Mac's architecture and installs it in your user Applications folder. This route uses a locally built app and leaves Gatekeeper settings alone. If you're reinstalling, move the existing `WE Notes.app` aside first. The notebook files stay in the folder you chose for them.

## Download the prebuilt ZIP

The [original v0.1.0 Apple silicon ZIP](https://github.com/Jeffreythaw/personal-notes/releases/latest) is ad hoc signed and hasn't been notarized by Apple. macOS may show a first-launch alert for that download. [Apple explains first-launch alerts](https://support.apple.com/en-us/102445).

Click **New Note** or press `⌘N` and start typing in the **Untitled** tab. Press `⌘S` when you want to name and save it. If you already opened a notebook, save the note anywhere inside that folder. If this is your first note, the folder you save it in becomes your notebook.

The compact tab bar keeps the editor wide and retains each note’s selection and undo history. The notebook sidebar and Markdown preview start hidden. Click **Notebook** to show your folders and **Preview** to read formatted Markdown alongside the source. Saved notes autosave subsequent edits after a short pause. If another application changes a note on disk after you open it, WE Notes reports the conflict and keeps the editor contents available to copy. After saving a separate copy, run **Reload Note from Disk…** from the Command Palette to reopen the version on disk. The app remembers the notebook folder across launches.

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
| ⌘&#92; | Toggle Notebook Sidebar |
| ⌘⇧V | Toggle Preview |
| ⌘S | Save |
| ⌘W | Close Tab |

## Build and verify

Run `./build.sh /absolute/path/to/new-build-folder` from this directory with Node.js, npm, and Xcode available. It writes a ZIP containing a locally signed app for the build machine's architecture. The code targets macOS 13 or later. The shipped build was compiled and exercised on Apple silicon.

Extract the ZIP, then run `"/absolute/path/to/extracted-folder/WE Notes.app/Contents/MacOS/WENotes" --smoke-test` to exercise the native window, keyboard events, preview, and Markdown file operations against temporary sample files.

The desktop shell and picker use Swift/AppKit and WebKit. CodeMirror 6 handles source editing, while markdown-it renders the preview with raw HTML disabled. The Markdown preview displays image alt text.

## License

[MIT](LICENSE). Third-party license notices ship inside the app bundle.
