import { renderProject } from './model.js';
import { DASHBOARD_STORAGE_KEY, dashboardLinks, readDashboardProject } from './dashboard-model.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const $ = selector => document.querySelector(selector);
const afterPaint = callback => typeof requestAnimationFrame === 'function' ? requestAnimationFrame(callback) : setTimeout(callback, 0);

function statusText(decoded) {
  if (decoded.source === 'saved') return 'Saved project';
  if (decoded.source === 'sample') return 'Example project';
  if (decoded.source === 'unavailable') return 'Storage unavailable';
  return 'Saved project unavailable';
}

function noticeText(decoded) {
  if (decoded.source === 'sample') return 'No saved project in this browser. Showing the example project.';
  if (decoded.source === 'unavailable') return 'Browser storage is unavailable. Showing the example project.';
  const detail = String(decoded.error || 'unknown error').replace(/\.$/, '');
  return `The saved project could not be read (${detail}). Showing the example project.`;
}

function fitDiagram() {
  const container = $('#diagram');
  const svg = container.querySelector('svg');
  if (!svg) return;
  const viewBox = (svg.getAttribute('viewBox') || '').trim().split(/\s+/).map(Number);
  const naturalWidth = viewBox[2];
  const naturalHeight = viewBox[3];
  if (!Number.isFinite(naturalWidth) || !Number.isFinite(naturalHeight) || naturalWidth <= 0 || naturalHeight <= 0) return;
  const style = getComputedStyle(container);
  const horizontalPadding = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
  const available = Math.max(100, container.clientWidth - horizontalPadding);
  const width = Math.min(naturalWidth, available);
  svg.setAttribute('width', String(width));
  svg.setAttribute('height', String(naturalHeight * width / naturalWidth));
}

function wrapLink(node, link) {
  const anchor = document.createElementNS(SVG_NS, 'a');
  anchor.setAttribute('class', `dashboard-link link-${link.kind}`);
  anchor.setAttribute('href', link.href);
  anchor.setAttribute('target', '_blank');
  anchor.setAttribute('rel', 'noopener noreferrer');
  anchor.setAttribute('referrerpolicy', 'no-referrer');
  anchor.setAttribute('aria-label', `Open ${link.name} in a new tab`);
  const title = node.querySelector('title');
  if (title) title.textContent = `${title.textContent} — open in new tab`;
  node.parentNode.insertBefore(anchor, node);
  anchor.appendChild(node);
}

function addLinks(container, project) {
  const links = dashboardLinks(project);
  if (!links.size) return;
  for (const node of [...container.querySelectorAll('[data-service]')]) {
    const link = links.get(node.dataset.service);
    if (link) wrapLink(node, link);
  }
  for (const node of [...container.querySelectorAll('[data-network]')]) {
    const link = links.get(node.dataset.network);
    if (link) wrapLink(node, link);
  }
  for (const node of [...container.querySelectorAll('[data-device]')]) {
    const link = links.get(node.dataset.device);
    if (!link) continue;
    // A device anchor must not contain service anchors; leave those services clickable on their own.
    if ([...node.querySelectorAll('[data-service]')].some(service => links.has(service.dataset.service))) continue;
    wrapLink(node, link);
  }
}

function render() {
  const decoded = readDashboardProject(localStorage);
  const project = decoded.project;
  const scroll = { x: window.scrollX, y: window.scrollY };
  const notice = $('#dashboard-notice');

  $('#dashboard-title').textContent = project.title;
  $('#dashboard-status').textContent = statusText(decoded);
  notice.hidden = decoded.source === 'saved';
  if (!notice.hidden) $('#dashboard-notice-text').textContent = noticeText(decoded);

  const container = $('#diagram');
  try {
    container.innerHTML = renderProject(project, { interactive: false, linkTargets: true });
  } catch (error) {
    container.innerHTML = '';
    notice.hidden = false;
    $('#dashboard-notice-text').textContent = `The project could not be drawn: ${error.message}`;
    return;
  }
  addLinks(container, project);
  fitDiagram();
  afterPaint(fitDiagram);
  if (typeof window.scrollTo === 'function') {
    try { window.scrollTo(scroll.x, scroll.y); } catch { /* Some embedded browsers disallow programmatic scrolling. */ }
  }
}

$('#refresh').addEventListener('click', () => render());
addEventListener('storage', event => {
  if (event.key === DASHBOARD_STORAGE_KEY || event.key === null) render();
});
addEventListener('pageshow', event => {
  if (event.persisted) render();
});
if (typeof ResizeObserver === 'function') new ResizeObserver(() => fitDiagram()).observe($('#diagram'));

render();
