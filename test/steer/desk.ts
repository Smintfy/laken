import type { PageBoard as Board } from "../../src/lib/board/page-board.ts";
import { STATIC_CATALOG } from "../../src/lib/agent/models.ts";
import type { ModelCatalog } from "../../src/lib/agent/models.ts";
import { toProjectId } from "../../src/lib/board/projects.ts";
import type { ProjectId, ProjectsSnapshot } from "../../src/lib/board/projects.ts";
import type { Desk } from "../../src/lib/steer/steer.ts";

/** One project per board, "p0", "p1" and on, the first open; the projects list a board under its title. */
export function deskOf(boards: ReadonlyArray<Board>, catalog: ModelCatalog = STATIC_CATALOG): Desk & { open: () => number } {
  const ids = boards.map((_, i) => toProjectId(`p${i}`));
  let open = 0;
  const board = (id: ProjectId) => {
    const at = ids.indexOf(id);
    if (at < 0) { throw new Error(`project ${id} is not listed`); }
    return at;
  };
  return {
    projects: {
      current: () => boards[open],
      getSnapshot: (): ProjectsSnapshot => ({
        status: "open",
        projects: ids.map((id, i) => ({ id, title: boards[i].store.getSnapshot().doc.title })),
        current: ids[open],
        working: new Set(),
        storage: "ok",
      }),
      switchTo: (id) => { open = board(id); },
    },
    catalog: async () => catalog,
    open: () => open,
  };
}
