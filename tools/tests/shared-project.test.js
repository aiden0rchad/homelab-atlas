import assert from 'node:assert/strict';
import test from 'node:test';

import { sampleProject } from '../../app/public/model.js';
import { adoptSharedProject, BEFORE_SHARED_KEY, fetchSharedProject, hasStorageConflict, keepUnreadableCopy, loadStoredProject, restoreBeforeShared, SHARED_ETAG_KEY, startProject, UNREADABLE_COPY_KEY } from '../../app/public/state.js';

function fakeResponse({ ok = true, etag = '"v1"', body = '' } = {}) {
  return { ok, headers: { get: name => (name.toLowerCase() === 'etag' ? etag : null) }, text: async () => body };
}

test('a 404 (option not configured) leaves the browser project alone', async () => {
  const result = await fetchSharedProject(async () => fakeResponse({ ok: false }), '');
  assert.equal(result.status, 'unavailable');
});

test('a network failure is not an error for the editor', async () => {
  const result = await fetchSharedProject(async () => { throw new TypeError('network down'); }, '');
  assert.equal(result.status, 'unavailable');
});

test('a new file version is parsed and returned', async () => {
  const project = sampleProject();
  project.title = 'Shared lab';
  const requests = [];
  const result = await fetchSharedProject(async (url, options) => {
    requests.push([url, options]);
    return fakeResponse({ body: JSON.stringify(project) });
  }, '"old"');
  assert.equal(result.status, 'loaded');
  assert.equal(result.etag, '"v1"');
  assert.equal(result.project.title, 'Shared lab');
  assert.equal(requests.length, 1);
  assert.equal(requests[0][0], '/api/project');
  assert.equal(requests[0][1].cache, 'no-cache');
  assert.equal(requests[0][1].credentials, 'same-origin');
  assert.ok(requests[0][1].signal, 'the request can be aborted');
  assert.equal(requests[0][1].headers['X-Atlas-Request'], '1', 'the server only answers requests that carry the Atlas header');
});

test('a slow server is given up on after the timeout and is not an error for the editor', async () => {
  let aborted = false;
  const started = Date.now();
  const result = await fetchSharedProject((url, options) => new Promise((resolve, reject) => {
    options.signal.addEventListener('abort', () => { aborted = true; reject(new DOMException('aborted', 'AbortError')); });
  }), '', { timeoutMs: 30 });
  assert.equal(result.status, 'unavailable');
  assert.equal(aborted, true, 'the pending request was aborted');
  assert.ok(Date.now() - started < 2000);
});

test('a body that stalls after the headers is also given up on', async () => {
  const result = await fetchSharedProject(async (url, options) => ({
    ok: true,
    headers: { get: () => '"v9"' },
    text: () => new Promise((resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    }),
  }), '', { timeoutMs: 30 });
  assert.equal(result.status, 'unavailable');
});

test('the same file version is not loaded twice', async () => {
  const result = await fetchSharedProject(async () => fakeResponse({ body: JSON.stringify(sampleProject()) }), '"v1"');
  assert.equal(result.status, 'unchanged');
  assert.equal(result.project, undefined);
});

test('a response without an ETag is never loaded', async () => {
  const result = await fetchSharedProject(async () => fakeResponse({ etag: '', body: JSON.stringify(sampleProject()) }), '');
  assert.equal(result.status, 'unchanged');
});

test('an invalid project is reported and not returned', async () => {
  for (const body of ['not json', '{}', JSON.stringify({ ...sampleProject(), schemaVersion: 99 })]) {
    const result = await fetchSharedProject(async () => fakeResponse({ body }), '');
    assert.equal(result.status, 'invalid', body);
    assert.equal(result.project, undefined);
    assert.ok(result.error);
  }
});

function fakeStorage({ failOn = [], items = {} } = {}) {
  const writes = [];
  return {
    writes,
    getItem(key) { return key in items ? items[key] : null; },
    setItem(key, value) {
      if (failOn.includes(key)) throw new DOMException('quota', 'QuotaExceededError');
      writes.push([key, value]);
      items[key] = value;
    },
  };
}

function sharedFile(title = 'Shared lab') {
  return { etag: '"v2"', project: { ...sampleProject(), title } };
}

test('with no project in the browser the shared file is adopted without asking', async () => {
  const storage = fakeStorage();
  const committed = [];
  const result = await adoptSharedProject({
    shared: sharedFile(), existingRaw: '', storage,
    confirmReplace: () => { throw new Error('must not ask'); },
    commit: project => { committed.push(project.title); return true; },
  });
  assert.equal(result.status, 'adopted');
  assert.deepEqual(committed, ['Shared lab']);
  assert.deepEqual(storage.writes, [[SHARED_ETAG_KEY, '"v2"']]);
});

test('an existing project is only replaced after the user confirms, backup first, version marker last', async () => {
  const storage = fakeStorage();
  const order = [];
  const result = await adoptSharedProject({
    shared: sharedFile(), existingRaw: 'OLD', storage,
    confirmReplace: () => { order.push('confirm'); return true; },
    commit: () => { order.push(`commit after ${storage.writes.map(w => w[0]).join(',') || 'nothing'}`); return true; },
  });
  assert.equal(result.status, 'adopted');
  assert.deepEqual(order, ['confirm', `commit after ${BEFORE_SHARED_KEY}`]);
  assert.deepEqual(storage.writes, [[BEFORE_SHARED_KEY, 'OLD'], [SHARED_ETAG_KEY, '"v2"']]);
});

test('declining the replacement changes nothing and does not mark the version as loaded', async () => {
  const storage = fakeStorage();
  let committed = false;
  const result = await adoptSharedProject({
    shared: sharedFile(), existingRaw: 'OLD', storage,
    confirmReplace: () => false,
    commit: () => { committed = true; return true; },
  });
  assert.equal(result.status, 'declined');
  assert.equal(committed, false);
  assert.deepEqual(storage.writes, []);
});

test('a failed backup leaves everything alone', async () => {
  const storage = fakeStorage({ failOn: [BEFORE_SHARED_KEY] });
  let committed = false;
  const result = await adoptSharedProject({
    shared: sharedFile(), existingRaw: 'OLD', storage,
    confirmReplace: () => true,
    commit: () => { committed = true; return true; },
  });
  assert.equal(result.status, 'backup-failed');
  assert.equal(committed, false);
  assert.deepEqual(storage.writes, []);
});

test('a failed save keeps the old project and does not mark the version as loaded', async () => {
  const storage = fakeStorage();
  const result = await adoptSharedProject({
    shared: sharedFile(), existingRaw: 'OLD', storage,
    confirmReplace: () => true,
    commit: () => false,
  });
  assert.equal(result.status, 'save-failed');
  assert.ok(!storage.writes.some(([key]) => key === SHARED_ETAG_KEY), 'the version marker is not written');
});

test('a failed save puts the earlier backup back untouched', async () => {
  const storage = fakeStorage({ items: { [BEFORE_SHARED_KEY]: 'EARLIER BACKUP' } });
  const result = await adoptSharedProject({
    shared: sharedFile(), existingRaw: 'OLD', storage,
    confirmReplace: () => true,
    commit: () => false,
  });
  assert.equal(result.status, 'save-failed');
  assert.equal(result.backupKept, true);
  assert.equal(storage.getItem(BEFORE_SHARED_KEY), 'EARLIER BACKUP');
});

test('a failed save reports it when the earlier backup cannot be put back', async () => {
  const items = { [BEFORE_SHARED_KEY]: 'EARLIER BACKUP' };
  let writes = 0;
  const storage = {
    getItem: key => (key in items ? items[key] : null),
    setItem(key, value) {
      writes += 1;
      if (writes > 1) throw new DOMException('quota', 'QuotaExceededError');
      items[key] = value;
    },
  };
  const result = await adoptSharedProject({
    shared: sharedFile(), existingRaw: 'OLD', storage,
    confirmReplace: () => true,
    commit: () => false,
  });
  assert.equal(result.status, 'save-failed');
  assert.equal(result.backupKept, false);
});

test('a failed save with no earlier backup leaves a copy of the current diagram and reports it kept', async () => {
  const storage = fakeStorage();
  const result = await adoptSharedProject({
    shared: sharedFile(), existingRaw: 'OLD', storage,
    confirmReplace: () => true,
    commit: () => false,
  });
  assert.equal(result.status, 'save-failed');
  assert.equal(result.backupKept, true);
  assert.equal(storage.getItem(BEFORE_SHARED_KEY), 'OLD');
  assert.ok(!storage.writes.some(([key]) => key === SHARED_ETAG_KEY), 'the version marker is not written');
});

test('a backup slot that cannot be read stops the replacement and changes nothing', async () => {
  const writes = [];
  const storage = {
    getItem() { throw new Error('storage unreadable'); },
    setItem(key, value) { writes.push([key, value]); },
  };
  let committed = false;
  const result = await adoptSharedProject({
    shared: sharedFile(), existingRaw: 'OLD', storage,
    confirmReplace: () => true,
    commit: () => { committed = true; return true; },
  });
  assert.equal(result.status, 'backup-failed');
  assert.equal(committed, false);
  assert.deepEqual(writes, []);
});

test('a version marker that cannot be written does not undo a saved project', async () => {
  const storage = fakeStorage({ failOn: [SHARED_ETAG_KEY] });
  const result = await adoptSharedProject({
    shared: sharedFile(), existingRaw: '', storage,
    confirmReplace: () => true,
    commit: () => true,
  });
  assert.equal(result.status, 'adopted');
  assert.equal(result.versionMarked, false);
});

test('the backup holds what is on screen at the moment of the replacement, not the stale stored copy', async () => {
  const storage = fakeStorage();
  const result = await adoptSharedProject({
    shared: sharedFile(), existingRaw: 'STORED (autosave has not caught up)', currentRaw: () => 'ON SCREEN (last edit included)', storage,
    confirmReplace: () => true,
    commit: () => true,
  });
  assert.equal(result.status, 'adopted');
  assert.deepEqual(storage.writes[0], [BEFORE_SHARED_KEY, 'ON SCREEN (last edit included)']);
});

test('a screen snapshot that cannot be taken stops the replacement', async () => {
  const storage = fakeStorage();
  let committed = false;
  const result = await adoptSharedProject({
    shared: sharedFile(), existingRaw: 'OLD', currentRaw: () => { throw new Error('boom'); }, storage,
    confirmReplace: () => true,
    commit: () => { committed = true; return true; },
  });
  assert.equal(result.status, 'backup-failed');
  assert.equal(committed, false);
});

function storedProject(title) {
  return JSON.stringify({ tab: 't', data: JSON.stringify({ ...sampleProject(), title }) });
}
const parseStored = text => ({ ...JSON.parse(text) });

test('restoring brings the backup back and keeps the current screen as the new backup', async () => {
  const storage = fakeStorage({ items: { [BEFORE_SHARED_KEY]: storedProject('Mine before') } });
  const installed = [];
  const result = await restoreBeforeShared({
    storage, currentRaw: () => 'SCREEN NOW', parse: parseStored,
    confirmRestore: () => true,
    commit: project => { installed.push(project.title); return true; },
  });
  assert.equal(result.status, 'restored');
  assert.deepEqual(installed, ['Mine before']);
  assert.deepEqual(storage.writes, [[BEFORE_SHARED_KEY, 'SCREEN NOW']]);
});

test('restoring with no backup says so and changes nothing', async () => {
  const storage = fakeStorage();
  const result = await restoreBeforeShared({
    storage, currentRaw: () => 'x', parse: parseStored,
    confirmRestore: () => { throw new Error('must not ask'); },
    commit: () => { throw new Error('must not commit'); },
  });
  assert.equal(result.status, 'none');
  assert.deepEqual(storage.writes, []);
});

test('an unreadable backup is reported and the screen is left alone', async () => {
  const storage = fakeStorage({ items: { [BEFORE_SHARED_KEY]: 'not json' } });
  const result = await restoreBeforeShared({
    storage, currentRaw: () => 'x', parse: parseStored,
    confirmRestore: () => { throw new Error('must not ask'); },
    commit: () => { throw new Error('must not commit'); },
  });
  assert.equal(result.status, 'unreadable');
  assert.deepEqual(storage.writes, []);
});

test('declining the restore changes nothing', async () => {
  const storage = fakeStorage({ items: { [BEFORE_SHARED_KEY]: storedProject('Mine before') } });
  const result = await restoreBeforeShared({
    storage, currentRaw: () => 'x', parse: parseStored,
    confirmRestore: () => false,
    commit: () => { throw new Error('must not commit'); },
  });
  assert.equal(result.status, 'declined');
  assert.deepEqual(storage.writes, []);
});

test('if the screen cannot be saved as the new backup, nothing is restored', async () => {
  const storage = fakeStorage({ failOn: [BEFORE_SHARED_KEY], items: { [BEFORE_SHARED_KEY]: storedProject('Mine before') } });
  const result = await restoreBeforeShared({
    storage, currentRaw: () => 'x', parse: parseStored,
    confirmRestore: () => true,
    commit: () => { throw new Error('must not commit'); },
  });
  assert.equal(result.status, 'backup-failed');
});

test('a restore that cannot be saved keeps the current project', async () => {
  const storage = fakeStorage({ items: { [BEFORE_SHARED_KEY]: storedProject('Mine before') } });
  const result = await restoreBeforeShared({
    storage, currentRaw: () => 'x', parse: parseStored,
    confirmRestore: () => true,
    commit: async () => false,
  });
  assert.equal(result.status, 'save-failed');
});

test('a failed restore leaves the original backup exactly as it was', async () => {
  const original = storedProject('Mine before');
  const storage = fakeStorage({ items: { [BEFORE_SHARED_KEY]: original } });
  const result = await restoreBeforeShared({
    storage, currentRaw: () => 'SCREEN NOW', parse: parseStored,
    confirmRestore: () => true,
    commit: async () => false,
  });
  assert.equal(result.status, 'save-failed');
  assert.equal(result.backupKept, true);
  assert.equal(storage.getItem(BEFORE_SHARED_KEY), original, 'the backup is the one that was there before');
});

test('a restore that throws while saving also keeps the original backup', async () => {
  const original = storedProject('Mine before');
  const storage = fakeStorage({ items: { [BEFORE_SHARED_KEY]: original } });
  const result = await restoreBeforeShared({
    storage, currentRaw: () => 'SCREEN NOW', parse: parseStored,
    confirmRestore: () => true,
    commit: async () => { throw new Error('quota'); },
  });
  assert.equal(result.status, 'save-failed');
  assert.equal(storage.getItem(BEFORE_SHARED_KEY), original);
});

test('if the original backup cannot be put back after a failed restore, the result says so', async () => {
  const original = storedProject('Mine before');
  const storage = fakeStorage({ items: { [BEFORE_SHARED_KEY]: original } });
  let writes = 0;
  const flaky = {
    getItem: key => storage.getItem(key),
    setItem(key, value) { writes += 1; if (writes > 1) throw new DOMException('quota', 'QuotaExceededError'); storage.setItem(key, value); },
  };
  const result = await restoreBeforeShared({
    storage: flaky, currentRaw: () => 'SCREEN NOW', parse: parseStored,
    confirmRestore: () => true,
    commit: async () => false,
  });
  assert.equal(result.status, 'save-failed');
  assert.equal(result.backupKept, false);
});

test('a restored project that fails validation stops the restore before asking and before touching the backup', async () => {
  const storage = fakeStorage({ items: { [BEFORE_SHARED_KEY]: storedProject('Mine before') } });
  let committed = false;
  const result = await restoreBeforeShared({
    storage, currentRaw: () => 'ON SCREEN', parse: parseStored,
    validate: async () => { throw new Error('logo does not decode'); },
    confirmRestore: () => { throw new Error('must not ask'); },
    commit: async () => { committed = true; return true; },
  });
  assert.equal(result.status, 'unreadable');
  assert.equal(committed, false);
  assert.deepEqual(storage.writes, []);
});

test('the restore validates first and installs right after the screen is snapshotted', async () => {
  const storage = fakeStorage({ items: { [BEFORE_SHARED_KEY]: storedProject('Mine before') } });
  const order = [];
  const result = await restoreBeforeShared({
    storage, currentRaw: () => { order.push('snapshot'); return 'ON SCREEN'; }, parse: parseStored,
    validate: async () => { order.push('validate'); },
    confirmRestore: () => { order.push('confirm'); return true; },
    commit: async () => { order.push('install'); return true; },
  });
  assert.equal(result.status, 'restored');
  assert.deepEqual(order, ['validate', 'confirm', 'snapshot', 'install']);
});

const parseOk = text => ({ title: JSON.parse(text).title });
const verifyOk = async () => {};

test('nothing stored is reported as empty and nothing is written', async () => {
  const storage = fakeStorage();
  const result = await loadStoredProject({ storage, key: 'k', parse: parseOk, verify: verifyOk });
  assert.equal(result.status, 'empty');
  assert.deepEqual(storage.writes, []);
});

test('a usable stored project is loaded with the raw text it came from', async () => {
  const raw = JSON.stringify({ tab: 't', data: JSON.stringify({ title: 'Mine' }) });
  const result = await loadStoredProject({ storage: fakeStorage({ items: { k: raw } }), key: 'k', parse: parseOk, verify: verifyOk });
  assert.equal(result.status, 'loaded');
  assert.equal(result.project.title, 'Mine');
  assert.equal(result.raw, raw);
});

test('a stored copy that cannot be used is unreadable, not unavailable, and is left alone', async () => {
  const badJson = 'not json at all';
  const badProject = JSON.stringify({ tab: 't', data: 'also not json' });
  const goodButLogoFails = JSON.stringify({ tab: 't', data: JSON.stringify({ title: 'Mine' }) });
  for (const [raw, verify] of [[badJson, verifyOk], [badProject, verifyOk], [goodButLogoFails, async () => { throw new Error('logo does not decode'); }]]) {
    const storage = fakeStorage({ items: { k: raw } });
    const result = await loadStoredProject({ storage, key: 'k', parse: parseOk, verify });
    assert.equal(result.status, 'unreadable');
    assert.ok(result.error instanceof Error);
    assert.deepEqual(storage.writes, []);
    assert.equal(storage.getItem('k'), raw);
  }
});

test('a storage that cannot be read is unavailable', async () => {
  const storage = { getItem() { throw new DOMException('denied', 'SecurityError'); }, setItem() { throw new Error('no write'); } };
  const result = await loadStoredProject({ storage, key: 'k', parse: parseOk, verify: verifyOk });
  assert.equal(result.status, 'unavailable');
  assert.ok(result.error);
});

test('an unreadable stored copy is returned with its raw text so it can be kept', async () => {
  const result = await loadStoredProject({ storage: fakeStorage({ items: { k: 'garbage' } }), key: 'k', parse: parseOk, verify: verifyOk });
  assert.equal(result.status, 'unreadable');
  assert.equal(result.raw, 'garbage');
});

test('keeping an unreadable copy writes only its own key, and a full storage is reported without throwing', () => {
  const storage = fakeStorage({ items: { k: 'garbage' } });
  assert.equal(keepUnreadableCopy(storage, 'garbage'), true);
  assert.deepEqual(storage.writes, [[UNREADABLE_COPY_KEY, 'garbage']]);
  assert.equal(storage.getItem('k'), 'garbage');
  assert.equal(keepUnreadableCopy(fakeStorage({ failOn: [UNREADABLE_COPY_KEY] }), 'garbage'), false);
});

test('an edit made while the restore validates or waits for the answer is in the backup', async () => {
  let screen = 'V0';
  const storage = fakeStorage({ items: { [BEFORE_SHARED_KEY]: storedProject('Mine before') } });
  const result = await restoreBeforeShared({
    storage, currentRaw: () => screen, parse: parseStored,
    validate: async () => { await Promise.resolve(); screen = 'V1 (edit during the validation)'; },
    confirmRestore: () => { screen = 'V2 (edit while the confirmation is open)'; return true; },
    commit: async () => true,
  });
  assert.equal(result.status, 'restored');
  assert.deepEqual(storage.writes[0], [BEFORE_SHARED_KEY, 'V2 (edit while the confirmation is open)']);
});

// ---- startup flow (startProject), as the editor uses it ----

const KEY = 'homelab-atlas.project';
const TAB = 'tab-a';
const parse = text => { if (!text) throw new Error('empty'); const p = JSON.parse(text); if (!p || p.format !== 'ok') throw new Error('Unsupported project'); return p; };
const start = (getStorage) => startProject({ getStorage, key: KEY, parse: data => parse(data), verify: async () => {}, sample: () => ({ format: 'ok', sample: true }) });

function memoryStorage(initial = {}, { failSet = false } = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: key => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => { if (failSet) throw new Error('quota'); data.set(key, value); },
    data,
  };
}

// app.js cannot be loaded under node (no DOM), so this repeats the guard of saveProject: refuse to write over
// something this tab did not write.
function trySave(storage, lastStored, project) {
  if (hasStorageConflict(storage.getItem(KEY), lastStored, TAB)) return { saved: false };
  const raw = JSON.stringify({ tab: TAB, data: JSON.stringify(project) });
  storage.setItem(KEY, raw);
  return { saved: true, lastStored: raw };
}

test('startup with storage the browser blocks still ends on the example project', async () => {
  // Reading window.localStorage itself throws: it must be caught, not evaluated before the guard.
  const blocked = () => { throw new DOMException('The operation is insecure.', 'SecurityError'); };
  const result = await start(blocked);
  assert.equal(result.status, 'unavailable');
  assert.equal(result.project.sample, true);
  assert.equal(result.lastStored, '');
  assert.equal(result.offerShared, false, 'the shared file is not offered when storage cannot be read, as before');
});

test('startup with storage whose reads throw also ends on the example project', async () => {
  const result = await start(() => ({ getItem: () => { throw new Error('denied'); }, setItem: () => {} }));
  assert.equal(result.status, 'unavailable');
  assert.equal(result.project.sample, true);
});

test('startup with nothing stored gives the example project and a shared offer', async () => {
  const result = await start(() => memoryStorage());
  assert.equal(result.status, 'empty');
  assert.equal(result.lastStored, '');
  assert.equal(result.offerShared, true);
});

test('startup with a good stored project treats its text as the last save', async () => {
  const raw = JSON.stringify({ tab: 'tab-z', data: JSON.stringify({ format: 'ok', mine: true }) });
  const result = await start(() => memoryStorage({ [KEY]: raw }));
  assert.equal(result.status, 'loaded');
  assert.equal(result.lastStored, raw);
});

test('corrupted saved JSON: the copy is kept and accepting the shared project does not end in a save conflict', async () => {
  const corrupt = '{not json';
  const storage = memoryStorage({ [KEY]: corrupt });
  const result = await start(() => storage);
  assert.equal(result.status, 'unreadable');
  assert.equal(result.kept, true);
  assert.equal(storage.data.get(UNREADABLE_COPY_KEY), corrupt, 'the unreadable text is safe before anything can overwrite it');
  assert.equal(result.lastStored, corrupt, 'the stored text counts as this tab\'s own once it is kept');
  assert.equal(result.offerShared, true);

  let lastStored = result.lastStored;
  const outcome = await adoptSharedProject({
    shared: { project: { format: 'ok', shared: true }, etag: '"v1"' },
    existingRaw: JSON.stringify({ tab: TAB, data: JSON.stringify(result.project) }),
    currentRaw: () => JSON.stringify({ tab: TAB, data: JSON.stringify(result.project) }),
    storage,
    confirmReplace: async () => true,
    commit: project => { const saved = trySave(storage, lastStored, project); if (saved.saved) lastStored = saved.lastStored; return saved.saved; },
  });
  assert.equal(outcome.status, 'adopted');
  assert.equal(JSON.parse(JSON.parse(storage.data.get(KEY)).data).shared, true);
});

test('corrupted saved JSON: another tab writing after startup is still reported as a conflict', async () => {
  const storage = memoryStorage({ [KEY]: '{not json' });
  const result = await start(() => storage);
  const otherTab = JSON.stringify({ tab: 'tab-b', data: JSON.stringify({ format: 'ok', theirs: true }) });
  storage.setItem(KEY, otherTab);
  assert.equal(trySave(storage, result.lastStored, { format: 'ok' }).saved, false, 'the other tab\'s work is not overwritten');
  assert.equal(storage.data.get(KEY), otherTab);
  assert.equal(hasStorageConflict(otherTab, result.lastStored, TAB), true);
});

test('corrupted saved JSON that cannot be kept stays guarded: nothing overwrites it', async () => {
  const corrupt = '{not json';
  const storage = memoryStorage({ [KEY]: corrupt }, { failSet: true });
  const result = await start(() => storage);
  assert.equal(result.status, 'unreadable');
  assert.equal(result.kept, false);
  assert.equal(result.lastStored, '', 'an unreadable entry with no safe copy is not claimed as ours');
  assert.equal(trySave(storage, result.lastStored, { format: 'ok' }).saved, false);
  assert.equal(storage.data.get(KEY), corrupt);
});
