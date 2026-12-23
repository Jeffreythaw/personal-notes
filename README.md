# WE Notes

WE Notes is an offline macOS editor for Markdown notebooks and text, data, configuration, and source files.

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

Click **New Note** or press `⌘N` and start typing in the **Untitled** tab. Press `⌘S` when you want to name and save it. The save dialog starts in your notebook folder when one is open. You can choose a different location for a standalone file. If this is your first saved note, its parent folder becomes your notebook.

To open an existing notebook, click **Notebook → Open…** or press ⌘⇧O and choose the folder that holds your notes. Choosing a note file instead opens the folder it is in and shows that note.

The tab bar stays visible while the editor scrolls and retains each note’s selection and undo history. The notebook sidebar and Markdown preview start hidden. Click **Notebook** to show your folders and **Preview** to read formatted Markdown alongside the source. Open files autosave edits after a short pause. Use **File → Save As…** when you want to edit a separate copy. If another application changes a note on disk after you open it, WE Notes reports the conflict and keeps the editor contents available to copy. After saving a separate copy, run **Reload Note from Disk…** from the Command Palette to reopen the version on disk. The app remembers the notebook folder across launches.

The editor colors keywords, definitions, types, strings, numbers, and comments as you type. Untitled tabs detect common JavaScript and TypeScript declarations, Swift modules, Python scripts, and characteristic C# and C++ headers. The local model already knows many languages, so you do not need to feed language manuals into it. Use **View → Choose Syntax…** for short or ambiguous snippets, or choose **Automatic** to follow the filename once saved. Use fenced code blocks to mix prose and code in Markdown.

**Preview** shows Markdown as formatted text, JSON as expandable fields and arrays, and code as highlighted source. Paste a JSON object or array into an untitled tab to try the tree. Use **Source** above the JSON tree to see the original layout.

Use **Explain with Local AI** in Preview or the Tools menu for an explanation. Codex SessionStart JSON has a Burmese walkthrough built from the configuration fields. Other snippets use a Burmese explanation from the local model with references to relevant source lines. Longer notes get more walkthrough steps so test suites are not collapsed into a few vague points. Select a snippet to explain just that part, or leave the selection empty to explain the current note. This feature uses the locally installed Ollama model `qwen3.5:9b` at `127.0.0.1:11434`. Start Ollama and install that model if needed. WE Notes sends the text only when you request an explanation and displays the response below Preview.

Choose **View → Show Minimap** to display a compact map of the note on the right. The shaded area follows the visible lines. Click anywhere on the map to scroll to that part of the note, or use the arrow and page keys when the minimap is focused. Choose **View → Hide Minimap** to close it. The minimap starts hidden on each launch.

| Shortcut | Action |
| --- | --- |
| ⌘O | Open Files |
| ⌘⇧O | Open Notebook Folder |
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
| ⌘⇧B | Show notes that link to the current note |
| ⌘+ / ⌘− / ⌘0 | Bigger, smaller or default text size |
| ⌘-click a `[[link]]` | Open the linked note |
| ⌘S | Save |
| ⌘⇧S | Save As |
| ⌘W | Close Tab |

## Tasks, headings and word count

`- [ ] item` and `- [x] item` show as checkboxes in Preview. Clicking one updates the note. **View → Go to Heading…**, also in the Command Palette, jumps to a heading in the current Markdown note. The footer counts Burmese words as well as space-separated ones.

## Links between notes

Write `[[Note name]]` to link to another note in the notebook. Typing `[[` suggests note names. `[[Folder/Note]]` picks a note in a specific folder, `[[Note#Heading]]` jumps to a heading, and `[[Note|shown text]]` changes the link text. Click a link in the preview, or ⌘-click it in the editor, to open the note. A link to a note that does not exist yet creates it.

The footer shows how many notes link to the current note. Click it, or press ⌘⇧B, to open one of them at the linking line. The same list appears under the preview as **Linked from**.

Renaming or moving a Markdown note updates the links that point to it in every note, keeping any `#Heading` and `|shown text`. A link keeps the short name when it is unique and uses the folder path otherwise. The status bar says how many links changed. Earlier text stays in Version History.

## Images

Paste a screenshot with ⌘V, or drop image files onto a Markdown note, to add them. WE Notes saves each image in the notebook's `attachments` folder and inserts a link such as `![](attachments/Pasted%20image%2020261217-041800.png)`. This works in an Untitled note too when a notebook is open; saving it into a folder later fixes the image paths. The preview shows PNG, JPEG, GIF, WebP, HEIC, BMP and TIFF images up to 20 MB stored in the notebook, using paths relative to the note. To keep notes private, the preview does not load images from websites.

Moving a note to another folder rewrites its relative image and Markdown links so they still reach the same files. Links inside code blocks are left unchanged.

## File formats

Use **File → Open Files…** to open one or more files from any folder. Alongside Markdown and plain text, that includes CSV, TSV, JSON, YAML, TOML, INI, XML, HTML, CSS, JavaScript, TypeScript, Python, SQL, shell scripts, and common programming languages. Syntax highlighting follows the filename when a language is recognized. The editor supports UTF-8 and UTF-16 with a byte order mark and preserves the encoding of existing files. Use **File → Save with Encoding** to switch between UTF-8, UTF-8 with BOM, and UTF-16 LE or BE. Syntax colors apply to source files and Markdown code blocks with a language label. The editor highlights website addresses, email addresses, and phone numbers as you type. **Edit → Wrap Paragraph at 80 Columns** reflows prose around the cursor. **Edit → Convert Case** changes the selected text. PDFs open in a separate read-only preview window. Unsupported formats, including Word and Excel, are disabled in the open dialogs. The × button in Recent removes the shortcut and leaves the file in its folder.

## Build and verify

Run `./build.sh /absolute/path/to/new-build-folder` from this directory with Node.js, npm, and Xcode available. It writes a ZIP containing a locally signed app for the build machine's architecture. The code targets macOS 13 or later. The shipped build was compiled and exercised on Apple silicon.

Extract the ZIP, then run `"/absolute/path/to/extracted-folder/WE Notes.app/Contents/MacOS/WENotes" --smoke-test` to exercise the native window, keyboard events, preview, and Markdown file operations against temporary sample files.

The desktop shell and picker use Swift/AppKit and WebKit. CodeMirror 6 handles source editing, while markdown-it renders the preview with raw HTML disabled. The Markdown preview displays image alt text.

## License

[MIT](LICENSE). Third-party license notices ship inside the app bundle.

### Recovery and version history (0.2.0)

WE Notes checkpoints open tabs, cursor positions, sidebar and preview state, and unsaved text locally about 200 ms after changes. The last edits before a crash may be missing. On restart, saved files reopen from disk. Unsaved changes reopen in separate drafts so newer disk content stays intact. Use **Keep Drafts & Quit** to resume later. **Quit Without Saving** removes the session, including drafts.

**File → Version History** opens an earlier text version as a new draft. Use Save As to keep a copy. Before overwriting a changed file, WE Notes retains up to 20 previous texts per file path (8 MiB of text, always retaining the newest entry). External app changes are not archived automatically.

Session and history data are local, unencrypted JSON in `~/Library/Application Support/WE Notes/Recovery`. Previous text may remain after you delete or rename a file. To clear all history and drafts, quit the app and remove that directory. Keep separate backups of important notes.

### Save As formats

Press **Shift-Command-S** or save an untitled draft. Keep **From filename** to type your own extension, or select a text or source format to update the filename. Choose UTF-8, UTF-8 with BOM, UTF-16 LE or UTF-16 BE separately. The editor saves the original text. Selecting CSV, JSON or HTML does not convert or validate the content. Choose a new filename to avoid replacing an existing file.

### Export and print (0.2.1)

Use **File → Export** to write a new PDF, Word (.docx) or Excel (.xlsx) file from the active editor, including unsaved edits. Export leaves the note and its save location unchanged. Choose a fresh destination. Existing files are protected.

PDF and Word contain the editor text, including Markdown syntax. PDF uses A4 with a filename header and page numbers. **File → Print Preview** (⌥⌘P) opens the macOS print panel with the same PDF. Quick Open keeps ⌘P.

Excel splits .csv and .tsv files into columns, including quoted multiline cells. Markdown pipe tables are split into cells, with separator rows omitted. Plain lines go in column A. Cells are text to preserve codes and prevent formula evaluation. Formatting uses Segoe UI 10, visible gridlines and 80% zoom.

### Notebook management (0.3.0)

Open the Notebook sidebar. Use **+ Folder** to create a folder, including a nested folder by choosing its parent. Use **Expand / Collapse** to toggle the tree. Right-click a note or click **…** to rename, move, duplicate, pin, unpin or move it to the Mac Trash. Include the file extension when renaming. Drag a note onto a folder heading or the notebook title to propose a move, then confirm it.

Pinned notes and the ten most recent sidebar opens are tracked per notebook. A rename or move carries the open tab, pins and version history along. A duplicate copies the current saved bytes. Unsaved edits are saved first. Conflicts, existing destinations and destinations with previous version history block moves. Folder deletion and permanent deletion are not offered.

### Editor workspace (0.4.0)

Open two tabs and click **Split**. Choose a different right-hand tab from its dropdown. Both panes are editable. **Compare** opens a read-only view of the two current texts with changes highlighted. Split and Preview share the right pane. **View → Fold All / Unfold All** works with languages that provide folding ranges.

**View → Editor Settings** (⌘,) saves Dark, Light or System appearance, editor font, size and tab width on this Mac. The status bar counts whitespace-separated words and Unicode code points in the primary editor.

**Find → Replace in Notebook** previews case-sensitive literal matches in saved files. Select files to replace every occurrence in those files. Empty replacement deletes matching text. The preview shows the first match and count per file, with a total budget of 32 million UTF-16 units for originals and replacements. Unreadable or oversized results are counted as skipped. Files with unsaved edits or changed disk contents are skipped at apply time. Each file is saved separately. Use Version History for earlier text.

### Local Assistant (0.5.0)

Open **AI** or **Tools → AI Assistant** (⌥⌘A). Select a local Ollama model and check the scope label before sending. The assistant uses the main selection in the last focused editor or the whole note when nothing is selected. The limit is 12,000 UTF-8 bytes for source text and 2,000 for a question. Press ⌘ Return to send. Use Stop to cancel generation. Closing the sidebar hides it without cancelling.

Chat and draft questions are held in memory per tab. Requests include up to four recent conversation messages, each limited to 500 characters. Clear removes the current chat. Open as draft creates a separate note covered by normal recovery. Verify technical terms, dates, numbers and translations. Local mode uses the loopback Ollama endpoint only. No automatic cloud fallback is configured. The existing Explain with Local AI feature keeps its original model and structured explanations.

Run the app with `--smoke-test` for mock chat or `--smoke-test --live-chat` to exercise streaming against installed local models using test notes.

### Gemini (0.5.1)

The assistant starts in Local AI mode. For Google Gemini choose **AI → Gemini · API Key → API Key** and paste a Gemini API key from https://aistudio.google.com/apikey in the native secure field. Save stores the key in macOS Keychain and loads models from Google. Choose Remove Key in the same dialog to delete it. Refresh reloads the model list. No key is bundled.

For **Gemini · Google Login**, follow [Google’s OAuth setup](https://ai.google.dev/gemini-api/docs/oauth) to enable the Generative Language API, configure consent and add your account as a test user if required. Create a Desktop app OAuth client and download its JSON outside the repo. Click **Google Login**, choose the JSON and authorize in your browser within three minutes. The cloud-platform scope allows broad Google Cloud access. Use a dedicated project and a minimally privileged account with permission to consume project services. API quotas and billing apply. WE Notes stores the client and refresh token in macOS Keychain. Switch Account clears Google chats and drafts. Sign Out removes the local login. Revoke access separately in your Google Account.

The sidebar keeps separate drafts and chat histories for each provider and tab. Before sending, review the note or selection, question and recent Gemini conversation in the confirmation dialog. Cancel keeps the question. Cloud usage may incur charges. Stop cannot recall sent text. Preview's Explain with Local AI stays local. Smoke tests use simulated Gemini responses even with --live-chat.
