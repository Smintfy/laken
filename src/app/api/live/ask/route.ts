import { forward } from "@/lib/host/link";
import { refuseUnlessTab } from "@/lib/steer/local";

export async function POST(request: Request): Promise<Response> {
  return refuseUnlessTab(request) ?? forward(request, "/ask");
}
