import type { Metadata } from "next";

import { DocsPage } from "@/components/docs-page";
import { readDoc } from "@/lib/docs";

export async function generateMetadata(): Promise<Metadata> {
  const { description } = await readDoc(null);
  return { title: "Docs", description };
}

export default function DocsIndex() {
  return <DocsPage slug={null} />;
}
