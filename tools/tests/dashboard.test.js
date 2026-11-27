import test from 'node:test';
import assert from 'node:assert/strict';
import { renderProject, sampleProject } from '../../app/public/model.js';
import { DASHBOARD_STORAGE_KEY, dashboardLinks, decodeDashboardProject, readDashboardProject } from '../../app/public/dashboard-model.js';

const record = project => JSON.stringify({ tab: 'test-tab', data: JSON.stringify(project) });
const storage = value => ({ getItem: () => value });

test('dashboard reads the same storage key as the editor', () => {
  assert.equal(DASHBOARD_STORAGE_KEY, 'homelab-atlas.project');
  assert.deepEqual(readDashboardProject(storage(null)), { project: sampleProject(), source: 'sample' });
});

test('dashboard decodes the saved project and falls back to the example', () => {
  const project = sampleProject();
  project.title = 'Saved lab';
  const saved = decodeDashboardProject(record(project));
  assert.equal(saved.source, 'saved');
  assert.equal(saved.project.title, 'Saved lab');
  assert.equal(saved.project.schemaVersion, project.schemaVersion);

  const invalid = decodeDashboardProject('{not json');
  assert.equal(invalid.source, 'error');
  assert.match(invalid.error, /JSON/i);
  assert.equal(invalid.project.title, sampleProject().title);

  const incomplete = decodeDashboardProject(JSON.stringify({ tab: 'x' }));
  assert.equal(incomplete.source, 'error');
  assert.match(incomplete.error, /incomplete/i);
});

test('unavailable storage is reported instead of throwing', () => {
  const decoded = readDashboardProject({ getItem: () => { throw new Error('blocked'); } });
  assert.equal(decoded.source, 'unavailable');
  assert.equal(decoded.project.title, sampleProject().title);
});

test('dashboard renders the project without editor controls but keeps link targets', () => {
  const project = sampleProject();
  project.networks[0].url = 'https://router.example.test';
  const service = project.devices[0].groups[0].services[0];
  service.url = 'https://app.example.test/';
  const svg = renderProject(project, { interactive: false, linkTargets: true });
  assert.match(svg, /<svg\b/);
  assert.match(svg, /HOSTS/);
  assert.match(svg, new RegExp(`data-service="${service.id}"`));
  assert.match(svg, new RegExp(`data-device="${project.devices[0].id}"`));
  assert.match(svg, new RegExp(`data-network="${project.networks[0].id}"`));
  const header = svg.match(new RegExp(`<g data-device-header="${project.devices[0].id}">([\\s\\S]*?)</g>`));
  assert.ok(header, 'device header link target is present');
  assert.doesNotMatch(header[1], /data-service=/, 'device header contains no service tiles, so anchors never nest');
  assert.doesNotMatch(svg, /role="button"/);
  assert.doesNotMatch(svg, /tabindex=/);
  assert.doesNotMatch(svg, /example\.test/);
});

test('dashboard links only include valid addresses with their labels', () => {
  const project = sampleProject();
  project.networks[0].url = 'https://router.example.test';
  project.devices[0].url = 'http://nas.example.test/';
  const service = project.devices[0].groups[0].services[0];
  service.url = 'https://app.example.test/';
  const other = project.devices[0].groups[0].services[1];
  other.url = 'not-a-url';

  const links = dashboardLinks(project);
  assert.equal(links.size, 3);
  assert.deepEqual(links.get(project.networks[0].id), { href: 'https://router.example.test', name: project.networks[0].name, kind: 'network' });
  assert.deepEqual(links.get(project.devices[0].id), { href: 'http://nas.example.test/', name: project.devices[0].name, kind: 'device' });
  assert.deepEqual(links.get(service.id), {
    href: 'https://app.example.test/', name: service.name,
    device: project.devices[0].name, group: project.devices[0].groups[0].name, kind: 'service',
  });
  assert.equal(links.has(other.id), false);
});
