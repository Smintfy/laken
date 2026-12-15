"use client";

import { Panel, ReactFlow, ReactFlowProvider, useReactFlow, useViewportStore } from "@xyflow/react";
import type { NodeChangeset } from "@xyflow/react";
import { Maximize, Minus, Plus } from "lucide-react";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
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
import { toNodeId } from "@/lib/board/doc";
import type { BoardNode, NodeId, NodeKind, Viewport } from "@/lib/board/doc";
import { dependents } from "@/lib/board/graph";
import { activeNode } from "@/lib/board/store";
import { ArtNodeCard } from "./art-node";
import { BoardEmpty } from "./board-empty";
import { createFlowMapping } from "./flow";
import type { BoardFlowNode } from "./flow";
import { revealViewport } from "./reveal";
import { SelectionToolbar } from "./selection-toolbar";
import { StyleNodeCard } from "./style-node";
import { getBoard, useBoardSnapshot } from "./use-board";

const nodeTypes = { art: ArtNodeCard, style: StyleNodeCard };

/** Fitting one small node would otherwise blow it up to fill the screen. */
const FIT = { maxZoom: 1 };
const DELETE_KEYS = ["Delete", "Backspace"];
const NONE: ReadonlyArray<NodeId> = [];

/** What a delete loses for good, said of one node of a kind and of several. */
const LOST: Record<NodeKind, { one: string; several: string }> = {
  art: {
    one: "Its art and conversation are deleted, and this cannot be undone.",
    several: "Their art and conversations are deleted, and this cannot be undone.",
  },
  style: {
    one: "Its text is deleted, and this cannot be undone. Art made in this style stays.",
    several: "Their text is deleted, and this cannot be undone. Art made in these styles stays.",
  },
};
const LOST_MIXED = "Their art, conversations and text are deleted, and this cannot be undone.";

type DeleteQuestion = { ids: ReadonlyArray<NodeId>; title: string; text: string };

/** Asks before `nodes` go, along with the `dependentCount` nodes made from them. */
function deleteQuestion(nodes: ReadonlyArray<BoardNode>, dependentCount: number): DeleteQuestion {
  const one = nodes.length === 1;
  const kind = nodes.every((n) => n.kind === nodes[0].kind) ? nodes[0].kind : null;
  const lost = kind === null ? LOST_MIXED : LOST[kind][one ? "one" : "several"];
  const made = dependentCount === 0 ? "" : `${dependentCount === 1 ? "1 node" : `${dependentCount} nodes`} made from ${one ? "it" : "them"} ${dependentCount === 1 ? "is" : "are"} deleted too. `;
  return { ids: nodes.map((n) => n.id), title: one ? "Delete this node?" : `Delete ${nodes.length} nodes?`, text: made + lost };
}

/**
 * `coveredBy` floats over the bottom of the board; nodes brought into sight are kept clear of it.
 * `attached` are the nodes the next prompt brings in; a Shift-click on a node asks to bring it in or
 * let it go, through `onToggleAttached`.
 */
type BoardCanvasProps = { coveredBy?: RefObject<HTMLElement | null>; attached: ReadonlyArray<NodeId>; onToggleAttached: (id: NodeId) => void };

export function BoardCanvas(props: BoardCanvasProps) {
  return (
    <ReactFlowProvider>
      <Canvas {...props} />
    </ReactFlowProvider>
  );
}

function Canvas({ coveredBy, attached, onToggleAttached }: BoardCanvasProps) {
  const { store } = getBoard();
  const { doc, view, viewport } = useBoardSnapshot();
  const flow = useReactFlow<BoardFlowNode>();
  const [mapping] = useState(createFlowMapping);
  const [initialViewport] = useState(viewport);
  const [pendingDelete, setPendingDelete] = useState<DeleteQuestion | null>(null);
  // Kept apart from what is pending, so the dialog's text stays put while it closes.
  const [asking, setAsking] = useState(false);

  // React Flow selects a clicked node before it reports the click, so a Shift-click is told apart as the gesture starts.
  const gesture = useRef({ shift: false, dragged: false });

  const selected = view.mode === "board" ? view.selected : NONE;
  const nodes = useMemo(() => mapping.nodes(doc, selected, attached), [mapping, doc, selected, attached]);
  const edges = useMemo(() => mapping.edges(doc), [mapping, doc]);
  const empty = nodes.length === 0;

  /** Always asks: a deleted node takes its conversation with it, and there is no undo. */
  function requestDelete(ids: ReadonlyArray<NodeId>) {
    const { doc: current } = store.getSnapshot();
    const nodes = ids.flatMap((id) => (current.nodes[id] ? [current.nodes[id]] : []));
    if (nodes.length === 0) { return; }
    setPendingDelete(deleteQuestion(nodes, dependents(current, nodes.map((n) => n.id)).length));
    setAsking(true);
  }

  function onNodesChange(changes: NodeChangeset<BoardFlowNode>) {
    const removed: Array<NodeId> = [];
    for (const change of changes) {
      const id = toNodeId(change.id);
      switch (change.type) {
        case "position":
          if (change.position) { store.dispatch({ type: "node/move", id, position: change.position }); }
          break;
        case "select": {
          if (gesture.current.shift) { break; }
          const current = store.getSnapshot().view;
          if (change.selected) {
            if (attached.includes(id)) { onToggleAttached(id); }
            store.select([id]);
          }
          else if (current.mode === "board" && current.selected.includes(id)) { store.select(current.selected.filter((s) => s !== id)); }
          break;
        }
        case "remove":
          removed.push(id);
          break;
        case "add":
        case "data":
        case "dimensions":
        case "replace":
        case "update":
          break;
      }
    }
    if (removed.length > 0) { requestDelete(removed); }
  }

  const width = useViewportStore((s) => s.width);
  const height = useViewportStore((s) => s.height);
  const measured = width > 0 && height > 0;
  /** How far down from its top the board is clear of what covers it. */
  const clearHeight = () => Math.max(height / 2, height - (coveredBy?.current?.offsetHeight ?? 0));
  /** The board point in the middle of what the user can see of the board at `viewport`. */
  const sightAt = ({ x, y, zoom }: Viewport) => ({ x: (width / 2 - x) / zoom, y: (clearHeight() / 2 - y) / zoom });
  /** Brings all of `ids` on screen and clear of what covers the board, moving the view as little as that takes. */
  const reveal = useEffectEvent((ids: ReadonlyArray<NodeId>) => {
    const { nodes: all } = store.getSnapshot().doc;
    const at = ids.flatMap((id) => (all[id] ? [all[id].position] : []));
    const next = revealViewport(flow.getViewport(), at, { width, clear: clearHeight() });
    if (next) { void flow.setViewport(next, { duration: 300 }); }
  });
  useEffect(() => {
    // The board has no size until React Flow measures it, which can be after the first render.
    if (view.mode === "board" && measured) { reveal([...(view.selected.length === 1 ? view.selected : []), ...(view.made ?? [])]); }
  }, [view, measured]);
  const syncSight = useEffectEvent(() => store.setSight(sightAt(flow.getViewport())));
  useEffect(() => {
    // Pans and zooms, fitView and setCenter included, end in onMoveEnd. A resize, or the viewport the board opens at, does not.
    if (measured) { syncSight(); }
  }, [measured, width, height]);

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.metaKey || event.ctrlKey || event.altKey || handlesOwnKeys(event.target)) { return; }
    // oxlint-disable-next-line @nkzw/no-instanceof -- DOM type narrowing
    if (event.target instanceof HTMLElement && event.target.closest("button, a")) { return; }
    const { doc: current, view: shown } = store.getSnapshot();
    const active = activeNode(shown);
    if (shown.mode === "board" && active !== null && current.nodes[active]?.kind === "art") {
      event.preventDefault();
      store.focus(active);
    }
  });
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => onKeyDown(event);
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  return (
    <>
      <div
        className="absolute inset-0"
        data-testid="board-canvas"
        onPointerDownCapture={(event) => {
          // A Shift-click in a text field of a card belongs to the field.
          gesture.current = { shift: event.shiftKey && !handlesOwnKeys(event.target), dragged: false };
        }}
        onKeyDownCapture={(event) => {
          // A key can select a focused node too, and that is never a Shift-click. Shift itself repeats while held.
          if (event.key !== "Shift") { gesture.current = { shift: false, dragged: false }; }
        }}
      >
        <ReactFlow<BoardFlowNode>
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onNodesChange={onNodesChange}
          onNodeClick={(_, node) => {
            if (gesture.current.shift && !gesture.current.dragged) { onToggleAttached(toNodeId(node.id)); }
          }}
          onNodeDragStart={() => {
            gesture.current.dragged = true;
          }}
          onNodeDoubleClick={(_, node) => store.focus(toNodeId(node.id))}
          onMoveEnd={(_, next) => {
            store.setViewport(next);
            store.setSight(sightAt(next));
          }}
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
          <SelectionToolbar onDelete={requestDelete} />
        </ReactFlow>
        {empty && <BoardEmpty />}
      </div>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent data-testid="delete-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>{pendingDelete?.title}</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingDelete?.text}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              data-testid="delete-confirm"
              onClick={() => {
                if (pendingDelete) { store.remove(pendingDelete.ids); }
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
