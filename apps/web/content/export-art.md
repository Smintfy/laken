# Export art into your game

Laken writes finished art into your game's folder as PNG files, with the frame data of each animation in `.lua` and `.json`. It writes a sound as one `.wav` file.

Every export writes inside the export folder. It is your game's folder unless you set [`LAKEN_EXPORT_DIR`](configuration.md#environment-variables).

## Export from the Assets panel

The Assets panel holds the project's slots, one for each file your game loads. A slot holds one asset or sheet of an art node, or one sound, and its files take the slot's name.

1. Select an art or sound node on the board.
2. Click **Add to Assets** in the node's toolbar, and choose the asset or sheet. For a sound node, the menu offers one slot, named after the sound's title.
3. Open the **Assets** tab in the sidebar.
4. To write into a subfolder, click the **Export folder** button and type one, such as `assets/sprites`.
5. Click **Export all**. To export one slot, point at its row and click its **Export** button.

A slot follows its node. Each export writes the art or sound that the node has at that time. Laken skips a slot that is empty, still working, or whose art does not build, and tells you why.

If you delete a node that fills a slot, the slot keeps a copy of its art or WAV and still exports it. Undo brings the node back, and the slot follows it again.

## Export from an agent

- `export_slots` writes every filled slot, or only the slots that it names, into the folder that the Assets panel sets.
- `export` writes one art node's files. Pass `dir` to write into a subfolder, such as `assets/sprites`, and `assets` to write only some assets and sheets.
- `export` also writes a sound node's WAV. Pass `name` to choose the file's name. Without it, the name comes from the sound's title.

[Connect an agent](connect-an-agent.md) lists the other tools.

## The files Laken writes

The files sit side by side in one folder. `export` names them after the asset, and `export_slots` names them after the slot.

| What | Files |
| --- | --- |
| Sprite or scene | `name.png` |
| Animation | `name.png`, a strip of its frames from left to right, with `name.lua` and `name.json` for the frame positions, durations in milliseconds and tags |
| Sheet | `name.png`, with `name.lua` and `name.json` as for an animation |
| Layers | `name/layer.png` for each layer, when the art makes layers |
| Lighting | `name_n.png`, a normal map, when the art makes one |
| Sound | `name.wav`, the WAV that Laken rendered: mono, 44,100&nbsp;Hz, 16-bit |

A slot's name replaces its asset's name everywhere. A slot `worker_blink` that holds the animation `blink` writes `worker_blink.png`, `.lua` and `.json`, with the tag `worker_blink` and the frames `worker_blink_0`, `worker_blink_1` and so on. A sheet keeps the names of its frames and tags.

## Read the files in your game

`name.lua` returns a table with the image's file name, its size, the frames and the tags:

```lua
return {
	image = "slime_hop.png",
	width = 144,
	height = 20,
	frames = {
		{ name = "slime_hop_0", x = 0, y = 0, w = 24, h = 20, duration = 110 },
		-- one line for each frame
	},
	tags = {
		["slime_hop"] = { from = 1, to = 6 },
	},
}
```

In LÖVE, load it with `love.filesystem.load("assets/sprites/slime_hop.lua")()` or with `require`. Tag numbers count from 1 and are indexes into `frames`.

`name.json` uses the format that Aseprite exports. Its frames count from 0.

To play an animation, draw the strip's frame at `x`, `y`, `w`, `h` for `duration` milliseconds, then go to the next one.

## Names and overwrites

- An export replaces a file that has the same name. Laken writes each file whole before it replaces the old one, so a game that reloads its assets never reads half a file.
- Laken does not delete old files. Remove the files of a renamed asset yourself.
- Slot and asset names use letters, digits, `_`, `-`, `.` and spaces. A slot name has at most 64 characters and does not start with a dot or a space.
- Names that differ only in case count as one name. An art slot and a sound slot can have the same name, because they write different files. If 2 assets would write the same file, Laken writes the first and asks you to rename the other.
- If Laken refuses an export, check that the export folder exists, and that `dir` is a relative path inside it with no `..`.
