"use client";

import { Panel, ReactFlow, ReactFlowProvider, useReactFlow, useViewportStore } from "@xyflow/react";
import type { NodeChangeset } from "@xyflow/react";
import { Maximize, Minus, Plus } from "lucide-react";
import { useEffect, useEffectEvent, useMemo, useState } from "react";
import type { RefObject } from "react";

import { Hint } from "@/components/editor/hint";
import { handlesOwnKeys } from "@/components/studio/handles-own-keys";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { NODE_SIZE, toNodeId } from "@/lib/board/doc";
import type { NodeId, NodeKind } from "@/lib/board/doc";
import { dependents } from "@/lib/board/graph";
import { ArtNodeCard } from "./art-node";
import { BoardEmpty } from "./board-empty";
import { createFlowMapping } from "./flow";
import type { BoardFlowNode } from "./flow";
import { StyleNodeCard } from "./style-node";
import { getBoard, useBoardSnapshot } from "./use-board";

const nodeTypes = { art: ArtNodeCard, style: StyleNodeCard };

/** Fitting one small node would otherwise blow it up to fill the screen. */
const FIT = { maxZoom: 1 };
/** Room kept around nodes brought into sight, in board units. */
const REVEAL_MARGIN = 32;
const DELETE_KEYS = ["Delete", "Backspace"];

function deleteWarning(kind: NodeKind, dependentCount: number): string {
  switch (kind) {
    case "style":
      return "Its text is deleted, and this cannot be undone. Art made in this style stays.";
    case "art": {
      const lost = "Its art and conversation are deleted, and this cannot be undone.";
      if (dependentCount === 0) { return lost; }
      return `${dependentCount === 1 ? "1 node made from it is" : `${dependentCount} nodes made from it are`} deleted too. ${lost}`;
    }
  }
}

/** `coveredBy` floats over the bottom of the board; nodes brought into sight are kept clear of it. */
type BoardCanvasProps = { coveredBy?: RefObject<HTMLElement | null> };

export function BoardCanvas({ coveredBy }: BoardCanvasProps) {
  return (
    <ReactFlowProvider>
      <Canvas coveredBy={coveredBy} />
    </ReactFlowProvider>
  );
}

function Canvas({ coveredBy }: BoardCanvasProps) {
  const { store } = getBoard();
  const { doc, view, viewport } = useBoardSnapshot();
  const flow = useReactFlow<BoardFlowNode>();
  const [mapping] = useState(createFlowMapping);
  const [initialViewport] = useState(viewport);
  const [pendingDelete, setPendingDelete] = useState<{ id: NodeId; warning: string } | null>(null);
  // Kept apart from what is pending, so the dialog's text stays put while it closes.
  const [asking, setAsking] = useState(false);

  const selected = view.mode === "board" ? view.selected : null;
  const nodes = useMemo(() => mapping.nodes(doc, selected), [mapping, doc, selected]);
  const edges = useMemo(() => mapping.edges(doc), [mapping, doc]);
  const empty = nodes.length === 0;

  /** Always asks: a deleted node takes its conversation with it, and there is no undo. */
  function requestDelete(id: NodeId) {
    const { doc: current } = store.getSnapshot();
    const node = current.nodes[id];
    if (!node) { return; }
    setPendingDelete({ id, warning: deleteWarning(node.kind, dependents(current, id).length) });
    setAsking(true);
  }

  function onNodesChange(changes: NodeChangeset<BoardFlowNode>) {
    for (const change of changes) {
      const id = toNodeId(change.id);
      switch (change.type) {
        case "position":
          if (change.position) { store.dispatch({ type: "node/move", id, position: change.position }); }
          break;
        case "select": {
          const current = store.getSnapshot().view;
          if (change.selected) { store.select(id); }
          else if (current.mode === "board" && current.selected === id) { store.select(null); }
          break;
        }
        case "remove":
          requestDelete(id);
          break;
        case "add":
        case "data":
        case "dimensions":
        case "replace":
        case "update":
          break;
      }
    }
  }

  const width = useViewportStore((s) => s.width);
  const height = useViewportStore((s) => s.height);
  const measured = width > 0 && height > 0;
  /** Pans until all of `ids` are on screen and clear of what covers the board, zooming out only as far as that takes. */
  const reveal = useEffectEvent((ids: ReadonlyArray<NodeId>) => {
    const { nodes: all } = store.getSnapshot().doc;
    const at = ids.flatMap((id) => (all[id] ? [all[id].position] : []));
    if (at.length === 0) { return; }
    const left = Math.min(...at.map((p) => p.x)), top = Math.min(...at.map((p) => p.y));
    const right = Math.max(...at.map((p) => p.x)) + NODE_SIZE.width, bottom = Math.max(...at.map((p) => p.y)) + NODE_SIZE.height;
    const clear = Math.max(height / 2, height - (coveredBy?.current?.offsetHeight ?? 0));
    const { x, y, zoom } = flow.getViewport();
    if (left * zoom + x >= 0 && top * zoom + y >= 0 && right * zoom + x <= width && bottom * zoom + y <= clear) { return; }
    const fit = Math.min(zoom, width / (right - left + 2 * REVEAL_MARGIN), clear / (bottom - top + 2 * REVEAL_MARGIN));
    // setCenter centers on the whole board; the offset centers the nodes on the part left clear instead.
    void flow.setCenter((left + right) / 2, (top + bottom) / 2 + (height - clear) / 2 / fit, { zoom: fit, duration: 300 });
  });
  useEffect(() => {
    // The board has no size until React Flow measures it, which can be after the first render.
    if (view.mode === "board" && measured) { reveal([...(view.selected === null ? [] : [view.selected]), ...(view.made ?? [])]); }
  }, [view, measured]);

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.metaKey || event.ctrlKey || event.altKey || handlesOwnKeys(event.target)) { return; }
    // oxlint-disable-next-line @nkzw/no-instanceof -- DOM type narrowing
    if (event.target instanceof HTMLElement && event.target.closest("button, a")) { return; }
    const current = store.getSnapshot().view;
    if (current.mode === "board" && current.selected !== null && store.getSnapshot().doc.nodes[current.selected]?.kind === "art") {
      event.preventDefault();
      store.focus(current.selected);
    }
  });
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => onKeyDown(event);
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  return (
    <>
      <div className="absolute inset-0" data-testid="board-canvas">
        <ReactFlow<BoardFlowNode>
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onNodesChange={onNodesChange}
          onNodeDoubleClick={(_, node) => store.focus(toNodeId(node.id))}
          onMoveEnd={(_, next) => store.setViewport(next)}
          // Every edge is made with the node it leads into. To let the user draw one, wire onConnect through `canConnect` from graph.ts.
          nodesConnectable={false}
          deleteKeyCode={DELETE_KEYS}
          edgesFocusable={false}
          multiSelectionKeyCode={null}
          selectionKeyCode={null}
          zoomOnDoubleClick={false}
          defaultViewport={initialViewport ?? undefined}
          fitView={initialViewport === null}
          fitViewOptions={FIT}
          minZoom={0.1}
        >
          <Panel position="bottom-left">
            <div className="flex flex-col gap-1">
              <Hint label="Zoom in" side="right" render={<Button variant="outline" size="icon-sm" aria-label="Zoom in" onClick={() => void flow.zoomIn()} />}>
                <Plus />
              </Hint>
              <Hint label="Zoom out" side="right" render={<Button variant="outline" size="icon-sm" aria-label="Zoom out" onClick={() => void flow.zoomOut()} />}>
                <Minus />
              </Hint>
              <Hint label="Fit to view" side="right" render={<Button variant="outline" size="icon-sm" aria-label="Fit to view" onClick={() => void flow.fitView(FIT)} />}>
                <Maximize />
              </Hint>
            </div>
          </Panel>
        </ReactFlow>
        {empty && <BoardEmpty />}
      </div>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent data-testid="delete-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this node?</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingDelete?.warning}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              data-testid="delete-confirm"
              onClick={() => {
                if (pendingDelete) { store.remove(pendingDelete.id); }
                setAsking(false);
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
