# Home Assistant dashboards

One custom card, `custom:booth-dashboard`, draws whole dashboard pages with the design system's own CSS, fonts and
icons. Home Assistant's sidebar, header and menus are left alone, and no theme is needed.

| File | Goes to |
|---|---|
| `booth-dashboard.js`, `booth-dashboard.css` | `/config/www/` |
| `sync-ds.sh` | `/config/shell/` |
| the repo's `css/`, `fonts/`, `glyphs/`, `brand/homeassistant` | `/config/www/ds/`, kept fresh by `sync-ds.sh` |

## Using a page

Each view is a panel view holding one card:

```yaml
type: panel
cards:
  - type: custom:booth-dashboard
    page: home
```

Pages: home, laundry, lights, kids, energy, network, speedtest, adguard, tailscale, equipment, media, players,
proxmox, containers, unraid, games, updates, inventory.

**This repo is public.** Names of people's devices and private addresses stay in Home Assistant, as card options:

| Page | Option |
|---|---|
| `players` | `players: [[media_player id without the domain, name], ...]` |
| `tailscale` | `devices: [[entity prefix, name], ...]` |
| `games` | `link: https://...` for the button |

## Changing the card

1. Edit it here, lint it next to a copy of the design system, and commit.
2. Copy both files to `/config/www/`.
3. Change `?v=` on the `/local/booth-dashboard.js` resource. Home Assistant caches `/local` for 31 days otherwise.

Design changes (colours, spacing, fonts) need none of that: `sync-ds.sh` picks them up overnight, and the card
re-checks the CSS on every load.
New icons are the exception: they show up when `?v=` next changes.

## Nightly sync

`configuration.yaml`: `shell_command: { ds_sync: "sh /config/shell/sync-ds.sh" }`, run by an automation at 19:43
that puts up a notification if it fails.
