import assert from 'node:assert/strict';
import test from 'node:test';

import { sampleProject, SCHEMA_VERSION } from '../../app/public/model.js';
import { createProjectArchive, importProjectFile } from '../../app/public/project-zip.js';

async function roundtrip(project) {
  const blob = await createProjectArchive(project);
  const file = new File([blob], 'project.zip', { type: 'application/zip' });
  return importProjectFile(file, { fetcher: () => { throw new Error('No uploads are expected in this fixture.'); } });
}

function withLink(project) {
  project.devices[0].groups[0].services[0].link = 'https://atlas.example.test/';
  return project;
}

test('ZIP save and import preserve service links', async () => {
  const { project, legacy } = await roundtrip(withLink(sampleProject()));
  assert.equal(legacy, false);
  assert.equal(project.schemaVersion, SCHEMA_VERSION);
  assert.equal(project.devices[0].groups[0].services[0].link, 'https://atlas.example.test/');
  assert.equal(project.devices[0].groups[0].services[1].link, '');
});

test('ZIP save and import preserve service links from a legacy project', async () => {
  const project = sampleProject();
  project.schemaVersion = 12;
  project.dailyBackground = false;
  delete project.dailyTheme;
  for (const device of project.devices) {
    delete device.iconSize;
    for (const group of device.groups) delete group.iconSize;
  }
  const { project: imported } = await roundtrip(withLink(project));
  assert.equal(imported.schemaVersion, SCHEMA_VERSION);
  assert.equal(imported.devices[0].groups[0].services[0].link, 'https://atlas.example.test/');
  assert.equal(imported.devices[0].groups[0].services[1].link, '');
});
