# Keep art on one palette

A palette node holds a list of colors for a set of pieces. A prompt from a palette starts the art file with those colors, and art linked to a palette shows how many of its colors are outside it.

A palette holds up to 62 colors. Each color has a hex value and an optional short name, such as `outline` or `oak dark`. A board can hold several palettes.

## Make a palette

Make a palette, and add its colors, in these ways:

- To start an empty palette, click the **Palette** button in the tool column.
- To collect the colors of art you have, select the art nodes, click the **Palette** button in the selection toolbar, and choose **New palette from selection**. The palette takes the colors that the art files draw, the most used first, and Laken links the art to it.
- To add a color to a palette, type a hex value such as `#1b1630` in the **Add #hex or paste a list** field on the palette, and press Enter.
- To add many colors at once, paste a list into the same field, such as the colors in a style's text. Laken adds every hex value in the list. A line with one hex value gives its other words to that color as its name.

To change a color, click its swatch. You can type a new hex value, pick a color, rename the color, or remove it.

## Draw with a palette

To draw a new piece with a palette, select the palette and send a prompt. To use a palette in a prompt from an art node, Cmd-click the palette to bring it into the prompt. A prompt takes one palette.

A new piece starts its art file with the palette's colors, and the model draws with them. A prompt from an art node keeps that node's art, and the model draws what it adds or changes with the palette's colors. Laken links each new node to the palette. A prompt from an art node that has a palette keeps the link on the new node, and Laken tells the model the palette again when the palette has changed.

## Check art against a palette

To link art that you already have, select the art nodes, click the **Palette** button in the selection toolbar, and choose a palette. Choose **No palette** to remove the link. A palette links only art on its own page.

An art node linked to a palette shows a mark:

- A small square means that every color the art file writes is in the palette.
- A number means that many colors are outside the palette. Point at it to see each color and how many pixels use it.
- A faint square means that Laken is still counting the colors.

If the art file does not load, the node shows no mark. Laken does not check the colors that lighting, glow, blending, or transparency make.

## Change a palette

When you change a palette, Laken does not redraw any art. The art keeps its colors, and only the mark changes. To move a piece onto the changed palette, send a prompt from it that asks for that.

An agent can use palettes too. [Connect an agent](connect-an-agent.md) lists `write_palette` and `link_palette`.
