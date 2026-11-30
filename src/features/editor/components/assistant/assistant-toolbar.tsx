"use client";

import { Sparkles } from "lucide-react";

import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useAssistantAvailability } from "@/features/assistant/availability";

import { ASSISTANT_PANEL_ID, closeAssistantPanel } from "./assistant-panel";
import { assistantUiStore, useAssistantUi } from "./assistant-store";

/**
 * The assistant's toolbar entry points (PROJECT F16), rendered only when an AI provider is
 * configured: an inline button from `md` up and an item in the More menu below `md`
 * (PROJECT §13.1, like Add figure / Add light).
 */

export function toggleAssistantPanel(): void {
  if (assistantUiStore.getState().open) closeAssistantPanel();
  else assistantUiStore.getState().setOpen(true);
}

export function AssistantToolbarButton() {
  const { enabled } = useAssistantAvailability();
  const open = useAssistantUi((s) => s.open);
  if (!enabled) return null;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant={open ? "secondary" : "ghost"}
          size="sm"
          data-testid="toolbar-assistant"
          aria-label="Assistant"
          aria-expanded={open}
          aria-controls={open ? ASSISTANT_PANEL_ID : undefined}
          className={`hidden md:inline-flex ${open ? "text-primary" : ""}`}
          onClick={toggleAssistantPanel}
        >
          <Sparkles /> <span className="hidden xl:inline">Assistant</span>
        </Button>
      </TooltipTrigger>
      <TooltipContent>Ask how to use Artikin, or turn a photo into a pose</TooltipContent>
    </Tooltip>
  );
}

export function AssistantMoreItem() {
  const { enabled } = useAssistantAvailability();
  if (!enabled) return null;
  return (
    <DropdownMenuItem data-testid="toolbar-more-assistant" onSelect={() => assistantUiStore.getState().setOpen(true)}>
      <Sparkles />
      Assistant
    </DropdownMenuItem>
  );
}
