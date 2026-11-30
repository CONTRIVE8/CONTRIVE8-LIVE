import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Lock, UserX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/contexts/AuthContext";
import { useConnectionActions, useProfileCounts, useProfileData } from "@/hooks/useProfilePage";
import { ProfileHeader } from "@/components/profile/ProfileHeader";
import { ProfileSideCards } from "@/components/profile/ProfileSideCards";
import { MutualConnectionsDialog } from "@/components/profile/MutualConnectionsDialog";
import { useProfileStrengthPanel } from "@/hooks/useProfileStrengthPanel";
import { ConnectionsDialog, EditProfileDialog, PrivacyDialog, ReportProfileDialog } from "@/components/profile/ProfileDialogs";
import { AboutTab, EmptyState, PostsTab, ShortsTab } from "@/components/profile/ProfileTabsContent";
import { RepostsTab } from "@/components/profile/RepostsTab";
import { CommentedTab, LikedTab } from "@/components/profile/ProfileActivityTabs";
import { SavedSection } from "@/components/profile/SavedSection";
import { ProfileTab, TAB_LABELS, normalizeTab, parseHandle, profilePath, savedSub, visibleTabs } from "@/lib/profileRules";
import { cn } from "@/lib/utils";

/**
 * ONE profile page for everyone: /dashboard/profile/@username.
 * Whether you see the owner view or the visitor view is decided by
 * currentUser.id === profile.id - there is no second profile system.
 *
 * Routes that land here: /dashboard/profile (you), /dashboard/profile/@username,
 * and the older /dashboard/user/:id (redirected to the @username form once loaded).
 *
 * Final tabs: Posts, SeedShorts, About, then your private Liked, Commented,
 * ONE Saved tab (Saved Content, Saved Ideas, Saved Hackathons). Only the owner is
 * ever offered those last three.
 */
const ENABLED_TABS: ProfileTab[] = ["posts", "reposts", "shorts", "about", "liked", "commented", "saved"];

export default function ProfilePage({ byId = false }: { byId?: boolean }) {
  const routeParams = useParams<{ handle?: string; userId?: string }>();
  const handle = byId ? routeParams.userId : routeParams.handle;
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const { profile, isLoading, isError, notFound, refetch } = useProfileData(handle);
  const isOwner = !!profile && !!user && profile.id === user.id;
  const counts = useProfileCounts(profile?.id);
  const conn = useConnectionActions(profile?.id, isOwner);

  // Old links (/dashboard/user/<id>) open the canonical @username address, so what
  // people copy and share is always the username-based URL.
  useEffect(() => {
    if (profile?.username && handle && parseHandle(handle)?.id) {
      navigate(profilePath(profile) + location.search, { replace: true });
    }
  }, [profile?.username, profile?.id, handle]); // eslint-disable-line react-hooks/exhaustive-deps

  const [dialog, setDialog] = useState<null | "connections" | "mutual" | "edit" | "privacy" | "report">(null);
  const [editField, setEditField] = useState<string | null>(null); // which field the Edit dialog should open on
  const [pendingFocus, setPendingFocus] = useState<string | null>(null); // an element to focus once the About tab has rendered
  const [photoRequest, setPhotoRequest] = useState(0); // bumped by the Profile strength card to open the photo dialog
  const strengthPanel = useProfileStrengthPanel(user?.id); // open/closed, remembered per account on this device
  const tabs = visibleTabs(isOwner, ENABLED_TABS);
  const tab = normalizeTab(params.get("tab"), tabs);
  const selectTab = (t: ProfileTab, scrollToTabs = true) => {
    setParams((p) => { const n = new URLSearchParams(p); n.set("tab", t); return n; }, { replace: true });
    if (scrollToTabs) document.getElementById("profile-tabs")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  // Keyboard: only the current tab is in the Tab order; arrows, Home and End move between tabs.
  const tabRefs = useRef<Partial<Record<ProfileTab, HTMLButtonElement | null>>>({});
  const onTabKeyDown = (e: React.KeyboardEvent) => {
    const i = tabs.indexOf(tab);
    const target = e.key === "ArrowRight" ? (i + 1) % tabs.length : e.key === "ArrowLeft" ? (i - 1 + tabs.length) % tabs.length : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : -1;
    if (target < 0 || i < 0) return;
    e.preventDefault();
    selectTab(tabs[target], false); // moving between tabs with the keyboard must not jump the page
    tabRefs.current[tabs[target]]?.focus();
  };
  // On a phone the tab bar scrolls sideways: keep the current tab in view (also when it comes from the address, ?tab=saved).
  useEffect(() => { tabRefs.current[tab]?.scrollIntoView?.({ block: "nearest", inline: "nearest" }); }, [tab]);
  // "Add at least 3 skills" etc.: once the About tab has rendered, bring the owner to that section and focus its first control.
  useEffect(() => {
    if (!pendingFocus || tab !== "about") return;
    const t = window.setTimeout(() => {
      const el = document.getElementById(pendingFocus);
      if (el) { el.scrollIntoView?.({ block: "center" }); (el.querySelector("button, input, [tabindex]") as HTMLElement | null)?.focus(); }
      setPendingFocus(null);
    }, 150);
    return () => window.clearTimeout(t);
  }, [pendingFocus, tab]);

  if (isLoading) {
    return (
      <div className="mx-auto max-w-4xl space-y-4 p-4" aria-busy="true" aria-label="Loading profile">
        <Skeleton className="h-72 w-full rounded-lg" /><Skeleton className="h-10 w-full rounded-md" /><Skeleton className="h-48 w-full rounded-lg" />
      </div>
    );
  }
  if (isError) {
    return <div className="mx-auto max-w-4xl p-4"><EmptyState icon={UserX} title="Couldn't load this profile" hint="Check your connection and try again." action={<Button onClick={() => refetch()}>Retry</Button>} /></div>;
  }
  if (notFound || !profile) {
    return <div className="mx-auto max-w-4xl p-4"><EmptyState icon={UserX} title="Profile not found" hint="This person may have changed their username, or the link is wrong." action={<Button asChild><Link to="/dashboard/search">Search people</Link></Button>} /></div>;
  }

  return (
    // One column up to xl (header, side cards, tabs, content). From xl the side cards sit in a column to the right; when there
    // are no cards the second column has no width, so the page looks exactly as it did before.
    <div className="mx-auto grid w-full max-w-4xl grid-cols-1 gap-y-4 p-3 sm:p-4 xl:max-w-none xl:grid-cols-[minmax(0,56rem)_auto] xl:justify-center">
      <div className="min-w-0 xl:col-start-1">
      <ProfileHeader
        profile={profile} counts={counts.data} countsLoading={counts.isLoading} isOwner={isOwner} conn={conn}
        onSelectTab={selectTab} onOpenConnections={() => setDialog("connections")}
        onEdit={() => { setEditField(null); setDialog("edit"); }} onPrivacy={() => setDialog("privacy")} onReport={() => setDialog("report")}
        openPhotoSignal={photoRequest} onOpenMutual={() => setDialog("mutual")}
        strengthOpen={strengthPanel.open} onToggleStrength={strengthPanel.toggle}
      />
      </div>

      <ProfileSideCards profile={profile} isOwner={isOwner} open={strengthPanel.open} connections={counts.data?.connections}
        onEditField={(target) => { setEditField(target ?? null); setDialog("edit"); }}
        onSelectTab={(t, target) => { selectTab(t); if (target) setPendingFocus(target); }}
        onChangePhoto={() => setPhotoRequest((n) => n + 1)} />

      {!profile.can_view_content ? (
        <div className="min-w-0 xl:col-start-1"><EmptyState icon={Lock} title="This profile is private"
          hint={`Only ${profile.full_name || "this person"}'s connections can see their posts and details. You can still connect or send a message.`} /></div>
      ) : (
        <>
          <nav id="profile-tabs" role="tablist" aria-label="Profile sections" onKeyDown={onTabKeyDown} className="-mx-3 flex xl:col-start-1 gap-1 overflow-x-auto border-b border-border/60 px-3 sm:mx-0 sm:px-0">
            {tabs.map((t) => (
              <button key={t} role="tab" type="button" id={`profile-tab-${t}`} aria-selected={tab === t} aria-controls="profile-tabpanel" tabIndex={tab === t ? 0 : -1}
                ref={(el) => { tabRefs.current[t] = el; }} onClick={() => selectTab(t)}
                className={cn("relative whitespace-nowrap px-4 py-3 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  tab === t ? "text-foreground after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full after:bg-primary" : "text-muted-foreground hover:text-foreground")}>
                {TAB_LABELS[t]}
              </button>
            ))}
          </nav>
          <section role="tabpanel" id="profile-tabpanel" aria-labelledby={`profile-tab-${tab}`} className="min-w-0 animate-in fade-in-0 duration-200 xl:col-start-1">
            {tab === "posts" && <PostsTab profile={profile} isOwner={isOwner} />}
            {tab === "reposts" && <RepostsTab profile={profile} isOwner={isOwner} />}
            {tab === "shorts" && <ShortsTab profile={profile} isOwner={isOwner} />}
            {tab === "about" && <AboutTab profile={profile} isOwner={isOwner} onEdit={() => { setEditField(null); setDialog("edit"); }} />}
            {isOwner && tab === "liked" && <LikedTab />}
            {isOwner && tab === "commented" && <CommentedTab />}
            {isOwner && tab === "saved" && (
              <SavedSection sub={savedSub(params.get("tab"), params.get("sub"))}
                onSub={(x) => setParams((p) => { const n = new URLSearchParams(p); n.set("tab", "saved"); n.set("sub", x); return n; }, { replace: true })} />
            )}
          </section>
        </>
      )}

      <ConnectionsDialog open={dialog === "connections"} onOpenChange={(o) => !o && setDialog(null)} profileId={profile.id} name={profile.full_name || "This person"} isOwner={isOwner} />
      {isOwner && <EditProfileDialog open={dialog === "edit"} onOpenChange={(o) => { if (!o) { setDialog(null); setEditField(null); } }} profile={profile} focusField={editField} />}
      {isOwner && <PrivacyDialog open={dialog === "privacy"} onOpenChange={(o) => !o && setDialog(null)} profile={profile} />}
      {!isOwner && <MutualConnectionsDialog open={dialog === "mutual"} onOpenChange={(o) => !o && setDialog(null)} profileId={profile.id} name={profile.full_name || "this person"} />}
      {!isOwner && <ReportProfileDialog open={dialog === "report"} onOpenChange={(o) => !o && setDialog(null)} profileId={profile.id} />}
    </div>
  );
}
