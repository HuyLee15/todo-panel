# todo-panel

A small todo list in the GNOME top bar (GNOME Shell 46). The bar shows how many notes are still open; click it to
add, edit, reorder, tick off and delete them.

## Install

```sh
make install      # copies the extension and enables it
make uninstall    # removes it again; the notes stay
```

After an install or an update, reload GNOME Shell once: on X11 press `Alt+F2`, type `r`, Enter; on Wayland log out
and back in.

## Use

- **Add:** open the menu, type, Enter. New notes go on top.
- **Edit:** click the pencil. Enter saves, Esc cancels, and closing the menu or clicking another button also saves.
  Clearing the text does not delete the note; it keeps its old text.
- **Reorder:** drag a note by its handle or its text. Hold it near the top or bottom edge to scroll a long list; Esc
  puts it back. Done notes stay below the open ones, so a note only moves among notes with the same state.
- **Done:** click the checkbox. Done notes move to the bottom.
- **Delete:** click the bin. There is no undo.

## Data

Notes live in `~/.local/share/todo-panel/notes.json` (mode 0600), a plain list of `{"text", "done"}`. The file is read
again each time the menu opens, so it can be edited by hand. If it is not valid, the menu shows the error and leaves
the file alone until it is fixed.
