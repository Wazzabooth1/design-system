# Booth Homelab design spec

The shared look and feel for Warren's self-hosted apps. Every new app follows this. Existing apps move to it when they're next given UI work.

> **For Claude:** read this file before building or changing any UI in one of Warren's apps. Use the files in this repo rather than re-creating them, and never edit an app's copy under `ds/`. Change the repo and run `ds-sync.sh` instead. Section 14 is the checklist.

## 1. Principles

1. **Quiet chrome, loud data.** Neutrals do the structure. Colour is only for meaning: the accent says "this app / this is active", status colours say OK, in progress, look at this, broken.
2. **Dark first, light equal.** Dark is the default. Light follows the device unless the user picks one, and every screen is checked in both.
3. **One way to do each thing.** One button per role, one badge per status, one empty state. No page-specific one-offs.
4. **Phone width is a real target.** Everything works at 375px with no sideways scroll. The sidebar becomes a bottom nav under 760px.
5. **Use the whole screen.** `.content` fills the width beside the sidebar on any monitor — no left-parked column. Lists, grids and side panels stretch; only add `.content-narrow` for text-heavy pages like settings forms. (The Design studio can centre pages at 1280px for every app or for one. That's its switch to flip, never an app's own CSS.)
6. **Calm motion.** 150ms fades. Nothing bounces. Live data updates in place.
7. **Plain words.** UK English, sentence case, say what happened ("Tower has less than 100 GB free"), not "Error 507".

## 2. What's in the repo

| Path | What it is |
|---|---|
| `css/tokens.css` | Colours, type, spacing, radii, chart colours, the self-hosted Inter font. Category, theme and mode switching. |
| `css/components.css` | Base styles, the app shell, every component, the app switcher, wall/TV mode and control tiles. |
| `css/tablet-components.css` | The components again, in plain CSS for old browsers. Edit this one; `tablet.css` is built from it. |
| `tools/make-tablet.py` | Builds `ds/css/tablet-tokens.css` and `ds/css/tablet.css` in each app on every sync (see section 9). |
| `js/ds.js` | Theme (`dsTheme`), mode (`dsMode`), toasts (`dsToast`), Copy buttons (`dsCopy`), icons (`dsIcon`), the app switcher. No dependencies. |
| `js/chart-palette.js` | `dsChart()`: chart colours read live from the tokens, for any charting library. |
| `js/drawings.js` | `dsDrawing()`: drawings that show a live reading, such as a hard drive with its temperature (section 7a). |
| `glyphs/icons.svg` | All glyphs as one sprite. |
| `fonts/` | Inter (variable weight). Apps never load Google Fonts. |
| `apps.json` | Every homelab app: name, URL, category, glyph. Feeds the app switcher, the links page and the icon generator. |
| `brand/<app>/` | Each app's home screen icons and web app manifest (made by `tools/make-icons.py`). |
| `templates/` | `starter.html` (a new app's first page, everything wired up), `settings.html` (its Settings page) and `CLAUDE.md` (drop into a new app's repo). |
| `preview.html` | Every component on one page, with category, theme and mode switches. |
| `preview-app.html` | A made-up but complete app page (menu, table, side panel). The Design studio previews layouts on it. |
| `tools/ds-sync.sh` | Installs into an app, syncs it, and runs nightly. |
| `tools/ds-lint.py` | Checks an app's UI against this spec (hard-coded colours, sizes and radii, status colours used as decoration, looping animation, undefined classes, emoji, shell, accent-coloured words). It reads the static folder plus `../templates` and a React app's `../src` (`.jsx`/`.tsx`, inline styles included), and its server code for direct calls to other apps (`api-bypass`, see API.md). `ds-lint <static dir>`, or `ds-lint --all` on the Proxmox host. Exceptions need `/* ds-lint: allow - reason */` on the line. |
| `tools/ds-fix.py` | The mechanical half: swaps hard-coded sizes, radii, fonts, shadows and exact-match colours for tokens and prints every change. Judgement calls are left for a person. `--legacy <glob>` for pages old browsers show (no color-mix; keeps a plain fallback first). |
| `js/ds-api.js` | The shared **API** section for every app's Settings (keys other apps use, apps this one talks to). |
| `server/` | `ds_api.py` (Python) and `ds-api.cjs` (Node): app-to-app API keys. See [API.md](API.md). |
| `tools/switchboard/` | The patch that adds the Design system page to Switchboard. |

## 3. Categories

Set once per app on `<html data-category="…">`. The accent, buttons, focus rings, active nav and progress bars all follow it.

| Value | Accent | Apps |
|---|---|---|
| `media` | `#F5B82E` amber | Media finder, BookHound, TubeYard, Encore-style apps |
| `network` | `#3B82F6` blue | Switchboard, Offsite, Proxmox manager |
| `home` | `#22C55E` green | WarrDash, Home Assistant panels, iPad frame |
| `monitoring` | `#A855F7` purple | servermonitor |
| `dev` | `#EC4899` pink | n8n and automation tools |
| `tools` | `#14B8A6` teal | Wine Tracker, shopping list, links |

Two accent tokens, two jobs. `--accent` is for fills, borders and rings, with `--accent-fg` for the words on top. `--accent-text` is for accent-coloured **words, links and small icons**: the same colour in dark mode, darkened in light mode, because amber or teal on white can't be read. `color: var(--accent)` is always wrong (`ds-lint` says so).

The app icon and name tell apps apart within a category. The colours match the links page.

## 4. Status colours

`--ok` green, `--info` blue, `--warn` orange, `--bad` red. Use them through `.badge`, `.banner`, `.progress` and `.toast`. Never use a status colour for decoration, and never use the accent to mean a status.

## 5. Layout shell

```html
<div class="app">
  <aside class="sidebar">…brand, .nav-link items…</aside>
  <div class="main">
    <header class="topbar">…</header>
    <main class="content">…</main>
    <nav class="bottom-nav">…same 3–5 top items…</nav>
  </div>
</div>
```

Mark the current page with `aria-current="page"` on both the sidebar link and the bottom-nav link.

### Top bar

Every app's top bar reads the same, left to right: page title, `.spacer`, the app's own buttons (Refresh, Sign out), the app switcher, the light/dark button. The last two are always hard against the right edge.

```html
<header class="topbar">
  <strong>Page title</strong>
  <div class="spacer"></div>
  <button class="btn btn-ghost btn-sm">Refresh</button>
  <div data-ds-switcher></div>
  <button class="btn btn-ghost btn-icon" aria-label="Switch theme" onclick="dsTheme.toggle()">…moon…</button>
</header>
```

All of them are direct children of `.topbar`, never inside a wrapper. `ds.js` enforces this: it lifts a wrapped switcher out, adds a missing spacer or light/dark button, and `components.css` fixes the order. `ds-lint` still reports it, so fix the page too. A React app leaves the light/dark button out and lets `ds.js` add it.

Opened from an iPhone's home screen, the page runs under the status bar. `components.css` allows for it: inside `<body>`, `--topbar-h` already includes that strip. Anything stuck below the bar uses `var(--topbar-h)` and never adds `env(safe-area-inset-top)` on top; an app's own full-screen layer uses `var(--safe-top)`. Never give `.topbar` a `padding` shorthand in an app's CSS.

### Side panel (live activity)

Anything that keeps updating while you use the rest of the app (a downloads queue, what's playing on the wall panel, a running job) lives in the **side panel**, not in the page: right-hand side, 360px wide (`--panel-w`), sticky under the top bar with its own scroll. The Design studio can move it left or below the page. Media finder's Downloads panel is the reference.

```html
<div class="main">
  <header class="topbar">…</header>
  <div class="workspace">
    <main class="content">…</main>
    <aside class="side-panel" aria-label="Downloads">
      <div class="side-panel-head"><h2><svg class="icon">…</svg>Downloads</h2></div>
      <div><div class="side-group-title">Now <span>2</span></div>…</div>
    </aside>
  </div>
  <nav class="bottom-nav">…</nav>
</div>
```

- Shown from 1200px wide. Narrower, the panel hides and the same content moves to its own page (a bottom-nav item) or the top of the main page, wrapped in `.narrow-only` so it never appears twice.
- One side panel per app. Group its contents with `.side-group-title`; controls for what's in it (pause, stop, cancel) sit right there with it.
- The page's main job never goes in the side panel. It's for watching and nudging things that are already happening.
- Hidden in wall and TV mode; `.narrow-only` copies show instead.

## 6. Components

Side panel (`.workspace` + `.side-panel`, see section 5), card (`.card`, `.card.tight`, `.card.link`), stat tile (`.stat`), buttons (`.btn`, `.btn-primary`, `.btn-ghost`, `.btn-danger`, `.btn-sm`, `.btn-icon`), badges (`.badge.ok|info|warn|bad|accent`), forms (`.field`, `.input`, `.select`, `.textarea`, `.search`, `.switch`, `.combo`), tabs (`.tabs` + `.tab[aria-selected]`), table (`.table-wrap` + `.table`), progress, banner, empty state, media tiles (`.media-grid` + `.media-tile` + `.media-art`, add `.square` for albums and audiobooks), list rows, toasts, skeletons. See `preview.html` for markup.

Any list of more than about ten choices is a type-to-find box (`.search.combo` + `.combo-list`), not a `<select>`: a few letters narrow it, arrows and Enter or a tap choose, likeliest choices first. The app picker in `js/ds-api.js` is the pattern.

Only one `.btn-primary` per view: the main thing the page is for.

## 6a. Settings pages

Every app's Settings is the same page: an index of sections on the left, one section open at a time on the right. On a phone the index is the page and a tap opens a section, with Back. `ds.js` builds all of that from this markup (whole page in `templates/settings.html`):

```html
<div class="page-header"><div><h1>Settings</h1></div></div>
<div data-ds-settings>
  <section data-section="downloads" data-title="Downloads" data-icon="download" data-sub="Quality and clean-up">
    <div class="setting-list">
      <div class="setting">
        <div class="setting-text"><label for="q">Best quality</label><p>One short line, only if the name isn't enough.</p></div>
        <select class="select" id="q">…</select>
      </div>
    </div>
  </section>
  <section data-section="account">…</section>
  <section data-section="api"><div data-ds-api></div></section>
</div>
```

- **Order:** what the app is for first, most-changed at the top; then `alerts`, `connections`, `ai`, `people`; then always `account`, then `api` last. Those six names bring their own title, icon and line. Don't rename them.
- **Three to eight sections.** Fewer than five settings between two sections means they are one section.
- **One row per setting** (`.setting` in a `.setting-list`): name on the left, control on the right. A switch for on/off, never a select with On and Off.
- **Saving:** switches, selects and single boxes save as soon as they change and say Saved in a toast. Things that only make sense together (a mailbox and its password, a new key) are a form in a `.card` with one button that says what it does. Never both for the same setting, and never two Save buttons that save the same thing.
- **Words:** follow the wording rules below. Longer how-to goes in a closed `<details>`. Facts nobody can change don't belong here, unless they say whether something is working (then a badge).
- **Needs attention:** `data-flag="Not set up"` on the section shows it in the index.
- **Account** has the password (if the app has its own), signed-in devices and Sign out. Sign out isn't in the page header.
- Link into a section with `data-section-go="ai"`, `dsSettings.open('ai')` or `?section=ai`.
- Content that arrives later goes in a box inside the section, so the section itself is never redrawn.
- The app's side panel hides while Settings is open, so sections get the full width.

### Wording

These rules cover every word an app shows: pages, dialogs, empty states, errors, toasts, phone alerts, emails and sign-in pages, not only Settings.

An app reads like a business product: neutral, precise and the same in every app. No jokes, slang, asides or chat ("pings", "kit", "goes for good", "have a look"). An app doesn't speak as "I" or "me". The one exception is Skynet's spoken answers, where character is the point; its pages still follow these rules.

- **Titles and labels** are short nouns or plain instructions in sentence case: "Weight increase", "Start with Windows". No questions, no full stop.
- **Section line** (`data-sub`): a noun phrase saying what's inside, eight words at most, no full stop: "Schedule and test server".
- **Hint:** one sentence, two at most, ending in a full stop. Say what the setting does or what follows from it, not how it feels.
- **Contractions** only in negatives ("can't", "isn't"). Not "it'll", "you've" or "who's".
- **Buttons** start with a verb and name the thing when there could be doubt: "Save key", "Send test alert", "Sign out".
- **Copy buttons** call `dsCopy(text, 'Link copied')`, never `navigator.clipboard`: browsers only offer that on https, and most apps are opened at an `http://` address at home. One press copies. Never ask anyone to press Ctrl+C.
- **Toasts** say what happened, no full stop when it's one phrase: "Saved", "Key removed", "Test alert sent".
- **Empty states** name what's missing, then what fills it: "No requests yet" / "Titles requested from Search appear here."
- **Errors** say what failed, then what to do: "Couldn't load the layout. Try again." Never "Oops", "Something went wrong" or "That didn't work".
- **Never drop a warning** about privacy, cost or permanent deletion to make a line shorter.

One word for one thing:

| Use | Not |
|---|---|
| Add / **Remove** (taken off a list, nothing else lost) | Forget, take off |
| Create / **Delete** (gone permanently) | Make, bin, goes for good |
| **Restore** | Put back, bring back |
| **Alerts** (to a phone), **Test alert** | Pings, notifications, reminders |
| **People** | Users |
| **Address** | URL, link |
| **Not responding** | Not answering, down |
| **Needs attention**, **Not set up** | Needs a look |
| **Select** | Tap, click, press, pick, tick |
| **Sign in** | Log in, login |
| **Couldn't** (load, save, reach) | Wouldn't, can't get, didn't manage to |
| **Approve / Decline** | Say yes, turn away, OK it |
| **Continue**, **Resume** | Carry on |
| **Immediately**, **Automatically** | Straight away, by itself |
| **No results** | Nothing matches that |
| **On / Off**, **Connected / Not connected** | Live, linked up |

Lines every app shares, word for word:

| Where | Words |
|---|---|
| Wrong sign-in | Incorrect username or password |
| Too many sign-in attempts | Too many attempts. Wait 15 minutes. |
| Not signed in | Sign in to continue |
| Bad request | The request wasn't valid |
| Account section line, no password in the app | Your sign-in on this device |
| Sign-out row | **Signed in on this device** / Sign out if other people use this device. / Sign out |
| Test alert row | **Test alert** / Sends a test alert to your phone. / Send test alert |
| Saved secret, hint under the box | Leave blank to keep the current one. |
| Saved secret, inside the box | Leave blank to keep |
| New password | At least 10 characters. |
| AI key order | Keys are tried from the top down. If one fails, the next is used. |
| AI key address | Leave blank for a key issued by Anthropic. |
| AI key privacy | Whoever runs this address can read what is sent through it: (list what's sent). |
| AI key toasts | Key works / Key moved to the top / Key turned on / Key turned off / Key removed / Key added to the end of the list |

## 7. Icons

```html
<svg class="icon"><use href="/ds/glyphs/icons.svg#search"/></svg>
```

Stroke icons on a 24px grid, `currentColor`. Sizes: `.icon.sm` 14px, default 18px, `.icon.lg` 22px. Add new glyphs to the sprite in this repo, never inline in an app.

## 7a. Drawings

`dsDrawing(kind, {...})` in `js/drawings.js` draws a real thing with its live reading on it. There are two: `ring` (a gauge) and `drive` (a hard drive whose platter is the gauge). Options are listed at the top of the file, and `preview.html` shows every state. Drive fans is the reference.

- **A drawing has to show a live reading.** If it would look the same with the data taken away, use a glyph or nothing.
- **Only for the page's main subject**, such as drives on a drives page. Never as decoration, in empty states or beside headings.
- The reading is in the drawing as text, and its status is in a badge next to it. The ring's colour never says it alone.
- Names, serial numbers and sizes go under the drawing as normal text, never squeezed onto it.
- Drawings don't move (principle 6). The reading updates in place.
- Need another one (a fan, a server)? Add it to `js/drawings.js` when a page needs it, built from the same parts and tokens, and show it in `preview.html`.
- Not available to old tablets (section 9). Show the number in a stat tile there.

## 8. App switcher

Put `<div data-ds-switcher></div>` in the top bar and `data-app="<app id>"` on `<html>`. It reads `apps.json` (synced into `ds/`) and shows every app grouped by category, with the current one highlighted. When an app is built, add it to `apps.json` and run `python3 tools/make-icons.py <app id>`. The links page (http://192.168.1.138, LXC 138) is built from the same file, so the app shows up there too after the nightly sync (or run `ds-sync --all` on LXC 138 to see it straight away). Remove an app from `apps.json` when it's retired.

### Shared layout (Design studio)

Where the common controls sit is decided once, for every app, in the **Design studio** (Switchboard → Design studio), and stored as `--ds-*` values in `tokens.css`. `ds.js` reads them and moves things into place, so apps never hard-code it:

- `--ds-switcher`: app switcher in the top bar (right or left), at the bottom of the sidebar, or off.
- `--ds-settings`: Settings in the menu, or pinned to the bottom of the sidebar.
- `--ds-settings-mobile`: Settings in the phone bottom bar, or a gear at the top right.
- `--ds-theme-toggle`, `--ds-nav-labels`: show or hide.
- `--ds-nav`: the menu as a sidebar, an icon rail (icons only, names on hover) or tabs along the top. Desktop only; phones keep the bottom bar.
- `--ds-width`: pages fill the screen, or stop at 1280px in the middle.
- `--ds-panel` and `--panel-w`: side panel right, left or below the page, and how wide it is.
- `--density`: 0.75 compact, 1 normal, 1.25 roomy. It scales `--s1` to `--s7`, so anything spaced with those tokens follows. Wall and TV mode ignore it.

For this to work an app only has to follow the shell in section 5: the switcher `<div data-ds-switcher>` in `.topbar`, and the Settings link marked with `href` containing `settings` or `data-nav="settings"`. Don't restyle or move these yourself.

**One app on its own.** Any studio setting can be overridden for a single app. The studio writes them to the "Per-app overrides" part of `tokens.css` as `:root[data-app="<app id>"] { … }`, which is why `data-app` on `<html>` has to match `apps.json`. Never write that part by hand, and never copy an override into the app's own CSS.

**Trying a draft on a real app.** The studio's "Try it on" button opens an app with `#ds-draft=…` on the address. The app's copy of `js/try.html` hands it to `ds.js`, which applies it in that browser tab only and shows a bar with a Stop button. Nothing is saved or published.

### App version

Every app shows its version in small text at the bottom of the sidebar (bottom of the page on phones; hidden in wall and TV mode), e.g. `v82 · 9 Dec 2026`, with the build, commit and design system version on hover. If the app keeps a real version number (a `VERSION` file, or `## 2.20.0` as the top heading of `CHANGELOG.md`) that's shown; otherwise the build number, which is the app repo's commit count. `ds-sync` writes it to `ds/APP_VERSION` and installs git hooks that rewrite it after every commit, pull or checkout, so it's never stale and never needs bumping by hand. `ds.js` draws it; apps add nothing. Apps not in git show the date their pages last changed.

## 9. Wall and TV mode

`<html data-mode="wall">` for touch panels (iPad frame, magic mirror) and `data-mode="tv"` for across-the-room screens (the LG TV dashboard). Or open any app with `?mode=wall` / `?mode=tv` (remembered on that device; `?mode=normal` clears it). Modes scale the whole type and spacing scale, hide the sidebar and bottom nav, grow buttons to 56px and give TV a heavy focus ring for the remote. Use `.tile-grid` + `button.tile[aria-pressed]` for big square controls (lights, scenes, appliances).

### Old tablets

The iPad 4 can't read `color-mix()`, `min()` or variable fonts, so it gets its own build: link `/ds/css/tablet.css` (tokens and components) or `/ds/css/tablet-tokens.css` (tokens only) instead of the normal two. Both are worked out from `tokens.css` on every sync: dark theme, wall mode, plain values, plus `--ok-soft`/`--ok-line` (and info, warn, bad), `--veil` and `--surface-veil`. Wall mode has its own text sizes, spacing and radii, so the tablet build scales them by however far the Design studio has moved the normal ones. If wall mode's or the normal default sizes are redrawn, update `BASE` in `make-tablet.py`.

## 10. Charts

Use `dsChart().series` in fixed order: series 1 is always the same entity, and a filter that hides one never repaints the rest. Six series at most; the rest fold into "Other" or small multiples. Never two y-axes. Text on charts uses `--text`/`--muted`, never a series colour. In light mode three of the colours sit under 3:1 on white, so charts always carry direct labels or a table view. Status colours are for status, not series.

## 11. Icons and installing to a phone

`tools/make-icons.py` draws each app's glyph on its category colour (the same family look as the links page) and writes PNGs plus a manifest. `templates/starter.html` has the head tags that make an app open full screen from the home screen.

## 12. Using it in an app

Register once. This syncs now, adds the app to `/etc/ds-sync.d/` and installs a nightly job (19:43) that pulls changes:

```bash
curl -fsSL https://raw.githubusercontent.com/Wazzabooth1/design-system/main/tools/ds-sync.sh \
  | bash -s -- --install /opt/<app>/static <category> <app id>
```

Then start from `templates/starter.html` and copy `templates/CLAUDE.md` into the app. App-specific CSS goes in the app's own stylesheet, after the system's, and uses tokens (`var(--surface)`, `var(--s4)`) rather than raw values. Switchboard's **Design system** page lists every registered app, shows which are behind the repo, and updates them on demand.

## 13. App-to-app API

Every app has an API other apps can call with keys, and a **Settings → API** section to make, see and revoke them and to connect to other apps. Use `server/ds_api.py` or `server/ds-api.cjs` and `js/ds-api.js`; never hand-roll key handling. Full details and wiring in [API.md](API.md).

## 13a. Logins

Every app needs a login (Warren's rule), with one shared homelab password whose plain text lives only on the Storage Box (`Secrets/homelab-app-login.txt`). Apps store just its PBKDF2 hash (`pbkdf2_sha256$<iterations>$<salt hex>$<hash hex>`) and a signed session cookie (30 days, HttpOnly, SameSite=Lax).

- Sign-in page: copy `templates/login.html` into the app's static dir and fill in its placeholders. Don't design a new one.
- Single sign-on (Authentik) comes first, the homelab password is the fallback: use `server/ds-sso.cjs` (Express) or `server/ds_sso.py` (FastAPI, http.server) and set `SSO_URL` in the page. Only members of `homelab-admins` get in. Sign out goes to `<login page>?local=1`, or it would sign straight back in.
- Opening an app always asks for the passkey, even with an old session (Warren's rule, 23 Dec 2026). The SSO library does it: it goes by the page the visit came from, so don't send `Referrer-Policy: no-referrer` (use `same-origin`). In `ds-sso.cjs` pass `cookie: '<session cookie name>'`; apps other people use with the password pass `shared=True` in `ds_sso.py`.
- Everything under `/api` needs a session **or** an app-to-app key (`dsapi.keyed(request)` / `req.dsKey`); `/api/ds/*` is guarded by the library with the app's `is_logged_in`.
- Pages a wall screen, tablet or TV loads (display-only, read-only) may stay open on the LAN, but nothing that changes settings or data. List them in the app's code where the login check lives.
- Callers that can't send a key yet get a narrow, temporary exemption (one method, one path, one address) with a comment saying when it goes.
- A Sign out button lives in Settings, Account.

## 14. Checklist before shipping a screen

This applies to **any** UI change, including adding one thing to an existing page: the page you touch comes onto the system.

- [ ] `ds-lint <static dir>` shows no errors for the files you changed
- [ ] Rendered and looked at, not just written

- [ ] Registered with `ds-sync --install`, and listed in `apps.json` (which also puts it on the links page)
- [ ] `data-category` and `data-app` set on `<html>`; app switcher and light/dark button hard right in the top bar, in that order (section 5)
- [ ] Looks right in dark **and** light
- [ ] Works at 375px with no sideways scroll; bottom nav shows on phones
- [ ] Still usable with `?mode=wall` if it'll ever be on a panel
- [ ] Only tokens, no hard-coded colours, spacing or fonts
- [ ] One primary button per view
- [ ] Status shown with badges, not coloured text
- [ ] Any drawing shows a live reading and has a `label` (section 7a)
- [ ] Live activity (queues, now playing) is in the side panel, with a `.narrow-only` fallback under 1200px
- [ ] Empty, loading and error states all exist
- [ ] Words are UK English, sentence case, and say what happened
- [ ] Settings follows section 6a: index, one row per setting, saves on change, Account then API last
- [ ] All wording (pages, errors, alerts, emails, Settings) follows 6a: shared lines word for word, no slang or asides
- [ ] Login required (section 13a); display-only pages are the only open ones
- [ ] Calls to other apps go through saved connections, and `ds-lint` shows no `api-bypass`
- [ ] App-to-app API wired in (API.md): `/api/ds/info` answers a key, Settings has the `data-ds-api` section, `api` address in `apps.json`
