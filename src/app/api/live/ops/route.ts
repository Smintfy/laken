import { forward } from "@/lib/host/link";
import { refuseUnlessTab } from "@/lib/steer/local";

// A tab's ops, in the order it made them.
export async function POST(request: Request): Promise<Response> {
  return refuseUnlessTab(request) ?? forward(request, "/ops");
}
