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
if (!document.querySelector('#status').textContent.includes('File.pdf')) throw new Error('Binary file was accepted');
const jsonTab = [...document.querySelectorAll('.tab-title')].find(tab => tab.textContent === 'Settings.json');
jsonTab.click();
await wait(() => document.querySelector('#file-format').textContent === 'JSON');
if (!document.querySelector('#preview-pane').hidden) throw new Error('JSON opened a Markdown preview');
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
return true;
