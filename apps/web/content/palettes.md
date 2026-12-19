# Keep art on one palette

A palette node holds up to 62 colors. A prompt sent with a palette draws in those colors, and art linked to a palette shows how many of its colors are outside it.

## Make a palette

- To start an empty palette, click the **Palette** button in the tool column.
- To collect the colors of art you have, select the art nodes, click the **Palette** button in the selection toolbar, and choose **New palette from selection**. Laken links the art to the new palette.
- To add a color, type a hex value such as `#1b1630` in the **Add #hex or paste a list** field, and press Enter. To add many colors, paste a list. On a line with 1 hex value, the other words become the color's name.
- To change a color, click its swatch.

## Draw with a palette

Select the palette and send a prompt. From an art node, Cmd-click the palette to bring it into the prompt. A prompt takes one palette.

Laken links each new node to the palette, and later prompts from that node keep the link.

## Check art against a palette

To link art that you already have, select the art nodes, click the **Palette** button in the selection toolbar, and choose a palette on the same page. Choose **No palette** to remove the link.

A linked art node shows a mark:

- A small square means that every color in the art is in the palette.
- A number means that many colors are outside the palette. Point at it to see each color and how many pixels use it.
- A faint square means that Laken is still counting.

Laken does not check the colors that lighting, glow, blending or transparency make.

## Change a palette

A change to a palette does not redraw any art. Only the marks change. To move art onto the changed palette, ask for that in a prompt from its node.

An agent can use palettes with `write_palette` and `link_palette`. See [Connect an agent](connect-an-agent.md).
