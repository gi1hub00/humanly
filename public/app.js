const $ = (id) => document.getElementById(id);
const source = $('source');
const result = $('result');
const tone = $('tone');
const humanize = $('humanize-button');
const maxCharacters = 20_000;
let strength = 'balanced';
let busy = false;
let connected = false;
let controller = null;
let toastTimer;
let engineStatus = null;

const example = `In order to build meaningful connections, we need to communicate clearly. It is important to note that good writing is not about using complicated words; it is about helping your audience understand your ideas.

Furthermore, reviewing your work on a regular basis can help you spot phrases that get in the way. Due to the fact that readers have limited time, a clear message matters. In the event that a sentence feels too long, consider splitting it prior to publishing.`;

function words(text) {
  return (text.match(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu) || []).length;
}

function refreshInput() {
  const count = source.value.length;
  $('source-count').replaceChildren(document.createTextNode(`${words(source.value).toLocaleString()} words `));
  const dot = document.createElement('span');
  dot.className = 'count-separator';
  dot.textContent = '·';
  $('source-count').append(dot, document.createTextNode(` ${count.toLocaleString()} / ${maxCharacters.toLocaleString()} characters`));
  $('source-count').classList.toggle('over-limit', count > maxCharacters);
  $('input-start').hidden = Boolean(source.value);
  $('clear-button').disabled = busy || !source.value;
  humanize.disabled = busy || !connected || !source.value.trim() || count > maxCharacters;
}

function refreshOutput() {
  const hasResult = Boolean(result.value.trim());
  ['copy-button', 'download-button', 'reuse-button'].forEach((id) => { $(id).disabled = busy || !hasResult; });
  $('result-count').textContent = hasResult ? `${words(result.value).toLocaleString()} words · ${result.value.length.toLocaleString()} characters` : 'Make yourself understood.';
}

function showMessage(text, isError = false) {
  $('message').textContent = text;
  $('message').classList.toggle('error', isError);
  $('message').setAttribute('role', isError ? 'alert' : 'status');
  $('message').hidden = !text;
}

function toast(text) {
  clearTimeout(toastTimer);
  $('toast').textContent = text;
  $('toast').hidden = false;
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3500);
}

function setBusy(value) {
  busy = value;
  $('editor').setAttribute('aria-busy', String(value));
  $('busy-state').hidden = !value;
  $('cancel-button').hidden = !value;
  source.readOnly = value;
  result.readOnly = value;
  tone.disabled = value;
  document.querySelectorAll('[data-strength]').forEach((button) => { button.disabled = value; });
  ['sample-button', 'upload-button', 'paste-button'].forEach((id) => { $(id).disabled = value; });
  humanize.querySelector('span').textContent = value ? 'Working on your words…' : 'Humanize text';
  refreshInput();
  refreshOutput();
}

async function checkConnection() {
  try {
    const response = await fetch('/api/status', { signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error('Unable to reach the rewriting engine.');
    engineStatus = await response.json();
    connected = true;
    const isLocal = engineStatus.engine === 'local';
    const isOllama = engineStatus.engine === 'ollama';
    $('engine-label').textContent = isLocal ? 'Local editing' : isOllama ? 'Ollama connected' : 'OpenAI connected';
    $('engine-detail').textContent = isLocal ? 'Local editing is ready' : `${isOllama ? 'Ollama' : 'OpenAI'} · ${engineStatus.model || 'Model configured'}`;
    $('engine-description').textContent = isLocal ? 'No account needed. Your text stays on this device.' : 'The model is configured. Its availability is checked when you rewrite.';
    $('privacy-label').textContent = isLocal ? 'Your text stays on this device.' : isOllama ? 'Your text is sent to your configured Ollama server.' : 'Your text is sent to OpenAI for rewriting.';
  } catch {
    connected = false;
    $('engine-label').textContent = 'Engine offline';
    $('engine-detail').textContent = 'The app server is unavailable';
    $('engine-description').textContent = 'Start the app with node server.mjs, then reload this page.';
    $('privacy-label').textContent = 'Start the app server to rewrite.';
    showMessage('The rewriting engine is offline. Run node server.mjs in the project folder, then reload this page.', true);
  }
  refreshInput();
}

function showChanges(changes) {
  $('changes').replaceChildren();
  $('changes').hidden = !Array.isArray(changes) || changes.length === 0;
  if ($('changes').hidden) return;
  const title = document.createElement('strong');
  title.textContent = 'A little polish';
  $('changes').append(title);
  for (const change of changes) {
    const chip = document.createElement('span');
    chip.className = 'change-chip';
    chip.textContent = `${change.label}${Number.isFinite(change.count) ? ` · ${change.count}` : ''}`;
    $('changes').append(chip);
  }
}

async function rewrite() {
  if (busy || humanize.disabled) return;
  showMessage('');
  setBusy(true);
  const requestController = new AbortController();
  controller = requestController;
  const timeout = setTimeout(() => requestController.abort('timeout'), 125_000);
  try {
    const response = await fetch('/api/rewrite', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: source.value, tone: tone.value, strength }),
      signal: requestController.signal,
    });
    const data = await response.json().catch(() => { throw new Error('The engine returned an unreadable response. Please try again.'); });
    if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : data.error?.message || 'The rewrite could not be completed. Please try again.');
    if (typeof data.text !== 'string' || !data.text.trim()) throw new Error('The engine returned an empty result. Your original text is still here.');
    result.value = data.text;
    result.hidden = false;
    $('empty-result').hidden = true;
    $('result-status').textContent = data.text === source.value ? 'ORIGINAL KEPT' : 'READY FOR YOUR TOUCH';
    showChanges(data.changes);
    const warnings = Array.isArray(data.warnings) ? data.warnings.filter((item) => typeof item === 'string') : [];
    if (warnings.length) showMessage(warnings.join(' '));
    else if (data.engine === 'local') showMessage('Edited locally. Review your draft and adjust anything that doesn’t sound like you.');
    else showMessage('Your fresh draft is ready. Review the wording and check the details before using it.');
  } catch (error) {
    if (requestController.signal.aborted) {
      showMessage(requestController.signal.reason === 'timeout' ? 'The rewrite took too long. Your text is still here; you can try again.' : 'Rewrite cancelled. Your text is still here.');
    } else {
      showMessage(error instanceof TypeError ? 'Couldn’t reach the engine. Check that the app server is running, then try again.' : error.message || 'Something went wrong. Please try again.', true);
    }
  } finally {
    clearTimeout(timeout);
    controller = null;
    setBusy(false);
  }
}

source.addEventListener('input', refreshInput);
result.addEventListener('input', () => {
  refreshOutput();
  $('changes').hidden = true;
  $('result-status').textContent = 'EDITED BY YOU';
});
humanize.addEventListener('click', rewrite);
$('cancel-button').addEventListener('click', () => controller?.abort('cancelled'));
document.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !document.querySelector('dialog[open]')) {
    event.preventDefault();
    rewrite();
  }
});

document.querySelectorAll('[data-strength]').forEach((button) => {
  button.addEventListener('click', () => {
    strength = button.dataset.strength;
    document.querySelectorAll('[data-strength]').forEach((item) => item.setAttribute('aria-pressed', String(item === button)));
  });
});

$('sample-button').addEventListener('click', () => {
  source.value = example;
  refreshInput();
  showMessage('');
  source.focus();
});
$('clear-button').addEventListener('click', () => {
  source.value = '';
  refreshInput();
  source.focus();
  showMessage('');
});
$('paste-button').addEventListener('click', async () => {
  try {
    source.value = await navigator.clipboard.readText();
    refreshInput();
    showMessage('');
    source.focus();
  } catch {
    source.focus();
    showMessage('Click in the input and press Ctrl+V (or ⌘V) to paste your text.');
  }
});

async function importFile(file) {
  if (busy || !file) return;
  if (!/\.(txt|md)$/i.test(file.name)) {
    showMessage('Please choose a .txt or .md file.', true);
    return;
  }
  if (file.size > 100_000) {
    showMessage('This file is too large. Choose a text file with up to 20,000 characters.', true);
    return;
  }
  try {
    const text = await file.text();
    if (text.length > maxCharacters) throw new Error('This file contains more than 20,000 characters. Split it into smaller sections.');
    if (/[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(text)) throw new Error('This file does not look like plain text. Export it as a UTF-8 .txt or .md file.');
    source.value = text.replace(/^\uFEFF/, '');
    refreshInput();
    showMessage('');
    toast(`Imported ${file.name}`);
    source.focus();
  } catch (error) {
    showMessage(error.message || 'Could not read this file. Try pasting your text instead.', true);
  }
}
$('upload-button').addEventListener('click', () => $('file-input').click());
$('file-input').addEventListener('change', async (event) => {
  await importFile(event.target.files[0]);
  event.target.value = '';
});
const sourcePanel = document.querySelector('.source-panel');
sourcePanel.addEventListener('dragover', (event) => { event.preventDefault(); if (!busy) sourcePanel.classList.add('dragging'); });
sourcePanel.addEventListener('dragleave', (event) => { if (!sourcePanel.contains(event.relatedTarget)) sourcePanel.classList.remove('dragging'); });
sourcePanel.addEventListener('drop', (event) => {
  event.preventDefault();
  sourcePanel.classList.remove('dragging');
  if (event.dataTransfer.files.length) importFile(event.dataTransfer.files[0]);
});
// Don't let dropping a file elsewhere replace the editor with a browser file view.
document.addEventListener('dragover', (event) => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); });
document.addEventListener('drop', (event) => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); });

$('copy-button').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(result.value);
    toast('Copied. Go make it yours.');
  } catch {
    result.focus();
    result.select();
    toast('Text selected. Press Ctrl+C (or ⌘C) to copy.');
  }
});
$('download-button').addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([result.value], { type: 'text/plain;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'humanly-draft.txt';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast('Your draft is ready to download.');
});
$('reuse-button').addEventListener('click', () => {
  source.value = result.value;
  refreshInput();
  showMessage('The result is now your starting draft. You can adjust it or rewrite it again.');
  source.focus();
});

function openDialog(id) { $(id).showModal(); }
$('how-button').addEventListener('click', () => openDialog('help-dialog'));
$('connection-button').addEventListener('click', () => openDialog('connection-dialog'));
document.querySelectorAll('.close-dialog').forEach((button) => button.addEventListener('click', () => button.closest('dialog').close()));
document.querySelectorAll('dialog').forEach((dialog) => dialog.addEventListener('click', (event) => {
  const rect = dialog.getBoundingClientRect();
  if (event.target === dialog && (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom)) dialog.close();
}));

refreshInput();
refreshOutput();
checkConnection();
