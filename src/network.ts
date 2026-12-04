// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (c) 2026 MD Mojahid <aammojahid@gmail.com>

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Soup from 'gi://Soup?version=3.0';

Gio._promisify(Gio.File.prototype, 'load_contents_async');
Gio._promisify(Gio.DBusConnection.prototype, 'call');
Gio._promisify(Gio.SocketClient.prototype, 'connect_async');
Gio._promisify(Gio.InputStream.prototype, 'read_bytes_async');
Gio._promisify(Soup.Session.prototype, 'send_and_read_async');
Gio._promisify(Soup.Session.prototype, 'send_async');

export const USER_AGENT = 'network-monitor (GNOME Shell extension; +https://github.com/foss-desk/network-monitor)';

const decoder = new TextDecoder('utf-8');

export interface InterfaceCounters {
    name: string;
    rx: number;
    tx: number;
}

export function isCancelled(error: unknown): boolean {
    return error instanceof GLib.Error && error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED);
}

export async function readFile(path: string, cancellable: Gio.Cancellable | null): Promise<string> {
    const [contents] = await Gio.File.new_for_path(path).load_contents_async(cancellable);
    return decoder.decode(contents);
}

export function parseNetDev(text: string): InterfaceCounters[] {
    const result: InterfaceCounters[] = [];
    // The first two lines are column headers.
    for (const line of text.split('\n').slice(2)) {
        const colon = line.indexOf(':');
        if (colon === -1)
            continue;
        const fields = line.substring(colon + 1).trim().split(/\s+/);
        result.push({
            name: line.substring(0, colon).trim(),
            rx: parseInt(fields[0], 10) || 0,
            tx: parseInt(fields[8], 10) || 0,
        });
    }
    return result;
}

// Bytes moved since the previous sample, per interface so that an interface appearing,
// disappearing or restarting its counters never shows up as traffic. Updates `previous`.
export function trafficDelta(previous: Map<string, InterfaceCounters>, current: InterfaceCounters[]): { rx: number; tx: number } {
    let rx = 0;
    let tx = 0;
    for (const counters of current) {
        const before = previous.get(counters.name);
        if (before) {
            rx += Math.max(0, counters.rx - before.rx);
            tx += Math.max(0, counters.tx - before.tx);
        }
    }
    previous.clear();
    for (const counters of current)
        previous.set(counters.name, counters);
    return { rx, tx };
}

// Hardware interfaces have a device link in sysfs; tunnels, bridges and veths do not, and
// counting them as well would count the same traffic twice. PPP is virtual but has no
// hardware counterpart in /proc/net/dev.
export function isPhysicalInterface(name: string): boolean {
    return name.startsWith('ppp') || GLib.file_test(`/sys/class/net/${name}/device`, GLib.FileTest.EXISTS);
}

// Parses /proc/net/route.
export function parseDefaultRoute(text: string): string {
    for (const line of text.split('\n').slice(1)) {
        const [iface, destination] = line.trim().split(/\s+/);
        if (destination === '00000000')
            return iface;
    }
    return '';
}

// Parses /proc/net/ipv6_route: destination, prefix length, ..., interface last.
export function parseDefaultRoute6(text: string): string {
    for (const line of text.split('\n')) {
        const fields = line.trim().split(/\s+/);
        if (fields.length === 10 && /^0+$/.test(fields[0]) && fields[1] === '00' && fields[9] !== 'lo')
            return fields[9];
    }
    return '';
}

export async function getLocalAddress(ipv6: boolean, cancellable: Gio.Cancellable | null): Promise<string> {
    const client = new Gio.SocketClient({
        family: ipv6 ? Gio.SocketFamily.IPV6 : Gio.SocketFamily.IPV4,
        type: Gio.SocketType.DATAGRAM,
        protocol: Gio.SocketProtocol.UDP,
    });
    // Connecting a UDP socket only selects the outgoing route's source address; nothing is sent.
    const target = Gio.InetSocketAddress.new_from_string(ipv6 ? '2606:4700:4700::1111' : '1.1.1.1', 53);
    const connection = await client.connect_async(target, cancellable);
    const local = connection.get_local_address() as Gio.InetSocketAddress;
    connection.close_async(GLib.PRIORITY_DEFAULT, null, null);
    return local.get_address().to_string();
}

export async function fetchText(
    session: Soup.Session,
    url: string,
    cancellable: Gio.Cancellable | null,
): Promise<string | null> {
    const message = Soup.Message.new('GET', url);
    const bytes = await session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, cancellable);
    if (message.get_status() !== Soup.Status.OK)
        return null;
    return decoder.decode(bytes.toArray());
}

export interface WifiInfo {
    ssid: string;
    strength: number; // percent
    freqMHz: number;
    bitrateMbps: number;
}

// Wi-Fi details for one interface, from NetworkManager on the system bus.
// Returns null when NetworkManager or the access point is unavailable.
export async function getWifiInfo(iface: string, cancellable: Gio.Cancellable | null): Promise<WifiInfo | null> {
    const bus = Gio.DBus.system;
    const props = 'org.freedesktop.DBus.Properties';
    try {
        const devReply = await bus.call('org.freedesktop.NetworkManager', '/org/freedesktop/NetworkManager',
            'org.freedesktop.NetworkManager', 'GetDeviceByIpIface', new GLib.Variant('(s)', [iface]),
            null, Gio.DBusCallFlags.NONE, -1, cancellable);
        const [devicePath] = devReply.recursiveUnpack() as [string];
        const apReply = await bus.call('org.freedesktop.NetworkManager', devicePath, props, 'Get',
            new GLib.Variant('(ss)', ['org.freedesktop.NetworkManager.Device.Wireless', 'ActiveAccessPoint']),
            null, Gio.DBusCallFlags.NONE, -1, cancellable);
        const [apPath] = apReply.recursiveUnpack() as [string];
        if (!apPath || apPath === '/')
            return null;
        const allReply = await bus.call('org.freedesktop.NetworkManager', apPath, props, 'GetAll',
            new GLib.Variant('(s)', ['org.freedesktop.NetworkManager.AccessPoint']),
            null, Gio.DBusCallFlags.NONE, -1, cancellable);
        const [ap] = allReply.recursiveUnpack() as [Record<string, unknown>];
        const ssidBytes = (ap.Ssid as number[] | undefined) ?? [];
        return {
            ssid: decoder.decode(new Uint8Array(ssidBytes)),
            strength: Number(ap.Strength ?? 0),
            freqMHz: Number(ap.Frequency ?? 0),
            bitrateMbps: Number(ap.MaxBitrate ?? 0) / 1000,
        };
    } catch {
        return null;
    }
}

// Counts open TCP/UDP connections per process by matching socket inodes from
// /proc/net/{tcp,tcp6,udp,udp6} to /proc/<pid>/fd symlinks. Best effort and
// capped: processes exit mid-scan and most fds are not sockets. Keys are
// process names (comm), values are connection counts. NOTE: the kernel does
// not expose per-process byte totals to unprivileged readers, so this counts
// connections, not traffic.
export async function scanProcessConnections(cancellable: Gio.Cancellable | null): Promise<Map<string, number>> {
    const inodes = new Set<string>();
    for (const file of ['tcp', 'tcp6', 'udp', 'udp6']) {
        const text = await readFile(`/proc/net/${file}`, cancellable).catch(() => '');
        for (const line of text.split('\n').slice(1)) {
            const fields = line.trim().split(/\s+/);
            if (fields.length > 9 && fields[9] !== '0')
                inodes.add(fields[9]);
        }
    }
    const counts = new Map<string, number>();
    if (inodes.size === 0)
        return counts;

    Gio._promisify(Gio.File.prototype, 'enumerate_children_async');
    Gio._promisify(Gio.FileEnumerator.prototype, 'next_files_async');
    const procDir = Gio.File.new_for_path('/proc');
    const pids: string[] = [];
    try {
        const enumerator = await procDir.enumerate_children_async('standard::name', Gio.FileQueryInfoFlags.NONE,
            GLib.PRIORITY_DEFAULT, cancellable);
        for (;;) {
            const infos = await enumerator.next_files_async(64, GLib.PRIORITY_DEFAULT, cancellable);
            if (infos.length === 0)
                break;
            for (const info of infos) {
                const name = info.get_name();
                if (/^\d+$/.test(name))
                    pids.push(name);
            }
        }
        enumerator.close_async(GLib.PRIORITY_DEFAULT, null, null);
    } catch {
        return counts;
    }

    await Promise.all(pids.slice(0, 512).map(async pid => {
        try {
            const fdDir = Gio.File.new_for_path(`/proc/${pid}/fd`);
            const enumerator = await fdDir.enumerate_children_async('standard::symlink-target',
                Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, GLib.PRIORITY_DEFAULT, cancellable);
            let found = 0;
            for (;;) {
                const infos = await enumerator.next_files_async(32, GLib.PRIORITY_DEFAULT, cancellable);
                if (infos.length === 0)
                    break;
                for (const info of infos) {
                    const match = /^socket:\[(\d+)\]$/.exec(info.get_symlink_target() ?? '');
                    if (match && inodes.has(match[1]))
                        found++;
                }
            }
            enumerator.close_async(GLib.PRIORITY_DEFAULT, null, null);
            if (found === 0)
                return;
            const cmdline = await readFile(`/proc/${pid}/cmdline`, cancellable).catch(() => '');
            const exe = cmdline.split('\0')[0].split('/').pop()?.trim();
            const name = exe || pid;
            counts.set(name, (counts.get(name) ?? 0) + found);
        } catch {
            // The process exited during the scan, or its fds are not readable.
        }
    }));
    return counts;
}
