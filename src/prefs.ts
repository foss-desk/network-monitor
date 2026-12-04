// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (c) 2026 MD Mojahid <aammojahid@gmail.com>

import Adw from 'gi://Adw';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk?version=4.0';

import { ExtensionPreferences, gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import { fmtSize } from './format.js';
import { StatsManager } from './stats.js';

Gio._promisify(Gtk.FileDialog.prototype, 'save', 'save_finish');
Gio._promisify(Gtk.FileDialog.prototype, 'open', 'open_finish');

// Interface names from /proc/net/dev (the prefs process may read it directly).
function listInterfaces(): string[] {
    try {
        const [, contents] = Gio.File.new_for_path('/proc/net/dev').load_contents(null);
        const names: string[] = [];
        for (const line of new TextDecoder().decode(contents).split('\n')) {
            const colon = line.indexOf(':');
            if (colon < 0)
                continue;
            const name = line.slice(0, colon).trim();
            if (name && name !== 'lo')
                names.push(name);
        }
        return names;
    } catch {
        return [];
    }
}

// Adw row and group titles are Pango markup; escape translated and dynamic text.
const esc = (text: string): string => GLib.markup_escape_text(text, -1);

function addSwitchRow(group: Adw.PreferencesGroup, settings: Gio.Settings, key: string, title: string, subtitle: string): void {
    const row = new Adw.SwitchRow({ title: esc(title), subtitle: esc(subtitle) });
    settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
    group.add(row);
}

function addSpinRow(group: Adw.PreferencesGroup, settings: Gio.Settings, key: string, title: string, subtitle: string,
    lower: number, upper: number, step: number): void {
    const row = new Adw.SpinRow({
        title: esc(title),
        subtitle: esc(subtitle),
        adjustment: new Gtk.Adjustment({ lower, upper, step_increment: step, page_increment: step * 10 }),
    });
    settings.bind(key, row, 'value', Gio.SettingsBindFlags.DEFAULT);
    group.add(row);
}

export default class NetworkMonitorPreferences extends ExtensionPreferences {
    async fillPreferencesWindow(window: Adw.PreferencesWindow): Promise<void> {
        const settings = this.getSettings();

        const displayPage = new Adw.PreferencesPage({
            title: _('Display'),
            icon_name: 'preferences-desktop-display-symbolic',
        });
        window.add(displayPage);

        const general = new Adw.PreferencesGroup({ title: esc(_('General')) });
        displayPage.add(general);
        addSpinRow(general, settings, 'refresh-interval', _('Refresh Interval (ms)'),
            _('Lower values are more responsive but use more CPU (default: 1500)'), 500, 5000, 100);
        const interfaceNames = listInterfaces();
        const interfaceModel = new Gtk.StringList();
        interfaceModel.append(_('All hardware interfaces (auto)'));
        for (const name of interfaceNames)
            interfaceModel.append(name);
        const interfacePicker = new Adw.ComboRow({
            title: esc(_('Monitored Interface')),
            subtitle: esc(_('Pick a detected interface, or type a custom name below')),
            model: interfaceModel,
        });
        const currentInterface = settings.get_string('monitored-interface').trim();
        interfacePicker.selected = Math.max(0, interfaceNames.indexOf(currentInterface) + 1);
        interfacePicker.connect('notify::selected', () => {
            const index = interfacePicker.selected;
            settings.set_string('monitored-interface', index === 0 ? '' : interfaceNames[index - 1]);
        });
        general.add(interfacePicker);
        const interfaceRow = new Adw.EntryRow({ title: esc(_('Custom Interface Name')) });
        settings.bind('monitored-interface', interfaceRow, 'text', Gio.SettingsBindFlags.DEFAULT);
        general.add(interfaceRow);
        addSwitchRow(general, settings, 'use-bits', _('Display in Bits (Mbps / Kbps)'),
            _('Show speeds in bits per second instead of bytes per second'));
        addSwitchRow(general, settings, 'adaptive-power-saver', _('Save Power on Battery'),
            _('Update at most every 3 seconds while on battery'));

        const visibility = new Adw.PreferencesGroup({ title: esc(_('Panel')) });
        displayPage.add(visibility);
        addSwitchRow(visibility, settings, 'show-download', _('Show Download Speed'),
            _('Display incoming bandwidth rate on the top panel'));
        addSwitchRow(visibility, settings, 'show-upload', _('Show Upload Speed'),
            _('Display outgoing bandwidth rate on the top panel'));
        addSwitchRow(visibility, settings, 'show-top-apps', _('Track Traffic per Focused App'),
            _('Attribute traffic to the focused application (an approximation, not per-process)'));
        addSwitchRow(visibility, settings, 'auto-hide-idle', _('Auto-Hide When Idle'),
            _('Show an icon instead of the numbers while the speed is below the threshold'));
        addSpinRow(visibility, settings, 'idle-threshold-kb', _('Idle Threshold (KB/s)'),
            _('Speed threshold under which panel indicators hide'), 1, 500, 1);
        addSwitchRow(visibility, settings, 'show-panel-graph', _('Mini Graph in Panel'),
            _('Draw a small live traffic sparkline next to the speed labels'));
        const positionModel = new Gtk.StringList();
        positionModel.append(_('Left'));
        positionModel.append(_('Center'));
        positionModel.append(_('Right'));
        const positionRow = new Adw.ComboRow({
            title: esc(_('Panel Position')),
            subtitle: esc(_('Applied when the extension is re-enabled')),
            model: positionModel,
            selected: settings.get_int('panel-position'),
        });
        positionRow.connect('notify::selected', () => settings.set_int('panel-position', positionRow.selected));
        visibility.add(positionRow);
        const downColorRow = new Adw.EntryRow({ title: esc(_('Download Label Colour (CSS, empty = theme)')) });
        settings.bind('download-color', downColorRow, 'text', Gio.SettingsBindFlags.DEFAULT);
        visibility.add(downColorRow);
        const upColorRow = new Adw.EntryRow({ title: esc(_('Upload Label Colour (CSS, empty = theme)')) });
        settings.bind('upload-color', upColorRow, 'text', Gio.SettingsBindFlags.DEFAULT);
        visibility.add(upColorRow);

        const qualityGroup = new Adw.PreferencesGroup({ title: esc(_('Connection Quality')) });
        displayPage.add(qualityGroup);
        const probeRow = new Adw.EntryRow({ title: esc(_('Quality Probe URL')) });
        settings.bind('quality-probe-url', probeRow, 'text', Gio.SettingsBindFlags.DEFAULT);
        qualityGroup.add(probeRow);
        addSpinRow(qualityGroup, settings, 'quality-probe-interval', _('Quality Probe Interval (s)'),
            _('How often the connection quality probe runs while the menu is open'), 10, 300, 5);

        const alertsGroup = new Adw.PreferencesGroup({ title: esc(_('Alerts')) });
        displayPage.add(alertsGroup);
        addSwitchRow(alertsGroup, settings, 'alert-connection-drop', _('Notify on Connection Drop'),
            _('Show a notification when all counted network interfaces disappear'));
        addSwitchRow(alertsGroup, settings, 'alert-ip-change', _('Notify on Public IP Change'),
            _('Check the public IP every 5 minutes and notify when it changes'));
        addSpinRow(alertsGroup, settings, 'speedtest-schedule-hours', _('Automatic Speed Test Every (hours)'),
            _('0 disables. Each automatic test uses roughly 100 MB and is recorded in the history'), 0, 168, 1);

        const dataPage = new Adw.PreferencesPage({
            title: _('History'),
            icon_name: 'document-save-symbolic',
        });
        window.add(dataPage);

        const quota = new Adw.PreferencesGroup({ title: esc(_('Data Quota')) });
        dataPage.add(quota);
        addSpinRow(quota, settings, 'data-quota-gb', _('Monthly Data Quota (GB)'),
            _('Set to 0 to disable quota warnings'), 0, 10000, 5);
        addSpinRow(quota, settings, 'cycle-start-day', _('Billing Cycle Starts On Day'),
            _('Day of the month your data cycle starts (1 = calendar month). Monthly totals and the quota follow it'), 1, 28, 1);
        addSpinRow(quota, settings, 'daily-quota-gb', _('Daily Data Quota (GB)'),
            _('Set to 0 to disable daily quota warnings'), 0, 1000, 1);
        addSwitchRow(quota, settings, 'quota-notify', _('Desktop Quota Notifications'),
            _('Show system desktop notifications when reaching 80% and 100% of quota'));

        const exportGroup = new Adw.PreferencesGroup({ title: esc(_('Export')) });
        dataPage.add(exportGroup);
        const exportRow = new Adw.ActionRow({
            title: esc(_('Export Traffic History (CSV)')),
            subtitle: esc(_('Save daily and monthly bandwidth records to a CSV file')),
        });
        const exportButton = new Gtk.Button({
            label: _('Export CSV'),
            css_classes: ['suggested-action'],
            valign: Gtk.Align.CENTER,
        });
        exportButton.connect('clicked', () => this._exportCsv(window, exportRow));
        exportRow.add_suffix(exportButton);
        exportGroup.add(exportRow);

        const backupRow = new Adw.ActionRow({
            title: esc(_('Backup History (JSON)')),
            subtitle: esc(_('Save the full history (daily, monthly, apps, speed tests) to a JSON file')),
        });
        const backupButton = new Gtk.Button({ label: _('Export JSON'), valign: Gtk.Align.CENTER });
        backupButton.connect('clicked', () => this._exportJson(window, backupRow));
        backupRow.add_suffix(backupButton);
        exportGroup.add(backupRow);

        const restoreRow = new Adw.ActionRow({
            title: esc(_('Restore History (JSON)')),
            subtitle: esc(_('Replace the current history with a JSON backup. This cannot be undone')),
        });
        const restoreButton = new Gtk.Button({ label: _('Import JSON'), valign: Gtk.Align.CENTER });
        restoreButton.connect('clicked', () => this._importJson(window, restoreRow));
        restoreRow.add_suffix(restoreButton);
        exportGroup.add(restoreRow);

        const appGroup = new Adw.PreferencesGroup({
            title: esc(_('Monthly Application Traffic')),
            description: esc(_('Traffic recorded this month while each application was focused.')),
        });
        dataPage.add(appGroup);

        const stats = new StatsManager();
        await stats.ready();
        const apps = stats.getMonthlyAppUsage().slice(0, 10);
        if (apps.length === 0) {
            appGroup.add(new Adw.ActionRow({
                title: esc(_('No Application Traffic Recorded Yet')),
                subtitle: esc(_('Bandwidth will be attributed to applications as network activity occurs.')),
            }));
        }
        for (const app of apps) {
            const row = new Adw.ActionRow({
                title: esc(app.appName),
                subtitle: esc(_('Monthly total: %s').format(fmtSize(app.bytes, 2))),
            });
            row.add_prefix(new Gtk.Image({ icon_name: 'application-x-executable-symbolic' }));
            appGroup.add(row);
        }
    }

    private async _exportCsv(window: Adw.PreferencesWindow, row: Adw.ActionRow): Promise<void> {
        const dialog = new Gtk.FileDialog({ title: _('Export Traffic History'), initial_name: 'network-monitor-stats.csv' });
        let file: Gio.File;
        try {
            file = await dialog.save(window, null);
        } catch {
            // Dismissed by the user.
            return;
        }
        try {
            // Read from disk now so the export includes everything the extension saved since this window opened.
            const stats = new StatsManager();
            await stats.ready();
            await file.replace_contents_async(new TextEncoder().encode(stats.exportToCsv()), null, false,
                Gio.FileCreateFlags.REPLACE_DESTINATION, null);
            row.subtitle = esc(_('Exported to %s').format(file.get_parse_name()));
        } catch (e) {
            row.subtitle = esc(_('Export failed: %s').format((e as Error).message));
        }
    }

    private async _exportJson(window: Adw.PreferencesWindow, row: Adw.ActionRow): Promise<void> {
        const dialog = new Gtk.FileDialog({ title: _('Backup History'), initial_name: 'network-monitor-backup.json' });
        let file: Gio.File;
        try {
            file = await dialog.save(window, null);
        } catch {
            return;
        }
        try {
            const stats = new StatsManager();
            await stats.ready();
            await file.replace_contents_async(new TextEncoder().encode(stats.exportJson()), null, false,
                Gio.FileCreateFlags.REPLACE_DESTINATION, null);
            row.subtitle = esc(_('Backed up to %s').format(file.get_parse_name()));
        } catch (e) {
            row.subtitle = esc(_('Backup failed: %s').format((e as Error).message));
        }
    }

    private async _importJson(window: Adw.PreferencesWindow, row: Adw.ActionRow): Promise<void> {
        const dialog = new Gtk.FileDialog({ title: _('Restore History') });
        let file: Gio.File;
        try {
            file = await dialog.open(window, null);
        } catch {
            return;
        }
        try {
            const [, contents] = await file.load_contents_async(null);
            const text = typeof contents === 'string' ? contents : new TextDecoder().decode(contents);
            const stats = new StatsManager();
            await stats.ready();
            if (stats.importJson(text))
                row.subtitle = esc(_('History restored from %s. Reopen this window to refresh the lists.').format(file.get_basename() ?? ''));
            else
                row.subtitle = esc(_('That file is not a valid Network Monitor backup.'));
        } catch (e) {
            row.subtitle = esc(_('Restore failed: %s').format((e as Error).message));
        }
    }
}
