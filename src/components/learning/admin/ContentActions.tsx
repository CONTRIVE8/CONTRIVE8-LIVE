import { Link } from "react-router-dom";
import { ClipboardList, Eye, MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { LearningCardData, ModerateAction } from "@/hooks/useLearning";
import { actionsFor, isDestructive, itemPath, reviewPath } from "./adminUtils";

export function ContentActions({ item, onAct }: { item: LearningCardData; onAct: (item: LearningCardData, action: ModerateAction) => void }) {
  const actions = actionsFor(item);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={`Actions for ${item.title}`}><MoreHorizontal className="h-4 w-4" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem asChild>
          <Link to={itemPath(item.id)}><Eye className="h-4 w-4 mr-2" aria-hidden />View</Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link to={reviewPath(item.id)}><ClipboardList className="h-4 w-4 mr-2" aria-hidden />Full review</Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {actions.map((a) => (
          <DropdownMenuItem key={a.action} onSelect={() => onAct(item, a.action)} className={isDestructive(a.action) ? "text-destructive focus:text-destructive" : undefined}>
            {a.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
