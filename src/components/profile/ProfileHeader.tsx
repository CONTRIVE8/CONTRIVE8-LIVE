import { useEffect, useState } from "react";
import { BadgeCheck, Camera, Gauge, GraduationCap, MapPin, MoreHorizontal, Share2, UserCheck, UserPlus, MessageSquare, Check, BrainCircuit } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { useNavigateToMessage } from "@/hooks/useNavigateToMessage";
import { useProfileTalent } from "@/hooks/useProfileTalent";
import { ProfileCounts, ProfileData, RequestLookupError, useConnectionActions } from "@/hooks/useProfilePage";
import { ImageUploadDialog } from "@/components/profile/ImageUploadDialog";
import { MutualConnectionsIndicator } from "@/components/profile/MutualConnectionsIndicator";
import { STRENGTH_PANEL_ID } from "@/components/profile/ProfileSideCards";
import { ImageViewerDialog } from "@/components/profile/ImageViewerDialog";
import { ConfirmDialog } from "@/components/messages/group/GroupDialogs";
import { ProfileTab, copyText, formatCount, profileUrl, shareProfile, visitorActions } from "@/lib/profileRules";

interface ProfileHeaderProps {
  profile: ProfileData;
  counts?: ProfileCounts;
  countsLoading: boolean;
  isOwner: boolean;
  conn: ReturnType<typeof useConnectionActions>;
  onSelectTab: (tab: ProfileTab) => void;
  onOpenConnections: () => void;
  onEdit: () => void;
  onPrivacy: () => void;
  onReport: () => void;
  /** Bump this number to open the profile-photo dialog from outside (used by the Profile strength card). */
  openPhotoSignal?: number;
  /** Opens the full list of mutual connections (visitors only). */
  onOpenMutual?: () => void;
  /** The owner's Profile strength panel: is it open, and a way to open/close it. */
  strengthOpen?: boolean;
  onToggleStrength?: () => void;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : "Please try again.");

export function ProfileHeader({ profile, counts, countsLoading, isOwner, conn, onSelectTab, onOpenConnections, onEdit, onPrivacy, onReport, openPhotoSignal, onOpenMutual, strengthOpen, onToggleStrength }: ProfileHeaderProps) {
  const { toast } = useToast();
  const { signOut } = useAuth();
  const navigate = useNavigate();
  // only the owner's own Talent profile is looked up (for the TALENT button); visitors never trigger this query
  const ownTalent = useProfileTalent(isOwner ? profile.id : undefined);
  const { navigateToMessage } = useNavigateToMessage();
  const [viewingAvatar, setViewingAvatar] = useState(false);
  const [editingImage, setEditingImage] = useState<null | "avatar" | "cover">(null);
  // the page can ask for the photo dialog (the Profile strength card's "Add a profile photo")
  useEffect(() => { if (openPhotoSignal) setEditingImage("avatar"); }, [openPhotoSignal]);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  const name = profile.full_name || "CONTRIVE8 member";
  const link = profileUrl(window.location.origin, profile);
  const meta = [
    profile.education || profile.branch ? [profile.education, profile.branch].filter(Boolean).join(" · ") : null,
    profile.college, profile.location,
  ].filter(Boolean) as string[];

  // The existing connection mutations already show their own success and error
  // toasts (used app-wide), so the page adds none of its own - otherwise every
  // click would show two. It only reports the one failure they can't: the row
  // to act on no longer exists (e.g. the request was withdrawn a moment ago).
  const attempt = async (fn: () => Promise<unknown>) => {
    try { await fn(); }
    catch (e) { if (e instanceof RequestLookupError) toast({ variant: "destructive", title: "That didn't work", description: e.message }); }
  };

  const share = async () => {
    const r = await shareProfile({ url: link, name });
    if (r === "copied") toast({ title: "Profile link copied" });
    else if (r === "failed") toast({ variant: "destructive", title: "Couldn't copy the link", description: link });
  };
  const copyLink = async () => {
    const r = await copyText(link);
    toast(r === "copied" ? { title: "Profile link copied" } : { variant: "destructive", title: "Couldn't copy the link", description: link });
  };

  const metric = (label: string, value: number | undefined, onClick: () => void) => (
    <button type="button" onClick={onClick}
      className="group flex flex-col items-center rounded-lg px-3 py-1.5 transition-colors hover:bg-muted/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:items-start">
      {countsLoading ? <Skeleton className="h-5 w-8" /> : <span className="text-lg font-semibold leading-tight">{value == null ? "–" : formatCount(value)}</span>}
      <span className="text-xs text-muted-foreground group-hover:text-foreground">{label}</span>
    </button>
  );

  const actionFor = (a: ReturnType<typeof visitorActions>[number]) => {
    switch (a) {
      case "connect":
        return <Button key={a} disabled={conn.isBusy} onClick={() => attempt(conn.send)}><UserPlus className="mr-2 h-4 w-4" />Connect</Button>;
      case "accept":
        return <Button key={a} disabled={conn.isBusy} onClick={() => attempt(conn.accept)}><Check className="mr-2 h-4 w-4" />Accept</Button>;
      case "ignore":
        return <Button key={a} variant="outline" disabled={conn.isBusy} onClick={() => attempt(conn.ignore)}>Ignore</Button>;
      case "request_sent":
        return (
          <DropdownMenu key={a}>
            <DropdownMenuTrigger asChild><Button variant="outline" aria-label="Request sent. Options">Request sent</Button></DropdownMenuTrigger>
            <DropdownMenuContent><DropdownMenuItem onClick={() => attempt(conn.cancel)}>Withdraw request</DropdownMenuItem></DropdownMenuContent>
          </DropdownMenu>
        );
      case "connected":
        return (
          <DropdownMenu key={a}>
            <DropdownMenuTrigger asChild><Button variant="outline" aria-label="Connected. Options"><UserCheck className="mr-2 h-4 w-4" />Connected</Button></DropdownMenuTrigger>
            <DropdownMenuContent><DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => setConfirmDisconnect(true)}>Remove connection</DropdownMenuItem></DropdownMenuContent>
          </DropdownMenu>
        );
      case "message":
        return <Button key={a} variant="secondary" onClick={() => navigateToMessage(profile.id)}><MessageSquare className="mr-2 h-4 w-4" />Message</Button>;
    }
  };

  return (
    <header className="overflow-hidden rounded-lg border border-border/60 bg-card/60">
      {/* cover */}
      <div className="relative h-32 w-full bg-primary/40 sm:h-48">
        {profile.cover_url && <img src={profile.cover_url} alt="" className="h-full w-full object-cover" loading="lazy" />}
        {isOwner && (
          <button type="button" aria-label="Edit cover photo" onClick={() => setEditingImage("cover")}
            className="absolute right-3 top-3 flex items-center gap-1.5 rounded-full bg-background p-2 text-xs font-medium transition hover:bg-background focus:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-3 sm:py-1.5">
            <Camera className="h-4 w-4" /><span className="hidden sm:inline">Edit cover</span>
          </button>
        )}
      </div>

      <div className="px-4 pb-5 sm:px-6">
        <div className="-mt-12 flex items-end justify-between gap-3 sm:-mt-16">
          <div className="relative">
            <button type="button" onClick={() => setViewingAvatar(true)} disabled={!profile.avatar_url}
              aria-label={profile.avatar_url ? `View ${name}'s profile photo` : `${name} has no profile photo`}
              className="block rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-ring enabled:cursor-zoom-in">
              <Avatar className="h-24 w-24 ring-4 ring-background sm:h-32 sm:w-32">
                <AvatarImage src={profile.avatar_url || undefined} alt="" />
                <AvatarFallback className="text-3xl">{name[0]?.toUpperCase()}</AvatarFallback>
              </Avatar>
            </button>
            {isOwner && (
              <button type="button" aria-label="Change profile photo" onClick={(e) => { e.stopPropagation(); setEditingImage("avatar"); }}
                className="absolute bottom-1 right-1 rounded-full bg-primary p-2 text-primary-foreground shadow transition focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <Camera className="h-4 w-4" />
              </button>
            )}
          </div>

          <div className="hidden items-center gap-2 pb-1 sm:flex">{renderActions()}</div>
        </div>

        <div className="mt-3">
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
            {profile.is_verified && <BadgeCheck className="h-5 w-5 shrink-0 text-primary" aria-label="Verified" />}
          </h1>
          {profile.username && <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">@{profile.username}</p>}
          {profile.headline && <p className="mt-1.5 text-sm text-foreground/90 [overflow-wrap:anywhere]">{profile.headline}</p>}

          {(meta.length > 0 || profile.is_mentor || profile.is_talent) && (
            <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
              {profile.is_mentor && <Badge variant="secondary">Mentor</Badge>}
              {profile.is_talent && <Badge variant="secondary">Talent</Badge>}
              {meta.map((m, i) => (
                <span key={m} className="flex min-w-0 items-center gap-1">{i === 0 && (profile.education || profile.branch) ? <GraduationCap className="h-3.5 w-3.5 shrink-0" /> : m === profile.location ? <MapPin className="h-3.5 w-3.5 shrink-0" /> : null}<span className="min-w-0 [overflow-wrap:anywhere]">{m}</span></span>
              ))}
            </div>
          )}
        </div>

        {/* metrics: Posts and Connections only - no followers, following or projects */}
        <div className="mt-4 flex justify-around border-y border-border/50 py-2 sm:justify-start sm:gap-4 sm:border-0 sm:py-0">
          {metric("Posts", counts?.posts, () => onSelectTab("posts"))}
          {/* hidden entirely (not "0") when the person keeps their connections private */}
          {counts?.connections !== null && metric("Connections", counts?.connections, onOpenConnections)}
        </div>
        {/* LinkedIn-style "Ana, Ben and 26 other mutual connections": visitors only, and only when there are some */}
        {!isOwner && onOpenMutual && <MutualConnectionsIndicator profileId={profile.id} enabled={!!profile.can_view_content} onOpen={onOpenMutual} />}

        <div className="mt-4 flex flex-wrap items-center gap-2 sm:hidden">{renderActions()}</div>
      </div>

      <ImageViewerDialog open={viewingAvatar} onOpenChange={setViewingAvatar} src={profile.avatar_url} alt={`${name}'s profile photo`} />
      {isOwner && (
        <>
          <ImageUploadDialog kind="avatar" open={editingImage === "avatar"} onOpenChange={(o) => !o && setEditingImage(null)} />
          <ImageUploadDialog kind="cover" open={editingImage === "cover"} onOpenChange={(o) => !o && setEditingImage(null)} />
        </>
      )}
      <ConfirmDialog
        open={confirmDisconnect} onOpenChange={setConfirmDisconnect} destructive confirmLabel="Remove connection"
        title={`Remove ${name} from your connections?`}
        description="You'll no longer be connected. You can still see each other's public content, and you can connect again later."
        onConfirm={async () => { await conn.disconnect(); }}
      />
    </header>
  );

  function renderActions() {
    return (
      <>
        {isOwner ? (
          <>
            <Button onClick={onEdit}>Edit profile</Button>
            <Button variant="outline" aria-label={ownTalent.data ? "Open my Talent profile" : "Create my Talent profile"}
              onClick={() => navigate(ownTalent.data ? `/dashboard/talent/${ownTalent.data.id}` : "/dashboard/talents")}>
              <BrainCircuit className="mr-2 h-4 w-4" />Talent
            </Button>
            <Button variant="outline" size="icon" onClick={onToggleStrength}
              aria-label={strengthOpen ? "Hide profile strength" : "Show profile strength"} aria-expanded={!!strengthOpen} aria-controls={STRENGTH_PANEL_ID}
              title={strengthOpen ? "Hide profile strength" : "Show profile strength"}>
              <Gauge className="h-4 w-4" />
            </Button>
          </>
        ) : (
          visitorActions(conn.state).map(actionFor)
        )}
        <Button variant="outline" onClick={share}><Share2 className="mr-2 h-4 w-4" />Share</Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="outline" size="icon" aria-label="More actions"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={copyLink}>Copy profile link</DropdownMenuItem>
            {isOwner ? (
              <>
                <DropdownMenuItem onClick={onPrivacy}>Privacy</DropdownMenuItem>
                <DropdownMenuItem onClick={() => navigate("/dashboard/settings")}>Profile settings</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => signOut()}>Sign out</DropdownMenuItem>
              </>
            ) : (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={onReport}>Report profile</DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </>
    );
  }
}
