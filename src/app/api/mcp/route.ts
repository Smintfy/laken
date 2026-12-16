import { steerHub } from "@/lib/steer/hub";
import { refuseUnlessLocal } from "@/lib/steer/local";
import { steerMcpHandler } from "@/lib/steer/mcp";

// The MCP endpoint an outside agent steers the board through, from this machine only.
const handler = steerMcpHandler(steerHub(), { exportDir: process.env.LAKEN_EXPORT_DIR });

async function serve(request: Request): Promise<Response> {
  return refuseUnlessLocal(request) ?? handler.fetch(request);
}

export { serve as DELETE, serve as GET, serve as POST };
