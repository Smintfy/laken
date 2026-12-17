import { createCn } from "cn/config"

export const cn = createCn({
  extend: {
    theme: { spacing: ["control-sm", "control", "control-lg"] },
    classGroups: { frame: ["bevel", "bevel-in", "well", "slab", "frame-none"] },
  },
})
