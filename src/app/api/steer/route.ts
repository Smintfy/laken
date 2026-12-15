import { steerHub } from "@/lib/steer/hub";
import { refuseUnlessTab, serveAnswer } from "@/lib/steer/local";

// The steering tab's end of the wire: a stream of calls down, and one POST per answer back up.
export function GET(request: Request): Response {
  return refuseUnlessTab(request) ?? steerHub().connect(request);
}

export function POST(request: Request): Promise<Response> {
  return serveAnswer(request, async () => steerHub().receive(await request.text()));
}
