import { useMemo } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { TeammatePostButton } from "@/components/hackathons/TeammateBoard";
import { MyPosts } from "@/components/hackathons/teammates/MyPosts";
import { Alerts } from "@/components/hackathons/teammates/Alerts";
import { useHackRadar } from "@/hooks/useHackRadar";

/** Its own page: everything you posted on the teammate board (edit, close, reopen, delete, read responses) and your saved alerts. */
export default function MyTeammatePosts() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const view = params.get("view") === "alerts" ? "alerts" : "posts";
  const { listings } = useHackRadar({ sort: "trending" });
  const hackathons = useMemo(() => (listings.data || []).map((h) => ({ id: h.id, title: h.title })), [listings.data]);
  // "Back" returns to wherever you came from; opened directly in a new tab there is no history, so go to HackRadar.
  const back = () => (window.history.state?.idx > 0 ? navigate(-1) : navigate("/dashboard/hackathons?tab=teams"));

  return (
    <div className="max-w-4xl mx-auto space-y-6 pb-12">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="sm" onClick={back} className="gap-2" data-testid="back"><ArrowLeft className="h-4 w-4" aria-hidden />Back</Button>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">My teammate posts</h1>
            <p className="text-sm text-muted-foreground">Manage the searches you posted and the alerts you saved.</p>
          </div>
        </div>
        <TeammatePostButton hackathons={hackathons} />
      </div>
      <Tabs value={view} onValueChange={(v) => setParams({ view: v === "alerts" ? "alerts" : "posts" }, { replace: true })}>
        <TabsList><TabsTrigger value="posts">My posts</TabsTrigger><TabsTrigger value="alerts">Alerts</TabsTrigger></TabsList>
        <TabsContent value="posts" className="mt-4"><MyPosts hackathons={hackathons} /></TabsContent>
        <TabsContent value="alerts" className="mt-4"><Alerts hackathons={hackathons} /></TabsContent>
      </Tabs>
    </div>
  );
}
