// Markdown is imported as text: `import doc from "./doc.md" with { type: "text" }`. Turbopack
// supports this natively; the test runner needs node --experimental-import-text.
declare module "*.md" {
  const text: string;
  export default text;
}
