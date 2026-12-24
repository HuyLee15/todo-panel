import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

// NoteStore keeps the notes in memory and mirrors every change to one JSON file.
// A note is {text, done}. A new note goes first; after that the order is the user's.
export class NoteStore {
    constructor(path = GLib.build_filenamev([GLib.get_user_data_dir(), 'todo-panel', 'notes.json'])) {
        this.path = path;
        this.notes = [];
        // unsaved is true while the notes in memory are newer than the file.
        this.unsaved = false;
    }

    // load replaces the notes with the file's content. When the file exists but cannot be used it throws and
    // leaves the list empty, so no later change to an old note can overwrite that file.
    load() {
        this.notes = [];
        let bytes;
        try {
            [, bytes] = Gio.File.new_for_path(this.path).load_contents(null);
        } catch (e) {
            if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
                throw e;
            return;
        }
        const notes = JSON.parse(new TextDecoder().decode(bytes));
        if (!Array.isArray(notes) || notes.some(n => typeof n?.text !== 'string'))
            throw new Error('not a list of notes');
        // A note written by hand may leave out done.
        this.notes = notes.map(n => ({...n, done: Boolean(n.done)}));
    }

    // save writes a temporary file and renames it, so a crash never leaves half a list.
    save() {
        this.unsaved = true;
        GLib.mkdir_with_parents(GLib.path_get_dirname(this.path), 0o700);
        const bytes = new TextEncoder().encode(`${JSON.stringify(this.notes, null, 2)}\n`);
        Gio.File.new_for_path(this.path).replace_contents(bytes, null, false, Gio.FileCreateFlags.PRIVATE, null);
        this.unsaved = false;
    }

    add(text) {
        this.notes.unshift({text, done: false});
        this.save();
    }

    edit(note, text) {
        note.text = text;
        this.save();
    }

    toggle(note) {
        note.done = !note.done;
        this.save();
    }

    // reorder takes the same notes in their new order.
    reorder(notes) {
        this.notes = notes;
        this.save();
    }

    remove(note) {
        this.notes = this.notes.filter(n => n !== note);
        this.save();
    }
}
