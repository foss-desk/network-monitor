# Developer Guide — Network Monitor

How this extension works, written for anyone picking up the code (including
future me). Read this first; the source files then explain themselves.

## The one-paragraph version

Every `refresh-interval` ms (default 1500) the indicator reads
`/proc/net/dev`, compares each interface's counters with the previous read,
and turns the difference into bytes/second. Those rates update the panel
labels, feed the graphs, and are accumulated into a JSON history file.
Everything else — quotas, alerts, the speed test, the dashboard — is built
on top of that single polling loop. There are no subprocesses, no external
tools and no telemetry; all HTTP goes through libsoup (`Soup.Session`).

## Module map

| File | Responsibility |
|------|----------------|
| `extension.ts` | Entry point only. `enable()` creates the indicator and adds it to the panel (position from settings); `disable()` destroys it. Nothing is created in a constructor. |
| `indicator.ts` | The panel button and the polling loop. Owns the `StatsManager`, the dashboard and the speed-test page; handles quotas, alerts, scheduled tests, power state and the panel labels. |
| `dashboard.ts` | The menu's main page: info cards (connection, VPN, IPs), the quality probe, the focused-app bar and the traffic graph with its three tabs. |
| `graph.ts` | Cairo drawing: `ActivityGraph` (live wave / 7-day / monthly bars) and `MiniGraph` (the panel sparkline). |
| `speedtest.ts` | speedtest.net client: server list, latency (ping/jitter/loss), throughput measurement. Pure logic + Soup; no UI. |
| `speedtestPanel.ts` | The speed-test page: server picker, live graph, results, verdict card, history list. |
| `network.ts` | Stateless helpers: `/proc` parsers, per-interface deltas, sysfs hardware check, NetworkManager Wi-Fi lookup, per-process connection scan, one shared `fetchText`. |
| `stats.ts` | History persistence: load/save `stats.json`, daily/monthly/app totals, billing-cycle math, quota data, speed-test results, CSV/JSON export and import. |
| `format.ts` | `fmtSize` / `fmtSpeed` and the byte constants. Pure functions, no GNOME imports — like the parsers in `network.ts` and the date/cycle helpers in `stats.ts`, this is what the unit tests cover. |
| `compat.ts` | Shell-version shims (currently: `St.BoxLayout` `vertical` vs `orientation`). |
| `prefs.ts` | The preferences window (separate process, Adwaita). Only place Gtk/Adw may be imported. |

Rule of thumb: the shell process (`extension.ts` and everything it imports)
must never import Gtk/Gdk/Adw; the prefs process must never import
Clutter/Meta/St/Shell. The imports at the top of each file show which side
it lives on.

## The polling loop (indicator.ts `_tick`)

1. Read `/proc/net/dev` asynchronously. A slow read never overlaps the next
   tick (`_reading` flag).
2. `parseNetDev` turns the file into per-interface `{rx, tx}` counters.
3. `trafficDelta` compares with the previous snapshot **per interface**.
   This is deliberate: comparing summed counters would invent gigabytes of
   traffic whenever an interface appears, disappears or resets. A gap
   longer than a few intervals (suspend/resume) is also discarded.
4. Which interfaces count: the monitored-interface setting if set;
   otherwise all *hardware* interfaces (sysfs has a `device` link —
   tunnels, bridges and veths don't, and their traffic already passes
   through a hardware interface, so counting them would double-count).
   If no hardware interface exists (some VMs), everything but loopback
   counts.
5. Rates = delta / elapsed seconds. They update the labels, are pushed to
   the dashboard graph and the panel sparkline, and the byte deltas go to
   `StatsManager.update()` plus the focused-app attribution.

The timer is a plain `GLib.timeout_add`; on battery (UPower) the interval
triples when the power-saver setting is on. All timers and signal handlers
are removed in `_releaseResources()`, which runs on destroy — the
extension is destroyed and recreated on every screen lock, so anything
leaked here leaks once per lock.

## History (stats.ts)

`~/.local/share/network-monitor/stats.json`:

```json
{
  "daily":    { "2026-12-04": { "rx": 123, "tx": 456 } },
  "monthly":  { "2026-12":    { "rx": 123, "tx": 456 } },
  "appUsage": { "2026-12":    { "Firefox": 789 } },
  "speedTests": [ { "ts": 1796000000, "server": "…", "pingMs": 12,
                    "downMbps": 92.4, "upMbps": 38.1 } ]
}
```

- Loading is async; traffic counted before the load finishes is buffered
  (`_pending`) and applied afterwards, so an unlock never loses or
  double-counts the first seconds.
- Saves are dirty-flagged and flushed every 60 s and on disable. An
  unreadable file is moved to `stats.json.bad` instead of being
  overwritten.
- Pruning keeps 62 days of daily entries and rebuilds `monthly` from them,
  so the two can never disagree.
- **Billing cycle**: `cycleRange(startDay)` returns the `[start, end)` of
  the cycle containing today. With `startDay = 1` this is exactly the
  calendar month. Cycle totals are summed from the *daily* entries, which
  is why they stay correct for any start day.

## Quotas (indicator.ts `_checkQuota` / `_notifyQuotaLevel`)

Monthly (over the cycle) and daily quotas share one helper. A quota fires
at 80% and at 100%, once per level per period. The "already notified"
state lives in GSettings (`quota-notified`, `quota-notified-daily`) as
`"<period-id>:<level>"` because in-memory state dies at every screen
lock. If notifications are disabled in prefs, the level is *not* recorded
— enabling them later in the same period still warns.

## The dashboard (dashboard.ts)

- Network info is refreshed when the menu opens, at most every 30 s:
  default route from `/proc/net/route` (IPv6 fallback), VPN by interface
  name patterns, local address via a UDP-connect trick (no traffic is
  sent), public IP via ipify/icanhazip with a captive-portal sanity check.
- Wi-Fi details come from NetworkManager over the **system** bus
  (`GetDeviceByIpIface` → `ActiveAccessPoint` properties). Any failure
  just leaves the basic card text.
- The quality probe times a small HTTPS GET (default
  `https://1.1.1.1/cdn-cgi/trace`, configurable). A non-200 answer counts
  as *no sample*, never as a fast result. The first request of each
  menu-open is a warm-up (TLS handshake) and is discarded; a generation
  counter stops a stale warm-up from probing for a reopened menu.
- The app bar shows the focused application (set by the indicator via
  `Meta.WorkspaceManager`) and, after a scan, its open-connection count.
  The scan matches socket inodes from `/proc/net/{tcp,udp}*` against
  `/proc/<pid>/fd` symlinks. It counts *connections* because the kernel
  does not expose per-process byte totals to unprivileged readers —
  the code says so, and so does the UI's wording.

## The speed test (speedtest.ts + speedtestPanel.ts)

Phases: pick server (nearest list, lowest ping of the first few, or a
manual/region choice) → latency (repeated GETs to `/latency.txt`-style
endpoints; ping = median-ish average, jitter = mean absolute difference,
loss = failures) → download → upload. Throughput counts bytes *as they
arrive* over a fixed window and skips the first second of TCP ramp-up;
leftover requests from a finished phase are cancelled so they can't
compete with the next one. Results (manual and scheduled) are recorded in
`stats.json` (last 10) and the panel shows a live graph, a capability
verdict and the history with per-result deltas.

Scheduled tests (off by default) run from the indicator's 60-second
timer when the configured interval has elapsed; each uses roughly
100 MB, which the setting description and the metadata both disclose.

## Settings

All keys live in `src/schemas/org.gnome.shell.extensions.network-monitor.gschema.xml`
with ranges enforced by the schema. Internal state keys (`quota-notified*`,
`last-public-ip`, `speedtest-last-run`) are settings too — they must
survive screen locks, and GSettings is the simplest durable store the
shell process owns. User data that can grow (history) is *not* in
GSettings; it's the JSON file above.

## Lifecycle rules (the ones reviewers check first)

- Nothing is created or connected in a constructor that needs cleanup;
  setup happens in `enable()` / widget construction, teardown in
  `disable()` / `destroy`.
- Every `GLib.Source` id, signal connection, Soup session and cancellable
  has a matching removal in `_releaseResources()` / the destroy handler.
- No logging except `console.error` for genuine failures (8 call sites).
- The prefs window is async (`fillPreferencesWindow` returns a Promise),
  as required since GNOME 47.

## Building and testing

```bash
make build   # npm ci + tsc + assemble dist/ (schemas compiled, .po → .mo)
make check   # unit tests (gjs): formatting, /proc parsers, deltas, jitter,
             # cycle math, history store, JSON backup round-trip
make test    # nested-shell smoke test with isolated settings/home
make pack    # the extensions.gnome.org zip (runs shexli too, if installed)
make pot     # regenerate the translation template from the compiled JS
```

`make test` on a real machine plus opening the menu, the speed-test page
and the prefs window covers what the unit tests can't: actual shell
behaviour. Shell 50.1 is the version this was last verified on
(Ubuntu 26.04, nested `--devkit` session).

## Translations

Strings are extracted from the *compiled* JS (`make pot`), because
xgettext has no TypeScript parser. `po/bn.po` is the Bengali translation;
add a language by copying the `.pot` to `po/<lang>.po` and translating —
the build picks up every `po/*.po` automatically.
