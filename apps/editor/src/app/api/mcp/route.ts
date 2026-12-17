import { forward } from "@/lib/host/link";
import { refuseUnlessLocal } from "@/lib/steer/local";

const refuse = (message: string) => Response.json({ jsonrpc: "2.0", error: { code: -32_000, message }, id: null }, { status: 503 });

async function serve(request: Request): Promise<Response> {
  return refuseUnlessLocal(request) ?? forward(request, "/mcp", refuse);
}

/** The host's MCP is stateless and answers every GET with this 405, so a GET starts no host to hear it. */
function get(request: Request): Response {
  return refuseUnlessLocal(request) ?? Response.json({ jsonrpc: "2.0", error: { code: -32_000, message: "Method not allowed." }, id: null }, { status: 405 });
}

export { serve as DELETE, get as GET, serve as POST };
