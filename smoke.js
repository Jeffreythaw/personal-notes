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
if (!await window.flushNotes()) throw new Error('Flush on quit');
return true;
