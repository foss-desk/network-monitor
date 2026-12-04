<p align="center">
  <a href="https://extensions.gnome.org/">
    <img src="https://img.shields.io/badge/GNOME_Extensions-Submission_Pending-4A86CF?style=for-the-badge&logo=gnome&logoColor=white" alt="GNOME Extensions (new submission pending)" />
  </a>
  <img src="https://img.shields.io/badge/GNOME_Shell-45--50-4A86CF?style=for-the-badge&logo=gnome&logoColor=white" alt="GNOME Shell 45–50" />
  <img src="https://img.shields.io/badge/TypeScript-5.4+-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/License-GPL--3.0-blue?style=for-the-badge" alt="License" />
</p>

<p align="center">
  <img src="assets/logo.png" alt="Network Monitor logo" width="128" height="128" />
</p>

<h1 align="center">Network Monitor</h1>

<p align="center">
  Download and upload speeds in the GNOME Shell top panel, with a menu that
  shows connection details, a traffic graph and your usage history.
  Written in TypeScript; reads <code>/proc/net/dev</code>, no external tools.
  <br />
  <br />
  <a href="#-installation">Install</a>
  ·
  <a href="https://github.com/foss-desk/network-monitor/issues">Report a bug</a>
  ·
  <a href="https://github.com/foss-desk/network-monitor/issues">Request a feature</a>
</p>

---

## Features

- **Panel speeds** — live download (↓) and upload (↑) rates in the top bar; bits or bytes, optional mini graph, optional custom label colours, left/center/right position.
- **Menu dashboard** — connection type and interface, VPN detection (Tailscale, WireGuard, WARP, ZeroTier), local and public IP, Wi-Fi details (SSID, signal, link rate), and a connection-quality badge measured while the menu is open.
- **Graphs** — live wave (last 60 samples; the window follows the refresh interval), a 7-day bar chart and a monthly bar chart.
- **History** — today, this month (or your billing cycle), last month and this session, stored in `~/.local/share/network-monitor/stats.json`. Exportable as CSV, backable-up as JSON.
- **Data quotas** — monthly (billing-cycle aware) and daily caps with notifications at 80% and 100%.
- **Speed test** — built-in test against public speedtest.net servers: pick a server or let it choose by ping; measures ping, jitter, loss, download and upload, shows a live throughput graph and a short "what this connection can do" summary, and keeps the last 10 results. Optional scheduled tests (off by default).
- **Focused-app attribution** — traffic is attributed to the application that is focused at the time. This is an approximation, not per-process accounting; the menu also shows the focused app's open connection count.
- **Battery** — polling slows down on battery power (UPower), and suspend/resume gaps are not counted as traffic.
- **Alerts (opt-in)** — notifications when the connection drops or the public IP changes; both off by default.

## Requirements

| Dependency | Version | Notes |
|------------|---------|-------|
| GNOME Shell | 45 – 50 | Ubuntu, Fedora, Arch, Debian, openSUSE, etc. |
| Node.js | 18+ | Build-time only (npm install) |
| libglib2.0-dev | System | Provides `glib-compile-schemas` |

## Installation

### GNOME Extensions (recommended)
The easiest way to install and stay updated is through the official GNOME Extensions website.

> **Status:** Network Monitor is a new extension (new UUID `network-monitor@mojahid.lunecode.com`) and its extensions.gnome.org submission is pending — this section will link to the live listing once it is approved. The previous version was published as *Internet Speed Meter* ([extension #9828](https://extensions.gnome.org/extension/9828/internet-speed-meter/)); it does not upgrade to Network Monitor automatically. Until the new listing is live, install from source below.

---

### Install from Source

```bash
# Clone the repository
git clone https://github.com/foss-desk/network-monitor.git
cd network-monitor

# Build and install
make install

# Enable the extension
gnome-extensions enable network-monitor@mojahid.lunecode.com
```

> **Note:** On Wayland (default on most distros), you must **Log Out and Log Back In** for the extension and its settings button to appear for the first time.

## Project Structure

```
src/
├── extension.ts       # Entry point: creates/destroys the indicator
├── indicator.ts       # Panel button, polling, quota and alert logic
├── dashboard.ts       # Menu dashboard: network info, quality probe, graph
├── graph.ts           # Cairo traffic graph and the panel sparkline
├── speedtest.ts       # speedtest.net client (Soup, no external tools)
├── speedtestPanel.ts  # Speed test page of the menu
├── network.ts         # /proc parsers, NetworkManager and HTTP helpers
├── stats.ts           # History storage (daily/monthly, quotas, test results)
├── format.ts          # Byte/speed formatting
├── compat.ts          # Shell-version compatibility shims
├── prefs.ts           # Preferences window (Libadwaita)
├── stylesheet.css
├── metadata.json
└── schemas/           # GSettings schema
tests/run.js           # Unit tests for the shell-independent modules
```

All file reads are asynchronous (`load_contents_async`), and the panel labels
are only updated when the text actually changes.

## Build Commands

| Command | Description |
|---------|-------------|
| `make install` | Build, compile schemas, and install to GNOME |
| `make pack` | Generate `.zip` for extensions.gnome.org |
| `make check` | Run the unit tests with gjs |
| `make test` | Run the extension in a nested Wayland shell with its own settings |
| `make logs` | Stream GNOME Shell logs filtered for this extension |

How the code works — the polling loop, the history format, quota and
speed-test logic — is documented in [DEVELOPER.md](DEVELOPER.md).

## License

Licensed under the **GNU General Public License v3.0 or later**.
---

<p align="center">
  By <a href="https://github.com/mojahid2021">MD Mojahid</a>. Bug reports and patches are welcome.
</p>
