import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";

import { Island } from "@laken/ui/components/island";
import { buttonVariants } from "@laken/ui/components/ui/button";
import { cn } from "@laken/ui/lib/utils";
import { Anim, Cells, Checker, Node, Port, Px, Strip, Wires } from "@/components/board";
import { CopyCommand } from "@/components/copy-command";
import { StripPlayer } from "@/components/strip-player";
import { REPOSITORY } from "@/lib/site";

const COMMAND = `git clone ${REPOSITORY}`;

/** A statement beside its strip on a wide screen, above it on a narrow one. */
function Row({ first = false, children }: { first?: boolean; children: ReactNode }) {
  return (
    <section
      className={cn(
        "min-[1180px]:grid min-[1180px]:grid-cols-[minmax(0,1fr)_664px] min-[1180px]:items-start min-[1180px]:gap-14",
        first ? "min-[1180px]:mt-2" : "mt-22 min-[1180px]:mt-26",
      )}
    >
      {children}
    </section>
  );
}

function Say({ children }: { children: ReactNode }) {
  return <h2 className="mb-6 max-w-160 text-[32px] leading-8 min-[1180px]:m-0">{children}</h2>;
}

const FILES = ["hero_walk", "slime_hop", "coin_spin"].flatMap((name) => [".png", ".lua", ".json"].map((ext) => name + ext));

const SLOTS = [
  { name: "hero_walk", size: "24x32", art: <Anim name="hero_walk_down" w={24} h={32} frames={4} scale={1} alt="The lamplighter walking" /> },
  { name: "slime_hop", size: "24x20", art: <Anim name="slime_hop" w={24} h={20} frames={6} scale={1} alt="The moss slime hopping" /> },
  { name: "coin_spin", size: "16x16", art: <Anim name="coin_spin" w={16} h={16} frames={6} scale={1} alt="A gold coin spinning" /> },
  { name: "oil_flask", size: "16x16", art: <Px name="oil_flask" width={16} height={16} alt="A flask of lamp oil" /> },
  { name: "matchbox", size: "16x16", art: <Px name="matchbox" width={16} height={16} alt="A matchbox" /> },
  { name: "key", size: "16x16", art: <Px name="key" width={16} height={16} alt="A key" /> },
];

const CALLS = [
  ["read_board", "13 nodes, 6 slots"],
  ["prompt", "a moss slime that hops, six frames"],
  ["validate", "baseline and loop pass"],
  ["export_slots", "wrote 6 slots to assets/sprites"],
];

const MUTED_LINK = "underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-select-ring";

export default function Home() {
  return (
    <main className="mx-auto max-w-178 px-6 pt-6 pb-18 leading-4 min-[1180px]:max-w-290 min-[1180px]:px-8 min-[1180px]:pt-8 min-[1180px]:pb-24">
      <nav className="flex justify-end gap-2">
        <Link className={buttonVariants({ variant: "secondary" })} href="/docs">Docs</Link>
        <a className={buttonVariants({ variant: "secondary" })} href={REPOSITORY}>GitHub</a>
      </nav>

      <Row first>
        <div>
          <h1 className="text-[96px] leading-[72px]">Laken</h1>
          <p className="mt-4 max-w-150 text-[32px] leading-8">A pixel-art studio that runs on your machine, next to your game.</p>
          <CopyCommand command={COMMAND} />
        </div>
        <div className="mt-8 min-[1180px]:mt-0">
          <Strip height={376} label="A Laken board. Three small nodes, Lamplighter, Ground tiles and Cottage, are wired into one large node that plays a village square at dusk.">
            <Wires height={376} tint="art" paths={["M104,52 H136 V172 H168", "M104,188 H168", "M104,324 H136 V204 H168"]} />
            <Node title="Lamplighter" left={0} top={0} width={104} ports={<Port right={-5} top={47} />}>
              <Checker height={64}><Anim name="hero_walk_down" w={24} h={32} frames={4} scale={2} alt="The lamplighter walking down" /></Checker>
            </Node>
            <Node title="Ground tiles" left={0} top={136} width={104} ports={<Port right={-5} top={47} />}>
              <Checker height={64}>
                <div className="grid grid-cols-2">
                  <Px name="tile_grass" width={32} height={32} alt="Grass tile" eager />
                  <Px name="tile_path" width={32} height={32} alt="Dirt path tile" eager />
                  <Px name="tile_cobble" width={32} height={32} alt="Cobblestone tile" eager />
                  <Anim name="tile_water" w={16} h={16} frames={4} scale={2} alt="Water tile, rippling" />
                </div>
              </Checker>
            </Node>
            <Node title="Cottage" left={0} top={272} width={104} ports={<Port right={-5} top={47} />}>
              <Checker height={64}><Px name="cottage" width={56} height={60} alt="A cottage with a red roof" eager /></Checker>
            </Node>
            <Node
              title="Village square at dusk"
              left={168}
              top={0}
              width={496}
              selected
              ports={<><Port left={-5} top={167} /><Port left={-5} top={183} /><Port left={-5} top={199} /></>}
            >
              <Checker height={336}>
                <picture>
                  <source media="(prefers-reduced-motion: reduce)" srcSet="/art/village_square.png" />
                  <Image
                    className="block [image-rendering:pixelated]"
                    src="/art/village_square.gif"
                    width={480}
                    height={336}
                    alt="A village square at dusk: the lamplighter walks past lit lamp posts, a cottage, a well and a slime"
                    loading="eager"
                  />
                </picture>
              </Checker>
            </Node>
          </Strip>
        </div>
      </Row>

      <Row>
        <Say>Every prompt makes a node. Ask for up to four takes, then prompt from the one you keep.</Say>
        <Strip height={248} label="Three takes on a lamplighter, each in its own node. The first is selected and wired into a node that shows him walking in four directions.">
          <Wires height={248} tint="art" paths={["M56,224 V244 H392 V124 H416"]} />
          <Node title="Take A" left={0} top={40} width={112} selected ports={<Port left={51} bottom={-5} />}>
            <Checker height={144}><Px name="hero_a" width={96} height={128} alt="Take A: the lamplighter in a straw hat and a teal coat" /></Checker>
          </Node>
          <Node title="Take B" left={128} top={40} width={112}>
            <Checker height={144}><Px name="hero_b" width={96} height={128} alt="Take B: the lamplighter in a green hood and a red cloak" /></Checker>
          </Node>
          <Node title="Take C" left={256} top={40} width={112}>
            <Checker height={144}><Px name="hero_c" width={96} height={128} alt="Take C: the lamplighter in a red cap and a blue coat" /></Checker>
          </Node>
          <Node title="Walk in four directions" left={416} top={0} width={248} ports={<Port left={-5} top={119} />}>
            <Checker height={208}>
              <div className="grid grid-cols-2 gap-x-4 gap-y-2">
                <Anim name="hero_walk_down" w={24} h={32} frames={4} scale={3} alt="Take A walking down" />
                <Anim name="hero_walk_left" w={24} h={32} frames={4} scale={3} alt="Take A walking left" />
                <Anim name="hero_walk_right" w={24} h={32} frames={4} scale={3} alt="Take A walking right" />
                <Anim name="hero_walk_up" w={24} h={32} frames={4} scale={3} alt="Take A walking up" />
              </div>
            </Checker>
          </Node>
        </Strip>
      </Row>

      <Row>
        <Say>Write a look once, as a style node. Wire it into every node that should share it.</Say>
        <Strip height={264} label="A style node named Lantern Road, wired into three art nodes: a cottage, a lit lamp post and a tree.">
          <Wires height={264} tint="style" paths={["M168,102 H180 V256 H588 V237", "M284,256 V237", "M444,256 V237"]} />
          <Node title="Lantern Road" left={0} top={32} width={168} text ports={<Port tint="style" right={-5} top={65} />}>
            A village at dusk, seen from above. One pixel of ink outline. Three tones per material. Cool light from the top left, warm light from the lamps.
          </Node>
          <Node title="Cottage" left={192} top={0} width={184} ports={<Port tint="style" left={87} bottom={-5} />}>
            <Checker height={192}><Px name="cottage" width={168} height={180} alt="A cottage with a red roof" /></Checker>
          </Node>
          <Node title="Lamp post" left={388} top={0} width={112} ports={<Port tint="style" left={51} bottom={-5} />}>
            <Checker height={192}><Anim name="lamp_lit" w={32} h={48} frames={4} scale={3} alt="A lit lamp post, its flame flickering" /></Checker>
          </Node>
          <Node title="Village props" left={512} top={0} width={152} ports={<Port tint="style" left={71} bottom={-5} />}>
            <Checker height={192}><Px name="tree" width={120} height={156} alt="A leafy tree" /></Checker>
          </Node>
        </Strip>
      </Row>

      <Row>
        <Say>An animation is frames with their own durations. Export writes one PNG strip, with the timings in .lua and .json.</Say>
        <Strip height={208} label="A node that plays a six-frame hop of a moss slime, wired to its exported strip of six frames. Below it, the four-frame strip of a moth.">
          <Wires height={208} tint="art" paths={["M216,100 H240 V28 H264"]} />
          <Node title="Moss slime" left={0} top={0} width={216} ports={<Port right={-5} top={95} />}>
            <Checker height={136}><Anim name="slime_hop" w={24} h={20} frames={6} scale={5} alt="The moss slime hopping" /></Checker>
            <Cells name="slime_hop" frames={6} />
          </Node>
          <Checker height={56} className="absolute" style={{ left: 264, top: 0, width: 304 }}>
            <Px name="slime_hop" width={288} height={40} alt="The moss slime's exported strip: six frames side by side" />
          </Checker>
          <p className="absolute whitespace-pre text-ground-muted" style={{ left: 264, top: 68 }}>slime_hop.png   slime_hop.lua   slime_hop.json</p>
          <Checker height={56} className="absolute" style={{ left: 264, top: 112, width: 208 }}>
            <Px name="moth_fly" width={192} height={40} alt="The lantern moth's exported strip: four frames side by side" />
          </Checker>
          <p className="absolute whitespace-pre text-ground-muted" style={{ left: 264, top: 180 }}>moth_fly.png   moth_fly.lua   moth_fly.json</p>
        </Strip>
      </Row>

      <Row>
        <Say>Name a slot for each file your game loads. Export writes them into the game&apos;s folder.</Say>
        <Strip height={296}>
          <Wires height={296} tint="art" paths={["M288,52 H344"]} />
          <div className="absolute bg-card p-2 text-card-foreground shadow-island" style={{ left: 0, top: 0, width: 288 }}>
            <div className="flex h-control items-center justify-between pl-2">
              Assets
              <span className={cn(buttonVariants({ variant: "secondary" }), "cursor-default")}>Export</span>
            </div>
            {SLOTS.map(({ name, size, art }) => (
              <div key={name} className="mt-1 flex h-[36px] items-center gap-2 bg-accent px-2">
                <span className="grid size-8 place-items-center overflow-hidden bg-checker inset-ring inset-ring-ink">{art}</span>
                {name}
                <span className="ml-auto text-muted-foreground">{size}</span>
              </div>
            ))}
          </div>
          <pre className="absolute bg-well px-3 py-2 leading-5 text-ink well" style={{ left: 344, top: 0, width: 320 }}>
            <span className="text-faint">my-game/assets/sprites/</span>
            {FILES.map((file) => `\n  ${file}`)}
            {"\n  oil_flask.png\n  matchbox.png\n  key.png"}
          </pre>
        </Strip>
      </Row>

      <Row>
        <Say>A coding agent can run the board over MCP, with no browser tab open.</Say>
        <Strip height={112}>
          <Island className="absolute top-0 left-0 h-control gap-2 px-3 py-0">
            <span className="size-2 bg-online ring-1 ring-ink" />
            MCP connected
          </Island>
          <pre className="absolute bg-well px-3 py-2 leading-6 text-ink well" style={{ left: 184, top: 0, width: 480 }}>
            {CALLS.map(([tool, said], i) => (
              <span key={tool}>
                {i > 0 && "\n"}
                {tool.padEnd(15)}
                <span className="text-faint">{said}</span>
              </span>
            ))}
          </pre>
        </Strip>
      </Row>

      <footer className="mt-22 min-[1180px]:mt-26">
        <CopyCommand command={COMMAND} />
        <nav className="mt-10 flex gap-6 text-[32px] leading-8 text-ground-muted">
          <Link className={MUTED_LINK} href="/docs">Docs</Link>
          <a className={MUTED_LINK} href={REPOSITORY}>GitHub</a>
        </nav>
      </footer>
      <StripPlayer />
    </main>
  );
}
