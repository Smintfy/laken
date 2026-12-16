import { forward } from "@/lib/host/link";
import { refuseUnlessTab } from "@/lib/steer/local";

// The stream of one node's turn, for the tab that shows its history.
export async function GET(request: Request): Promise<Response> {
  return refuseUnlessTab(request) ?? forward(request, "/turn");
}
