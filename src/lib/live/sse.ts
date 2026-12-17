export const RETRY_MS = [50, 250, 1000, 3000];

export const wait = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });

export async function* events(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  const reader = body.getReader();
  let buffered = "";
  for (let read = await reader.read(); !read.done; read = await reader.read()) {
    buffered += decoder.decode(read.value, { stream: true });
    let end = buffered.indexOf("\n\n");
    while (end !== -1) {
      const data = buffered.slice(0, end).split("\n").filter((line) => line.startsWith("data: ")).map((line) => line.slice(6)).join("\n");
      buffered = buffered.slice(end + 2);
      if (data !== "") { yield data; }
      end = buffered.indexOf("\n\n");
    }
  }
}
