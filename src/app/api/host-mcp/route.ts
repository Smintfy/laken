import { forward } from "@/lib/host/link";
import { refuseUnlessLocal } from "@/lib/steer/local";

// The MCP endpoint of the host, which steers the projects on disk with no tab open. From this machine only.
const refuse = (message: string) => Response.json({ jsonrpc: "2.0", error: { code: -32_000, message }, id: null }, { status: 503 });

async function serve(request: Request): Promise<Response> {
  return refuseUnlessLocal(request) ?? forward(request, "/mcp", refuse);
}

export { serve as DELETE, serve as GET, serve as POST };
