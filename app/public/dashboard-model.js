import { linkIsValid, parseProject, sampleProject } from './model.js';

export const DASHBOARD_STORAGE_KEY = 'homelab-atlas.project';

export function decodeDashboardProject(raw) {
  if (typeof raw !== 'string' || !raw) return { project: sampleProject(), source: 'sample' };
  try {
    const record = JSON.parse(raw);
    if (!record || typeof record.data !== 'string') throw new Error('The saved project record is incomplete.');
    return { project: parseProject(record.data), source: 'saved' };
  } catch (error) {
    return {
      project: sampleProject(),
      source: 'error',
      error: error instanceof Error ? error.message : 'The saved project could not be read.',
    };
  }
}

export function readDashboardProject(storage) {
  try {
    return decodeDashboardProject(storage.getItem(DASHBOARD_STORAGE_KEY));
  } catch {
    return { project: sampleProject(), source: 'unavailable', error: 'Browser storage is unavailable.' };
  }
}

export function dashboardLinks(project) {
  const links = new Map();
  for (const network of project.networks) {
    if (linkIsValid(network.url)) links.set(network.id, { href: network.url, name: network.name, kind: 'network' });
  }
  for (const device of project.devices) {
    if (linkIsValid(device.url)) links.set(device.id, { href: device.url, name: device.name, kind: 'device' });
    for (const group of device.groups) {
      for (const service of group.services) {
        if (linkIsValid(service.url)) links.set(service.id, { href: service.url, name: service.name, device: device.name, group: group.name, kind: 'service' });
      }
    }
  }
  return links;
}
