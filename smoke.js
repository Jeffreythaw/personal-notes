const wait = async check => {
  for (let attempt = 0; attempt < 90; attempt++) {
    if (check()) return;
    await new Promise(resolve => setTimeout(resolve, 35));
  }
  throw new Error("Timed out: " + check + " · " + document.querySelector('#status').textContent + ' · ' + JSON.stringify(window.testDiagnostics) + ' · ' + typeof window.flushNotes + ' · ' + document.querySelector('#position').textContent);
};
const key = (target, value, shiftKey = false) => target.dispatchEvent(
  new KeyboardEvent('keydown', { key: value, metaKey: true, shiftKey, bubbles: true, cancelable: true })
);
const bridge = window.webkit.messageHandlers.notes;
if (await bridge.postMessage({ action: 'list' }) !== null) throw new Error('Expected no notebook');
const newNote = document.querySelector('#new-note');
const bar = document.querySelector('.toolbar');
const sidebar = document.querySelector('#notebook-sidebar');
const sidebarToggle = document.querySelector('#sidebar-toggle');
const previewPane = document.querySelector('#preview-pane');
const previewToggle = document.querySelector('#preview-toggle');
const width = selector => document.querySelector(selector).getBoundingClientRect().width;
if (bar.getBoundingClientRect().height > 38) throw new Error('Tab bar is too tall');
if (!sidebar.hidden || sidebarToggle.getAttribute('aria-expanded') !== 'false') throw new Error('Sidebar starts expanded');
if (!previewPane.hidden || previewToggle.getAttribute('aria-pressed') !== 'false') throw new Error('Preview starts open');
if (newNote.disabled) throw new Error('New Note disabled on first launch');
if (document.title !== 'WE Notes') throw new Error('Incorrect app name');
await wait(() => !document.querySelector('#workspace').inert);
newNote.click();
await wait(() => document.querySelector('.tab.active button')?.textContent === 'Untitled');
if (document.querySelector('#picker').open) throw new Error('New Note opened a dialog');
const firstEditor = document.querySelector('.cm-content');
if (document.activeElement !== firstEditor) throw new Error('Untitled was not ready for typing');
const fullWidth = width('#workspace');
if (width('#editor') !== fullWidth) throw new Error('Editor does not fill the available width');
sidebarToggle.click();
if (sidebar.hidden || sidebarToggle.getAttribute('aria-expanded') !== 'true' || width('#editor') >= fullWidth) {
  throw new Error('Sidebar toggle did not reserve space');
}
key(firstEditor, '\\');
if (!sidebar.hidden || width('#editor') !== fullWidth) throw new Error('Sidebar shortcut did not restore the editor width');
document.execCommand('insertText', false, '# Start here');
if (!previewPane.hidden) throw new Error('Typing turned the preview on');
key(firstEditor, 'V', true);
await wait(() => document.querySelector('#preview h1')?.textContent === 'Start here');
if (width('#editor') >= fullWidth) throw new Error('Preview did not open alongside the editor');
if (await bridge.postMessage({ action: 'list' }) !== null) throw new Error('Typing picked a file location');
if (await window.flushNotes()) throw new Error('Quit allowed the first draft to be lost');
key(firstEditor, 's');
await wait(() => !document.querySelector('#workspace').inert);
if (document.querySelector('.tab.active button')?.textContent !== 'Untitled') throw new Error('Cancel discarded the draft');
if (document.querySelector('#preview h1')?.textContent !== 'Start here') throw new Error('Cancel lost the draft text');
key(firstEditor, 's');
await wait(() => document.querySelector('.tab.active button')?.textContent === 'First note');
const query = document.querySelector('#query');
sidebarToggle.click();
document.querySelector('[data-path="Sample.md"]').click();
await wait(() => document.querySelector('#preview h1')?.textContent === 'Sample');
if (getComputedStyle(document.body).display !== 'grid') throw new Error('Missing application styles');
const editor = document.querySelector('.cm-content');
window.smokeEditor.moveToLine(3);
key(editor, 'd');
key(editor, 'd');
await wait(() => document.querySelector('#position').textContent === '2 selections');
document.execCommand('insertText', false, 'မြန်မာ');
await wait(() => document.querySelector('#preview p')?.textContent === 'မြန်မာ မြန်မာ');
await wait(() => document.querySelector('#status').textContent === 'Saved to disk');
key(editor, 'p');
query.value = 'Windows';
query.dispatchEvent(new Event('input'));
document.querySelector('#matches button').click();
await wait(() => document.querySelector('#preview h1')?.textContent === 'CRLF');
key(document.querySelector('.cm-content'), 'V', true);
if (!previewPane.hidden) throw new Error('Preview shortcut');
key(document.querySelector('.cm-content'), '\\');
if (!sidebar.hidden || width('#editor') !== fullWidth) throw new Error('Toggles did not restore the full-width editor');
key(document.querySelector('.cm-content'), 'V', true);
key(document.querySelector('.cm-content'), 'P', true);
if (document.querySelector('#picker-label').textContent !== 'Command Palette') throw new Error('Palette shortcut');
document.querySelector('#picker').close();

key(document.querySelector('.cm-content'), 'n');
await wait(() => document.querySelector('.tab.active button')?.textContent === 'Untitled 2');
const secondEditor = document.querySelector('.cm-content');
document.execCommand('insertText', false, 'Nested draft');
await wait(() => document.querySelector('#preview p')?.textContent === 'Nested draft');
key(secondEditor, 'w');
await wait(() => !document.querySelector('#workspace').inert);
if (document.querySelector('.tab.active button')?.textContent !== 'Untitled 2') throw new Error('Cancel close lost the draft');
key(secondEditor, 's');
await wait(() => document.querySelector('.tab.active button')?.textContent === 'New note');
let blocked = false;
try { await bridge.postMessage({ action: 'save', path: 'Sample.md', expected: 'stale', text: 'overwrite' }); }
catch (error) { blocked = String(error).includes('changed on disk'); }
if (!blocked) throw new Error('Stale overwrite');
const hits = await bridge.postMessage({ action: 'search', query: 'မြန်မာ' });
if (hits[0]?.path !== 'Sample.md') throw new Error('Search');
const menu = name => bridge.postMessage({ action: 'testMenu', name });
if (!await menu('openFiles')) throw new Error('File menu did not invoke Open Files');
await wait(() => document.querySelector('.tab.active button')?.textContent === 'Table.csv');
if (!document.querySelector('#status').textContent.includes('File.pdf')) throw new Error('Invalid PDF was accepted');
if (!await bridge.postMessage({ action: 'testPDFPreview' })) throw new Error('PDF preview could not open and close');
const jsonTab = [...document.querySelectorAll('.tab-title')].find(tab => tab.textContent === 'Settings.json');
jsonTab.click();
await wait(() => document.querySelector('#file-format').textContent === 'JSON');
await wait(() => !previewPane.hidden && document.querySelector(".json-preview .json-value")?.textContent === "enabled true");
if (!await menu('sidebar')) throw new Error('View menu did not invoke sidebar');
await wait(() => !document.querySelector('#notebook-sidebar').hidden);
if (!await menu('sidebar')) throw new Error('View menu did not invoke sidebar again');
await wait(() => document.querySelector('#notebook-sidebar').hidden);
const replaceLine = text => {
  window.smokeEditor.moveToLine(1);
  key(document.querySelector('.cm-content'), 'l');
  document.execCommand('insertText', false, text);
};
replaceLine('{"enabled":false}\r\n');
await wait(() => document.querySelector('#status').textContent === 'Saved to disk');
if (!await menu('openFiles')) throw new Error('Could not invoke Open Files again');
await wait(() => document.querySelector('#file-format').textContent === 'Python');
replaceLine("print('updated')\r\n");
await wait(() => document.querySelector('#status').textContent === 'Saved to disk');
if (!await menu('saveAs')) throw new Error('File menu did not invoke Save As');
await wait(() => document.querySelector('.tab.active button')?.textContent === 'Copied.py');
document.querySelector('.tab.active .tab-title').click();
if (!await menu('encoding-utf16-be')) throw new Error('Missing Save with Encoding item');
await wait(() => document.querySelector('#status').textContent === 'Saved to disk');

if (!await menu('new')) throw new Error('Missing New Note menu item');
await wait(() => document.querySelector('.tab.active button')?.textContent === 'Untitled 3');
const patchEditor = window.smokeEditor;
const barTop = bar.getBoundingClientRect().top;
const footerBottom = document.querySelector('footer').getBoundingClientRect().bottom;
patchEditor.setText(Array.from({ length: 230 }, (_, index) => 'Long note line ' + (index + 1)).join('\n'));
const scroller = document.querySelector('.cm-scroller');
await wait(() => scroller.scrollHeight > scroller.clientHeight + 500);
scroller.scrollTop = 500;
await wait(() => scroller.scrollTop >= 450);
window.scrollTo(0, 500);
if (window.scrollY !== 0 || document.scrollingElement.scrollHeight > document.scrollingElement.clientHeight ||
    bar.getBoundingClientRect().top !== barTop || document.querySelector('footer').getBoundingClientRect().bottom !== footerBottom) {
  throw new Error('Long editor content moved the app chrome');
}

const minimap = document.querySelector('#minimap');
const minimapViewport = document.querySelector('#minimap-viewport');
const minimapCanvas = document.querySelector('#minimap-canvas');
const minimapMenuTitle = () => bridge.postMessage({ action: 'testMinimapMenuTitle' });
if (!minimap.hidden || await minimapMenuTitle() !== 'Show Minimap') throw new Error('Minimap must start hidden');
if (!await menu('minimap')) throw new Error('Missing minimap in the native View menu');
await wait(() => !minimap.hidden && minimap.getAttribute('aria-valuemax') === '230' && parseFloat(minimapViewport.style.height) > 4);
if (await minimapMenuTitle() !== 'Hide Minimap') throw new Error('View menu did not reflect minimap visibility');
const bounds = minimapCanvas.getBoundingClientRect();
if (Math.abs(minimap.getBoundingClientRect().right - scroller.getBoundingClientRect().right) < bounds.width - 1) {
  throw new Error('Minimap is not on the right of the editor');
}
if (minimapCanvas.getContext('2d').getImageData(0, 0, minimapCanvas.width, minimapCanvas.height).data.every(value => value === 0)) {
  throw new Error('Minimap did not paint the document');
}
scroller.scrollTop = 0;
await wait(() => parseFloat(minimapViewport.style.top) === 0);
scroller.scrollTop = 720;
await wait(() => parseFloat(minimapViewport.style.top) > 35);

const editorShowsLine = number => {
  const line = Array.from(document.querySelectorAll('.cm-line')).find(line => line.textContent === 'Long note line ' + number);
  if (!line) return false;
  const { top, bottom } = line.getBoundingClientRect();
  const viewport = scroller.getBoundingClientRect();
  return top >= viewport.top && bottom <= viewport.bottom;
};
minimapCanvas.dispatchEvent(new MouseEvent('click', {
  bubbles: true, clientX: bounds.left + 5, clientY: bounds.top + 174.5 * Math.min(3, bounds.height / 230),
}));
await wait(() => editorShowsLine(175));
minimap.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
await wait(() => editorShowsLine(230));

if (!await menu('minimap')) throw new Error('View menu could not hide the minimap');
await wait(() => minimap.hidden && !document.querySelector('#panes').classList.contains('with-minimap'));
if (await minimapMenuTitle() !== 'Show Minimap') throw new Error('View menu did not reset the minimap label');

const hasToken = (kind, text) => Array.from(document.querySelectorAll('#editor .syntax-' + kind))
  .some(token => token.textContent.includes(text));
const ticks = String.fromCharCode(96);
patchEditor.setText('// Greeting\nconst greet = (name: string) => {\n  return ' +
  ticks + 'Hello, \x24{name}!' + ticks + ';\n};');
patchEditor.moveToLine(1);
await wait(() => document.querySelector('#file-format').textContent === 'TypeScript' &&
  hasToken('comment', '// Greeting') && hasToken('keyword', 'const') &&
  hasToken('definition', 'greet') && hasToken('type', 'string') &&
  hasToken('keyword', 'return') && hasToken('string', 'Hello, '));

const chooseSyntax = async name => {
  if (!await menu('syntax')) throw new Error('Missing Choose Syntax in the native View menu');
  await wait(() => document.querySelector('#picker').open);
  const choice = Array.from(document.querySelectorAll('#matches .match'))
    .find(button => button.querySelector('span').textContent === name);
  if (!choice) throw new Error('Missing syntax choice ' + name);
  choice.click();
};
await chooseSyntax('Plain Text');
await wait(() => document.querySelector('#file-format').textContent === 'Plain Text' && !hasToken('keyword', 'const'));
await chooseSyntax('Automatic');
await wait(() => document.querySelector('#file-format').textContent === 'TypeScript' && hasToken('definition', 'greet'));

patchEditor.setText('{\n  "events": [{"action": "write a message", "timeout": 5}]\n}');
await wait(() => document.querySelector('#file-format').textContent === 'JSON' &&
  document.querySelector('#preview-label').textContent === 'JSON Preview' &&
  document.querySelector('.json-preview .syntax-literal')?.textContent === '5');
const branch = document.querySelector('.json-preview details');
branch.querySelector('summary').click();
if (branch.open) throw new Error('JSON groups cannot be collapsed');
document.querySelector('#preview-source').click();
await wait(() => document.querySelector('#preview pre')?.textContent.includes('\n  "events"'));
document.querySelector('#preview-source').click();
await wait(() => document.querySelector('.json-preview'));

const hookFixture = {
  hooks: {
    SessionStart: [
      {
        matcher: "startup|resume|clear|compact",
        hooks: [{ type: "command", command: "example-context --event start", timeout: 5, statusMessage: "Loading workspace context" }],
      },
    ],
  },
};
patchEditor.setText(JSON.stringify(hookFixture, null, 2));
if (!await menu('explainCode')) throw new Error('Missing Explain with Local AI in Tools');
await wait(() => document.querySelector('#explain-status').textContent.startsWith('Codex hook walkthrough'));
const hookExplanation = document.querySelector('#explain-content').textContent;
for (const fact of ['session အသစ် စချိန်', 'session အဟောင်းကို ပြန်ဆက်ချိန်', 'context ရှင်းပြီး ပြန်စချိန်',
    'စကားဝိုင်းကို အတိုချုံ့ပြီး ဆက်ချိန်', 'example-context --event start', '5 စက္ကန့်', 'Loading workspace context']) {
  if (!hookExplanation.includes(fact)) throw new Error('Hook explanation is missing: ' + fact);
}
if (!document.querySelector('#explain-status').textContent.startsWith('Codex hook walkthrough')) {
  throw new Error('Hook explanation must come from the parsed fields');
}

const runLiveExplanation = async syntax => {
  await wait(() => document.querySelector('#local-explanation').hidden &&
    document.querySelector('#file-format').textContent === syntax);
  if (!await menu('explainCode')) throw new Error('Missing Explain with Local AI in Tools');
  const aiDeadline = Date.now() + 122000;
  const content = document.querySelector('#explain-content');
  const status = document.querySelector('#explain-status');
  while (!content.textContent && status.dataset.error !== 'true' && Date.now() < aiDeadline) {
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  if (!status.textContent.includes('မြန်မာ') || !/[\u1000-\u109f]/.test(content.textContent)) {
    throw new Error('Expected a Burmese explanation. ' + status.textContent);
  }
  return content.textContent;
};

patchEditor.setText('function double(value) {\n  return value * 2;\n}');
const jsExplanation = await runLiveExplanation('JavaScript');
if (!jsExplanation.includes('value') || !/မြှောက်|နှစ်ဆ/.test(jsExplanation)) {
  throw new Error('Expected the explanation to describe doubling value: ' + jsExplanation);
}

patchEditor.setText([
  '#!/usr/bin/env python3',
  '"""Example inventory."""',
  'from pathlib import Path',
  'import sys',
  '',
  'def scan_and_index(root):',
  "    return [p.stat().st_size for p in root.rglob('*') if p.is_file()]",
  '',
  'def detect_and_sync(root):',
  "    return {'sizes': scan_and_index(root)}",
  '',
  "if __name__ == '__main__':",
  "    root = Path('sample')",
  "    if len(sys.argv) > 1 and sys.argv[1] == 'sync':",
  '        print(detect_and_sync(root))',
  '    else:',
  '        print(scan_and_index(root))',
].join('\n'));
const pythonExplanation = await runLiveExplanation('Python');
if (!['scan_and_index', 'detect_and_sync', 'sync'].every(fact => pythonExplanation.includes(fact))) {
  throw new Error('Expected both Python modes to be explained: ' + pythonExplanation);
}
await wait(() => document.querySelector('#preview-label').textContent === 'Python Preview' &&
  document.querySelector('#preview pre code')?.textContent.includes("if __name__ == '__main__':") &&
  document.querySelector('#preview .syntax-keyword'));

patchEditor.setText([
  'using System.Linq;',
  '',
  'static int Total(int[] prices) => prices.Where(price => price > 0).Sum();',
].join('\n'));
const csharpExplanation = await runLiveExplanation('C#');
if (!csharpExplanation.includes('prices') || !/0|သုည|positive|Where|filter|ကြီး/.test(csharpExplanation) || !/ပေါင်း/.test(csharpExplanation)) {
  throw new Error('Expected the C# sum of positive values: ' + csharpExplanation);
}

patchEditor.setText([
  '#include <iostream>',
  '#include <vector>',
  'int main() {',
  '    std::vector<int> values{2, 3, 5};',
  '    int total = 0;',
  '    for (int value : values) total += value;',
  '    std::cout << total;',
  '}',
].join('\n'));
const cppExplanation = await runLiveExplanation('C++');
if (!cppExplanation.includes('total') || !cppExplanation.includes('std::cout') || !/ပေါင်း/.test(cppExplanation)) {
  throw new Error('Expected the C++ sum and output: ' + cppExplanation);
}

patchEditor.setText([
  'import Foundation',
  '',
  '/// Headless arithmetic suggestion checks.',
  '@main struct ArithmeticSuggestionTests {',
  '    static func main() {',
  '        var fails = 0',
  '        func check(_ name: String, _ ok: Bool) {',
  '            if !ok { fails += 1 }',
  '        }',
  '        for (input, answer) in [("12+7=", "19"), ("၁၂+၇=", "၁၉")] {',
  '            let titles = ArithmeticSuggestion(at: HostContext(document: UUID(), before: input, after: "", selection: nil))?.completions.map(\\.title) ?? []',
  '            check("arith \\(input)", titles == [input + answer, answer])',
  '        }',
  '        check("reject incomplete", ArithmeticSuggestion(at: HostContext(document: UUID(), before: "12+7", after: "", selection: nil)) == nil)',
  '        if fails > 0 { exit(1) }',
  '        print("passed")',
  '    }',
  '}',
].join('\n'));
await wait(() => document.querySelector('#file-format').textContent === 'Swift');
const swiftExplanation = await runLiveExplanation('Swift');
if (!['check', 'reject', 'fails'].every(fact => swiftExplanation.includes(fact))) {
  throw new Error('Expected a deeper Swift test-suite explanation: ' + swiftExplanation);
}
if ((swiftExplanation.match(/စာကြောင်း/g) || []).length < 3) {
  throw new Error('Expected more walkthrough steps for the Swift suite: ' + swiftExplanation);
}

patchEditor.setText('{"events":');
await wait(() => document.querySelector('.json-preview .preview-caption')?.textContent.includes('invalid') &&
  document.querySelector('#local-explanation').hidden);

const fence = String.fromCharCode(96).repeat(3);
patchEditor.setText('# Heading\n\nhttps://example.com/path notes@example.org +65 9123 4567\n\n' +
  fence + 'python\nif True:\n    print("example")\n' + fence);
patchEditor.moveToLine(1);
await wait(() => document.querySelector('#editor .syntax-heading') &&
  document.querySelector('#editor .contact-url')?.textContent === 'https://example.com/path' &&
  document.querySelector('#editor .contact-email')?.textContent === 'notes@example.org' &&
  document.querySelector('#editor .contact-phone')?.textContent === '+65 9123 4567' &&
  document.querySelector('#editor .syntax-keyword')?.textContent === 'if');

patchEditor.setText('sample ' + 'word '.repeat(27).trim() + '\n\nKeep this paragraph.');
patchEditor.moveToLine(1);
if (!await menu('wrapParagraph')) throw new Error('Missing paragraph wrapping item');
await wait(() => document.querySelectorAll('#editor .cm-line').length === 4);
const lines = [...document.querySelectorAll('#editor .cm-line')].map(line => line.textContent);
if (lines.at(-1) !== 'Keep this paragraph.' || lines.slice(0, -2).some(line => line.length > 80)) {
  throw new Error('Paragraph reflow did not preserve its boundary or column width');
}
patchEditor.setText('hello world မြန်မာ');
patchEditor.selectAll();
if (!await menu('uppercase')) throw new Error('Missing uppercase menu item');
await wait(() => document.querySelector('#editor .cm-line')?.textContent === 'HELLO WORLD မြန်မာ');
if (!await menu('titlecase')) throw new Error('Missing title case menu item');
await wait(() => document.querySelector('#editor .cm-line')?.textContent === 'Hello World မြန်မာ');
patchEditor.setText('');
if (!await menu('close')) throw new Error('Missing Close Tab menu item');
await wait(() => document.querySelector('.tab.active button')?.textContent === 'Copied.py');
if (!await window.flushNotes()) throw new Error('Flush on quit');

// Files changed outside the app: a clean tab reloads, and new files appear in the sidebar.
const firstLine = () => document.querySelector('#editor .cm-line')?.textContent;
if (firstLine() !== "print('updated')") throw new Error('Unexpected Copied.py text: ' + firstLine());
await bridge.postMessage({ action: 'save', path: 'Copied.py', expected: "print('updated')\r\n", text: "print('outside')\r\n" });
await wait(() => firstLine() === "print('outside')" && document.querySelector('#status').textContent.includes('Updated from disk'));
await bridge.postMessage({ action: 'save', path: 'Copied.py', expected: "print('outside')\r\n", text: "print('updated')\r\n" });
await wait(() => firstLine() === "print('updated')");
await bridge.postMessage({ action: 'saveNew', name: 'Outside.md', text: '# Outside' });
await wait(() => document.querySelector('[data-path="Outside 5.md"]'));
if (!await window.flushNotes()) throw new Error('Flush after disk changes');
if (!await menu('history')) throw new Error('Missing version history');
await wait(() => document.querySelector('#matches .match')?.textContent.includes("print('outside')"));
document.querySelector('#matches .match').click();
await wait(() => firstLine() === "print('outside')");
window.smokeEditor.setText('မြန်မာ draft');
await new Promise(resolve => setTimeout(resolve, 400));
await window.smokeEditor.restart();
await wait(() => firstLine() === 'မြန်မာ draft');
if (await window.flushNotes()) throw new Error('Restored draft should be unsaved');
await window.keepDrafts();
if (await bridge.postMessage({ action: 'read', path: 'Copied.py' }) !== "print('updated')\r\n") throw new Error('History overwrote original');
if (!await menu('previousTab')) throw new Error('Missing previous tab');
await wait(() => firstLine() === "print('updated')");
window.smokeEditor.setText('unsaved conflict');
await new Promise(resolve => setTimeout(resolve, 320));
await window.smokeEditor.restart();
await wait(() => firstLine() === 'unsaved conflict');
if (!document.querySelector('.tab.active button').textContent.includes('Recovered')) throw new Error('Dirty file not detached');
const manageFile = (operation, path, target = "") => bridge.postMessage({action:"manage",operation,path,target});
await manageFile("folder", "", "Archive");
await manageFile("copy", "Sample.md", "Copy.md");
await manageFile("pin", "Copy.md");
await manageFile("move", "Copy.md", "Archive/Renamed.md");
await manageFile("recent", "Archive/Renamed.md");
const originalRecent = await bridge.postMessage({action:"read", path:"Archive/Renamed.md"});
window.diskChanged();
const removeRecent = () => document.querySelector('[aria-label="Remove from Recent: Archive/Renamed.md"]');
await wait(() => removeRecent());
removeRecent().click();
await wait(() => !removeRecent());
const listedFiles = await bridge.postMessage({action:"list"});
if (listedFiles.sidebar.recent.includes("Archive/Renamed.md") ||
    await bridge.postMessage({action:"read", path:"Archive/Renamed.md"}) !== originalRecent) {
  throw new Error("Removing from Recent changed the original file");
}
if (!listedFiles.sidebar.pins.includes("Archive/Renamed.md") || !listedFiles.folders.includes("Archive")) throw new Error("Missing folder or pin");
for (const target of ["Sample.md", "../Unsafe.md"]) {
  let rejected = false;
  try { await manageFile("copy", "Archive/Renamed.md", target); } catch { rejected = true; }
  if (!rejected) throw new Error("Unsafe copy accepted");
}
window.diskChanged();
await wait(() => document.querySelector('[data-path="Archive/Renamed.md"]'));
document.querySelector('[data-path="Archive/Renamed.md"]').click();
await wait(() => document.querySelector('.tab.active button')?.textContent === 'Renamed');
window.smokeEditor.setText("မြန်မာ edited before rename");
document.querySelector('[aria-label="Actions for Archive/Renamed.md"]').click();
document.querySelector('#manage-actions button').click();
document.querySelector('#manage-name').value = 'Moved.md';
document.querySelector('#manage-confirm').click();
await wait(() => document.querySelector('.tab.active button')?.textContent === 'Moved');
await wait(() => document.querySelector('[data-path="Archive/Moved.md"]'));
if (await bridge.postMessage({action:"read",path:"Archive/Moved.md"}) !== "မြန်မာ edited before rename") throw new Error("Rename lost edits");
if (!(await bridge.postMessage({action:"history",path:"Archive/Moved.md"})).length) throw new Error("Rename lost history");
document.querySelector('[aria-label="Actions for Archive/Moved.md"]').click();
document.querySelector('#manage-actions button:last-child').click();
document.querySelector('#manage-cancel').click();
if (!(await bridge.postMessage({action:"list"})).files.includes("Archive/Moved.md")) throw new Error("Trash cancel failed");

if (!await menu('settings')) throw new Error('Settings menu missing');
await wait(() => document.querySelector('#settings').open);
const setOption = (id,value) => {
  const control = document.getElementById(id);
  control.value = value;
  control.dispatchEvent(new Event('change'));
};
setOption('theme','Light');
setOption('size','17');
if (!document.documentElement.classList.contains('light') || getComputedStyle(document.querySelector('#editor .cm-content')).fontSize !== '17px') throw new Error('Appearance failed');
document.querySelector('#settings [data-dismiss]').click();
await menu('split');
await wait(() => document.querySelector('#side-editor .cm-content'));
document.querySelector('#compare').click();
await wait(() => document.querySelectorAll('#diff .cm-editor').length === 2);
document.querySelector('#comparison [data-dismiss]').click();
document.querySelector('#unsplit').click();
await menu('batch');
await wait(() => document.querySelector('#batch').open);
document.querySelector('#needle').value = 'edited before rename';
document.querySelector('#replacement').value = 'replaced safely';
document.querySelector('#scan').click();
await wait(() => !document.querySelector('#apply').disabled);
document.querySelector('#results input').click();
document.querySelector('#apply').click();
await wait(() => document.querySelector('#batch-status').textContent.startsWith('1 updated'));
if (await bridge.postMessage({action:'read',path:'Archive/Moved.md'}) !== 'မြန်မာ replaced safely') throw new Error('Replace failed');
document.querySelector('#needle').value = 'replaced safely';
document.querySelector('#replacement').value = 'wrong';
document.querySelector('#scan').click();
await wait(() => !document.querySelector('#apply').disabled);
document.querySelector('#results input').click();
await bridge.postMessage({action:'save',path:'Archive/Moved.md',expected:'မြန်မာ replaced safely',text:'outside edit'});
document.querySelector('#apply').click();
await wait(() => document.querySelector('#batch-status').textContent.includes('Skipped:'));
if (await bridge.postMessage({action:'read',path:'Archive/Moved.md'}) !== 'outside edit') throw new Error('Conflict lost');
document.querySelector('#batch [data-dismiss]').click();
document.querySelector('[data-path="Outside 5.md"]').click();
await wait(() => document.querySelector('.tab.active button').textContent === 'Outside 5');
await menu('new');
await wait(() => document.querySelector('.tab.active button').textContent.startsWith('Untitled'));
window.smokeEditor.setText('function double(value) {\n  return value * 2;\n}');
await wait(() => document.querySelector('#file-format').textContent === 'JavaScript' && document.querySelector('#editor .syntax-keyword'));
await menu('fold');
await wait(() => document.querySelector('#editor .cm-foldPlaceholder'));
await menu('unfold');
await wait(() => !document.querySelector('#editor .cm-foldPlaceholder'));
await menu('split');
await wait(() => document.querySelector('#side-editor .cm-content'));
setOption('side-file','Outside 5.md');
const rightContent = document.querySelector('#side-editor .cm-content');
rightContent.focus();
document.execCommand('insertText',false,'Right pane ');
await wait(() => rightContent.textContent.includes('Right pane'));
await menu('save');
await new Promise(resolve => setTimeout(resolve, 750));
if (!(await bridge.postMessage({action:'read',path:'Outside 5.md'})).includes('Right pane') || !firstLine().includes('function double')) throw new Error('Split editor save isolation');

document.querySelector('#unsplit').click();
await menu('assistant');
await wait(() => document.querySelector('#ai-model').value);
const aiSend = document.querySelector('#ai-send');
const aiPrompt = document.querySelector('#ai-question');
const aiStop = document.querySelector('#ai-stop');
const aiLog = document.querySelector('#ai-log');
aiPrompt.value = 'Reply only with the word READY';
aiSend.click();
const deadlineAI = Date.now()+90000;
while (!aiStop.hidden && Date.now()<deadlineAI) await new Promise(resolve=>setTimeout(resolve,100));
if (!aiLog.querySelector('.assistant button') || !aiStop.hidden) throw new Error('Assistant failed: '+document.querySelector('#ai-status').textContent);
if (document.querySelector('#ai-model').value === 'test-local' && !aiLog.textContent.includes('Local reply')) throw new Error('Lost stream chunk');
if (!firstLine().includes('function double')) throw new Error('AI changed original');
aiPrompt.value = 'private draft question';
await menu('previousTab');
await wait(() => !aiLog.textContent && !aiPrompt.value);
await menu('nextTab');
await wait(() => aiLog.textContent && aiPrompt.value === 'private draft question');
setOption('ai-provider','gemini');
await wait(() => document.querySelector('#ai-model').value === 'gemini-test');
if (aiLog.textContent || aiPrompt.value) throw new Error('Provider isolation failed');
aiPrompt.value = 'Cloud question';
aiSend.click();
await wait(() => document.querySelector('#cloud-confirm').open);
if (!document.querySelector('#cloud-text').textContent.includes('Cloud question') || document.querySelector('#cloud-text').textContent.includes('private draft question')) throw new Error('Wrong preview');
document.querySelector('#cloud-cancel').click();
await wait(() => !document.querySelector('#cloud-text').textContent);
if (aiLog.textContent || aiPrompt.value !== 'Cloud question') throw new Error('Cancel lost prompt');
aiSend.click();
document.querySelector('#cloud-send').click();
await wait(() => aiLog.textContent.includes('Gemini test') && aiStop.hidden);
setOption('ai-provider','google');
await wait(() => document.querySelector('#ai-model').value === 'gemini-test');
const login = document.querySelector('#ai-key');
if (login.hidden || login.textContent !== 'Google Login' || aiLog.textContent || aiPrompt.value) throw new Error('Google isolation failed');
aiPrompt.value = 'Google test';
aiSend.click();
await wait(() => document.querySelector('#cloud-confirm').open);
document.querySelector('#cloud-send').click();
await wait(() => aiLog.textContent.includes('Gemini test') && aiStop.hidden);
login.click();
await wait(() => !login.disabled && !aiLog.textContent);
setOption('ai-provider','local');
await wait(() => document.querySelector('#ai-model').value && aiPrompt.value === 'private draft question');
if (aiLog.textContent.includes('Gemini test')) throw new Error('Cloud response leaked');
aiPrompt.value = 'Write a long explanation.';
aiSend.click();
aiStop.click();
await wait(() => aiStop.hidden);
document.querySelector('#ai-clear').click();
if (aiLog.textContent) throw new Error('Chat clear failed');
document.querySelector('#ai-close').click();

// Wiki links and backlinks.
if (!document.querySelector('#side-pane').hidden) document.querySelector('#unsplit').click();
await bridge.postMessage({ action: 'createNote', path: 'Links/Hub.md', text: '# Hub\n\nSee [[Sample]] and [[Brand New|a new page]].\nJump to [[Hub#Tail]].\n\n## Tail\n' });
await wait(() => document.querySelector('[data-path="Links/Hub.md"]'));
const openByName = async name => {
  key(document.querySelector('.cm-content'), 'p');
  const finder = document.querySelector('#query');
  finder.value = name;
  finder.dispatchEvent(new Event('input'));
  await wait(() => document.querySelector('#matches button')?.textContent.startsWith(name));
  document.querySelector('#matches button').click();
};
await openByName('Links/Hub.md');
await wait(() => document.querySelector('.tab.active button')?.textContent === 'Hub');
if (!document.querySelector('.cm-wikilink')) throw new Error('Wiki links are not highlighted in the editor');
if (document.querySelector('#preview-pane').hidden) key(document.querySelector('.cm-content'), 'V', true);
await wait(() => document.querySelectorAll('#preview a.wikilink').length === 3);
const [toSample, toNew, toHeading] = document.querySelectorAll('#preview a.wikilink');
if (toSample.classList.contains('missing') || !toNew.classList.contains('missing') || toNew.textContent !== 'a new page') {
  throw new Error('Wiki link resolution or labels are wrong');
}
toSample.click();
await wait(() => document.querySelector('.tab.active button')?.textContent === 'Sample');
await wait(() => !document.querySelector('#backlinks').hidden && document.querySelector('#backlinks').textContent === '← 1 linked');
if (!document.querySelector('#backlinks-list .backlink')?.textContent.startsWith('Links/Hub')) throw new Error('Backlinks panel');
key(document.querySelector('.cm-content'), 'B', true);
await wait(() => document.querySelector('#picker').open && document.querySelector('#matches button')?.textContent.startsWith('Links/Hub'));
document.querySelector('#matches button').click();
await wait(() => document.querySelector('.tab.active button')?.textContent === 'Hub' && document.querySelector('#position').textContent.startsWith('Ln 3,'));
document.querySelectorAll('#preview a.wikilink')[2].click();
await wait(() => document.querySelector('#position').textContent.startsWith('Ln 6,'));
document.querySelectorAll('#preview a.wikilink')[1].click();
await wait(() => document.querySelector('.tab.active button')?.textContent === 'Brand New');
if ((await bridge.postMessage({ action: 'read', path: 'Brand New.md' })) !== '# Brand New\n\n') throw new Error('Missing link did not create the note');
await openByName('Links/Hub.md');
await wait(() => document.querySelector('.tab.active button')?.textContent === 'Hub');
const mark = document.querySelector('.cm-wikilink');
const box = mark.getBoundingClientRect();
mark.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, metaKey: true, button: 0, clientX: box.left + 4, clientY: box.top + box.height / 2 }));
await wait(() => document.querySelector('.tab.active button')?.textContent === 'Sample');
await openByName('Links/Hub.md');
await wait(() => document.querySelector('.tab.active button')?.textContent === 'Hub');
window.smokeEditor.moveToLine(6);
document.execCommand('insertText', false, '[[Sam');
await wait(() => { const suggested = window.smokeEditor.linkCompletions(); return suggested.includes('Sample') && suggested.includes('Links/Hub'); });

// Renaming a note updates the links that point to it, including unsaved open tabs.
document.querySelector('[aria-label="Actions for Brand New.md"]').click();
document.querySelector('#manage-actions button').click();
document.querySelector('#manage-name').value = 'Fresh Page.md';
document.querySelector('#manage-confirm').click();
await wait(() => document.querySelector('#status').textContent.includes('Updated 1 link in 1 note'));
const hub = await bridge.postMessage({ action: 'read', path: 'Links/Hub.md' });
if (!hub.includes('See [[Sample]] and [[Fresh Page|a new page]].') || !hub.includes('[[Sam') || !hub.includes('[[Hub#Tail]]')) throw new Error('Rename did not update links: ' + hub);
if (!document.querySelector('.cm-content').textContent.includes('[[Fresh Page|a new page]]')) throw new Error('Open tab missed the link update');
await wait(() => document.querySelectorAll('#preview a.wikilink:not(.missing)').length >= 3);

// Pasting a screenshot saves it under attachments/ and the preview shows it; missing and online images do not load.
const pixel = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), c => c.charCodeAt(0));
const clip = new DataTransfer();
clip.items.add(new File([pixel], 'image.png', { type: 'image/png' }));
window.smokeEditor.moveToLine(1);
document.querySelector('.cm-content').dispatchEvent(new ClipboardEvent('paste', { clipboardData: clip, bubbles: true, cancelable: true }));
await wait(() => /!\[\]\(\.\.\/attachments\/Pasted%20image%20\d{8}-\d{6}\.png\)/.test(document.querySelector('.cm-content').textContent));
const pasted = decodeURI(document.querySelector('.cm-content').textContent.match(/\.\.\/(attachments\/Pasted[^)]*\.png)/)[1]);
if (!(await bridge.postMessage({ action: 'image', path: pasted })).startsWith('data:image/png;base64,')) throw new Error('Pasted image was not saved');
await wait(() => { const shown = document.querySelector('#preview img.note-image'); return shown?.complete && shown.naturalWidth === 1; });
window.smokeEditor.moveToLine(1);
document.execCommand('insertText', false, '![gone](nowhere.png) ![web](https://example.com/x.png)\n');
await wait(() => document.querySelectorAll('#preview .image-missing').length === 2);
if (!document.querySelector('#preview').textContent.includes('online images are not loaded')) throw new Error('Online image was not blocked');
let rejectedImage = false;
try { await bridge.postMessage({ action: 'saveImage', data: btoa('not an image'), type: 'image/png' }); } catch { rejectedImage = true; }
if (!rejectedImage) throw new Error('Invalid image bytes were saved');

// Moving a note to another folder keeps its relative image links pointing at the same files, except in code blocks.
window.smokeEditor.moveToLine(1);
document.execCommand('insertText', false, '```\n![](keep.png)\n```\n');
await wait(() => document.querySelector('.cm-content').textContent.includes('![](keep.png)'));
document.querySelector('[aria-label="Actions for Links/Hub.md"]').click();
document.querySelectorAll('#manage-actions button')[1].click();
document.querySelector('#manage-folder').value = '';
document.querySelector('#manage-confirm').click();
await wait(() => document.querySelector('#status').textContent.includes('Fixed 2 relative links'));
const movedHub = await bridge.postMessage({ action: 'read', path: 'Hub.md' });
if (!/!\[\]\(attachments\/Pasted%20image%20\d{8}-\d{6}\.png\)/.test(movedHub) || !movedHub.includes('![gone](Links/nowhere.png)')
  || !movedHub.includes('![web](https://example.com/x.png)') || !movedHub.includes('```\n![](keep.png)\n```')) {
  throw new Error('Move did not rebase relative links: ' + movedHub);
}
await wait(() => { const shown = document.querySelector('#preview img.note-image'); return shown?.complete && shown.naturalWidth === 1; });

// An untitled note accepts pasted images and fixes their paths when first saved into a folder.
newNote.click();
await wait(() => document.querySelector('.tab.active button')?.textContent.startsWith('Untitled') && !document.querySelector('.cm-content').textContent.includes('Tail'));
document.execCommand('insertText', false, 'smoke-image-draft\n');
const draftClip = new DataTransfer();
draftClip.items.add(new File([pixel], 'image.png', { type: 'image/png' }));
document.querySelector('.cm-content').dispatchEvent(new ClipboardEvent('paste', { clipboardData: draftClip, bubbles: true, cancelable: true }));
await wait(() => /!\[\]\(attachments\/Pasted%20image%20[^)]*\.png\)/.test(document.querySelector('.cm-content').textContent));
await wait(() => { const shown = document.querySelector('#preview img.note-image'); return shown?.complete && shown.naturalWidth === 1; });
key(document.querySelector('.cm-content'), 's');
await wait(() => document.querySelector('#status').textContent.includes('Fixed 1 relative link'));
if (!/!\[\]\(\.\.\/attachments\/Pasted%20image%20[^)]*\.png\)/.test(await bridge.postMessage({ action: 'read', path: 'Drafts/Image draft.md' }))) throw new Error('First save did not fix image path');
await wait(() => { const shown = document.querySelector('#preview img.note-image'); return shown?.complete && shown.naturalWidth === 1; });
// Burmese word count, task checkboxes, heading outline and text size.
newNote.click();
await wait(() => document.querySelector('.tab.active button')?.textContent.startsWith('Untitled') && document.querySelector('.cm-content').textContent === '');
window.smokeEditor.setText('ဒီဟာက မြန်မာစာ စမ်းသပ်ချက်ပါ။');
await wait(() => document.querySelector('#counts').textContent.startsWith('8 words'));
window.smokeEditor.setText('---\ntitle: x\n---\n# တစ်\n\n```\n# not a heading\n- [ ] not a task\n```\n\n## Two\n\n- [ ] buy\n- [x] done\n\n> 1. [ ] quoted\n\n- [link](x)\n');
const boxes = () => [...document.querySelectorAll('#preview input.task')];
await wait(() => boxes().length === 3);
if (boxes().map(box => box.checked).join() !== 'false,true,false') throw new Error('Task states are wrong');
const source = () => document.querySelector('.cm-content').textContent;
boxes()[0].click();
await wait(() => source().includes('- [x] buy') && boxes()[0]?.checked);
window.runMenuCommand('undo');
await wait(() => source().includes('- [ ] buy') && boxes()[0]?.checked === false);
boxes()[2].click();
await wait(() => source().includes('> 1. [x] quoted') && source().includes('- [ ] not a task'));
window.runMenuCommand('outline');
const headings = [...document.querySelectorAll('#matches button span')].map(node => node.textContent.trim());
if (headings.join() !== 'တစ်,Two') throw new Error('Outline is wrong: ' + headings.join());
document.querySelectorAll('#matches button')[1].click();
await wait(() => document.querySelector('#position').textContent === 'Ln 11, Col 1');
const size = () => Number(document.querySelector('#size').value);
const startSize = size();
window.runMenuCommand('zoomIn');
if (size() !== startSize + 1) throw new Error('Text did not grow');
window.runMenuCommand('zoomOut');
window.runMenuCommand('zoomOut');
if (size() !== startSize - 1) throw new Error('Text did not shrink');
window.runMenuCommand('zoomReset');
if (size() !== 13) throw new Error('Text size did not reset');
return true;
