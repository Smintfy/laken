import { forward } from "@/lib/host/link";
import { refuseUnlessTab } from "@/lib/steer/local";

// A tab's stream of the host's events: the projects, and the board of the project it shows.
export async function GET(request: Request): Promise<Response> {
  return refuseUnlessTab(request) ?? forward(request, "/stream");
}
