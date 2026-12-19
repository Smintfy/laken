# Make sound effects

Laken makes short sound effects for your game, such as a coin pickup, a jump or a laser shot. A sound is a node on the board, like art.

## Make a sound

1. Click an empty part of the board to clear the selection.
2. Type what you want to hear in the composer, and press Enter:

   ```text
   A coin pickup sound
   ```

   Laken's model reads the prompt and decides if you asked for a picture or a sound. To start a sound yourself, click **Sound** in the tool column, select the new node and type the prompt.

3. When the sound is done, the node shows its waveform and its length. Click the waveform to play it.

   ![A sound node on the board, selected. It shows the waveform of the coin sound and says 0.52 s. Its toolbar has Add to Assets and Save .wav.](../public/shots/sound-node@2x.png)

4. Double-click the node to open it beside its conversation. Click **Board** to go back.

If the model fails, or the run stops before the sound is done, select the node and click **Retry** in its toolbar. The same node continues from where its work stopped, and keeps any sound it already has until the model writes a new one.

## Change a sound

A prompt that you send from a sound makes a new sound, joined to the first by a wire. The first sound stays as it was.

1. Click the sound to select it.
2. Type the change, and press Enter:

   ```text
   Lower and longer, like a big treasure coin
   ```

A node stays a picture or a sound after its first prompt. To get a sound that goes with a piece of art, clear the selection and send a new prompt.

A style node works for sounds too. Click **Style** in the tool column and write how your sounds are made, for example `Old console sound chip: square and triangle waves and noise only, no reverb`. Then select the style and send a prompt from it, such as `jump`.

## What a sound is

The model writes a definition of the sound: its waves or noise, how it fades, its filters and its effects. Laken checks the definition and renders it once into a WAV file.

- Each WAV is mono, 44,100&nbsp;Hz and 16-bit.
- A sound lasts at most 5&nbsp;seconds.
- Laken keeps the WAV it rendered. A sound with noise or reverb would come out a little different in each render, so Laken never renders it again: what you hear is what your game gets.

## Use a sound in your game

The Assets panel holds sounds the same way it holds art. A sound's slot writes one file, `slot.wav`.

A sound slot and an art slot can have the same name. A slot `coin` for the art and a slot `coin` for the sound give your game `coin.png` and `coin.wav`. In the panel, the sound's row shows a waveform, and an empty sound slot shows a speaker.

1. Select the sound.
2. Click **Add to Assets** in the node's toolbar. The menu offers one slot, named after the sound's title. A sound never replaces the art in a slot of the same name. It goes into a sound slot of that name.

   ![The Add to Assets menu of the coin sound. It offers coin.wav, marked New.](../public/shots/sound-add-to-assets@2x.png)

3. Open the **Assets** tab in the sidebar. Click a sound's waveform to play it.
4. Click **Export all**, or point at the slot's row and click its **Export** button.

   ![The Assets panel with a slot for the chest art and slots for the coin, jump and laser sounds, each with a small waveform.](../public/shots/sound-assets@2x.png)

To save one sound without a slot, click **Save .wav** in its toolbar, or **Export .wav** when the sound is open. The browser downloads the file.

If you delete a sound that fills a slot, the slot keeps a copy of its WAV, and the copy still plays and exports. Undo brings the node back, and the slot follows it again.

[Export art into your game](export-art.md) covers slots, the export folder and how Laken names and replaces files.

## Write a sound from an agent

An agent can write a sound itself, with no model and no credits:

1. It calls `sound_guide` to read how a definition is written.
2. It calls `write_sound` with a title and a definition:

   ```json
   {
     "title": "jump",
     "definition": {
       "source": { "type": "square", "frequency": { "start": 260, "end": 780 } },
       "envelope": { "decay": 0.18 },
       "gain": 0.35
     }
   }
   ```

Laken renders the definition and answers with the sound's length, its peak and whether it clips. `fill_slot` puts the sound into a slot, and `export` writes its WAV into your game. [Connect an agent](connect-an-agent.md) lists the other tools.
