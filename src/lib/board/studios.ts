// The live studios of the board's art nodes, made when someone needs one and disposed when no one
// does. A node that has never been built is held here until it has been, so a new node gets its
// preview without anyone asking for it.
import type { EngineClientApi } from "../engine/runtime/client.ts";
import { ArtStudio } from "../studio/art-studio.ts";
import type { ArtFile } from "../studio/art-studio.ts";
import type { NodeId } from "./doc.ts";
import type { BoardStore } from "./store.ts";

export interface StudioLease {
  studio: ArtStudio;
  /** Call once. The studio lives on briefly, so leaving a node and coming back does not rebuild it. */
  release(): void;
}

interface Entry {
  studio: ArtStudio;
  leases: number;
  expiry?: ReturnType<typeof setTimeout>;
}

const LINGER_MS = 5000;

export class Studios {
  private entries = new Map<NodeId, Entry>();
  /** The leases this registry holds itself, on nodes not built yet. */
  private building = new Map<NodeId, StudioLease>();
  private readonly store: BoardStore;
  private readonly client: EngineClientApi;
  private readonly lingerMs: number;

  constructor(store: BoardStore, client: EngineClientApi, lingerMs = LINGER_MS) {
    this.store = store;
    this.client = client;
    this.lingerMs = lingerMs;
    store.subscribe(() => this.buildNew());
    this.buildNew();
  }

  acquire(id: NodeId): StudioLease {
    let entry = this.entries.get(id);
    if (!entry) {
      entry = { studio: new ArtStudio(this.client, this.file(id)), leases: 0 };
      this.entries.set(id, entry);
    }
    clearTimeout(entry.expiry);
    entry.expiry = undefined;
    entry.leases++;
    const held = entry;
    let released = false;
    return {
      studio: held.studio,
      release: () => {
        if (released) { return; }
        released = true;
        if (--held.leases === 0) { held.expiry = setTimeout(() => this.drop(id, held), this.lingerMs); }
      },
    };
  }

  private drop(id: NodeId, entry: Entry): void {
    if (entry.leases > 0 || this.entries.get(id) !== entry) { return; }
    this.entries.delete(id);
    entry.studio.dispose();
  }

  private file(id: NodeId): ArtFile {
    return {
      read: () => {
        const node = this.store.getSnapshot().doc.nodes[id];
        return node?.kind === "art" ? { source: node.data.source, versions: node.data.versions, wrote: node.data.wrote } : null;
      },
      write: (patch) => this.store.dispatch({ type: "art/patch", id, patch }),
    };
  }

  private buildNew(): void {
    const { ready, doc } = this.store.getSnapshot();
    if (!ready) { return; }
    for (const node of Object.values(doc.nodes)) {
      if (node.kind === "art" && node.data.built === null && !this.building.has(node.id)) { this.building.set(node.id, this.acquire(node.id)); }
    }
    for (const [id, lease] of this.building) {
      const node = doc.nodes[id];
      if (node?.kind === "art" && node.data.built === null) { continue; }
      this.building.delete(id);
      lease.release();
    }
  }
}
