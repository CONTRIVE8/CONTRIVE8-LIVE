import { Link } from "react-router-dom";
import { Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

/** Shown to anyone who is not an approved mentor (or an admin). */
export function NotCreatorCard() {
  return (
    <Card className="mx-auto max-w-lg">
      <CardContent className="flex flex-col items-center gap-3 p-8 text-center">
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary"><Lock className="h-6 w-6" aria-hidden /></span>
        <h1 className="text-xl font-semibold">Only approved mentors can publish</h1>
        <p className="text-sm text-muted-foreground">The Learning Studio is for approved mentors. You can still browse and learn from everything published on CONTRIVE8.</p>
        <Button asChild><Link to="/dashboard/learning">Browse learning</Link></Button>
      </CardContent>
    </Card>
  );
}
