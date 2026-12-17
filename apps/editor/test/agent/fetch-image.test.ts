import { test } from "node:test";
import assert from "node:assert/strict";
import { checkUrlBeforeLookup, fetchPublicImage, isPublicAddress, pageImage } from "../../src/lib/agent/fetch-image.ts";

const PRIVATE_ADDRESS = "That address is on a private network. Ask the user to attach the image instead.";

test("only addresses on the public internet pass", () => {
  const addresses = [
    "127.0.0.1", "10.1.2.3", "::1", "::ffff:127.0.0.1", "169.254.169.254", "192.168.1.20", "100.64.0.1", "fd00:ec2::254", "::7f00:1", "0.0.0.0",
    "140.82.112.3", "8.8.8.8", "2606:4700:4700::1111", "example.com",
  ];
  assert.deepEqual(Object.fromEntries(addresses.map((a) => [a, isPublicAddress(a)])), {
    "127.0.0.1": false, "10.1.2.3": false, "::1": false, "::ffff:127.0.0.1": false, "169.254.169.254": false, "192.168.1.20": false,
    "100.64.0.1": false, "fd00:ec2::254": false, "::7f00:1": false, "0.0.0.0": false,
    "140.82.112.3": true, "8.8.8.8": true, "2606:4700:4700::1111": true, "example.com": false,
  });
});

const refusal = (raw: string, base?: URL) => {
  try {
    return checkUrlBeforeLookup(raw, base).href;
  } catch (error) {
    return error instanceof Error && "status" in error ? `${String(error.status)} ${error.message}` : String(error);
  }
};

test("a URL is refused for its scheme, credentials, port or a literal private address", () => {
  assert.deepEqual(
    ["https://example.com/a.png", "http://example.com:80/a", "ftp://example.com/a.png", "https://u:p@example.com/", "https://example.com:8443/", "nope",
      "http://169.254.169.254/latest/meta-data", "http://2130706433/", "http://[::1]/", "http://[::ffff:127.0.0.1]/", `https://example.com/${"a".repeat(2000)}`].map((raw) => refusal(raw)),
    [
      "https://example.com/a.png",
      "http://example.com/a",
      "400 Only http and https links can be fetched.",
      "400 Links with a user name or password in them are not fetched.",
      "400 Only links on the standard web ports can be fetched.",
      "400 That is not a valid URL.",
      `403 ${PRIVATE_ADDRESS}`,
      `403 ${PRIVATE_ADDRESS}`,
      `403 ${PRIVATE_ADDRESS}`,
      `403 ${PRIVATE_ADDRESS}`,
      "400 The image's address is longer than 2000 characters.",
    ],
  );
  assert.equal(refusal("/img/a.png?x=1", new URL("https://example.com/pages/one")), "https://example.com/img/a.png?x=1");
  assert.equal(refusal("http://127.0.0.1/", new URL("https://example.com/")), `403 ${PRIVATE_ADDRESS}`);
});

test("a page's preview image is found in its og:image or twitter:image tag, resolved against the page", () => {
  const page = new URL("https://example.com/user/repo");
  const image = (html: string) => pageImage(html, page)?.href ?? null;
  assert.equal(image(`<head><meta property="og:image" content="https://cdn.example.com/a.png?x=1&amp;y=2"></head>`), "https://cdn.example.com/a.png?x=1&y=2");
  assert.equal(image(`<META CONTENT='/social.png' NAME='og:image' />`), "https://example.com/social.png");
  assert.equal(image(`<meta name="twitter:image" content="t.png"><meta property="og:image:secure_url" content="https://cdn.example.com/s.png">`), "https://cdn.example.com/s.png");
  assert.equal(image(`<meta name="twitter:image" content="t.png">`), "https://example.com/user/t.png");
  assert.equal(image(`<meta property="og:image" content="&#x2F;&#47;cdn.example.com&#x2f;x.png">`), "https://cdn.example.com/x.png");
  assert.equal(image(`<meta property="og:image" content="  "><meta property="og:title" content="a.png"><img src="b.png">`), null);
});

test("a host name that looks up to a private address is refused as it is connected to", async () => {
  await assert.rejects(fetchPublicImage("http://localhost/cat.png"), { status: 403, message: PRIVATE_ADDRESS });
});
