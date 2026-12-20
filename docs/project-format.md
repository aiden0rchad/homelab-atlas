# Project format

**File → Save project** downloads schema-version-7 JSON. **File → Import project** accepts schema versions 1 through 6 after strict validation. Version 1 gains automatic layout, versions 1 and 2 gain empty network-logo fields, versions 1 through 3 gain an empty `customLogos` array, versions 1 through 4 gain empty discovery bindings, and versions 1 through 6 gain empty `url` link fields on networks, devices, and services. A valid version-6 project keeps every Docker and Nmap binding, inventory field, uploaded logo, connection, manual rectangle, and revision; only `schemaVersion` changes and empty links are added. Older Atlas versions cannot open schema version 7.

## Top-level fields

| Field | Type | Meaning |
|---|---|---|
| `schemaVersion` | integer | Must be `7` |
| `revision` | integer | Browser conflict/change revision, from 0 through 1,000,000,000 |
| `title`, `subtitle` | string | Diagram heading text, at most 120 characters each |
| `theme` | string | `navy`, `light`, or `midnight` |
| `columns` | integer | Device layout columns, 1–4 |
| `density` | string | `comfortable` or `compact` |
| `layout` | object | Device-card layout mode and saved rectangles |
| `customLogos` | array | Uploaded PNG assets stored with the project |
| `discovery` | object | Stable Docker and Nmap finding bindings |
| `networks` | array | Network node records |
| `vlans` | array | VLAN chip records |
| `devices` | array | Device cards, hardware facts, groups, and services |
| `connections` | array | Directed logical relationships between network/device endpoints |

## Record fields

| Record | Exact fields |
|---|---|
| Network | `id`, `name`, `kind`, `accent`, `icon`, `secondaryIcon`, `url` |
| VLAN | `id`, `name`, `color` |
| Device | `id`, `name`, `role`, `icon`, `accent`, `network`, `url`, `hardware`, `groups` |
| Group | `id`, `name`, `services` |
| Service | `id`, `logo`, `name`, `count`, `url` |
| Connection | `id`, `from`, `to`, `label` |
| Layout | `mode`, `cards` |
| Layout card | `id`, `x`, `y`, `w`, `h` |
| Custom logo | `id`, `label`, `dataUrl`, `background` |
| Discovery | `bindings` |
| Discovery binding | `sourceId`, `key`, `deviceId`, `serviceId` |

An optional `url` holds a complete `http://` or `https://` address of at most 500 characters; an empty string means no link. The dashboard turns linked networks, device headers, and service tiles into links that open in a new tab. Links are project metadata only: they are never written into SVG or PNG exports.

Colors use six-digit hexadecimal values such as `#55d6c9`. A device `icon`, service `logo`, or nonempty network logo field must exist in the bundled catalog or `customLogos`. An empty network `icon` selects the automatic kind-based mark; an empty `secondaryIcon` means no secondary mark. A service `count` must be an integer from 1 through 99.

Custom logo IDs start with `custom-` and use the same safe ASCII ID characters, with a total limit of 64 characters. Labels are trimmed, nonempty text up to 120 characters. `background` is `none`, `light`, or `dark`. `dataUrl` is a canonical `data:image/png;base64,...` value. Raw SVG, remote URLs, blob URLs, extra fields, duplicates, and IDs colliding with catalog or project records are rejected.

`discovery.bindings` maps one stable finding identity to a target. `sourceId` is a safe ID of at most 64 characters and each `(sourceId, key)` pair is unique. Docker keys use `compose:` or `container:` plus a 64-character lowercase SHA-256 digest. Nmap endpoints use `nmap:` plus a digest and require a string `serviceId` belonging to `deviceId`. Nmap hosts use `nmap-host:` plus a digest, target the device itself, and require `serviceId: null`. Other null targets and key/target combinations are rejected.

Raw discovery responses and scan times are not saved. A new Nmap card stores selected canonical IP addresses as hardware facts, and selected endpoint services store their display names, such as `Caddy · tcp/443`. Existing cards are not rewritten. These persisted values can contain private network details.

## IDs and references

Every network, VLAN, device, group, service, and connection needs a unique ID across the whole project. IDs must match:

```text
^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$
```

Connection `from` and `to` values must point to two different existing network or device IDs. VLAN, group, and service IDs cannot be used as connection endpoints.

## Device layout

`layout.mode` is `auto` or `manual`. Automatic layout requires an empty `cards` array. Each manual card ID references one existing device, with no duplicates. A device may be omitted; Atlas places it below the saved cards until its position is saved.

Coordinates are integer diagram units relative to the upper-left of the device region, not browser pixels. `x` and `y` range from 0 through 100,000. Width ranges from 240 through 100,000 and height from 100 through 100,000. Atlas clamps cards to the poster width and treats the rendered content height as the effective minimum.

## Limits

| Item | Limit |
|---|---:|
| UTF-8 import file | 2,000,000 bytes |
| Any text field | 120 characters |
| Any link field | 500 characters |
| Devices | 80 |
| Network nodes | 30 |
| VLAN chips | 30 |
| Connections | 160 |
| Service groups, total | 160 |
| Services, total | 800 |
| Hardware facts per device | 12 |
| Manual card rectangles | No more than the device count |
| Custom logos | 32 |
| Original upload | 2,000,000 bytes; 4096px per side; 16,000,000 pixels |
| Stored custom PNG | 512px per side; 200,000 data-URL characters |
| Custom data URLs, total | 1,200,000 characters |
| Discovery bindings | 1,600 |

The group limit applies to each device array and to the whole project. Each object only accepts the keys listed above. Extra fields are rejected rather than preserved.

## Minimal valid project

```json
{
  "schemaVersion": 7,
  "revision": 1,
  "title": "Small Lab",
  "subtitle": "Fictional example",
  "theme": "navy",
  "columns": 1,
  "density": "comfortable",
  "layout": {
    "mode": "auto",
    "cards": []
  },
  "customLogos": [],
  "discovery": {
    "bindings": []
  },
  "networks": [],
  "vlans": [],
  "devices": [],
  "connections": []
}
```

For a full example with every record type, see [`docs/example.json` on GitHub](https://github.com/aiden0rchad/homelab-atlas/blob/main/docs/example.json). Atlas does not have a separate schema file or a project API endpoint.
