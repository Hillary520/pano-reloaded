import Clutter from '@girs/clutter-51';
import Gio from '@girs/gio-2.0';
import type { Extension } from '@girs/gnome-shell/dist/extensions/extension';
import { Button as PanelMenuButton } from '@girs/gnome-shell/dist/ui/panelMenu';
import {
  PopupDummyMenu,
  PopupMenuItem,
  PopupSeparatorMenuItem,
  PopupSwitchMenuItem,
} from '@girs/gnome-shell/dist/ui/popupMenu';
import GObject from '@girs/gobject-2.0';
import St from '@girs/st-51';
import { ClearHistoryDialog } from '@pano/components/indicator/clearHistoryDialog';
import { registerGObjectClass, SignalRepresentationType, SignalsDefinition, SignalTracker } from '@pano/utils/gjs';
import { ICON_PACKS } from '@pano/utils/panoItemType';
import { getCurrentExtensionSettings, gettext, logger } from '@pano/utils/shell';
import { addClickGesture } from '@pano/utils/shell_compatibility';
import { openExtensionPreferences, wiggle } from '@pano/utils/ui';

export type SettingsMenuSignalType = 'item-selected' | 'menu-state-changed';

interface SettingsMenuSignals extends SignalsDefinition<SettingsMenuSignalType> {
  'item-selected': Record<string, never>;
  'menu-state-changed': SignalRepresentationType<[GObject.GType<boolean>]>;
}

interface SettingsMenuSignalSignatures extends PanelMenuButton.SignalSignatures {
  'item-selected': () => void;
  'menu-state-changed': (state: boolean) => void;
}

const debug = logger('settings-menu');

@registerGObjectClass
export class SettingsMenu extends PanelMenuButton {
  declare connect: GObject.SignalMethods<this, SettingsMenuSignalSignatures>['connect'];
  declare connect_after: GObject.SignalMethods<this, SettingsMenuSignalSignatures>['connect_after'];
  declare emit: GObject.SignalMethods<this, SettingsMenuSignalSignatures>['emit'];
  static metaInfo: GObject.MetaInfo<Record<string, never>, Record<string, never>, SettingsMenuSignals> = {
    GTypeName: 'SettingsButton',
    Signals: {
      'item-selected': {},
      'menu-state-changed': {
        param_types: [GObject.TYPE_BOOLEAN],
        accumulator: 0,
      },
    },
  };

  private settings: Gio.Settings;
  private signals = new SignalTracker();
  private icon: St.Icon;
  private ext: Extension;
  private onToggle: () => void;
  private hasClickGesture = false;

  constructor(ext: Extension, onClear: () => Promise<void>, onToggle: () => void) {
    const _ = gettext(ext);
    super(0.5, 'Pano Indicator', false);

    this.ext = ext;
    this.onToggle = onToggle;
    this.settings = getCurrentExtensionSettings(this.ext);
    const isInIncognito = this.settings.get_boolean('is-in-incognito');

    this.icon = new St.Icon({
      gicon: Gio.icon_new_for_string(
        `${this.ext.path}/icons/hicolor/scalable/actions/${ICON_PACKS[this.settings.get_uint('icon-pack')]}-indicator${
          isInIncognito ? '-incognito-symbolic' : '-symbolic'
        }.svg`,
      ),
      styleClass: 'system-status-icon indicator-icon',
    });

    this.add_child(this.icon);

    const switchMenuItem = new PopupSwitchMenuItem(_('Incognito Mode'), this.settings.get_boolean('is-in-incognito'));

    switchMenuItem.connect('toggled', (item) => {
      this.settings.set_boolean('is-in-incognito', item.state);
    });

    this.signals.connect(
      this.settings,
      this.settings.connect('changed::is-in-incognito', () => {
        const isInIncognito = this.settings.get_boolean('is-in-incognito');
        switchMenuItem.setToggleState(isInIncognito);
        this.icon.set_gicon(
          Gio.icon_new_for_string(
            `${this.ext.path}/icons/hicolor/scalable/actions/${
              ICON_PACKS[this.settings.get_uint('icon-pack')]
            }-indicator${isInIncognito ? '-incognito-symbolic' : '-symbolic'}.svg`,
          ),
        );
      }),
    );

    this.signals.connect(
      this.settings,
      this.settings.connect('changed::icon-pack', () => {
        const isInIncognito = this.settings.get_boolean('is-in-incognito');
        this.icon.set_gicon(
          Gio.icon_new_for_string(
            `${this.ext.path}/icons/hicolor/scalable/actions/${
              ICON_PACKS[this.settings.get_uint('icon-pack')]
            }-indicator${isInIncognito ? '-incognito-symbolic' : '-symbolic'}.svg`,
          ),
        );
      }),
    );

    if (this.menu instanceof PopupDummyMenu) {
      debug('error: menu us PopupDummyMenu, but it should be a normal menu!');
    } else {
      this.menu.addMenuItem(switchMenuItem);
      this.menu.addMenuItem(new PopupSeparatorMenuItem());
      const clearHistoryItem = new PopupMenuItem(_('Clear History'));
      clearHistoryItem.connect('activate', () => {
        const dialog = new ClearHistoryDialog(this.ext, onClear);
        dialog.open();
      });
      this.menu.addMenuItem(clearHistoryItem);
      this.menu.addMenuItem(new PopupSeparatorMenuItem());
      const settingsItem = new PopupMenuItem(_('Settings'));
      settingsItem.connect('activate', () => {
        openExtensionPreferences(this.ext);
      });
      this.menu.addMenuItem(settingsItem);
    }

    const defaultClickGesture = (this as unknown as { _clickGesture?: Clutter.Action })._clickGesture;
    if (defaultClickGesture) {
      this.remove_action(defaultClickGesture);
      this.hasClickGesture = addClickGesture(this, { recognizeOnPress: true, requiredButton: 0 }, (button) => {
        if (button === Clutter.BUTTON_SECONDARY) {
          if (this.menu) {
            this.menu.toggle();
          }
        } else {
          this.onToggle();
        }
      });
    }
  }

  animate() {
    if (this.settings.get_boolean('wiggle-indicator')) {
      wiggle(this.icon, { duration: 100, offset: 2, wiggleCount: 3 });
    }
  }

  override vfunc_event(event: Clutter.Event) {
    if (this.hasClickGesture) {
      return Clutter.EVENT_PROPAGATE;
    }

    if (event.type() === Clutter.EventType.BUTTON_PRESS) {
      if ([Clutter.BUTTON_PRIMARY, Clutter.BUTTON_MIDDLE].includes(event.get_button())) {
        this.onToggle();
        return Clutter.EVENT_STOP;
      } else if (this.menu && event.get_button() === Clutter.BUTTON_SECONDARY) {
        this.menu.toggle();
        return Clutter.EVENT_STOP;
      }
    }

    if (Object.prototype.hasOwnProperty.call(PanelMenuButton.prototype, 'vfunc_event')) {
      return super.vfunc_event(event);
    }

    return Clutter.EVENT_PROPAGATE;
  }

  override destroy() {
    this.signals.disconnectAll();
    super.destroy();
  }
}
