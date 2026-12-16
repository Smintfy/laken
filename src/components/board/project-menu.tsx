"use client";

import { ChevronDown, Download, Monitor, Moon, Pencil, Plus, Sun, SunMoon, Trash2, Upload } from "lucide-react";
import { useTheme } from "next-themes";
import { useRef, useState } from "react";
import { toast } from "sonner";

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
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import { DEFAULT_BOARD_TITLE } from "@/lib/board/doc";
import { decodeProject, encodeProject, projectFileName } from "@/lib/board/project-file";
import type { OpenProjects } from "@/lib/board/projects";
import { storedBoard } from "@/lib/board/storage";
import { getBoard, getProjects } from "./use-board";

const THEMES = [
  { value: "system", label: "System", Icon: Monitor },
  { value: "light", label: "Light", Icon: Sun },
  { value: "dark", label: "Dark", Icon: Moon },
] as const;

function newProject() {
  getProjects().create().catch((error: unknown) => {
    // oxlint-disable-next-line no-console -- the menu has nowhere to show it; the console keeps the cause
    console.error("[projects] the new project could not be made", error);
  });
}

/** Downloads the open project as a file, as it is in the page: what is not saved yet is in it too. */
function exportProject() {
  const { doc, viewport } = getBoard().store.getSnapshot();
  download(new Blob([encodeProject(storedBoard({ doc, viewport }))], { type: "application/json" }), projectFileName(doc.title, new Date()));
}

/** Makes the project in `file` a new project and opens it, or says why it could not. A file refused writes nothing. */
async function importProject(file: File) {
  const refused = (description: string) => toast.error(`Could not import ${file.name}`, { description });
  try {
    const read = decodeProject(await file.text());
    if (!read.ok) {
      refused(read.error);
      return;
    }
    await getProjects().import(read.board);
  } catch (error) {
    // oxlint-disable-next-line no-console -- the toast says it failed; the console keeps the cause
    console.error("[projects] importing a project failed", error);
    refused("It could not be read, or saved in this browser.");
  }
}

/** The open project's title, renamed in place, with the menu of every project at its end. It reads as text until hovered or focused. */
export function ProjectMenu({ title, projects }: { title: string; projects: OpenProjects }) {
  const { store } = getBoard();
  const input = useRef<HTMLInputElement>(null);
  const file = useRef<HTMLInputElement>(null);
  // Rename closes the menu into the title, so the menu sends focus nowhere when it is gone.
  const renaming = useRef(false);
  const [deleting, setDeleting] = useState(false);
  const { theme, setTheme } = useTheme();
  const { current, working, storage } = projects;

  return (
    <>
      <InputGroup className="h-7 w-auto border-transparent hover:border-input dark:bg-transparent">
        <InputGroupInput
          ref={input}
          value={title}
          aria-label="Project title"
          data-testid="board-title"
          placeholder={DEFAULT_BOARD_TITLE}
          spellCheck={false}
          autoComplete="off"
          className="h-7 w-auto max-w-64 min-w-12 flex-none px-1.5 text-[13px] font-medium field-sizing-content md:text-[13px]"
          onChange={(event) => store.dispatch({ type: "board/rename", title: event.target.value })}
          onBlur={() => {
            if (title.trim() === "") { store.dispatch({ type: "board/rename", title: DEFAULT_BOARD_TITLE }); }
            store.seal();
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === "Escape") { event.currentTarget.blur(); }
          }}
        />
        <InputGroupAddon align="inline-end">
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
            <DropdownMenuTrigger render={<InputGroupButton size="icon-xs" aria-label="Projects" data-testid="project-menu" />}>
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
                <DropdownMenuItem data-testid="project-new" disabled={storage === "unreadable"} onClick={newProject}>
                  <Plus />
                  New project
                </DropdownMenuItem>
                <DropdownMenuItem data-testid="project-rename" onClick={() => { renaming.current = true; }}>
                  <Pencil />
                  Rename
                </DropdownMenuItem>
                <DropdownMenuItem data-testid="project-export" onClick={exportProject}>
                  <Download />
                  Export project…
                </DropdownMenuItem>
                <DropdownMenuItem data-testid="project-import" disabled={storage === "unreadable"} onClick={() => file.current?.click()}>
                  <Upload />
                  Import project…
                </DropdownMenuItem>
                <DropdownMenuItem
                  variant="destructive"
                  data-testid="project-delete"
                  disabled={storage === "unreadable" || projects.projects.length === 1}
                  onClick={() => setDeleting(true)}
                >
                  <Trash2 />
                  Delete project…
                </DropdownMenuItem>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuSub>
                <DropdownMenuSubTrigger data-testid="theme-menu">
                  <SunMoon />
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
        </InputGroupAddon>
      </InputGroup>
      {/* Outside the menu, which is gone by the time a file is picked. */}
      <input
        ref={file}
        type="file"
        accept=".json,application/json"
        hidden
        data-testid="project-import-input"
        onChange={(event) => {
          const picked = event.target.files?.[0];
          event.target.value = "";
          if (picked) { void importProject(picked); }
        }}
      />
      <AlertDialog open={deleting} onOpenChange={setDeleting}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{title}”?</AlertDialogTitle>
            <AlertDialogDescription>Its nodes and their history are removed from this browser. This can&apos;t be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              data-testid="project-delete-confirm"
              onClick={() => {
                setDeleting(false);
                void getProjects().remove(current);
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
