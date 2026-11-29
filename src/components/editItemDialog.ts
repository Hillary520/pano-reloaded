import Clutter from '@girs/clutter-51';
import type { ExtensionBase } from '@girs/gnome-shell/dist/extensions/sharedInternals';
import { MessageDialogContent } from '@girs/gnome-shell/dist/ui/dialog';
import { ModalDialog } from '@girs/gnome-shell/dist/ui/modalDialog';
import St from '@girs/st-51';
import { registerGObjectClass } from '@pano/utils/gjs';
import { gettext } from '@pano/utils/shell';

@registerGObjectClass
export class EditItemDialog extends ModalDialog {
  private entry: St.Entry;
  private onSave: (updatedText: string) => void;

  constructor(ext: ExtensionBase, initialText: string, onSave: (updatedText: string) => void) {
    super({ destroyOnClose: true });
    const _ = gettext(ext);
    this.onSave = onSave;

    const content = new MessageDialogContent({
      title: _('Edit Item'),
      description: _('Update the saved clipboard text'),
    });

    this.entry = new St.Entry({
      text: initialText,
      canFocus: true,
      styleClass: 'pano-edit-dialog-entry',
      xExpand: true,
    });
    this.entry.clutterText.singleLineMode = false;
    this.entry.clutterText.activatable = false;

    content.add_child(this.entry);
    this.contentLayout.add_child(content);
    this.setInitialKeyFocus(this.entry);

    this.addButton({
      label: _('Cancel'),
      action: () => this.close(),
      key: Clutter.KEY_Escape,
    });

    this.addButton({
      label: _('Save'),
      action: () => {
        const updated = this.entry.get_text() ?? '';
        if (updated.trim().length > 0) {
          this.onSave(updated);
        }
        this.close();
      },
      default: true,
    });
  }
}
