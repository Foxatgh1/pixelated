# Pixelated — Feature Roadmap

---

## Select & Move + Import Sprite (Big Feature)

These two features share the same underlying selection system and should be built together.

### Select & Move Tool

- New "Select" tool added to the toolbar (keyboard shortcut: S)
- Click + drag on the canvas to draw a rectangular selection
- Click inside the selection + drag to move it:
  - Pixels lift out of the canvas, leaving transparency behind
  - The lifted pixels follow the cursor as a floating selection
- Click outside the selection to drop it in place (merge down)
- Delete key clears the selected pixels (makes them transparent)
- Escape cancels the move and puts pixels back where they were
- Undo should work at each stage (before lift, after lift, after drop)

### Import .pixelsprite onto Canvas

- New "Import Sprite" button in the sidebar
- Loads a .pixelsprite file and merges its palette with the current project's palette
  - Palette merge strategy: map imported colors to nearest match in current palette,
    or expand the current palette if there is room
- The imported sprite drops onto the canvas as a floating selection at position (0,0)
- User drags it into position, then clicks outside to merge it down permanently
- Effectively "paste from file as a floating selection"

### Shared Implementation Notes

- Add selection state to app state:
    selection: null | { x, y, w, h, pixels: Uint8Array, floating: bool }
- When floating, render the selection pixels on top of the main canvas during draw
- Draw a dashed selection border on the cursor canvas overlay
- Merging down: write selection pixels back into pixelIndices at the offset position
- Undo history should snapshot before lift and before merge

### Tricky Parts

- Palette merging when importing (color mapping or palette expansion)
- Rendering the floating selection on top of the canvas while dragging
- Undo/redo correctness across the lift → move → drop lifecycle

---

## Other Deferred Features

- **Save As** — fork the current project to a new file without losing the original
- **Symmetry drawing** — mirror brush strokes horizontally and/or vertically in real time
- **Animation frames** — multiple frames for simple sprite sheet animations (large lift)
