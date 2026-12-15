"use client";

import { Panel, ReactFlow, ReactFlowProvider, SelectionMode, useReactFlow, useViewportStore } from "@xyflow/react";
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
import { SelectionToolbar, TOOLBAR_ROOM } from "./selection-toolbar";
import { StyleNodeCard } from "./style-node";
import { boardToolForKey } from "./tools";
import type { BoardTool } from "./tools";
import { getBoard, useBoardSnapshot } from "./use-board";

const nodeTypes = { art: ArtNodeCard, style: StyleNodeCard };

/** Fitting one small node would otherwise blow it up to fill the screen. */
const FIT = { maxZoom: 1 };
const DELETE_KEYS = ["Delete", "Backspace"];
const MODIFIER_KEYS = new Set(["Shift", "Meta", "Control", "Alt"]);
const NONE: ReadonlyArray<NodeId> = [];

/** The tool decides only what a drag on empty board does; clicks and drags on nodes work the same with both. */
const DRAG: Record<BoardTool, { selectionOnDrag: boolean; panOnDrag: boolean | Array<number> }> = {
  // The middle button still pans.
  select: { selectionOnDrag: true, panOnDrag: [1] },
  hand: { selectionOnDrag: false, panOnDrag: true },
};

/**
 * What the pointer that went down last does to the selection, and whether it dragged a node. React
 * Flow selects a clicked node before it reports the click, so a Cmd- or Ctrl-click that brings a
 * node into the prompt is told apart as it starts, and leaves the selection alone. React Flow's box
 * always starts from nothing, so a Shift-drag on empty board keeps the selection it started from.
 */
type Gesture = ({ kind: "select"; kept: ReadonlyArray<NodeId> } | { kind: "attach" }) & { dragged: boolean };
const PLAIN: Gesture = { kind: "select", kept: NONE, dragged: false };

/** Where a pointer went down: on a node's card, on empty board, or on something else, such as a toolbar. */
function pointedAt(target: EventTarget | null): "node" | "board" | "other" {
  // oxlint-disable-next-line @nkzw/no-instanceof -- DOM type narrowing
  if (!(target instanceof Element)) { return "other"; }
  if (target.closest(".react-flow__node")) { return "node"; }
  return target.matches(".react-flow__pane") ? "board" : "other";
}

/** What a delete loses, said of one node of a kind and of several. */
const LOST: Record<NodeKind, { one: string; several: string }> = {
  art: {
    one: "Its art and conversation are deleted. Undo brings them back until you reload the page.",
    several: "Their art and conversations are deleted. Undo brings them back until you reload the page.",
  },
  style: {
    one: "Its text is deleted. Art made in this style stays. Undo brings it back until you reload the page.",
    several: "Their text is deleted. Art made in these styles stays. Undo brings it back until you reload the page.",
  },
};
const LOST_MIXED = "Their art, conversations and text are deleted. Undo brings them back until you reload the page.";

type DeleteQuestion = { ids: ReadonlyArray<NodeId>; title: string; text: string };
/** A closed dialog keeps its question, so the text holds still while the dialog fades out. */
type DeleteDialog = { status: "closed"; question: DeleteQuestion | null } | { status: "asking"; question: DeleteQuestion };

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
 * `attached` are the nodes the next prompt brings in; a Cmd- or Ctrl-click on a node asks to bring
 * it in or let it go, through `onToggleAttached`. V and H ask to switch `tool`, through `onToolChange`.
 */
type BoardCanvasProps = {
  coveredBy?: RefObject<HTMLElement | null>;
  attached: ReadonlyArray<NodeId>;
  onToggleAttached: (id: NodeId) => void;
  tool: BoardTool;
  onToolChange: (tool: BoardTool) => void;
};

export function BoardCanvas(props: BoardCanvasProps) {
  return (
    <ReactFlowProvider>
      <Canvas {...props} />
    </ReactFlowProvider>
  );
}

function Canvas({ coveredBy, attached, onToggleAttached, tool, onToolChange }: BoardCanvasProps) {
  const { store } = getBoard();
  const { doc, view, viewport } = useBoardSnapshot();
  const flow = useReactFlow<BoardFlowNode>();
  const [mapping] = useState(createFlowMapping);
  const [initialViewport] = useState(viewport);
  const [deletion, setDeletion] = useState<DeleteDialog>({ status: "closed", question: null });

  const gesture = useRef<Gesture>(PLAIN);
  // Bringing nodes into sight while a box is drawn would pan the board under it.
  const boxing = useRef(false);

  const selected = view.mode === "board" ? view.selected : NONE;
  const nodes = useMemo(() => mapping.nodes(doc, selected, attached), [mapping, doc, selected, attached]);
  const edges = useMemo(() => mapping.edges(doc), [mapping, doc]);
  const empty = nodes.length === 0;

  /** Always asks: a deleted node takes its conversation with it, and undo lasts only until a reload. */
  function requestDelete(ids: ReadonlyArray<NodeId>) {
    const { doc: current } = store.getSnapshot();
    const nodes = ids.flatMap((id) => (current.nodes[id] ? [current.nodes[id]] : []));
    if (nodes.length === 0) { return; }
    setDeletion({ status: "asking", question: deleteQuestion(nodes, dependents(current, nodes.map((n) => n.id)).length) });
  }

  /** Selects `ids`. A node cannot be both the one a prompt is sent from and one it brings in. */
  function choose(ids: ReadonlyArray<NodeId>) {
    store.select(ids);
    const active = activeNode(store.getSnapshot().view);
    if (active !== null && attached.includes(active)) { onToggleAttached(active); }
  }

  /** React Flow reports each node a gesture selects, lets go of, moves or deletes; each kind becomes one change to the board. */
  function onNodesChange(changes: NodeChangeset<BoardFlowNode>) {
    const started = gesture.current;
    let selection: Set<NodeId> | null = null;
    const removed: Array<NodeId> = [];
    for (const change of changes) {
      const id = toNodeId(change.id);
      switch (change.type) {
        case "position":
          if (change.position) { store.dispatch({ type: "node/move", id, position: change.position }); }
          break;
        case "select": {
          if (started.kind === "attach") { break; }
          const { view: shown } = store.getSnapshot();
          selection ??= new Set(shown.mode === "board" ? shown.selected : NONE);
          if (change.selected) { selection.add(id); }
          else { selection.delete(id); }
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
    if (selection !== null && started.kind === "select") { choose([...started.kept, ...selection]); }
    if (removed.length > 0) { requestDelete(removed); }
  }

  const width = useViewportStore((s) => s.width);
  const height = useViewportStore((s) => s.height);
  const measured = width > 0 && height > 0;
  /** How far down from its top the board is clear of what covers it. */
  const clearHeight = () => Math.max(height / 2, height - (coveredBy?.current?.offsetHeight ?? 0));
  /** The board point in the middle of what the user can see of the board at `viewport`. */
  const sightAt = ({ x, y, zoom }: Viewport) => ({ x: (width / 2 - x) / zoom, y: (clearHeight() / 2 - y) / zoom });
  /** Brings all of `ids` on screen, clear of what covers the board and with the toolbar over the selection in sight, moving the view as little as that takes. */
  const reveal = useEffectEvent((ids: ReadonlyArray<NodeId>) => {
    const { doc: { nodes: all }, view: shown } = store.getSnapshot();
    const at = ids.flatMap((id) => (all[id] ? [all[id].position] : []));
    const above = shown.mode === "board" && shown.selected.length > 0 ? TOOLBAR_ROOM : 0;
    const next = revealViewport(flow.getViewport(), at, { width, clear: clearHeight(), above });
    if (next) { void flow.setViewport(next, { duration: 300 }); }
  });
  useEffect(() => {
    // The board has no size until React Flow measures it, which can be after the first render.
    if (view.mode === "board" && measured && !boxing.current) { reveal([...(view.selected.length === 1 ? view.selected : []), ...(view.reveal ?? [])]); }
  }, [view, measured]);
  const syncSight = useEffectEvent(() => store.setSight(sightAt(flow.getViewport())));
  useEffect(() => {
    // Pans and zooms, fitView and setCenter included, end in onMoveEnd. A resize, or the viewport the board opens at, does not.
    if (measured) { syncSight(); }
  }, [measured, width, height]);

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.altKey || handlesOwnKeys(event.target)) { return; }
    const { doc: current, view: shown } = store.getSnapshot();
    if (event.metaKey || event.ctrlKey) {
      const key = event.key.toLowerCase();
      if (key === "a") {
        event.preventDefault();
        store.select(Object.values(current.nodes).map((n) => n.id));
      } else if (key === "z" || (key === "y" && event.ctrlKey)) {
        event.preventDefault();
        if (key === "y" || event.shiftKey) { store.redo(); }
        else { store.undo(); }
      }
      return;
    }
    switch (event.key) {
      case "Escape":
        store.select([]);
        break;
      case "Enter": {
        // oxlint-disable-next-line @nkzw/no-instanceof -- DOM type narrowing
        if (event.target instanceof HTMLElement && event.target.closest("button, a")) { return; }
        const active = activeNode(shown);
        if (shown.mode === "board" && active !== null && current.nodes[active]?.kind === "art") {
          event.preventDefault();
          store.focus(active);
        }
        break;
      }
      default: {
        const next = event.shiftKey || event.repeat ? undefined : boardToolForKey(event.key);
        if (next !== undefined) { onToolChange(next); }
      }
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
          // React Flow does not end a box whose pointer is cancelled; a box only starts after this.
          boxing.current = false;
          const at = pointedAt(event.target);
          const { view: shown } = store.getSnapshot();
          // A Cmd- or Ctrl-click in a text field of a card belongs to the field.
          if (at === "node" && (event.metaKey || event.ctrlKey) && !handlesOwnKeys(event.target)) { gesture.current = { kind: "attach", dragged: false }; }
          else if (at === "board" && event.shiftKey && shown.mode === "board") { gesture.current = { kind: "select", kept: shown.selected, dragged: false }; }
          else { gesture.current = PLAIN; }
        }}
        onKeyDownCapture={(event) => {
          // A key can select a focused node too, and that is never a click. A held modifier repeats.
          if (!MODIFIER_KEYS.has(event.key)) { gesture.current = PLAIN; }
          // React Flow moves the selected nodes with the arrow keys, and no drag ends those moves. A held key is one step.
          if (event.key.startsWith("Arrow") && !event.repeat && !handlesOwnKeys(event.target)) { store.seal(); }
        }}
      >
        <ReactFlow<BoardFlowNode>
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onNodesChange={onNodesChange}
          onNodeClick={(event, node) => {
            const { kind, dragged } = gesture.current;
            if (dragged) { return; }
            const id = toNodeId(node.id);
            if (kind === "attach") { onToggleAttached(id); }
            // React Flow keeps several selected when one of them is clicked, so they drag together. A click that moves nothing picks that one, as Figma does.
            else if (!event.shiftKey) { choose([id]); }
          }}
          onNodeDragStart={() => {
            gesture.current = { ...gesture.current, dragged: true };
            store.seal();
          }}
          onNodeDragStop={() => store.seal()}
          {...DRAG[tool]}
          selectionMode={SelectionMode.Partial}
          onSelectionStart={() => {
            boxing.current = true;
          }}
          onSelectionEnd={() => {
            boxing.current = false;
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
          multiSelectionKeyCode="Shift"
          // A held selection key would start a box even over a node, which takes Shift-clicks from the nodes.
          selectionKeyCode={null}
          panOnScroll
          // React Flow's default moves the board half as far as the fingers.
          panOnScrollSpeed={1}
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
      <AlertDialog
        open={deletion.status === "asking"}
        onOpenChange={(open) => {
          if (!open) { setDeletion((d) => ({ status: "closed", question: d.question })); }
        }}
      >
        <AlertDialogContent data-testid="delete-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>{deletion.question?.title}</AlertDialogTitle>
            <AlertDialogDescription>
              {deletion.question?.text}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              data-testid="delete-confirm"
              onClick={() => {
                if (deletion.status === "asking") { store.remove(deletion.question.ids); }
                setDeletion({ status: "closed", question: deletion.question });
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
