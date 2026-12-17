import { createCn } from "cn/config"

// The control heights are spacing tokens in globals.css. Unless the merger knows them, h-control and h-control-sm both survive a merge and CSS order picks one.
// A control has one frame (globals.css). The frames all set the same shadow layer, so unless the merger knows them, two survive a merge and CSS order picks one.
export const cn = createCn({
  extend: {
    theme: { spacing: ["control-sm", "control", "control-lg"] },
    classGroups: { frame: ["bevel", "bevel-in", "well", "slab", "frame-none"] },
  },
})
