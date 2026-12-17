import { forward } from "@/lib/host/link";
import { refuseUnlessLocal } from "@/lib/steer/local";

const refuse = (message: string) => Response.json({ jsonrpc: "2.0", error: { code: -32_000, message }, id: null }, { status: 503 });

async function serve(request: Request): Promise<Response> {
  return refuseUnlessLocal(request) ?? forward(request, "/mcp", refuse);
}

export { serve as DELETE, serve as GET, serve as POST };
