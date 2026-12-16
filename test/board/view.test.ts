import assert from "node:assert/strict";
import { test } from "node:test";
import { newNodeId } from "../../src/lib/board/doc.ts";
import type { NodeId, NodeKind } from "../../src/lib/board/doc.ts";
import { surviving, viewAfter } from "../../src/lib/board/view.ts";

const art = newNodeId();
const other = newNodeId();
const style = newNodeId();
const gone = newNodeId();
const doc: { nodes: Record<NodeId, { kind: NodeKind }> } = { nodes: { [art]: { kind: "art" }, [other]: { kind: "art" }, [style]: { kind: "style" } } };

test("one art node made while another is open opens it; a style made then is selected on the board", () => {
  assert.deepEqual(viewAfter({ mode: "focus", node: other }, { kind: "made", ids: [art], from: other, nodeKind: "art" }, doc), { mode: "focus", node: art });
  assert.deepEqual(viewAfter({ mode: "focus", node: other }, { kind: "made", ids: [style], from: null, nodeKind: "style" }, doc), { mode: "board", selected: [style] });
  assert.deepEqual(viewAfter({ mode: "board", selected: [] }, { kind: "made", ids: [art], from: null, nodeKind: "art" }, doc), { mode: "board", selected: [art] });
});

test("several nodes made go to the board with the node they came from selected, all in sight", () => {
  assert.deepEqual(viewAfter({ mode: "focus", node: other }, { kind: "made", ids: [art, style], from: other, nodeKind: "art" }, doc), { mode: "board", selected: [other], reveal: [art, style] });
  assert.deepEqual(viewAfter({ mode: "focus", node: other }, { kind: "made", ids: [art, style], from: null, nodeKind: "art" }, doc), { mode: "board", selected: [], reveal: [art, style] });
});

test("shown nodes are selected each once, without those not on the board, and only several are brought into sight", () => {
  assert.deepEqual(viewAfter({ mode: "focus", node: other }, { kind: "shown", ids: [art, art, gone] }, doc), { mode: "board", selected: [art] });
  assert.deepEqual(viewAfter({ mode: "board", selected: [] }, { kind: "shown", ids: [art, style] }, doc), { mode: "board", selected: [art, style], reveal: [art, style] });
});

test("only an art node on the board opens", () => {
  const before = { mode: "board", selected: [other] } as const;
  assert.deepEqual(viewAfter(before, { kind: "opened", node: art }, doc), { mode: "focus", node: art });
  assert.equal(viewAfter(before, { kind: "opened", node: style }, doc), before);
  assert.equal(viewAfter(before, { kind: "opened", node: gone }, doc), before);
});

test("undo goes back to the board with what was selected then, an open node counting as selected, nothing brought into sight", () => {
  assert.deepEqual(viewAfter({ mode: "focus", node: other }, { kind: "restored", then: { mode: "focus", node: art } }, doc), { mode: "board", selected: [art] });
  assert.deepEqual(viewAfter({ mode: "board", selected: [] }, { kind: "restored", then: { mode: "board", selected: [art, gone], reveal: [art, gone] } }, doc), { mode: "board", selected: [art] });
});

test("a view keeps only nodes still on the board, and an open node that went leaves the board with nothing selected", () => {
  const kept = { mode: "board", selected: [art], reveal: [art] } as const;
  assert.equal(surviving(kept, doc), kept);
  assert.deepEqual(surviving({ mode: "board", selected: [art, gone], reveal: [gone] }, doc), { mode: "board", selected: [art], reveal: [] });
  assert.deepEqual(surviving({ mode: "focus", node: gone }, doc), { mode: "board", selected: [] });
});
