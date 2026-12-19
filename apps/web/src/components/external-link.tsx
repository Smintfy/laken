import type { ComponentProps } from "react";

/** A link that leaves the site. It opens in a new tab, so the visitor keeps their place here. */
export function ExternalLink(props: ComponentProps<"a">) {
  return <a target="_blank" rel="noreferrer" {...props} />;
}
