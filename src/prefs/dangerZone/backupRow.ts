import Adw from '@girs/adw-1';
import Gio from '@girs/gio-2.0';
import type { ExtensionBase } from '@girs/gnome-shell/dist/extensions/sharedInternals';
import Gtk4 from '@girs/gtk-4.0';
import { parseBackup, serializeBackup } from '@pano/utils/backup';
import { ClipboardQueryBuilder, db } from '@pano/utils/db';
import { registerGObjectClass } from '@pano/utils/gjs';
import { getDbPath, gettext, logger } from '@pano/utils/shell';

const debug = logger('prefs:dangerZone:backup');

function createJsonFileFilter(label: string): Gio.ListStore {
  const filter = new Gtk4.FileFilter();
  filter.set_name(label);
  filter.add_mime_type('application/json');
  filter.add_pattern('*.json');
  const filters = new Gio.ListStore({ itemType: Gtk4.FileFilter.$gtype });
  filters.append(filter);
  return filters;
}

function chooseSaveFile(dialog: Gtk4.FileDialog, parent: Gtk4.Window | null): Promise<Gio.File | null> {
  return new Promise((resolve) => {
    dialog.save(parent, null, (_dlg, res) => {
      try {
        resolve(dialog.save_finish(res));
      } catch (_err) {
        resolve(null);
      }
    });
  });
}

function chooseOpenFile(dialog: Gtk4.FileDialog, parent: Gtk4.Window | null): Promise<Gio.File | null> {
  return new Promise((resolve) => {
    dialog.open(parent, null, (_dlg, res) => {
      try {
        resolve(dialog.open_finish(res));
      } catch (_err) {
        resolve(null);
      }
    });
  });
}

function callPanoDbus(method: 'stop' | 'start'): boolean {
  try {
    Gio.DBus.session.call_sync(
      'org.gnome.Shell',
      '/io/elhan/Pano',
      'io.elhan.Pano',
      method,
      null,
      null,
      Gio.DBusCallFlags.NONE,
      -1,
      null,
    );
    return true;
  } catch (_err) {
    return false;
  }
}

@registerGObjectClass
export class BackupRow extends Adw.ActionRow {
  constructor(ext: ExtensionBase) {
    const _ = gettext(ext);
    super({
      title: _('Backup & Restore'),
      subtitle: _('Export or import clipboard history and favorites as JSON'),
    });

    const buttonBox = new Gtk4.Box({
      orientation: Gtk4.Orientation.HORIZONTAL,
      spacing: 6,
      valign: Gtk4.Align.CENTER,
      halign: Gtk4.Align.CENTER,
    });

    const exportButton = new Gtk4.Button({
      label: _('Export'),
      valign: Gtk4.Align.CENTER,
    });

    const importButton = new Gtk4.Button({
      label: _('Import'),
      valign: Gtk4.Align.CENTER,
    });

    exportButton.connect('clicked', async () => {
      const parent = this.get_root() as Gtk4.Window | null;
      const dialog = new Gtk4.FileDialog({
        title: _('Export Pano Backup'),
        initialName: 'pano-backup.json',
        filters: createJsonFileFilter(_('JSON Files')),
      });

      const file = await chooseSaveFile(dialog, parent);
      if (!file) {
        return;
      }

      try {
        db.setup(getDbPath(ext));
        const items = db.query(new ClipboardQueryBuilder().build());
        const json = serializeBackup(items);
        file.replace_contents(
          new TextEncoder().encode(json),
          null,
          false,
          Gio.FileCreateFlags.REPLACE_DESTINATION,
          null,
        );
      } catch (err) {
        debug(`failed to export backup: ${err}`);
      } finally {
        db.shutdown();
      }
    });

    importButton.connect('clicked', async () => {
      const parent = this.get_root() as Gtk4.Window | null;
      const dialog = new Gtk4.FileDialog({
        title: _('Import Pano Backup'),
        filters: createJsonFileFilter(_('JSON Files')),
      });

      const file = await chooseOpenFile(dialog, parent);
      if (!file) {
        return;
      }

      let isDbusRunning = false;
      try {
        const [ok, bytes] = file.load_contents(null);
        if (!ok) {
          return;
        }
        const importedItems = parseBackup(new TextDecoder().decode(bytes));
        if (importedItems.length === 0) {
          return;
        }

        isDbusRunning = callPanoDbus('stop');
        db.setup(getDbPath(ext));
        const existingKeys = new Set(
          db.query(new ClipboardQueryBuilder().build()).map((item) => `${item.itemType}:${item.matchValue}`),
        );

        for (const item of importedItems) {
          const key = `${item.itemType}:${item.matchValue}`;
          if (!existingKeys.has(key)) {
            db.save(item);
            existingKeys.add(key);
          }
        }
      } catch (err) {
        debug(`failed to import backup: ${err}`);
      } finally {
        db.shutdown();
        if (isDbusRunning) {
          callPanoDbus('start');
        }
      }
    });

    buttonBox.append(exportButton);
    buttonBox.append(importButton);
    this.add_suffix(buttonBox);
  }
}
