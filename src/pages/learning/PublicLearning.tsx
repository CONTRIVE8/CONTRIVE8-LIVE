import { Link, Navigate, useParams } from "react-router-dom";
import { BrandWordmark } from "@/components/brand/BrandMark";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import LearningItem from "@/pages/learning/LearningItem";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** /learning/:id - the shareable link. Signed-in people go on into the app; visitors read the public details. */
export default function PublicLearning() {
  const { id } = useParams();
  const { user, isLoading } = useAuth();
  if (!isLoading && user && id && UUID_RE.test(id)) return <Navigate to={`/dashboard/learning/c/${id}`} replace />;
  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border/50">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
          <Link to="/" aria-label="CONTRIVE8 home"><BrandWordmark markClassName="h-7" textClassName="text-lg" /></Link>
          {!user && <Button asChild size="sm"><Link to="/auth">Sign in</Link></Button>}
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6"><LearningItem publicMode /></main>
    </div>
  );
}
