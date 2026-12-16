import { forward } from "@/lib/host/link";
import { refuseUnlessTab } from "@/lib/steer/local";

// A tab's asks that answer at once: a clip, and making, importing, adopting or removing a project.
export async function POST(request: Request): Promise<Response> {
  return refuseUnlessTab(request) ?? forward(request, "/ask");
}
