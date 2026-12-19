/** What Laken adds to Tailwind's class merging: the control sizes as spacing, and the frames, of which an element wears one. */
const config = {
  extend: {
    theme: { spacing: ["control-sm", "control", "control-lg"] },
    classGroups: { frame: ["bevel", "bevel-in", "well", "slab", "frame-none"] },
  },
};

export default config;
