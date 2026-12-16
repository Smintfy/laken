import { exportDestination, exportWrite } from "@/lib/steer/export-route";

// The Assets panel's export: where it goes, and the files a Laken page built, written there.
export function GET(request: Request): Promise<Response> {
  return exportDestination(request, process.env.LAKEN_EXPORT_DIR);
}

export function POST(request: Request): Promise<Response> {
  return exportWrite(request, process.env.LAKEN_EXPORT_DIR);
}
