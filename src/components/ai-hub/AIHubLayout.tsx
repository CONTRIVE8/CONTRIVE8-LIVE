import { InnovationPanel } from "./InnovationPanel";
import { Contrive8Logo } from "@/components/brand/Contrive8Logo";
import { useEffect, useState } from "react";
import { PanelLeftClose, PanelLeftOpen, Menu, PanelRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { getModule, workspaceModuleOf, type AIModuleKey } from "@/lib/aiModules";
import { ActiveWorkspaceProvider } from "@/contexts/ActiveWorkspaceContext";
import { cn } from "@/lib/utils";
import { AIWorkspaceSidebar } from "./AIWorkspaceSidebar";
import { WorkspaceContextPicker } from "./WorkspaceContextPicker";

interface Props { moduleKey: AIModuleKey; conversationId: string | null; children: React.ReactNode }

const STORAGE_KEY = "contrivers.ai.workspaceSidebar";
const read = (): "open" | "compact" | null => { try { const v = window.localStorage.getItem(STORAGE_KEY); return v === "open" || v === "compact" ? v : null; } catch { return null; } };
const write = (v: "open" | "compact") => { try { window.localStorage.setItem(STORAGE_KEY, v); } catch { /* storage unavailable: the choice just is not remembered */ } };

export function AIHubLayout({ moduleKey, conversationId, children }: Props) {
  return (
    <ActiveWorkspaceProvider>
      <Inner moduleKey={moduleKey} conversationId={conversationId}>{children}</Inner>
    </ActiveWorkspaceProvider>
  );
}

function Inner({ moduleKey, conversationId, children }: Props) {
  // Wide screens start expanded, tablets start compact; a choice the person made is remembered.
  const [mode, setMode] = useState<"open" | "compact">(() => read() ?? (typeof window !== "undefined" && window.matchMedia?.("(min-width: 1180px)").matches ? "open" : "compact"));
  const [drawer, setDrawer] = useState(false);
  const [insights, setInsights] = useState(true);
  const [mobileInsights, setMobileInsights] = useState(false);
  const mod = getModule(moduleKey); const Icon = mod.icon; const wm = workspaceModuleOf(moduleKey);
  const toggle = () => setMode((m) => { const n = m === "open" ? "compact" : "open"; write(n); return n; });
  useEffect(() => { setDrawer(false); }, [conversationId, moduleKey]);

  return (
    <div className="dark flex h-full min-h-0 w-full overflow-hidden bg-[#101514] text-foreground font-sans">
      {/* desktop / tablet workspace sidebar: animates between full and icon-only, never leaves the page */}
      <aside aria-label="Workspace" className={cn("hidden md:flex shrink-0 flex-col border-r bg-[#151b1a] transition-[width] duration-200 ease-out overflow-hidden", mode === "open" ? "w-[254px]" : "w-14")}>
        <AIWorkspaceSidebar moduleKey={moduleKey} conversationId={conversationId} compact={mode === "compact"} />
      </aside>

      <Sheet open={drawer} onOpenChange={setDrawer}>
        <SheetContent side="left" className="dark text-foreground w-[88vw] max-w-[320px] p-0 flex flex-col">
          <SheetHeader className="sr-only"><SheetTitle>CONTRIVER AI workspace</SheetTitle><SheetDescription>Projects and recent conversations</SheetDescription></SheetHeader>
          <AIWorkspaceSidebar moduleKey={moduleKey} conversationId={conversationId} onNavigate={() => setDrawer(false)} />
        </SheetContent>
      </Sheet>

      <div className="flex min-w-0 min-h-0 flex-1 flex-col">
        <div className="flex h-16 shrink-0 items-center justify-between gap-2 border-b px-3 sm:px-4">
          <div className="flex min-w-0 items-center gap-2">
            <Button variant="ghost" size="icon" className="h-8 w-8 md:hidden" aria-label="Open workspace menu" onClick={() => setDrawer(true)}><Menu className="h-[18px] w-[18px]" /></Button>
            <Button variant="ghost" size="icon" className="hidden md:inline-flex h-8 w-8" aria-label={mode === "open" ? "Collapse workspace sidebar" : "Expand workspace sidebar"} aria-expanded={mode === "open"} onClick={toggle}>
              {mode === "open" ? <PanelLeftClose className="h-[18px] w-[18px]" /> : <PanelLeftOpen className="h-[18px] w-[18px]" />}</Button>
            <Contrive8Logo variant="workspace" width={44} decorative className="hidden sm:inline-block" /><span className="flex min-w-0 items-center gap-2 text-sm font-medium" aria-live="polite"><Icon className="h-4 w-4 shrink-0 text-primary" aria-hidden /><span className="truncate">{moduleKey === "general" ? "CONTRIVER AI" : wm.label}</span>{moduleKey === "explorer" && <span className="text-xs text-muted-foreground">· Idea Explorer</span>}</span>
          </div>
          <Button className="hidden xl:flex" variant="ghost" size="sm" aria-expanded={insights} onClick={()=>setInsights(!insights)}><PanelRight size={16}/> Insights</Button>
          <Button className="xl:hidden" variant="ghost" size="icon" aria-label="Open innovation dashboard" onClick={()=>setMobileInsights(true)}><PanelRight size={17}/></Button>
          {moduleKey !== "general" && <div className="md:hidden"><WorkspaceContextPicker /></div>}
        </div>
        <div className="min-h-0 flex-1">{children}</div>
      </div>
      {insights && <aside className="hidden xl:block w-[280px] border-l shrink-0 bg-[#151b1a]"><InnovationPanel/></aside>}
      <Sheet open={mobileInsights} onOpenChange={setMobileInsights}><SheetContent className="dark p-0 text-foreground w-[min(92vw,340px)]"><SheetTitle className="sr-only">Startup insights</SheetTitle><SheetDescription className="sr-only">Scores and stages</SheetDescription><InnovationPanel/></SheetContent></Sheet>
    </div>
  );
}
