EXT_UUID := todo-panel@huylee15.github.io
EXT_DIR  := $(HOME)/.local/share/gnome-shell/extensions/$(EXT_UUID)

.PHONY: install uninstall

## install: copy the extension and enable it
install:
	@mkdir -p $(EXT_DIR)
	install -m 0644 $(EXT_UUID)/* $(EXT_DIR)/
	@sh enable.sh $(EXT_UUID)
	@echo "installed $(EXT_DIR)"
	@echo "reload GNOME Shell once: X11 -> Alt+F2, r, Enter; Wayland -> log out and back in"

## uninstall: disable and remove the extension; the notes file stays
uninstall:
	-gnome-extensions disable $(EXT_UUID)
	rm -rf $(EXT_DIR)
