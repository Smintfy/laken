# Export art into your game

Laken writes finished art into your game's folder as PNG files, with the frame data of each animation in `.lua` and `.json`.

## The export folder

Every export writes inside one folder, the export folder. It is your game's folder unless you set `LAKEN_EXPORT_DIR`. Laken prints it on the `Exports` line when it starts.

You choose the export folder. An agent can only choose a subfolder inside it. [Configuration](configuration.md#environment-variables) says where `LAKEN_EXPORT_DIR` may come from.

## Export from the Assets panel

The Assets panel holds the project's slots, one for each file your game loads. A slot holds one asset or sheet of an art node, and its files take the slot's name.

1. Select an art node on the board.
2. Click **Add to Assets** in the node's toolbar, and choose the asset or sheet.
3. Open the **Assets** tab in the sidebar.
4. To choose where the files go, click the **Export folder** button and type a folder inside the export folder, such as `assets/sprites`.
5. Click **Export all**. To export one slot, point at its row and click its **Export** button.

A slot follows its node. Each export writes the art that the node has at that time. If you delete the node, Laken keeps a copy of its art for the slot.

The folder from step 4 belongs to the project. If you set none, the project writes into the export folder itself.

Slot names use the letters A to Z in either case, digits, `_`, `-`, `.` and spaces. A name does not start with a dot or a space, and has at most 64 characters. Names that differ only in case count as one slot.

Laken skips a slot that is empty, whose node is still drawing, or whose art does not build or no longer has that asset. It writes the other slots and tells you why it skipped each one.

## Export from an agent

An agent uses the same export folder:

- `export_slots` writes every filled slot, or only the slots that it names. It writes into the project's folder from the Assets panel. The agent can read that folder with `read_slots`, and it cannot change it.
- `export` writes one art node's files. It passes `dir` to write into a subfolder, such as `assets/sprites`, and Laken makes the subfolder if it is missing. It passes `assets` to write only some assets and sheets.

[Connect an agent](connect-an-agent.md) lists the other tools.

## The files Laken writes

The files sit side by side in one folder. `export` names them after the asset, and `export_slots` names them after the slot.

| Art | Files |
| --- | --- |
| Sprite or scene | `name.png` |
| Animation | `name.png`, a strip of its frames from left to right, with `name.lua` and `name.json` for the frame positions, durations in milliseconds and tags |
| Sheet | `name.png`, with `name.lua` and `name.json` as for an animation |
| Layers | `name/layer.png` for each layer, when the art makes layers |
| Lighting | `name_n.png`, a normal map, when the art makes one |

When a slot's name differs from its asset's name, everything in the files follows the slot. A slot `worker_blink` that holds the animation `blink` writes `worker_blink.png`, `worker_blink.lua` and `worker_blink.json`, and names its tag `worker_blink` and its frames `worker_blink_0`, `worker_blink_1` and so on. A sheet keeps the names of its frames and tags, and only its files take the slot's name.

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

`name.json` uses the format that Aseprite exports, which many engines read. Its frames count from 0.

To play an animation, draw the strip's frame at `x`, `y`, `w`, `h`, and show it for `duration` milliseconds before you go to the next one.

## How Laken writes the files

An export replaces a file that has the same name. Laken writes each file whole before it replaces the old one, so a game that reloads its assets never reads half a file. Laken does not delete old files, so remove the files of a renamed asset yourself.

Laken refuses an export, and writes nothing, in these cases:

- The export folder does not exist or is not a folder.
- `dir` is an absolute path, contains `..`, or leads out of the export folder through a symbolic link.
- An asset name has a character other than a letter, a digit, `_`, `-`, `.` or a space.

If two assets would write the same file name, the first one keeps the name. Laken does not write the other one, and its error asks you to rename one of them. Names that differ only in case count as the same name.
