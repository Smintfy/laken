# Style rules cut from the prompt

Until 2026-12-15 these rules were part of the DSL docs that feed Claude's system prompt
(`src/lib/engine/docs/guide.md` and `lighting.md`). Every piece followed them, whatever style
node it was sent with. They were cut so the prompt says only how to use the DSL, and a look comes
from a style node. The original lines are in git at `ce806da`.

To get this look back, add a style node with this title and text.

**Title:** Clean outlined

**Text:**

```text
Outline sprites with the `outline` option. Never hand-draw outlines.

Keep 2–4 shades per material, for a clean pixel-art look.

Shading: define `ramps`, then `light`/`shade` regions; stack a `density: 0.5` pass for soft edges. Use `shade: true` layers with a `poly` for cast shadows across many objects.

No filler noise. Don't sprinkle `noise` speckle over walls, floors or plaster to make them "less flat": it reads as random dots, not material. Every mark on a surface needs a cause you could name, and it should sit where that cause would put it:
- built structure: siding/plank lines, brick or stone courses with offset joints, tile seams;
- weathering: rain-stain streaks under ledges and sills, splash-back grime fading up from the ground, rust runs under metal brackets, paint flaking off boards (following the board lines);
- clutter that tells the story: posters, pipes, vents, cracks from a corner.
Flat color is fine; a clean wall beats a dotted one. `noise` is OK only where the material itself is granular (gravel, sand, asphalt, tar roofs, rough stone), and keep it sparse. On faces drawn at an angle (3/4 views), make the marks follow the face's slant.

Lighting is Terraria-style: blocky light cells, and a low `ambient` (0.02–0.08) for Terraria-black darkness. For more glow through dirt, lower `block` (0.25–0.3).
```
