import { createCn } from "cn/config"

// The control heights are spacing tokens in globals.css. Unless the merger knows them, h-control and h-control-sm both survive a merge and CSS order picks one.
export const cn = createCn({ extend: { theme: { spacing: ["control-sm", "control", "control-lg"] } } })
