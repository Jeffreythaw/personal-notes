# Personal Notes

Personal Notes is an offline macOS app for organizing plain Markdown files and editing them with Sublime-style keyboard shortcuts.

## Install from source

You need macOS 13 or later, Node.js with npm, and [Apple's Xcode Command Line Tools](https://developer.apple.com/documentation/xcode/installing-the-command-line-tools) or Xcode. Run these commands in Terminal:

```sh
git clone https://github.com/Jeffreythaw/personal-notes.git
cd personal-notes
./install.sh
open "$HOME/Applications/Personal Notes.app"
```

The script builds Personal Notes on your Mac for your Mac's architecture and installs it in your user Applications folder. This route uses a locally built app and leaves Gatekeeper settings alone. If you're reinstalling, move the existing `Personal Notes.app` aside first. The notebook files stay in the folder you chose for them.

## Download the prebuilt ZIP

The [Apple silicon ZIP](https://github.com/Jeffreythaw/personal-notes/releases/latest) is ad hoc signed and hasn't been notarized by Apple. macOS may show a first-launch alert for that download. [Apple explains first-launch alerts](https://support.apple.com/en-us/102445).

After opening the app, select **Open Folder…** to start a notebook. An empty folder works. A new note named `Work/Meeting notes` creates the subfolder and saves `Meeting notes.md`.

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
