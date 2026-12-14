// Fetches a reference image for Claude, on the server. Claude chooses the URL, so this is where
// every guard lives: only public addresses, checked as they are connected to, on the standard
// ports, through a few redirects, within a time and a size limit. A web page gives the preview
// image it names in its og:image tag.
import { lookup } from "node:dns";
import http from "node:http";
import type { IncomingMessage } from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import type { LookupFunction } from "node:net";
import { MAX_REFERENCE_SOURCE } from "./config.ts";

const TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 4;
/** A function's response must stay under the host's 4.5 MB limit. */
const MAX_IMAGE_BYTES = 4_000_000;
/** The tags that name a preview image are in the head of a page. */
const MAX_PAGE_BYTES = 1_000_000;
const HEADERS = { "user-agent": "Laken/1.0 (reference image fetch)", accept: "image/*,text/html;q=0.8", "accept-encoding": "identity" };

const IMAGE_TYPES: ReadonlySet<string> = new Set(["image/png", "image/jpeg", "image/jpg", "image/gif", "image/webp", "image/avif", "image/bmp"]);
const PAGE_TYPES: ReadonlySet<string> = new Set(["text/html", "application/xhtml+xml"]);

function blockList(type: "ipv4" | "ipv6", subnets: ReadonlyArray<readonly [string, number]>): BlockList {
  const list = new BlockList();
  for (const [network, prefix] of subnets) { list.addSubnet(network, prefix, type); }
  return list;
}

// One list per family: a BlockList matches an IPv4 address against ::ffff:0:0/96, which would block all of them.
const BLOCKED = {
  4: blockList("ipv4", [
    ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
    ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4],
  ]),
  // ::/96 holds the unspecified address and the old IPv4-compatible form of every IPv4 address.
  6: blockList("ipv6", [
    ["::", 96], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8], ["::ffff:0:0", 96], ["64:ff9b::", 96], ["2002::", 16],
  ]),
};

/** A fetch that gave no image, said in a sentence Claude can act on. `status` is the route's answer. */
export class FetchImageError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const PRIVATE_ADDRESS = "That address is on a private network. Ask the user to attach the image instead.";
const NO_PAGE_IMAGE = "The page has no og:image, so there is no image to take from it. Ask the user for a direct image link.";

/** Whether `address`, an IP address, is on the public internet. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) { return !BLOCKED[4].check(address, "ipv4"); }
  return family === 6 && !BLOCKED[6].check(address, "ipv6");
}

/** `raw`, resolved against `base`, as a URL the fetch may go to. Its host name is checked when it is looked up. */
export function checkUrl(raw: string, base?: URL): URL {
  const url = URL.parse(raw, base);
  if (!url) { throw new FetchImageError(400, base ? "The site pointed to an address that is not a valid URL." : "That is not a valid URL."); }
  if (url.protocol !== "http:" && url.protocol !== "https:") { throw new FetchImageError(400, "Only http and https links can be fetched."); }
  if (url.username !== "" || url.password !== "") { throw new FetchImageError(400, "Links with a user name or password in them are not fetched."); }
  if (url.port !== "") { throw new FetchImageError(400, "Only links on the standard web ports can be fetched."); }
  if (url.href.length > MAX_REFERENCE_SOURCE) { throw new FetchImageError(400, `The image's address is longer than ${MAX_REFERENCE_SOURCE} characters.`); }
  // Node connects to an IP address without looking it up.
  const host = url.hostname.startsWith("[") ? url.hostname.slice(1, -1) : url.hostname;
  if (isIP(host) !== 0 && !isPublicAddress(host)) { throw new FetchImageError(403, PRIVATE_ADDRESS); }
  return url;
}

/** Looks a host up as node would, and refuses it when any of its addresses is not public. What is checked here is what is connected to. */
const publicLookup: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) {
      callback(error, "");
      return;
    }
    const [first] = addresses;
    if (!first || addresses.some((a) => !isPublicAddress(a.address))) {
      callback(new FetchImageError(403, PRIVATE_ADDRESS), "");
      return;
    }
    if (options.all) { callback(null, addresses); }
    else { callback(null, first.address, first.family); }
  });
};

function get(url: URL, signal: AbortSignal): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    // A fresh connection every time, so every address is looked up and checked.
    const request = (url.protocol === "https:" ? https : http).get(url, { headers: HEADERS, lookup: publicLookup, signal, agent: false }, resolve);
    request.on("error", reject);
  });
}

type Answer = { response: IncomingMessage; url: URL; type: string };

/** The answer at `start`, following redirects. */
async function follow(start: URL, signal: AbortSignal): Promise<Answer> {
  let url = start;
  for (let redirects = 0; ; redirects++) {
    const response = await get(url, signal);
    const status = response.statusCode ?? 0;
    const { location } = response.headers;
    if (status >= 300 && status < 400 && location !== undefined) {
      response.destroy();
      if (redirects === MAX_REDIRECTS) { throw new FetchImageError(502, `The link redirects more than ${MAX_REDIRECTS} times, so it was not followed.`); }
      url = checkUrl(location, url);
      continue;
    }
    if (status < 200 || status >= 300) {
      response.destroy();
      throw new FetchImageError(502, `The site answered ${status}${response.statusMessage ? ` ${response.statusMessage}` : ""} instead of an image.`);
    }
    return { response, url, type: (response.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase() };
  }
}

/** The body, up to `limit` bytes. Past that, a body is cut off, or refused with `tooLarge`. */
function read(response: IncomingMessage, limit: number, tooLarge?: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Array<Buffer> = [];
    let size = 0;
    response.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
      size += chunk.length;
      if (size <= limit) { return; }
      response.destroy();
      if (tooLarge === undefined) { resolve(Buffer.concat(chunks).subarray(0, limit)); }
      else { reject(new FetchImageError(422, tooLarge)); }
    });
    response.on("end", () => resolve(Buffer.concat(chunks)));
    response.on("error", reject);
    response.on("close", () => {
      if (!response.complete) { reject(new FetchImageError(502, "The connection closed before the whole image arrived.")); }
    });
  });
}

const META_TAG = /<meta\b[^>]*>/gi;
const ATTRIBUTE = /([^\s"'=<>/]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
/** Tags that name a page's preview image, best first. */
const IMAGE_TAGS = ["og:image", "og:image:secure_url", "og:image:url", "twitter:image", "twitter:image:src"];
const NAMED_ENTITIES: Record<string, string> = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">" };

function decodeEntities(text: string): string {
  return text.replaceAll(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, name: string) => {
    if (!name.startsWith("#")) { return NAMED_ENTITIES[name.toLowerCase()] ?? entity; }
    const hex = name[1] === "x" || name[1] === "X";
    const code = Number.parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10);
    return code <= 0x10_ff_ff ? String.fromCodePoint(code) : entity;
  });
}

/** The preview image a web page names in its og:image or twitter:image tag, resolved against the page's URL. */
export function pageImage(html: string, page: URL): URL | null {
  const named = new Map<string, string>();
  for (const [tag] of html.matchAll(META_TAG)) {
    const attributes = new Map(Array.from(tag.matchAll(ATTRIBUTE), ([, name, double, single, bare]) => [name.toLowerCase(), double ?? single ?? bare ?? ""]));
    const key = (attributes.get("property") ?? attributes.get("name"))?.toLowerCase();
    const content = attributes.get("content")?.trim();
    if (key !== undefined && content && !named.has(key)) { named.set(key, decodeEntities(content)); }
  }
  for (const tag of IMAGE_TAGS) {
    const value = named.get(tag);
    const url = value === undefined ? null : URL.parse(value, page);
    if (url) { return url; }
  }
  return null;
}

function notAnImage(type: string): string {
  if (type === "image/svg+xml") { return "That is an SVG image, which the studio cannot use. Ask the user for a PNG or JPEG version."; }
  if (type === "") { return "The site did not say what kind of file that is, so it was not used."; }
  return `That address serves ${type}, not an image.`;
}

/** A network failure as a sentence; anything else is left as it is. */
function explain(error: unknown, signal: AbortSignal): Error {
  // First: a timeout mid-download also surfaces as a connection that closed early.
  if (signal.aborted) { return new FetchImageError(504, `The site took longer than ${TIMEOUT_MS / 1000} seconds to answer.`); }
  if (error instanceof FetchImageError) { return error; }
  const code = error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : "";
  if (code === "ENOTFOUND" || code.startsWith("EAI_")) { return new FetchImageError(502, "No site was found at that address. Check the URL for typos."); }
  if (/CERT|SSL|TLS|SIGNATURE/.test(code)) { return new FetchImageError(502, "The site's secure connection could not be verified."); }
  if (code.startsWith("E")) { return new FetchImageError(502, "The site could not be reached."); }
  return error instanceof Error ? error : new Error(String(error));
}

/**
 * The image at `raw`, or the preview image of the web page there. `url` is where the image came
 * from in the end, after redirects and the page. Fails with a FetchImageError for anything that
 * is not a usable image.
 */
export async function fetchPublicImage(raw: string): Promise<{ bytes: Buffer; type: string; url: string }> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  try {
    let answer = await follow(checkUrl(raw), signal);
    if (PAGE_TYPES.has(answer.type)) {
      const html = await read(answer.response, MAX_PAGE_BYTES);
      const image = pageImage(html.toString("utf8"), answer.url);
      if (!image) { throw new FetchImageError(422, NO_PAGE_IMAGE); }
      answer = await follow(checkUrl(image.href), signal);
    }
    if (!IMAGE_TYPES.has(answer.type)) {
      answer.response.destroy();
      throw new FetchImageError(422, notAnImage(answer.type));
    }
    const bytes = await read(answer.response, MAX_IMAGE_BYTES, `The image is larger than ${MAX_IMAGE_BYTES / 1_000_000} MB.`);
    return { bytes, type: answer.type, url: answer.url.href };
  } catch (error) {
    throw explain(error, signal);
  }
}
