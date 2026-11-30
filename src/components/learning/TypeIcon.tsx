import { PlayCircle, Zap, FileText, Image as ImageIcon, Newspaper, HelpCircle, Award, ClipboardList, FolderKanban, Link2, GraduationCap, Route } from "lucide-react";
import { cn } from "@/lib/utils";

const MAP: Record<string, { icon: React.ElementType; gradient: string }> = {
  video: { icon: PlayCircle, gradient: "from-primary/25 via-clay/10 to-transparent" },
  short_video: { icon: Zap, gradient: "from-warning/25 via-clay/10 to-transparent" },
  pdf: { icon: FileText, gradient: "from-clay/25 via-destructive/10 to-transparent" },
  image: { icon: ImageIcon, gradient: "from-primary/25 via-primary/10 to-transparent" },
  article: { icon: Newspaper, gradient: "from-success/25 via-primary/10 to-transparent" },
  quiz: { icon: HelpCircle, gradient: "from-primary/25 via-primary/10 to-transparent" },
  test: { icon: Award, gradient: "from-warning/25 via-warning/10 to-transparent" },
  assignment: { icon: ClipboardList, gradient: "from-success/25 via-success/10 to-transparent" },
  project: { icon: FolderKanban, gradient: "from-clay/25 via-clay/10 to-transparent" },
  link: { icon: Link2, gradient: "from-slate-500/25 via-gray-500/10 to-transparent" },
  course: { icon: GraduationCap, gradient: "from-primary/30 via-primary/10 to-transparent" },
  path: { icon: Route, gradient: "from-primary/25 via-primary/10 to-transparent" },
};

export const typeGradient = (t: string) => (MAP[t] ?? MAP.article).gradient;

export function TypeIcon({ type, className }: { type: string; className?: string }) {
  const Icon = (MAP[type] ?? MAP.article).icon;
  return <Icon className={cn("h-4 w-4", className)} aria-hidden />;
}
