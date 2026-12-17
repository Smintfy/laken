"use client";

import { Background, BackgroundVariant, Panel, ReactFlow, ReactFlowProvider, SelectionMode, useReactFlow, useViewport, useViewportStore } from "@xyflow/react";
import type { NodeChangeset } from "@xyflow/react";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";

import { ChevronDown, ZoomIn } from "@/components/icons";
import { Island } from "@/components/island";
import { handlesOwnKeys } from "@/components/studio/handles-own-keys";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuShortcut, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { toNodeId } from "@/lib/board/doc";
import type { NodeId, PageId, Viewport } from "@/lib/board/doc";
import { onPage } from "@/lib/board/pages";
import { activeNode } from "@/lib/board/view";
import { AgentStatus } from "./agent-status";
import { ArtNodeCard } from "./art-node";
import { BoardEmpty } from "./board-empty";
import { createFlowMapping } from "./flow";
import type { BoardFlowNode, WireFlowEdge } from "./flow";
import { listenToClipboard } from "./node-clipboard";
import { revealViewport } from "./reveal";
import { SelectionToolbar, TOOLBAR_ROOM } from "./selection-toolbar";
import { StyleNodeCard } from "./style-node";
import { boardToolForKey } from "./tools";
import type { BoardTool } from "./tools";
import { getBoard, useBoardSnapshot } from "./use-board";
import { WireEdge } from "./wire-edge";

const nodeTypes = { art: ArtNodeCard, style: StyleNodeCard };
const edgeTypes = { wire: WireEdge };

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

/**
 * The board of `page`: its nodes and the edges between them, at the view the user left it at, or
 * fitted when there is none. Mount one per page, so each opens at its own view.
 * `coveredBy` floats over the bottom of the board; nodes brought into sight are kept clear of it.
 * `attached` are the nodes the next prompt brings in; a Cmd- or Ctrl-click on a node asks to bring
 * it in or let it go, through `onToggleAttached`. Clicks and boxes ask to select through `onSelect`.
 * V and H ask to switch `tool`, through `onToolChange`.
 */
type BoardCanvasProps = {
  page: PageId;
  coveredBy?: RefObject<HTMLElement | null>;
  attached: ReadonlyArray<NodeId>;
  onToggleAttached: (id: NodeId) => void;
  onSelect: (ids: ReadonlyArray<NodeId>) => void;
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

function Canvas({ page, coveredBy, attached, onToggleAttached, onSelect, tool, onToolChange }: BoardCanvasProps) {
  const { store } = getBoard();
  const { doc: all, view, viewports } = useBoardSnapshot();
  const doc = useMemo(() => onPage(all, page), [all, page]);
  const flow = useReactFlow<BoardFlowNode>();
  const [mapping] = useState(createFlowMapping);
  const [initialViewport] = useState<Viewport | null>(viewports[page] ?? null);

  const gesture = useRef<Gesture>(PLAIN);
  // Bringing nodes into sight while a box is drawn would pan the board under it.
  const boxing = useRef(false);

  const selected = view.mode === "board" ? view.selected : NONE;
  const zoomActions = useZoomActions(selected);
  const nodes = useMemo(() => mapping.nodes(doc, selected, attached), [mapping, doc, selected, attached]);
  const edges = useMemo(() => mapping.edges(doc), [mapping, doc]);
  const empty = nodes.length === 0;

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
    if (selection !== null && started.kind === "select") { onSelect([...started.kept, ...selection]); }
    if (removed.length > 0) { store.remove(removed); }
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
        store.select(Object.values(current.nodes).flatMap((n) => (n.page === page ? [n.id] : [])));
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
        const zoomTo = zoomKey(event);
        if (zoomTo !== undefined) {
          const action = zoomActions.find((a) => a.id === zoomTo);
          if (action && !action.disabled) {
            event.preventDefault();
            action.run();
          }
          return;
        }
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
  useEffect(() => listenToClipboard(store), [store]);

  return (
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
      <ReactFlow<BoardFlowNode, WireFlowEdge>
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onNodeClick={(event, node) => {
          const { kind, dragged } = gesture.current;
          if (dragged) { return; }
          const id = toNodeId(node.id);
          if (kind === "attach") { onToggleAttached(id); }
          // React Flow keeps several selected when one of them is clicked, so they drag together. A click that moves nothing picks that one, as Figma does.
          else if (!event.shiftKey) { onSelect([id]); }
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
          store.setViewport(page, next);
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
        <Background variant={BackgroundVariant.Dots} gap={16} size={1} color="var(--dot)" bgColor="var(--background)" />
        <WireScale />
        <SelectionToolbar />
        {/* Top right, where a narrow window's composer cannot cover it. Placed by style: the library's own margin would win over a class. */}
        <Panel position="top-right" className="flex gap-2" style={{ margin: 16 }}>
          <Island>
            <AgentStatus />
          </Island>
          <Island>
            <ZoomMenu selected={selected} />
          </Island>
        </Panel>
      </ReactFlow>
      {/* The ground sits below the chrome around it. */}
      <div className="pointer-events-none absolute inset-0 shadow-[inset_2px_2px_0_var(--ground-edge)]" />
      {empty && <BoardEmpty />}
    </div>
  );
}

/** Tells the wires how far out the board is, so they stay as wide on screen as at 100%. Zoomed in, they grow with the nodes. */
function WireScale() {
  const { zoom } = useViewport();
  return <style>{`.react-flow__edges { --wire-scale: ${Math.max(1, 1 / zoom)}; }`}</style>;
}

type ZoomAction = { id: string; label: string; shortcut: string; run: () => void; disabled?: boolean };

/** What the zoom menu and the zoom keys do: in, out, to 100%, to fit everything, and to fit the selection. */
function useZoomActions(selected: ReadonlyArray<NodeId>): ReadonlyArray<ZoomAction> {
  const flow = useReactFlow();
  return [
    { id: "in", label: "Zoom in", shortcut: "+", run: () => void flow.zoomIn() },
    { id: "out", label: "Zoom out", shortcut: "−", run: () => void flow.zoomOut() },
    { id: "100", label: "Zoom to 100%", shortcut: "⇧0", run: () => void flow.zoomTo(1) },
    { id: "fit", label: "Zoom to fit", shortcut: "⇧1", run: () => void flow.fitView(FIT) },
    { id: "selection", label: "Zoom to selection", shortcut: "⇧2", run: () => void flow.fitView({ ...FIT, nodes: selected.map((id) => ({ id })) }), disabled: selected.length === 0 },
  ];
}

/** The zoom key an event presses, by the id of its action. Shift with a digit is read from the key's place, since its character differs by layout. */
function zoomKey(event: KeyboardEvent): string | undefined {
  if (event.shiftKey) { return { Digit0: "100", Digit1: "fit", Digit2: "selection" }[event.code]; }
  return { "+": "in", "=": "in", "-": "out" }[event.key];
}

/** The zoom now, on a button that opens the ways to change it. */
function ZoomMenu({ selected }: { selected: ReadonlyArray<NodeId> }) {
  const actions = useZoomActions(selected);
  const { zoom } = useViewport();
  const percent = `${Math.round(zoom * 100)}%`;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" aria-label={`Zoom: ${percent}`} className="text-muted-foreground" />}>
        <ZoomIn />
        <span className="w-10 text-right text-foreground tabular-nums" data-testid="board-zoom">{percent}</span>
        <ChevronDown />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuGroup>
          {actions.map(({ id, label, shortcut, run, disabled }) => (
            <DropdownMenuItem key={id} disabled={disabled} data-testid={`zoom-${id}`} onClick={run}>
              {label}
              <DropdownMenuShortcut>{shortcut}</DropdownMenuShortcut>
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
