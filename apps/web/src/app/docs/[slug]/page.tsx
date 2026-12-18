import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { DocsPage } from "@/components/docs-page";
import { PAGES, readDoc } from "@/lib/docs";
import type { Slug } from "@/lib/docs";

export const dynamicParams = false;

export function generateStaticParams() {
  return PAGES.map((slug) => ({ slug }));
}

const asSlug = (slug: string): Slug => PAGES.find((page) => page === slug) ?? notFound();

export async function generateMetadata({ params }: PageProps<"/docs/[slug]">): Promise<Metadata> {
  const { title, description } = await readDoc(asSlug((await params).slug));
  return { title, description };
}

export default async function Doc({ params }: PageProps<"/docs/[slug]">) {
  return <DocsPage slug={asSlug((await params).slug)} />;
}
