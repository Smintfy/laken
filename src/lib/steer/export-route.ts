// The Assets panel's export, minus Next: a Laken page builds its slots' files, since art files run
// only in the browser, and posts them here. They are written into the folder the user set as
// LAKEN_EXPORT_DIR through the same checks as an outside agent's export. Only a Laken page of this
// server is answered. Server only.
import { z } from "zod";
import { exportedFilesSchema } from "./contract.ts";
import { refuseUnlessTab } from "./local.ts";
import { exportTarget, saveFiles } from "./save.ts";
import type { Problem } from "./save.ts";

/** Where the panel's exports go: the export folder as it really is on disk, or why there is none, as a sentence. */
export type ExportDestination = { ok: true; root: string } | Problem;

const bodySchema = z.object({ files: exportedFilesSchema });

/** GET /api/export: the destination, for the panel to show before the user exports. */
export async function exportDestination(request: Request, exportDir: string | undefined): Promise<Response> {
  const refused = refuseUnlessTab(request);
  if (refused) { return refused; }
  const target = await exportTarget(exportDir, undefined);
  const destination: ExportDestination = target.ok ? { ok: true, root: target.target.root } : target;
  return Response.json(destination);
}

/**
 * POST /api/export: writes `{ files }`, each at its path inside the export folder, and answers
 * what was saved. A problem the panel shows, such as no export folder, is a 200; a body that is
 * not files is a 400.
 */
export async function exportWrite(request: Request, exportDir: string | undefined): Promise<Response> {
  const refused = refuseUnlessTab(request);
  if (refused) { return refused; }
  const body = bodySchema.safeParse(await request.json().catch(() => undefined));
  if (!body.success) {
    const problem: Problem = { ok: false, problem: "send the files to write as { files: [{ path, data }] }, each data in base64." };
    return Response.json(problem, { status: 400 });
  }
  const target = await exportTarget(exportDir, undefined);
  if (!target.ok) { return Response.json(target); }
  return Response.json(await saveFiles(target.target, body.data.files.map((f) => ({ path: f.path, bytes: Buffer.from(f.data, "base64") }))));
}
