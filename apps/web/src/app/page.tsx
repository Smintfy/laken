import Image from "next/image";
import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";

import { Island } from "@laken/ui/components/island";
import { buttonVariants } from "@laken/ui/components/ui/button";
import { cn } from "@laken/ui/lib/utils";
import { Anim, Cells, Checker, Node, Port, Px, Strip, Turn, Wires } from "@/components/board";
import { CaveLoop } from "@/components/cave-loop";
import { CopyCommand } from "@/components/copy-command";
import { DoorReveal } from "@/components/door-reveal";
import { ExternalLink } from "@/components/external-link";
import { StripPlayer } from "@/components/strip-player";
import { ThemeToggle } from "@/components/theme-toggle";
import { Town } from "@/components/town";
import { DOOR } from "@/lib/door";
import { REPOSITORY, SETUP_COMMAND } from "@/lib/site";

const WIDE_ROW = "min-[1180px]:grid min-[1180px]:grid-cols-[minmax(0,1fr)_664px] min-[1180px]:items-start min-[1180px]:gap-14";
const FLIPPED_ROW = "min-[1180px]:nth-of-type-[even]:grid-cols-[664px_minmax(0,1fr)] min-[1180px]:nth-of-type-[even]:[&>h2]:order-last";

/**
 * A statement beside its strip on a wide screen, above it on a narrow one. The rows are the page's
 * only sections, and every second one puts its statement on the right.
 */
function Row({ children }: { children: ReactNode }) {
  return <section className={cn("mt-22 min-[1180px]:mt-26", WIDE_ROW, FLIPPED_ROW)}>{children}</section>;
}

function Say({ children }: { children: ReactNode }) {
  return <h2 className="mb-6 max-w-160 text-[32px] leading-8 min-[1180px]:m-0">{children}</h2>;
}

const FILES = ["hero_walk", "slime_hop", "coin_spin"].flatMap((name) => [".png", ".lua", ".json"].map((ext) => name + ext));

const SLOTS = [
  { name: "hero_walk", size: "24x32", art: <Anim name="hero_walk_down" w={24} h={32} scale={1} alt="The lamplighter walking" /> },
  { name: "slime_hop", size: "24x20", art: <Anim name="slime_hop" w={24} h={20} scale={1} alt="The moss slime hopping" /> },
  { name: "coin_spin", size: "16x16", art: <Anim name="coin_spin" w={16} h={16} scale={1} alt="A gold coin spinning" /> },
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

/** The takes in the order they are selected: the wearer's look, where the node sits in the strip, and the name its walks start with. */
const TAKES = [
  { title: "Take A", look: "a straw hat and a teal coat", left: 0, still: "hero_a", walk: "hero_walk" },
  { title: "Take B", look: "a green hood and a red scarf", left: 128, still: "hero_b", walk: "hero_b_walk" },
  { title: "Take C", look: "a red cap and a blue coat", left: 256, still: "hero_c", walk: "hero_c_walk" },
];
const WAYS = ["down", "left", "right", "up"];
/** Each take stays selected for four loops of its 600ms walk, so a walk is never cut mid-step. */
const TAKE_TURNS = TAKES.map(() => 2400);
/**
 * Six hops of the slime (660ms each), then eleven wing beats of the moth (360ms each). Both are whole
 * loops on the page's one clock, so neither animation is cut mid-loop when the node changes.
 */
const PLAY_TURNS = [3960, 3960];

const MUTED_LINK = "underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-select-ring";

const HERO_LABEL = "A Laken board. Three small nodes, Lamplighter, Ground tiles and Cottage, are wired into one large node that plays a village square at dusk.";

/**
 * The village square, playing, at a whole multiple of its 160x112 size. Over its cottage door lies the
 * door's own strip, which the door reveal opens as the visitor scrolls. Its first frame is the scene's pixels.
 */
function VillageSquare({ scale }: { scale: number }) {
  const door = {
    left: (DOOR.left - DOOR.rim) * scale,
    top: (DOOR.top - DOOR.rim) * scale,
    "--w": DOOR.width + 2 * DOOR.rim,
    "--h": DOOR.height + 2 * DOOR.rim,
    "--s": scale,
    "--f": "var(--door, 0)",
    backgroundImage: "url(/art/cottage_door.png)",
  } as CSSProperties;
  return (
    <div className="relative">
      <picture>
        <source media="(prefers-reduced-motion: reduce)" srcSet="/art/village_square.png" />
        <Image
          className="block [image-rendering:pixelated]"
          src="/art/village_square.gif"
          width={160 * scale}
          height={112 * scale}
          alt="A village square at dusk: the lamplighter walks past lit lamp posts, a cottage, a well and a slime"
          loading="eager"
        />
      </picture>
      <span data-door aria-hidden className="anim absolute" style={door} />
    </div>
  );
}

/** The hero board in the 664px strip, under 1180px. */
function HeroBoard() {
  return (
    <Strip height={376} label={HERO_LABEL} className="mt-12 min-[1180px]:hidden">
      <Wires height={376} tint="art" paths={["M104,52 H136 V172 H168", "M104,188 H168", "M104,324 H136 V204 H168"]} />
      <Node title="Lamplighter" left={0} top={0} width={104} ports={<Port right={-5} top={47} />}>
        <Checker height={64}><Anim name="hero_walk_down" w={24} h={32} scale={2} alt="The lamplighter walking down" /></Checker>
      </Node>
      <Node title="Ground tiles" left={0} top={136} width={104} ports={<Port right={-5} top={47} />}>
        <Checker height={64}>
          <div className="grid grid-cols-2">
            <Px name="tile_grass" width={32} height={32} alt="Grass tile" eager />
            <Px name="tile_path" width={32} height={32} alt="Dirt path tile" eager />
            <Px name="tile_cobble" width={32} height={32} alt="Cobblestone tile" eager />
            <Anim name="tile_water" w={16} h={16} scale={2} alt="Water tile, rippling" />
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
        <Checker height={336}><VillageSquare scale={3} /></Checker>
      </Node>
    </Strip>
  );
}

/** The hero board at 1096px, the width of the page's column, from 1180px. The scene ends at the column's right edge. */
function WideHeroBoard() {
  return (
    <Strip width={1096} height={528} label={HERO_LABEL} className="mt-16 hidden min-[1180px]:block">
      <Wires width={1096} height={528} tint="art" paths={["M160,96 H300 V260 H440", "M160,276 H440", "M160,456 H300 V292 H440"]} />
      <Node title="Lamplighter" left={0} top={0} width={160} ports={<Port right={-5} top={91} />}>
        <Checker height={128}><Anim name="hero_walk_down" w={24} h={32} scale={3} alt="The lamplighter walking down" /></Checker>
      </Node>
      <Node title="Ground tiles" left={0} top={180} width={160} ports={<Port right={-5} top={91} />}>
        <Checker height={128}>
          <div className="grid grid-cols-2">
            <Px name="tile_grass" width={48} height={48} alt="Grass tile" eager />
            <Px name="tile_path" width={48} height={48} alt="Dirt path tile" eager />
            <Px name="tile_cobble" width={48} height={48} alt="Cobblestone tile" eager />
            <Anim name="tile_water" w={16} h={16} scale={3} alt="Water tile, rippling" />
          </div>
        </Checker>
      </Node>
      <Node title="Cottage" left={0} top={360} width={160} ports={<Port right={-5} top={91} />}>
        <Checker height={128}><Px name="cottage" width={112} height={120} alt="A cottage with a red roof" eager /></Checker>
      </Node>
      <Node
        title="Village square at dusk"
        left={440}
        top={20}
        width={656}
        selected
        ports={<><Port left={-5} top={235} /><Port left={-5} top={251} /><Port left={-5} top={267} /></>}
      >
        <Checker height={448}><VillageSquare scale={4} /></Checker>
      </Node>
    </Strip>
  );
}

export default function Home() {
  return (
    <main className="leading-4">
      <DoorReveal>
        <div className="mx-auto max-w-178 px-6 pt-6 min-[1180px]:max-w-290 min-[1180px]:px-8 min-[1180px]:pt-8">
          <nav className="flex justify-end gap-2">
            <ThemeToggle />
            <Link className={buttonVariants({ variant: "secondary", size: "lg" })} href="/docs">Docs</Link>
            <ExternalLink className={buttonVariants({ variant: "secondary", size: "lg" })} href={REPOSITORY}>GitHub</ExternalLink>
          </nav>

          <header className="min-[1180px]:mt-2">
            <h1 className="text-[96px] leading-[72px]">Laken</h1>
            <p className="mt-4 max-w-150 text-[32px] leading-8">A pixel-art studio that runs locally, next to your game.</p>
            <CopyCommand command={SETUP_COMMAND} />
          </header>
          <HeroBoard />
          <WideHeroBoard />
        </div>
      </DoorReveal>

      <div className="mx-auto max-w-178 px-6 min-[1180px]:max-w-290 min-[1180px]:px-8">
        <Row>
          <Say>Every prompt makes a node. Ask for up to four takes, then prompt from the one you keep.</Say>
          <Strip height={248} cycle={TAKE_TURNS} label="Three takes on a lamplighter, each in its own node, selected one after the other. The selected take is wired into a node that shows it walking in four directions.">
            {TAKES.map(({ title, left }, step) => (
              <Turn key={title} step={step}>
                <Wires height={248} tint="art" paths={[`M${left + 56},224 V244 H392 V124 H416`]} />
              </Turn>
            ))}
            {TAKES.map(({ title, look, left, still }, step) => (
              <Node key={title} title={title} left={left} top={40} width={112} selectedAt={step} ports={<Turn step={step}><Port left={51} bottom={-5} /></Turn>}>
                <Checker height={144}><Px name={still} width={96} height={128} alt={`${title}: the lamplighter in ${look}`} /></Checker>
              </Node>
            ))}
            <Node title="Walk in four directions" left={416} top={0} width={248} ports={<Port left={-5} top={119} />}>
              <Checker height={208}>
                {TAKES.map(({ title, walk }, step) => (
                  <Turn key={title} step={step}>
                    <div className="grid grid-cols-2 gap-x-4 gap-y-2">
                      {WAYS.map((way) => <Anim key={way} name={`${walk}_${way}`} w={24} h={32} scale={3} alt={`${title} walking ${way}`} />)}
                    </div>
                  </Turn>
                ))}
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
              <Checker height={192}><Anim name="lamp_lit" w={32} h={48} scale={3} alt="A lit lamp post, its flame flickering" /></Checker>
            </Node>
            <Node title="Village props" left={512} top={0} width={152} ports={<Port tint="style" left={71} bottom={-5} />}>
              <Checker height={192}><Px name="tree" width={120} height={156} alt="A leafy tree" /></Checker>
            </Node>
          </Strip>
        </Row>

        <Row>
          <Say>An animation is frames with their own durations. Export writes one PNG strip, with the timings in .lua and .json.</Say>
          <Strip height={208} cycle={PLAY_TURNS} label="A node plays a six-frame hop of a moss slime and is wired to its exported strip of six frames. It takes turns with a node that plays a lantern moth, wired to the four-frame strip below.">
            <Turn step={0}>
              <Wires height={208} tint="art" paths={["M216,100 H240 V28 H264"]} />
              <Node title="Moss slime" left={0} top={0} width={216} ports={<Port right={-5} top={95} />}>
                <Checker height={136}><Anim name="slime_hop" w={24} h={20} scale={5} alt="The moss slime hopping" /></Checker>
                <Cells name="slime_hop" frames={6} />
              </Node>
            </Turn>
            <Turn step={1}>
              <Wires height={208} tint="art" paths={["M216,100 H240 V140 H264"]} />
              <Node title="Lantern moth" left={0} top={0} width={216} ports={<Port right={-5} top={95} />}>
                <Checker height={136}><Anim name="moth_fly" w={24} h={20} scale={5} alt="The lantern moth beating its wings" /></Checker>
                <Cells name="moth_fly" frames={4} />
              </Node>
            </Turn>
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
            <pre className="absolute bg-well px-3 py-2 leading-5 text-foreground well" style={{ left: 344, top: 0, width: 320 }}>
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
              <span className="size-2 bg-online" />
              MCP connected
            </Island>
            <pre className="absolute bg-well px-3 py-2 leading-6 text-foreground well" style={{ left: 184, top: 0, width: 480 }}>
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
          <CopyCommand command={SETUP_COMMAND} />
          <nav className="mt-10 flex gap-6 text-[32px] leading-8 text-ground-muted">
            <Link className={MUTED_LINK} href="/docs">Docs</Link>
            <ExternalLink className={MUTED_LINK} href={REPOSITORY}>GitHub</ExternalLink>
          </nav>
          <Town />
        </footer>
      </div>
      <CaveLoop />
      <StripPlayer />
    </main>
  );
}
