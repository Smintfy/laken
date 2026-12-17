// The tab's studios: each art node it shows, built by the tab's own engine from the source the host
// keeps, for the stage, thumbnails and downloads. Builds are the same for the same source, so frames
// never cross the wire. A studio here writes only what the user types, which goes to the host; the
// host's own studio keeps the versions and the preview.
import type { EngineClientApi } from "../engine/runtime/client.ts";
import type { NodeId } from "../board/doc.ts";
import type { StudioLease } from "../board/studios.ts";
import { ArtStudio } from "../studio/art-studio.ts";
import type { ArtFile } from "../studio/art-studio.ts";
import type { LiveStore } from "./client.ts";

interface Entry {
  studio: ArtStudio;
  leases: number;
  /** The source the studio built or the user typed last. */
  source: string | null;
  expiry?: ReturnType<typeof setTimeout>;
}

const LINGER_MS = 5000;

export class TabStudios {
  private readonly entries = new Map<NodeId, Entry>();
  private readonly store: LiveStore;
  private readonly client: EngineClientApi;
  private readonly lingerMs: number;

  constructor(store: LiveStore, client: EngineClientApi, lingerMs = LINGER_MS) {
    this.store = store;
    this.client = client;
    this.lingerMs = lingerMs;
    store.subscribe(() => this.follow());
  }

  acquire(id: NodeId): StudioLease {
    let entry = this.entries.get(id);
    if (!entry) {
      entry = { studio: new ArtStudio(this.client, this.file(id)), leases: 0, source: this.source(id) };
      this.entries.set(id, entry);
    }
    clearTimeout(entry.expiry);
    entry.leases++;
    const held = entry;
    let released = false;
    return {
      studio: held.studio,
      release: () => {
        if (released) { return; }
        released = true;
        if (--held.leases > 0) { return; }
        held.expiry = setTimeout(() => {
          held.studio.dispose();
          this.entries.delete(id);
        }, this.lingerMs);
      },
    };
  }

  private source(id: NodeId): string | null {
    const node = this.store.getSnapshot().doc.nodes[id];
    return node?.kind === "art" ? node.data.source : null;
  }

  private file(id: NodeId): ArtFile {
    return {
      read: () => {
        const node = this.store.getSnapshot().doc.nodes[id];
        return node?.kind === "art" ? { source: node.data.source, versions: [], wrote: node.data.wrote } : null;
      },
      write: ({ source }) => {
        const entry = this.entries.get(id);
        if (source === undefined || entry === undefined || source === entry.source) { return; }
        entry.source = source;
        this.store.editSource(id, source);
      },
    };
  }

  /** Builds the art another tab, the model or an agent wrote; a repaint unless a user typed it. */
  private follow(): void {
    const { nodes } = this.store.getSnapshot().doc;
    for (const [id, entry] of this.entries) {
      const node = nodes[id];
      if (node?.kind !== "art" || node.data.source === entry.source) { continue; }
      entry.source = node.data.source;
      void entry.studio.show(node.data.source, node.data.wrote?.by !== "user");
    }
  }
}
