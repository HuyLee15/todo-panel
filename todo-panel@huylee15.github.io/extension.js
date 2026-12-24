import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

import {NoteStore} from './store.js';

// While a note is dragged this close to the edge of the list, the list scrolls by this much every tick.
const SCROLL_EDGE = 24;
const SCROLL_STEP = 6;
const SCROLL_TICK_MS = 16;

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
        // The drag in progress, see _startDrag; null when no note is held.
        this._drag = null;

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
            if (this._drag)
                return this._onDragEvent(event);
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
            else {
                this._endDrag(false);
                this._change(null);
            }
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

    // _startDrag holds a row. The menu's modal grab delivers every later pointer event to _onDragEvent, even outside
    // the menu, so no other grab is needed.
    _startDrag(row, event) {
        const rows = this._list.get_children();
        const from = rows.indexOf(row);
        // Open notes stay above done ones, so a note only moves among rows with the same state.
        const group = rows.filter(r => r.note.done === row.note.done);
        const below = rows[from + 1];
        const rowSpace = below ? below.allocation.y1 - row.allocation.y1 : 0;
        const [x, y] = event.get_coords();
        this._drag = {
            row,
            startX: x,
            startY: y,
            y,
            // moving turns true once the pointer passes the drag threshold; until then this is just a click.
            moving: false,
            // Distance from the top of the row to the pointer.
            offset: this._listY(y) - row.allocation.y1,
            first: rows.indexOf(group[0]),
            // Middles of the other rows, as they would be laid out without the dragged one.
            middles: group.filter(r => r !== row).map(r =>
                (r.allocation.y1 + r.allocation.y2) / 2 - (rows.indexOf(r) > from ? rowSpace : 0)),
            timer: 0,
        };
    }

    _onDragEvent(event) {
        const drag = this._drag;
        switch (event.type()) {
        case Clutter.EventType.MOTION: {
            const [x, y] = event.get_coords();
            drag.y = y;
            const threshold = St.Settings.get().drag_threshold;
            if (!drag.moving && Math.max(Math.abs(x - drag.startX), Math.abs(y - drag.startY)) > threshold) {
                drag.moving = true;
                drag.row.add_style_class_name('todo-panel-dragging');
                drag.timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SCROLL_TICK_MS, () => {
                    this._scrollWhileDragging();
                    return GLib.SOURCE_CONTINUE;
                });
            }
            if (drag.moving)
                this._placeDragged();
            return Clutter.EVENT_STOP;
        }
        case Clutter.EventType.BUTTON_RELEASE:
            this._endDrag(true);
            return Clutter.EVENT_STOP;
        case Clutter.EventType.KEY_PRESS:
            if (event.get_key_symbol() === Clutter.KEY_Escape)
                this._endDrag(false);
            return Clutter.EVENT_STOP;
        default:
            return Clutter.EVENT_PROPAGATE;
        }
    }

    _placeDragged() {
        const {row, y, offset, first, middles} = this._drag;
        const top = this._listY(y) - offset;
        const index = first + middles.filter(middle => middle < top).length;
        if (this._list.get_children().indexOf(row) !== index)
            this._list.set_child_at_index(row, index);
    }

    _scrollWhileDragging() {
        const [, top] = this._scroll.get_transformed_position();
        const adjustment = this._scroll.vadjustment;
        if (this._drag.y < top + SCROLL_EDGE)
            adjustment.value -= SCROLL_STEP;
        else if (this._drag.y > top + this._scroll.height - SCROLL_EDGE)
            adjustment.value += SCROLL_STEP;
        else
            return;
        this._placeDragged();
    }

    // _endDrag lets go of the held row and either keeps the new order or puts the row back.
    _endDrag(keep) {
        const drag = this._drag;
        if (!drag)
            return;
        this._drag = null;
        if (drag.timer)
            GLib.source_remove(drag.timer);
        if (!drag.moving)
            return;
        const notes = this._list.get_children().map(r => r.note);
        if (keep)
            this._change(() => this._store.reorder(notes));
        else
            this._render();
    }

    // _listY converts a stage position to one inside the list, whatever the list is scrolled to.
    _listY(stageY) {
        const [, , y] = this._list.transform_stage_point(0, stageY);
        return y;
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
        row.note = note;
        // The buttons handle their own clicks; a press anywhere else on the row picks the note up.
        row.connect('button-press-event', (_actor, event) => {
            if (event.get_button() !== Clutter.BUTTON_PRIMARY)
                return Clutter.EVENT_PROPAGATE;
            // With an edit open the press only saves it: that redraws the list, so there is no row left to hold.
            if (this._editing)
                this._change(null);
            else
                this._startDrag(row, event);
            return Clutter.EVENT_STOP;
        });
        row.add_child(new St.Icon({
            icon_name: 'list-drag-handle-symbolic',
            icon_size: 16,
            style_class: 'todo-panel-handle',
            y_align: Clutter.ActorAlign.CENTER,
        }));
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
