# Custom CSS guide

Theme CSS is plain CSS stored with each theme in the project under **Diagram settings → Manage themes → Edit**. Only the active theme's CSS is applied. It affects the editor and the dashboard, and is not written into exported SVG or PNG files. The page allows inline styles so your rules can take effect.

## How it is applied

Atlas injects the active theme's text into a `<style id="project-css">` element in the page head. It is rebuilt whenever the project changes or a different theme is activated, so edits appear immediately. Because it is project data, themes are saved with browser autosave, included in the saved project ZIP, and sent to Atlas by the server autosave.

Use stable selectors from the editor and dashboard markup:

- `.stage` — the canvas area behind the diagram
- `#canvas` — the editor's scrolling canvas
- `#diagram` — the dashboard diagram container
- `.svg` / `svg` — the rendered diagram
- `.topbar`, `.brand`, `.inspector`, `.rail` — editor chrome
- `.dashboard-notice` — dashboard notice banner

Prefer low-specificity rules and avoid `!important` unless you need to override a built-in rule.

## Examples

Tint the editor canvas:

```css
.stage { background: #101820; }
```

Give the dashboard diagram a soft rounded frame:

```css
#diagram svg { border-radius: 14px; box-shadow: 0 20px 60px #0008; }
```

Hide a piece of editor chrome you do not use:

```css
.inspector .help { display: none; }
```

Highlight a theme-specific element:

```css
.diagram.theme-light .topbar { background: #eef2f8; color: #17212b; }
```

## Device card backgrounds

Each device is a `<g data-device="…">` element in the inline diagram SVG, and its card background is the first `<rect>` inside that group. Use `:first-of-type` so you do not restyle the network and service tiles inside the card:

```css
/* Every device card */
g[data-device] > rect:first-of-type {
  fill: #1b2430;
  stroke: #55d6c9;
  stroke-width: 2;
}
```

Target one device with the ID from `project.json` (for example `dev-storage`):

```css
g[data-device="dev-storage"] > rect:first-of-type {
  fill: #2a1f3d;
}
```

The same rule works in the editor and the dashboard because both render the diagram as inline SVG. The theme sets the default `fill` and `stroke` as attributes, and these CSS declarations override them. Device IDs are stable in the project, so the rule survives renames and moves. Use the browser element inspector if you are not sure which card is which, or open the saved project ZIP and read `project.json`.

## Service tiles and hardware panels

Linked and unlinked apps render as `<g data-service="…">`. The tile background is the first `<rect>`; the logo plate, when present, is another `<rect>` inside the same group:

```css
/* All service tile backgrounds */
g[data-service] > rect:first-of-type {
  fill: #16233a;
  stroke: #55d6c9;
  stroke-width: 2;
}

/* Service logo plate */
g[data-service] > rect:not(:first-of-type) { fill: #f8fafc; }
```

A device with two or more hardware facts gets a panel `<rect>` with `rx="7"` and a `stroke`. The device logo plate also uses `rx="7"`, but it has no `stroke`, so include that attribute to target only the panel:

```css
g[data-device] > rect[rx="7"][stroke] {
  fill: #2a1f3d;
  stroke: #a78bfa;
  stroke-width: 2;
}
```

With only one hardware fact there is no panel rectangle, so this rule has nothing to style.

## Group containers and network nodes

Groups after the first render an inset `<rect rx="8">` inside the device card. Network nodes use `<g data-network="…">`:

```css
/* Group inset panel */
g[data-device] > g > rect[rx="8"] { fill: #1b2430; stroke: #55d6c9; }

/* Network node background and icon backdrop */
g[data-network] > rect:first-of-type { fill: #16233a; stroke: #55d6c9; }
g[data-network] > rect:nth-of-type(2) { fill: #55d6c9; fill-opacity: .2; }
```

## VLAN chips

VLAN chips are plain `<g>` elements with no data attribute. They use a background rect with `rx="6"`, a thin color stripe with `rx="1.5"`, and a text label:

```css
svg > g:not([data-device]):not([data-network]) > rect[rx="6"] {
  fill: #1b2430;
  stroke: #55d6c9;
  stroke-width: 2;
}
svg > g:not([data-device]):not([data-network]) > rect[rx="1.5"] { fill: #f0a36a; }
svg > g:not([data-device]):not([data-network]) > text { fill: #ffffff; font-size: 14px; }
```

Because VLAN groups have no data attribute, target one by position if needed:

```css
svg > g:not([data-device]):not([data-network]):nth-of-type(4) > rect[rx="6"] {
  fill: #2a1f3d;
}
```

## Device name text

Inside a device card, the role line is the first direct `<text>` child and the device name is the second:

```css
/* Every device name */
g[data-device] > text:nth-of-type(2) {
  font-size: 34px;
  font-weight: 800;
  font-family: "Inter", system-ui, sans-serif;
  fill: #ffffff;
}

/* One device, by its ID from project.json */
g[data-device="dev-storage"] > text:nth-of-type(2) { font-size: 40px; }
```

The renderer computes the name's size, wrapping, and card header height in JavaScript (`nameGeometry()` in `model.js`). CSS changes only the visual size and does not reflow the card, so a large increase can overlap the network label or clip. For a permanent larger size that fits correctly, change `nameGeometry()` instead.

## Dashboard link hover

On the dashboard, apps with a link are wrapped in `<a class="service-link">`. Hovering or keyboard-focusing the link highlights the first `<rect>` inside the service tile. Change that border like this:

```css
.diagram a.service-link:hover > g > rect:first-of-type,
.diagram a.service-link:focus-visible > g > rect:first-of-type {
  stroke: #ff4d6d;
  stroke-width: 4;
}
```

Target one app with its service ID from `project.json`:

```css
.diagram a.service-link:hover > g[data-service="svc-atlas-a-0"] > rect:first-of-type {
  stroke: #ffd166;
  stroke-width: 3;
}
```

Remove the highlight entirely:

```css
.diagram a.service-link:hover > g > rect:first-of-type,
.diagram a.service-link:focus-visible > g > rect:first-of-type {
  stroke: none;
}
```

The built-in rule uses `stroke: var(--diagram-accent)` and `stroke-width: 2.5`, based on the diagram theme, so these declarations override both hover and keyboard focus. This only affects the live dashboard; links and CSS are omitted from SVG/PNG exports.

## Safety and limits

- CSS is limited to 20,000 characters per theme and 120,000 across all themes.
- Only CSS text is injected; scripts and HTML are not accepted.
- Content-Security-Policy still blocks remote scripts, frames, and external stylesheets. Use inline rules and same-origin or `data:` images only.
- Custom CSS cannot reach into exported SVG/PNG files. Those exports contain only the diagram markup, without links, favicons, app branding, or CSS. The active theme's background image (or today's random pick) is drawn into the exported SVG when **Background placement** includes the diagram, but CSS is not.

If a rule appears to do nothing, check the selector in your browser's element inspector and confirm you are editing the project you have open. If a rule breaks the layout, remove it or use undo (`Ctrl/Cmd+Z`) to restore the previous CSS text.
