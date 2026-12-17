import type { AgentBoard as Board } from "../../src/lib/board/agent-board.ts";
import { STATIC_CATALOG } from "../../src/lib/agent/models.ts";
import type { ModelCatalog } from "../../src/lib/agent/models.ts";
import { toProjectId } from "../../src/lib/board/projects.ts";
import type { ProjectId } from "../../src/lib/board/projects.ts";
import type { Desk } from "../../src/lib/steer/steer.ts";

/** One project per board, "p0", "p1" and on, the first open; the projects list a board under its title. `opened` says which is open. */
export function deskOf(boards: ReadonlyArray<Board>, catalog: ModelCatalog = STATIC_CATALOG): Desk & { opened: () => number } {
  const ids = boards.map((_, i) => toProjectId(`p${i}`));
  let open = 0;
  return {
    board: async () => {
      const board = boards[open];
      while (!board.store.getSnapshot().ready) { await new Promise<void>((resolve) => { const stop = board.store.subscribe(() => { stop(); resolve(); }); }); }
      return board;
    },
    projects: () => ({ list: ids.map((id, i) => ({ id, title: boards[i].store.getSnapshot().doc.title })), current: ids[open], working: new Set<ProjectId>() }),
    open: async (id) => {
      const at = ids.indexOf(id);
      if (at < 0) { throw new Error(`project ${id} is not listed`); }
      open = at;
    },
    catalog: async () => catalog,
    opened: () => open,
  };
}
