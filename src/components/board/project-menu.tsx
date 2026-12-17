"use client";

import { useTheme } from "next-themes";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { ChevronDown, Contrast, Download, Monitor, Moon, Pencil, Plus, Sun, Trash, Upload } from "@/components/icons";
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
import { download } from "@/components/download";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { DEFAULT_BOARD_TITLE } from "@/lib/board/doc";
import { projectFileName } from "@/lib/board/project-file";
import type { ProjectId } from "@/lib/board/projects";
import type { LiveProjectsSnapshot } from "@/lib/live/projects";
import { getBoard, getProjects } from "./use-board";

type OpenProjects = Extract<LiveProjectsSnapshot, { status: "open" }>;

const THEMES = [
  { value: "system", label: "System", Icon: Monitor },
  { value: "light", label: "Light", Icon: Sun },
  { value: "dark", label: "Dark", Icon: Moon },
] as const;

function newProject() {
  getProjects().create().catch((error: unknown) => {
    // oxlint-disable-next-line no-console -- the toast says it failed; the console keeps the cause
    console.error("[projects] the new project could not be made", error);
    toast.error("Could not make a new project");
  });
}

function removeProject(id: ProjectId) {
  getProjects().remove(id).catch((error: unknown) => {
    // oxlint-disable-next-line no-console -- the toast says it failed; the console keeps the cause
    console.error("[projects] removing the project failed", error);
    toast.error("Could not delete the project");
  });
}

/** Downloads the open project as a file, with what this tab changed a moment ago. */
function exportProject() {
  const { title } = getBoard().store.getSnapshot().doc;
  getProjects().file().then(
    (text) => download(new Blob([text], { type: "application/json" }), projectFileName(title, new Date())),
    (error: unknown) => {
      // oxlint-disable-next-line no-console -- the toast says it failed; the console keeps the cause
      console.error("[projects] exporting the project failed", error);
      toast.error("Could not export the project");
    },
  );
}

/** Makes the project in `file` a new project and opens it, or says why it could not. A file refused writes nothing. */
async function importProject(file: File) {
  const refused = (description: string) => toast.error(`Could not import ${file.name}`, { description });
  try {
    await getProjects().import(await file.text());
  } catch (error) {
    refused(error instanceof Error ? error.message : "It could not be read.");
  }
}

/** Asks for a project file to import. The input is no element of the menu's, so the import goes on whatever the page shows by the time a file is picked. */
function pickProjectFile() {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".json,application/json";
  input.addEventListener("change", () => {
    const picked = input.files?.[0];
    if (picked) { void importProject(picked); }
  });
  input.click();
}

/** The open project's title, renamed in place, and beside it the menu of every project. The title reads as text until hovered or focused. */
export function ProjectMenu({ title, projects }: { title: string; projects: OpenProjects }) {
  const { store } = getBoard();
  const input = useRef<HTMLInputElement>(null);
  // Rename closes the menu into the title, so the menu sends focus nowhere when it is gone.
  const renaming = useRef(false);
  const [deleting, setDeleting] = useState(false);
  const { theme, setTheme } = useTheme();
  const { current, working } = projects;

  return (
    <>
      <Input
        ref={input}
        value={title}
        aria-label="Project title"
        data-testid="board-title"
        placeholder={DEFAULT_BOARD_TITLE}
        spellCheck={false}
        autoComplete="off"
        className="h-7 w-auto max-w-64 min-w-12 flex-none border-transparent px-1.5 text-[13px] font-medium field-sizing-content hover:border-input md:text-[13px] dark:bg-transparent"
        onChange={(event) => store.dispatch({ type: "board/rename", title: event.target.value })}
        onBlur={() => {
          if (title.trim() === "") { store.dispatch({ type: "board/rename", title: DEFAULT_BOARD_TITLE }); }
          store.seal();
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === "Escape") { event.currentTarget.blur(); }
        }}
      />
      <DropdownMenu
        onOpenChange={(open) => {
          if (open) { renaming.current = false; }
        }}
        onOpenChangeComplete={(open) => {
          if (open || !renaming.current) { return; }
          input.current?.focus();
          input.current?.select();
        }}
      >
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Projects" data-testid="project-menu" className="text-muted-foreground" />}>
          <ChevronDown />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-72" finalFocus={() => !renaming.current}>
          <DropdownMenuRadioGroup
            value={current}
            onValueChange={(value) => {
              const picked = projects.projects.find((p) => p.id === value);
              if (picked) { getProjects().switchTo(picked.id); }
            }}
          >
            {projects.projects.map((project) => (
              <DropdownMenuRadioItem key={project.id} value={project.id} closeOnClick data-testid="project-item">
                <span className="min-w-0 flex-1 truncate">{project.title}</span>
                {working.has(project.id) && <Spinner aria-label="Claude is at work" data-testid="project-working" />}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem data-testid="project-new" onClick={newProject}>
              <Plus />
              New project
            </DropdownMenuItem>
            <DropdownMenuItem data-testid="project-rename" onClick={() => { renaming.current = true; }}>
              <Pencil />
              Rename
            </DropdownMenuItem>
            <DropdownMenuItem data-testid="project-export" onClick={exportProject}>
              <Download />
              Export project
            </DropdownMenuItem>
            <DropdownMenuItem data-testid="project-import" onClick={pickProjectFile}>
              <Upload />
              Import project…
            </DropdownMenuItem>
            <DropdownMenuItem
              variant="destructive"
              data-testid="project-delete"
              disabled={projects.projects.length === 1}
              onClick={() => setDeleting(true)}
            >
              <Trash />
              Delete project…
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuSub>
            <DropdownMenuSubTrigger data-testid="theme-menu">
              <Contrast />
              Theme
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-36">
              <DropdownMenuRadioGroup value={theme ?? "system"} onValueChange={setTheme}>
                {THEMES.map(({ value, label, Icon }) => (
                  <DropdownMenuRadioItem key={value} value={value} data-testid={`theme-${value}`}>
                    <Icon />
                    {label}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={deleting} onOpenChange={setDeleting}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{title}”?</AlertDialogTitle>
            <AlertDialogDescription>Its nodes and their history are removed. Laken keeps a copy in its trash folder.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              data-testid="project-delete-confirm"
              onClick={() => {
                setDeleting(false);
                removeProject(current);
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
