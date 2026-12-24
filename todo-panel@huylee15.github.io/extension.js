import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

import {NoteStore} from './store.js';

// A pasted note may span lines; the entry and the list both show it as one paragraph.
function cleanText(text) {
    return text.trim().replace(/\s+/g, ' ');
}

function iconButton(iconName, accessibleName, onClick) {
    const button = new St.Button({
        style_class: 'todo-panel-button',
        accessible_name: accessibleName,
        can_focus: true,
        y_align: Clutter.ActorAlign.CENTER,
        child: new St.Icon({icon_name: iconName, icon_size: 16}),
    });
    button.connect('clicked', onClick);
    return button;
}

const TodoIndicator = GObject.registerClass(
class TodoIndicator extends PanelMenu.Button {
    _init() {
        super._init(0.0, 'Todo Panel');
        this._store = new NoteStore();
        // The note being edited and its entry; both null when no edit is open.
        this._editing = null;
        this._editEntry = null;

        const panelBox = new St.BoxLayout({y_align: Clutter.ActorAlign.CENTER});
        panelBox.add_child(new St.Icon({icon_name: 'checkbox-checked-symbolic', style_class: 'system-status-icon'}));
        this._count = new St.Label({style_class: 'todo-panel-count', y_align: Clutter.ActorAlign.CENTER});
        panelBox.add_child(this._count);
        this.add_child(panelBox);

        this._addEntry = new St.Entry({
            style_class: 'todo-panel-entry',
            hint_text: 'Add a note, Enter to save',
            can_focus: true,
            x_expand: true,
        });
        this._addEntry.clutter_text.connect('activate', () => this._addNote());

        this._list = new St.BoxLayout({style_class: 'todo-panel-list', vertical: true, x_expand: true});
        this._scroll = new St.ScrollView({
            style_class: 'todo-panel-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            child: this._list,
        });
        this._empty = new St.Label({style_class: 'todo-panel-muted', text: 'Nothing to do'});
        this._error = new St.Label({style_class: 'todo-panel-error', visible: false});
        this._error.clutter_text.line_wrap = true;

        const content = new St.BoxLayout({style_class: 'todo-panel-content', vertical: true});
        for (const child of [this._addEntry, this._error, this._empty, this._scroll])
            content.add_child(child);
        this.menu.box.add_child(content);

        // Opening the menu focuses the menu itself; pass that on so typing works right away.
        this.menu.actor.connect('key-focus-in', () => this._focusEntry());
        // Runs before the shell's own handler, which would close the whole menu on Escape.
        this.menu.actor.connect('captured-event', (_actor, event) => {
            if (this._editing && event.type() === Clutter.EventType.KEY_PRESS &&
                event.get_key_symbol() === Clutter.KEY_Escape) {
                this._closeEdit();
                this._render();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
        this.menu.connect('open-state-changed', (_menu, open) => {
            if (open)
                this._reload();
            else
                this._change(null);
        });

        this._reload();
    }

    // _reload picks up edits made to the file by hand, unless the last save failed and memory is newer.
    _reload() {
        const ok = this._attempt(() => {
            if (this._store.unsaved)
                this._store.save();
            else
                this._store.load();
        });
        // Adding a note would overwrite a file that could not be read, so the entry is hidden until it is fixed.
        this._addEntry.visible = ok || this._store.unsaved;
        this._render();
    }

    // _change saves the open edit, if any, then applies change to the store and redraws.
    _change(change) {
        const note = this._editing;
        if (note) {
            const text = this._takeText(this._editEntry);
            this._closeEdit();
            if (text && text !== note.text)
                this._attempt(() => this._store.edit(note, text));
        }
        if (change)
            this._attempt(change);
        if (note || change)
            this._render();
    }

    // _attempt runs action and shows its error in the menu; it returns whether the action succeeded.
    _attempt(action) {
        try {
            action();
            this._error.visible = false;
            return true;
        } catch (e) {
            this._error.text = `${this._store.path}: ${e.message}`;
            this._error.visible = true;
            return false;
        }
    }

    // _takeText drops the key focus first, which makes the input method commit a word still being composed.
    _takeText(entry) {
        global.stage.set_key_focus(null);
        return cleanText(entry.get_text());
    }

    _addNote() {
        const text = this._takeText(this._addEntry);
        this._addEntry.set_text('');
        if (text)
            this._change(() => this._store.add(text));
        this._focusEntry();
    }

    _startEdit(note) {
        this._change(null);
        this._editing = note;
        this._render();
    }

    _closeEdit() {
        this._editing = null;
        this._editEntry = null;
    }

    _focusEntry() {
        const entry = this._editEntry ?? this._addEntry;
        if (this.menu.isOpen && entry.visible)
            entry.grab_key_focus();
    }

    _render() {
        this._list.destroy_all_children();
        const open = this._store.notes.filter(n => !n.done);
        const done = this._store.notes.filter(n => n.done);
        for (const note of [...open, ...done])
            this._list.add_child(note === this._editing ? this._editRow(note) : this._noteRow(note));

        this._count.text = String(open.length);
        this._count.visible = open.length > 0;
        this._empty.visible = this._store.notes.length === 0 && !this._error.visible;
        this._scroll.visible = this._store.notes.length > 0;
        this._focusEntry();
    }

    _noteRow(note) {
        const row = new St.BoxLayout({style_class: 'todo-panel-row', track_hover: true, reactive: true});
        row.add_child(iconButton(
            note.done ? 'checkbox-checked-symbolic' : 'checkbox-symbolic',
            note.done ? 'Mark as not done' : 'Mark as done',
            () => this._change(() => this._store.toggle(note))));
        const label = new St.Label({
            text: note.text,
            style_class: note.done ? 'todo-panel-text todo-panel-done' : 'todo-panel-text',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        label.clutter_text.set({
            line_wrap: true,
            line_wrap_mode: Pango.WrapMode.WORD_CHAR,
            ellipsize: Pango.EllipsizeMode.NONE,
        });
        row.add_child(label);
        row.add_child(iconButton('document-edit-symbolic', 'Edit', () => this._startEdit(note)));
        row.add_child(iconButton('user-trash-symbolic', 'Delete',
            () => this._change(() => this._store.remove(note))));
        return row;
    }

    _editRow(note) {
        const row = new St.BoxLayout({style_class: 'todo-panel-row'});
        this._editEntry = new St.Entry({
            style_class: 'todo-panel-entry',
            text: note.text,
            can_focus: true,
            x_expand: true,
        });
        this._editEntry.clutter_text.connect('activate', () => this._change(null));
        row.add_child(this._editEntry);
        return row;
    }
});

export default class TodoPanelExtension extends Extension {
    enable() {
        this._indicator = new TodoIndicator();
        Main.panel.addToStatusArea(this.uuid, this._indicator);
    }

    disable() {
        this._indicator?.destroy();
        this._indicator = null;
    }
}
