"use client";

import { useMachineReducer } from "glimse/reducer";
import { useEffect, useReducer, useState } from "react";

import { TooltipProvider } from "@/components/ui/tooltip";
import { emptyPixels, exportFileName, exportPng, isBlank, PALETTE, parseStoredSprite } from "@/lib/sprite";
import type { StoredSprite } from "@/lib/sprite";
import { createDoc, spriteMachine } from "@/lib/sprite-history";
import { hoveredCell, viewReducer } from "@/lib/view";
import type { Vec } from "@/lib/view";
import { CanvasViewport } from "./canvas-viewport";
import { PalettePanel } from "./palette-panel";
import { PropertiesPanel } from "./properties-panel";
import { Toolbar } from "./toolbar";
import { TopBar } from "./top-bar";
import type { ExportScale } from "./top-bar";
import { toolForKey } from "./tools";
import type { ToolId } from "./tools";

const STORAGE_KEY = "laken:sprite:v1";
const DEFAULT_TITLE = "Untitled";

function loadSprite(): StoredSprite {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const stored = raw === null ? null : parseStoredSprite(JSON.parse(raw));
    if (stored !== null) { return stored; }
  } catch {
    // Unreadable or blocked storage falls through to a fresh sprite.
  }
  return { title: DEFAULT_TITLE, pixels: emptyPixels() };
}

function handlesOwnKeys(target: EventTarget | null): boolean {
  return (
    // oxlint-disable-next-line @nkzw/no-instanceof -- DOM type narrowing
    target instanceof HTMLElement &&
    (target.isContentEditable || target.closest("input, textarea, select, [role='menu']") !== null)
  );
}

function download(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url));
}

export function PixelEditor() {
  const [initial] = useState(loadSprite);
  const [doc, dispatchDoc] = useMachineReducer(spriteMachine, () => createDoc(initial.pixels));
  const [title, setTitle] = useState(initial.title);
  const [color, setColor] = useState<string>(PALETTE[0]);
  const [tool, setTool] = useState<ToolId>("pencil");
  const [grid, setGrid] = useState(true);
  const [leftPanelOpen, setLeftPanelOpen] = useState(true);
  const [rightPanelOpen, setRightPanelOpen] = useState(true);
  const [view, dispatchView] = useReducer(viewReducer, null);
  const [pointer, setPointer] = useState<Vec | null>(null);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [altHeld, setAltHeld] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ title, pixels: doc.pixels }));
    } catch {
      // Quota or blocked storage: keep editing in memory.
    }
  }, [title, doc.pixels]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Alt") { setAltHeld(true); }
      if (handlesOwnKeys(event.target)) { return; }
      const key = event.key.toLowerCase();

      if (event.metaKey || event.ctrlKey) {
        const redo = (key === "z" && event.shiftKey) || (key === "y" && event.ctrlKey);
        if (key !== "z" && !redo) { return; }
        event.preventDefault();
        dispatchDoc({ type: redo ? "redo" : "undo" });
        return;
      }
      if (event.key === " ") {
        event.preventDefault();
        setSpaceHeld(true);
        return;
      }
      if (event.altKey) { return; }

      const shortcutTool = toolForKey(key);
      if (shortcutTool !== undefined) {
        setTool(shortcutTool);
        return;
      }
      switch (key) {
        case "g":
          setGrid((visible) => !visible);
          return;
        case "=":
        case "+":
          dispatchView({ type: "zoom", direction: 1 });
          return;
        case "-":
          dispatchView({ type: "zoom", direction: -1 });
          return;
        case "0":
          dispatchView({ type: "fit" });
          return;
      }
    }

    function handleKeyUp(event: KeyboardEvent) {
      if (event.key === "Alt") { setAltHeld(false); }
      if (event.key === " ") {
        // Stops a focused button from activating when Space is released after a pan.
        if (!handlesOwnKeys(event.target)) { event.preventDefault(); }
        setSpaceHeld(false);
      }
    }

    function releaseModifiers() {
      setSpaceHeld(false);
      setAltHeld(false);
    }

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", releaseModifiers);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", releaseModifiers);
    };
  }, [dispatchDoc]);

  async function exportSprite(scale: ExportScale) {
    download(await exportPng(doc.pixels, scale), exportFileName(title));
  }

  const hover = view !== null && pointer !== null ? hoveredCell(view, pointer) : null;

  return (
    <TooltipProvider delay={400}>
      <div className="flex h-dvh flex-col overflow-hidden">
        <TopBar
          title={title}
          onTitleChange={setTitle}
          onTitleCommit={() => {
            if (title.trim() === "") { setTitle(DEFAULT_TITLE); }
          }}
          onExport={(scale) => void exportSprite(scale)}
          leftPanelOpen={leftPanelOpen}
          rightPanelOpen={rightPanelOpen}
          onToggleLeftPanel={() => setLeftPanelOpen((open) => !open)}
          onToggleRightPanel={() => setRightPanelOpen((open) => !open)}
        />
        <div className="flex min-h-0 flex-1">
          {leftPanelOpen && <PalettePanel color={color} onColorChange={setColor} />}
          <main className="flex min-w-0 flex-1 overflow-hidden">
            <div className="relative min-w-0 flex-1">
              <CanvasViewport
                view={view}
                onViewChange={dispatchView}
                pixels={doc.pixels}
                onDocChange={dispatchDoc}
                title={title}
                tool={tool}
                color={color}
                grid={grid}
                hover={hover}
                spaceHeld={spaceHeld}
                altHeld={altHeld}
                onPointerChange={setPointer}
                onPickColor={setColor}
              />
              <Toolbar
                tool={tool}
                onToolChange={setTool}
                canUndo={doc.past.length > 0}
                canRedo={doc.future.length > 0}
                onUndo={() => dispatchDoc({ type: "undo" })}
                onRedo={() => dispatchDoc({ type: "redo" })}
              />
            </div>
            {rightPanelOpen && (
              <PropertiesPanel
                grid={grid}
                onGridChange={setGrid}
                canClear={!isBlank(doc.pixels)}
                onClear={() => dispatchDoc({ type: "clear" })}
                zoom={view === null ? null : view.zoom}
                onZoom={(direction) => dispatchView({ type: "zoom", direction })}
                cursor={hover}
                color={color}
                onColorChange={setColor}
              />
            )}
          </main>
        </div>
      </div>
    </TooltipProvider>
  );
}
