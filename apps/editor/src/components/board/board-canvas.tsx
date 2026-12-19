"use client";

import { Background, BackgroundVariant, Panel, ReactFlow, ReactFlowProvider, SelectionMode, useReactFlow, useViewport, useViewportStore } from "@xyflow/react";
import type { NodeChangeset, NodeProps } from "@xyflow/react";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import type { ComponentType, RefObject } from "react";

import { ChevronDown, ZoomIn } from "@laken/ui/components/icons";
import { Island } from "@laken/ui/components/island";
import { handlesOwnKeys } from "@/components/studio/handles-own-keys";
import { Button } from "@laken/ui/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuShortcut, DropdownMenuTrigger } from "@laken/ui/components/ui/dropdown-menu";
import { toNodeId } from "@/lib/board/doc";
import type { NodeId, NodeKind, PageId, Viewport } from "@/lib/board/doc";
import { onPage } from "@/lib/board/pages";
import { enterAction } from "@/lib/board/view";
import { AgentStatus } from "./agent-status";
import { ArtNodeCard } from "./art-node";
import { BoardEmpty } from "./board-empty";
import { createFlowMapping } from "./flow";
import type { BoardFlowNode, WireFlowEdge } from "./flow";
import { listenToClipboard } from "./node-clipboard";
import { revealViewport } from "./reveal";
import { PaletteNodeCard } from "./palette-node";
import { SelectionToolbar, TOOLBAR_ROOM } from "./selection-toolbar";
import { SoundNodeCard } from "./sound-node";
import { useSoundPlayer } from "./sound-player";
import { StyleNodeCard } from "./style-node";
import { boardToolForKey } from "./tools";
import type { BoardTool } from "./tools";
import { getBoard, useBoardSnapshot } from "./use-board";
import { WireEdge } from "./wire-edge";

const nodeTypes: { [K in NodeKind]: ComponentType<NodeProps<Extract<BoardFlowNode, { type: K }>>> } = { art: ArtNodeCard, style: StyleNodeCard, palette: PaletteNodeCard, sound: SoundNodeCard };
const edgeTypes = { wire: WireEdge };

const FIT = { maxZoom: 1 };
const DELETE_KEYS = ["Delete", "Backspace"];
const MODIFIER_KEYS = new Set(["Shift", "Meta", "Control", "Alt"]);
const NONE: ReadonlyArray<NodeId> = [];
const MIDDLE_BUTTON = 1;

const DRAG: Record<BoardTool, { selectionOnDrag: boolean; panOnDrag: boolean | Array<number> }> = {
  select: { selectionOnDrag: true, panOnDrag: [MIDDLE_BUTTON] },
  hand: { selectionOnDrag: false, panOnDrag: true },
};

// React Flow selects a clicked node before it reports the click, so a Cmd- or Ctrl-click that brings
// a node into the prompt is told apart as it starts. React Flow's box always starts from nothing, so
// a Shift-drag on empty board keeps the selection it started from.
type Gesture = ({ kind: "select"; kept: ReadonlyArray<NodeId> } | { kind: "attach" }) & { dragged: boolean };
const PLAIN: Gesture = { kind: "select", kept: NONE, dragged: false };

function pointedAt(target: EventTarget | null): "node" | "board" | "other" {
  // oxlint-disable-next-line @nkzw/no-instanceof -- DOM type narrowing
  if (!(target instanceof Element)) { return "other"; }
  if (target.closest(".react-flow__node")) { return "node"; }
  return target.matches(".react-flow__pane") ? "board" : "other";
}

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
  const player = useSoundPlayer();
  const { doc: all, view, viewports } = useBoardSnapshot();
  const doc = useMemo(() => onPage(all, page), [all, page]);
  const flow = useReactFlow<BoardFlowNode>();
  const [mapping] = useState(createFlowMapping);
  const [initialViewport] = useState<Viewport | null>(viewports[page] ?? null);

  const gesture = useRef<Gesture>(PLAIN);
  const boxing = useRef(false);

  const selected = view.mode === "board" ? view.selected : NONE;
  const zoomActions = useZoomActions(selected);
  const nodes = useMemo(() => mapping.nodes(doc, selected, attached), [mapping, doc, selected, attached]);
  const edges = useMemo(() => mapping.edges(doc), [mapping, doc]);
  const empty = nodes.length === 0;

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
  const clearHeight = () => Math.max(height / 2, height - (coveredBy?.current?.offsetHeight ?? 0));
  const sightAt = ({ x, y, zoom }: Viewport) => ({ x: (width / 2 - x) / zoom, y: (clearHeight() / 2 - y) / zoom });
  const reveal = useEffectEvent((ids: ReadonlyArray<NodeId>) => {
    const { doc: { nodes: all }, view: shown } = store.getSnapshot();
    const at = ids.flatMap((id) => (all[id] ? [all[id].position] : []));
    const above = shown.mode === "board" && shown.selected.length > 0 ? TOOLBAR_ROOM : 0;
    const next = revealViewport(flow.getViewport(), at, { width, clear: clearHeight(), above });
    if (next) { void flow.setViewport(next, { duration: 300 }); }
  });
  useEffect(() => {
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
        const action = enterAction(shown, current.nodes);
        if (action === null) { break; }
        event.preventDefault();
        if (action.kind === "open") { store.focus(action.node); } else { player.toggle(action.node, action.take); }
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
        if (at === "node" && (event.metaKey || event.ctrlKey) && !handlesOwnKeys(event.target)) { gesture.current = { kind: "attach", dragged: false }; }
        else if (at === "board" && event.shiftKey && shown.mode === "board") { gesture.current = { kind: "select", kept: shown.selected, dragged: false }; }
        else { gesture.current = PLAIN; }
      }}
      onKeyDownCapture={(event) => {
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
        nodesConnectable={false}
        deleteKeyCode={DELETE_KEYS}
        edgesFocusable={false}
        multiSelectionKeyCode="Shift"
        // A held selection key would start a box even over a node, which takes Shift-clicks from the nodes.
        selectionKeyCode={null}
        panOnScroll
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
        {/* Placed by style: the library's own margin would win over a class. */}
        <Panel position="top-right" className="flex gap-2" style={{ margin: 16 }}>
          <Island>
            <AgentStatus />
          </Island>
          <Island>
            <ZoomMenu selected={selected} />
          </Island>
        </Panel>
      </ReactFlow>
      <div className="pointer-events-none absolute inset-0 shadow-[inset_2px_2px_0_var(--ground-edge)]" />
      {empty && <BoardEmpty />}
    </div>
  );
}

function WireScale() {
  const { zoom } = useViewport();
  return <style>{`.react-flow__edges { --wire-scale: ${Math.max(1, 1 / zoom)}; }`}</style>;
}

type ZoomAction = { id: string; label: string; shortcut: string; run: () => void; disabled?: boolean };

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

function zoomKey(event: KeyboardEvent): string | undefined {
  if (event.shiftKey) { return { Digit0: "100", Digit1: "fit", Digit2: "selection" }[event.code]; }
  return { "+": "in", "=": "in", "-": "out" }[event.key];
}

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
