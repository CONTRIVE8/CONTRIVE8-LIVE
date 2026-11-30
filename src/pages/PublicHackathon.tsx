import { Link, Navigate, useParams } from "react-router-dom";
import { BrandWordmark } from "@/components/brand/BrandMark";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import HackathonDetail from "@/pages/dashboard/HackathonDetail";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** /hackradar/:id - the canonical shareable link. Signed-in people go to the in-app page; visitors read it publicly. */
export default function PublicHackathon() {
  const { hackathonId } = useParams();
  const { user, isLoading } = useAuth();
  if (!isLoading && user && hackathonId && UUID_RE.test(hackathonId)) {
    return <Navigate to={`/dashboard/hackathon/${hackathonId}`} replace />;
  }
  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border/50">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-3">
          <Link to="/" aria-label="CONTRIVE8 home"><BrandWordmark markClassName="h-7" textClassName="text-lg" /></Link>
          {!user && <Button asChild size="sm"><Link to="/auth">Sign in</Link></Button>}
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-4 py-6"><HackathonDetail publicMode /></main>
    </div>
  );
}
