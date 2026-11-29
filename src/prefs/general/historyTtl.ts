import Adw from '@girs/adw-1';
import Gio from '@girs/gio-2.0';
import type { ExtensionBase } from '@girs/gnome-shell/dist/extensions/sharedInternals';
import Gtk4 from '@girs/gtk-4.0';
import { registerGObjectClass } from '@pano/utils/gjs';
import { getCurrentExtensionSettings, gettext } from '@pano/utils/shell';

@registerGObjectClass
export class HistoryTtlRow extends Adw.ActionRow {
  private settings: Gio.Settings;

  constructor(ext: ExtensionBase) {
    const _ = gettext(ext);
    super({
      title: _('Auto-Expire History (Hours)'),
      subtitle: _('Automatically remove non-favorite items older than this many hours (0 disables)'),
    });

    this.settings = getCurrentExtensionSettings(ext);

    const ttlEntry = new Gtk4.SpinButton({
      adjustment: new Gtk4.Adjustment({ stepIncrement: 1, pageIncrement: 24, lower: 0, upper: 8760 }),
      value: this.settings.get_int('history-ttl-hours'),
      valign: Gtk4.Align.CENTER,
      halign: Gtk4.Align.CENTER,
    });

    this.settings.bind('history-ttl-hours', ttlEntry, 'value', Gio.SettingsBindFlags.DEFAULT);

    this.add_suffix(ttlEntry);
    this.set_activatable_widget(ttlEntry);
  }
}
