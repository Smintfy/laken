import { own } from "../../src/host/owner.ts";

const [root, at] = process.argv.slice(2);
const start = Number(at);
// Node's timers fire a millisecond or more late, which is wider than the race this host is started for.
while (performance.timeOrigin + performance.now() < start) { /* spin */ }
const owned = await own(root, `http://127.0.0.1:${process.pid}`);
// Node ends a forked process that listens to nothing on its channel, and an owner has to outlive its answer.
process.once("disconnect", () => process.exit());
process.send?.(owned.kind);
