import Image from "next/image";
import Link from "next/link";

import { buttonVariants } from "@laken/ui/components/ui/button";
import { cn } from "@laken/ui/lib/utils";
import { PAGES, hrefOf, neighbours, readDoc, titleOf } from "@/lib/docs";
import type { Slug } from "@/lib/docs";
import { REPOSITORY } from "@/lib/site";
import { DocsMenu } from "./docs-menu";
import { ExternalLink } from "./external-link";
import { ThemeToggle } from "./theme-toggle";

const ROW = "flex min-h-control items-center px-2 py-1 leading-6 outline-none hover:bg-accent focus-visible:bg-accent";

/** A docs page with the list of pages beside it, or in a menu in the header on a narrow screen, and a way back to the landing page. */
export async function DocsPage({ slug }: { slug: Slug | null }) {
  const [doc, titles] = await Promise.all([readDoc(slug), Promise.all([null, ...PAGES].map(async (page) => ({ page, title: await titleOf(page) })))]);
  const { previous, next } = neighbours(slug);
  const titleFor = (page: Slug | null) => titles.find((t) => t.page === page)?.title ?? "";

  return (
    <div className="mx-auto max-w-290 px-6 pt-6 pb-18 min-[1180px]:px-8 min-[1180px]:pt-8 min-[1180px]:pb-24">
      <header className="flex items-center justify-between gap-2">
        <Link className="ml-3 shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-select-ring" href="/">
          <Image className="block [image-rendering:pixelated]" src="/laken-pearl.png" width={32} height={32} alt="Laken" loading="eager" />
        </Link>
        <div className="flex gap-2">
          <DocsMenu className="md:hidden" pages={titles.map(({ page, title }) => ({ href: hrefOf(page), title, current: page === slug }))} />
          <ThemeToggle />
          <Link className={buttonVariants({ variant: "secondary", size: "lg" })} href="/docs">Docs</Link>
          <ExternalLink className={buttonVariants({ variant: "secondary", size: "lg" })} href={REPOSITORY}>GitHub</ExternalLink>
        </div>
      </header>
      <div className="mt-10 md:grid md:grid-cols-[232px_minmax(0,1fr)] md:items-start md:gap-14">
        <nav aria-label="Docs" className="hidden flex-col bg-card p-1 text-card-foreground shadow-island md:flex">
          {titles.map(({ page, title }) => (
            <Link
              key={page ?? "index"}
              href={hrefOf(page)}
              aria-current={page === slug ? "page" : undefined}
              className={cn(ROW, page === slug && "bg-primary text-primary-foreground hover:bg-primary focus-visible:bg-primary")}
            >
              {title}
            </Link>
          ))}
        </nav>
        <article className="max-w-170">
          {doc.body}
          <nav aria-label="Pages" className="mt-12 flex flex-wrap justify-between gap-2">
            {previous !== undefined ? <Link className={buttonVariants({ variant: "secondary" })} href={hrefOf(previous)}>Previous: {titleFor(previous)}</Link> : <span />}
            {next !== undefined && <Link className={buttonVariants({ variant: "secondary" })} href={hrefOf(next)}>Next: {titleFor(next)}</Link>}
          </nav>
        </article>
      </div>
    </div>
  );
}
