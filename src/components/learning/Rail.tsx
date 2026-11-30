import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { LearningCard } from "@/components/learning/LearningCard";
import type { LearningCardData } from "@/hooks/useLearning";

/** A horizontally scrolling row of cards with a title. Renders nothing when empty, so the page never shows empty shelves. */
export function Rail({ title, subtitle, items, seeAll, icon }: { title: string; subtitle?: string; items?: LearningCardData[]; seeAll?: string; icon?: React.ReactNode }) {
  if (!items?.length) return null;
  return (
    <section aria-label={title} className="space-y-3">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold">{icon}{title}</h2>
          {subtitle && <p className="text-sm text-muted-foreground">{subtitle}</p>}
        </div>
        {seeAll && <Link to={seeAll} className="flex shrink-0 items-center gap-1 text-sm font-medium text-primary hover:underline">See all<ArrowRight className="h-3.5 w-3.5" /></Link>}
      </div>
      <div className="-mx-4 flex snap-x snap-mandatory gap-4 overflow-x-auto px-4 pb-2 sm:mx-0 sm:px-0">
        {items.map((i) => <LearningCard key={i.id} item={i} compact />)}
      </div>
    </section>
  );
}
