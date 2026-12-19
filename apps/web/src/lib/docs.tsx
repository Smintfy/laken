import { readFile } from "node:fs/promises";
import path from "node:path";
import GithubSlugger from "github-slugger";
import { toJsxRuntime } from "hast-util-to-jsx-runtime";
import type { Components } from "hast-util-to-jsx-runtime";
import type { Nodes as MdastNodes } from "mdast";
import { toHast } from "mdast-util-to-hast";
import Image from "next/image";
import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { SKIP, visit } from "unist-util-visit";

import { CodeBlock } from "@/components/code-block";
import { DocFilm } from "@/components/doc-film";
import { ExternalLink } from "@/components/external-link";

import { docFilm, docImage, isFilm } from "./doc-images";

/** The docs pages in reading order, each a Markdown file in content/ that also reads on GitHub. */
export const PAGES = ["getting-started", "build-a-scene", "palettes", "sound-effects", "connect-an-agent", "export-art", "configuration", "security"] as const;
export type Slug = (typeof PAGES)[number];

/** The index, content/README.md, which GitHub shows for the folder and the site serves at /docs. */
const INDEX = "README.md";

const CONTENT = path.join(process.cwd(), "content");

const fileOf = (slug: Slug | null) => (slug === null ? INDEX : `${slug}.md`);
export const hrefOf = (slug: Slug | null) => (slug === null ? "/docs" : `/docs/${slug}`);

function slugOfFile(file: string): Slug | null | undefined {
  if (file === INDEX) { return null; }
  return PAGES.find((slug) => `${slug}.md` === file);
}

const textOf = (node: MdastNodes): string =>
  "value" in node ? node.value : "children" in node ? node.children.map((child) => textOf(child)).join("") : "";

/**
 * A link between pages names the Markdown file, as GitHub needs. The site serves the page at its
 * route instead. A link to a file that is not a page fails the build.
 */
function siteHref(url: string, from: string): string {
  if (/^[a-z][a-z+.-]*:/i.test(url) || url.startsWith("#")) { return url; }
  const [file, hash] = url.split("#");
  const slug = slugOfFile(file);
  if (slug === undefined) { throw new Error(`${from} links to ${url}, which is not a docs page`); }
  return hrefOf(slug) + (hash === undefined ? "" : `#${hash}`);
}

export interface Doc {
  title: string;
  description: string;
  body: ReactNode;
}

const LINK = "underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-select-ring";

function Anchor({ href = "", ...props }: ComponentProps<"a">) {
  if (href.startsWith("/")) { return <Link className={LINK} href={href} {...props} />; }
  // A link to a heading on the page stays in the tab. Any other address leaves the site.
  return href.startsWith("#") ? <a className={LINK} href={href} {...props} /> : <ExternalLink className={LINK} href={href} {...props} />;
}

const COMPONENTS: Partial<Components> = {
  h1: (props) => <h1 className="mb-6 text-[48px] leading-12" {...props} />,
  h2: (props) => <h2 className="mt-12 mb-4 scroll-mt-6 text-[32px] leading-8 [&_code]:bg-transparent [&_code]:p-0 [&_code]:text-inherit" {...props} />,
  h3: (props) => <h3 className="mt-8 mb-2 scroll-mt-6 text-[32px] leading-8 text-ground-muted [&_code]:bg-transparent [&_code]:p-0 [&_code]:text-inherit" {...props} />,
  p: (props) => <p className="my-4 leading-6" {...props} />,
  ul: (props) => <ul className="my-4 list-disc pl-6 leading-6" {...props} />,
  ol: (props) => <ol className="my-4 list-decimal pl-6 leading-6" {...props} />,
  li: (props) => <li className="my-1 [&>p]:my-2 [&_img]:-ml-6 [&_img]:max-w-[calc(100%+1.5rem)]" {...props} />,
  a: Anchor,
  img: ({ src, alt, width, height }) => <Image className="block h-auto max-w-full shadow-island" src={String(src)} alt={alt ?? ""} width={Number(width)} height={Number(height)} />,
  video: ({ src, poster, width, height, "aria-label": label }) => <DocFilm src={String(src)} poster={String(poster)} width={Number(width)} height={Number(height)} label={label ?? ""} />,
  code: (props) => <code className="bg-well px-1 text-foreground" {...props} />,
  pre: CodeBlock,
  table: (props) => (
    <div className="my-4 overflow-x-auto">
      <table className="w-full border-collapse bg-card text-left leading-6 text-card-foreground shadow-island" {...props} />
    </div>
  ),
  th: (props) => <th className="border-b border-ink bg-bar px-2 py-1 font-normal" {...props} />,
  td: (props) => <td className="border-t border-bevel-lo px-2 py-1 align-top" {...props} />,
};

/** A docs page, read and rendered when the site is built. */
export async function readDoc(slug: Slug | null): Promise<Doc> {
  const file = fileOf(slug);
  const markdown = await readFile(path.join(CONTENT, file), "utf8");
  const tree = unified().use(remarkParse).use(remarkGfm).parse(markdown);

  // GitHub's anchors, so a link to a heading works on both.
  const slugger = new GithubSlugger();
  visit(tree, (node, index, parent) => {
    // A picture that links to a film plays the film, with the picture as its poster.
    if (node.type === "link" && isFilm(node.url)) {
      const [picture] = node.children;
      if (node.children.length !== 1 || picture.type !== "image" || parent === undefined || index === undefined) { throw new Error(`${file} links to ${node.url}, which needs one picture as its link text`); }
      const { src: poster, width, height } = docImage(picture.url, file);
      parent.children[index] = { ...picture, data: { hName: "video", hProperties: { src: docFilm(node.url, file), poster, width, height, alt: undefined, ariaLabel: picture.alt ?? undefined } } };
      return [SKIP, index + 1];
    }
    if (node.type === "heading") { node.data = { ...node.data, hProperties: { id: slugger.slug(textOf(node)) } }; }
    if (node.type === "link") { node.url = siteHref(node.url, file); }
    if (node.type === "image") {
      const { src, width, height } = docImage(node.url, file);
      node.url = src;
      node.data = { ...node.data, hProperties: { width, height } };
    }
  });

  const heading = tree.children.find((node) => node.type === "heading" && node.depth === 1);
  const lede = tree.children.find((node) => node.type === "paragraph");
  if (heading === undefined || lede === undefined) { throw new Error(`${file} needs a # title and a first paragraph, which is its description`); }

  return {
    title: textOf(heading),
    description: textOf(lede),
    body: toJsxRuntime(toHast(tree), { Fragment, jsx, jsxs, components: COMPONENTS }),
  };
}

/** The page before and after a page, in reading order. */
export function neighbours(slug: Slug | null): { previous: Slug | null | undefined; next: Slug | undefined } {
  if (slug === null) { return { previous: undefined, next: PAGES[0] }; }
  const at = PAGES.indexOf(slug);
  return { previous: at === 0 ? null : PAGES[at - 1], next: PAGES[at + 1] };
}

export async function titleOf(slug: Slug | null): Promise<string> {
  return (await readDoc(slug)).title;
}
