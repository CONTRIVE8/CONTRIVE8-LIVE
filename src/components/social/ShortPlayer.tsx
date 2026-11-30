import { profilePath } from "@/lib/profileRules";
import { useState, useRef, useEffect, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Heart,
  MessageCircle,
  Send,
  Volume2,
  VolumeX,
  Play,
  Bookmark,
  Loader2,
  AlertTriangle,
  MoreHorizontal,
  Link2,
  UserRound,
} from "lucide-react";
import { toast } from "sonner";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Short } from "@/hooks/useShorts";
import { usePostActions } from "@/hooks/usePostActions";
import { useAuth } from "@/contexts/AuthContext";
import { ConnectButton } from "@/components/connections/ConnectButton";
import { RepostButton } from "./RepostButton";
import { RepostBanner } from "./RepostBanner";
import { postUrl, shortUrl } from "@/lib/appUrl";
import { ShareDialog } from "./ShareDialog";
import { LikersDialog } from "./LikersDialog";
import { CommentSection } from "./CommentSection";
import { cn } from "@/lib/utils";
import { watchedEnough, SEEN_MS, type LoadRole } from "@/lib/feedRules";
import { playWithPreferredSound, useMuted } from "@/lib/videoSound";
import { Link } from "react-router-dom";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";

interface ShortPlayerProps {
  short: Short;
  isActive: boolean;
  /** Which videos may download: the active one and the next one. "none" shows only the poster (no download). Default: load. */
  load?: LoadRole;
  /** called once, after the short has been on screen for a moment */
  onSeen?: () => void;
  /** called once, after a MEANINGFUL view (3 s played, or half of a short clip) */
  onViewed?: () => void;
}

export function ShortPlayer({ short, isActive, load = "active", onSeen, onViewed }: ShortPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const { user } = useAuth();
  // A SeedShorts item is either a row of `shorts` or a video POST (which Home shows too). Likes, saves and comments are filed under its REAL type,
  // so Home, SeedShorts and Saved all read the same records.
  const kind: "post" | "short" = short.source === "post" ? "post" : "short";
  const { isLiked, likesCount, toggleLike: handleLike, saved, toggleSave, shareOpen: showShare, setShareOpen: setShowShare } =
    usePostActions({ kind, id: short.id, ownerId: short.creator_id, liked: short.is_liked || false, likes: short.likes_count });

  const [isPlaying, setIsPlaying] = useState(false);
  // sound is on by default and shared by every video; the person's choice carries to the next one
  const [isMuted, setSoundMuted] = useMuted();
  const [progress, setProgress] = useState(0);
  const [showComments, setShowComments] = useState(false);
  const [showLikers, setShowLikers] = useState(false);
  const [showHeart, setShowHeart] = useState(false);
  const [captionOpen, setCaptionOpen] = useState(false);
  // Portrait videos fill the screen like Reels; wide videos stay whole with bars.
  const [portrait, setPortrait] = useState(true);
  
  const lastTapRef = useRef<number>(0);
  const doubleTapTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const [buffering, setBuffering] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const playedMs = useRef(0);
  const lastTime = useRef(0);
  const reported = useRef({ seen: false, viewed: false });
  const onSeenRef = useRef(onSeen); onSeenRef.current = onSeen;
  const onViewedRef = useRef(onViewed); onViewedRef.current = onViewed;
  const loadsVideo = load !== "none" && !failed;

  // a new short starts clean
  useEffect(() => {
    playedMs.current = 0; lastTime.current = 0; reported.current = { seen: false, viewed: false }; setFailed(false); setBuffering(false); setProgress(0);
  }, [short.id]);

  // exactly one video plays: the active one, only while the page is visible
  const [pageVisible, setPageVisible] = useState(typeof document === "undefined" ? true : document.visibilityState === "visible");
  useEffect(() => {
    const on = () => setPageVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (isActive && pageVisible && loadsVideo) {
      // the browser may refuse autoplay: then the play button is shown and nothing breaks
      void playWithPreferredSound(video).then(setIsPlaying);
    } else {
      video.pause(); setIsPlaying(false);
      if (!isActive) { video.currentTime = 0; setProgress(0); }
    }
  }, [isActive, pageVisible, loadsVideo, attempt]);
  // leaving the player (route change) stops the video and its download
  useEffect(() => () => { const v = videoRef.current; if (v) { v.pause(); v.removeAttribute("src"); v.load(); } }, []);

  // "shown": the short stayed active for a moment
  useEffect(() => {
    if (!isActive || !pageVisible || reported.current.seen) return;
    const t = setTimeout(() => { reported.current.seen = true; onSeenRef.current?.(); }, SEEN_MS);
    return () => clearTimeout(t);
  }, [isActive, pageVisible, short.id]);

  const togglePlay = useCallback(() => {
    const v = videoRef.current; if (!v) return;
    if (v.paused) { void playWithPreferredSound(v).then(setIsPlaying); } else { v.pause(); setIsPlaying(false); }
  }, []);

  // the shared sound setting reaches the video element (React does not update `muted` after the first render)
  useEffect(() => { if (videoRef.current) videoRef.current.muted = isMuted; }, [isMuted, attempt, loadsVideo]);

  const toggleMute = useCallback(() => { setSoundMuted(!isMuted); }, [isMuted, setSoundMuted]);

  // Like Reels: one tap plays or pauses, two quick taps like. Mute has its own button.
  const handleTap = useCallback(() => {
    const now = Date.now();
    if (now - lastTapRef.current < 300) {
      if (doubleTapTimeoutRef.current) { clearTimeout(doubleTapTimeoutRef.current); doubleTapTimeoutRef.current = null; }
      if (user) {
        if (!isLiked) handleLike();
        setShowHeart(true);
        setTimeout(() => setShowHeart(false), 800);
      }
      lastTapRef.current = 0;
      return;
    }
    doubleTapTimeoutRef.current = setTimeout(() => { togglePlay(); doubleTapTimeoutRef.current = null; }, 250);
    lastTapRef.current = now;
  }, [user, isLiked, handleLike, togglePlay]);

  const handleTimeUpdate = () => {
    const video = videoRef.current;
    if (!video) return;

    const prog = (video.currentTime / video.duration) * 100;
    setProgress(Number.isFinite(prog) ? prog : 0);
    // real playing time only (a seek or a loop is not counted as watching)
    const delta = (video.currentTime - lastTime.current) * 1000;
    if (delta > 0 && delta < 1000) playedMs.current += delta;
    lastTime.current = video.currentTime;
    if (!reported.current.viewed && watchedEnough(playedMs.current, Number.isFinite(video.duration) ? video.duration : short.duration_seconds)) {
      reported.current.viewed = true; onViewedRef.current?.();
    }
  };

  const handleSave = () => { void toggleSave(); };

  const getInitials = (name: string | null) => {
    if (!name) return "C";
    return name
      .split(" ")
      .map((n) => n[0])
      .join("")
      .toUpperCase()
      .slice(0, 2);
  };

  const formatCount = (count: number) => {
    if (count >= 1000000) return `${(count / 1000000).toFixed(1)}M`;
    if (count >= 1000) return `${(count / 1000).toFixed(1)}K`;
    return count.toString();
  };


  const handle = short.creator?.username || short.creator?.full_name?.toLowerCase().replace(/\s+/g, "") || "creator";
  const profileTo = profilePath({ id: short.creator_id, username: short.creator?.username });
  const pageUrl = short.source === "post" ? postUrl(short.id) : shortUrl(short.id);
  const copyLink = async () => {
    try { await navigator.clipboard.writeText(pageUrl); toast.success("Link copied"); } catch { toast.error("Couldn't copy the link"); }
  };
  const railBtn = "flex flex-col items-center gap-1 text-white disabled:opacity-60 [&_svg]:drop-shadow-[0_1px_2px_rgba(0,0,0,0.55)]";
  const railCount = "text-xs font-semibold text-white [text-shadow:0_1px_2px_rgba(0,0,0,0.55)]";
  const caption = [short.title, short.description].filter(Boolean).join(" ");
  const longCaption = caption.length > 70;

  return (
    <>
      {/* Phone: the video fills the screen and the buttons sit on top of it. Tablet and laptop: a 9:16 player in the middle with the buttons beside it. */}
      <div className="relative flex h-full w-full items-center justify-center">
        <div className="relative flex h-full w-full items-end md:w-auto md:max-h-[1000px] md:gap-4 md:py-3 lg:gap-5">
          <div className="relative h-full w-full overflow-hidden bg-black md:aspect-[9/16] md:w-auto md:rounded-lg">
            {/* Video: only the active and the next short download; the rest show their poster */}
            {loadsVideo ? (
              <video
                key={attempt}
                ref={videoRef}
                src={short.video_url}
                loop
                muted={isMuted}
                playsInline
                preload={load === "active" ? "auto" : "metadata"}
                onTimeUpdate={handleTimeUpdate}
                onLoadedMetadata={(e) => { const v = e.currentTarget; if (v.videoWidth && v.videoHeight) setPortrait(v.videoHeight >= v.videoWidth); }}
                onWaiting={() => setBuffering(true)}
                onCanPlay={() => setBuffering(false)}
                onPlaying={() => { setBuffering(false); setIsPlaying(true); }}
                onError={() => { setFailed(true); setIsPlaying(false); }}
                className={cn("h-full w-full", portrait ? "object-cover" : "object-contain")}
                poster={short.thumbnail_url || undefined}
              />
            ) : failed ? (
              <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-white">
                <AlertTriangle className="h-8 w-8 text-warning" aria-hidden />
                <p className="font-medium">This video can't be played.</p>
                <p className="text-sm text-white/70">It may have been removed, or your connection dropped.</p>
                <button type="button" className="rounded-md bg-white/20 px-4 py-2 text-sm font-medium hover:bg-white/30" onClick={() => { setFailed(false); setAttempt((n) => n + 1); }}>Try again</button>
              </div>
            ) : (
              short.thumbnail_url ? <img src={short.thumbnail_url} alt="" className="h-full w-full object-cover opacity-60" /> : <div className="h-full w-full bg-black" />
            )}

            {/* The whole picture is the play / pause / double-tap-to-like surface */}
            {loadsVideo && (
              <button type="button" aria-label={isPlaying ? "Pause" : "Play"} onClick={handleTap} className="absolute inset-0 z-[1] cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/70" />
            )}

            {isActive && buffering && !failed && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center" role="status" aria-label="Loading video"><Loader2 className="h-10 w-10 animate-spin text-white/80" /></div>
            )}

            {/* One tap: the picture pauses and the centre shows the sound button over a big play mark, like Reels */}
            <AnimatePresence>
              {!isPlaying && loadsVideo && !buffering && (
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.12 }} className="pointer-events-none absolute inset-0 z-[2] flex flex-col items-center justify-center gap-5">
                  <button type="button" aria-label={isMuted ? "Turn sound on" : "Turn sound off"} onClick={toggleMute} className="pointer-events-auto grid h-11 w-11 place-items-center rounded-full bg-black/55 text-white">
                    {isMuted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
                  </button>
                  <span className="grid h-[72px] w-[72px] place-items-center rounded-full bg-black/45"><Play className="h-9 w-9 fill-white text-white" aria-hidden /></span>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Double-tap heart */}
            <AnimatePresence>
              {showHeart && (
                <motion.div initial={{ opacity: 0, scale: 0.4 }} animate={{ opacity: 1, scale: 1.1 }} exit={{ opacity: 0, scale: 0.9 }} transition={{ duration: 0.25 }} className="pointer-events-none absolute inset-0 z-[3] flex items-center justify-center">
                  <Heart className="h-24 w-24 fill-white text-white drop-shadow-lg" aria-hidden />
                </motion.div>
              )}
            </AnimatePresence>

            {/* Who, follow, and the caption */}
            <div className={cn("pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/80 via-black/35 to-transparent px-3 pb-4 pt-24 pr-16 text-white md:pr-14", captionOpen && "max-h-[60%] overflow-y-auto pointer-events-auto")}>
              <div className="pointer-events-auto mb-2 empty:hidden"><RepostBanner kind={kind} id={short.id} tone="onVideo" /></div>
              <div className="pointer-events-auto flex items-center gap-2.5">
                <Link to={profileTo} aria-label={`Open @${handle}'s profile`}>
                  <Avatar className="h-8 w-8">
                    <AvatarImage src={short.creator?.avatar_url || undefined} />
                    <AvatarFallback className="bg-primary text-xs text-primary-foreground">{getInitials(short.creator?.full_name)}</AvatarFallback>
                  </Avatar>
                </Link>
                <Link to={profileTo} className="min-w-0 flex-1 truncate text-sm font-semibold hover:underline">{handle}</Link>
                <ConnectButton userId={short.creator_id} size="sm" variant="outline" name={short.creator?.full_name} className="h-8 shrink-0 rounded-lg border-white/80 bg-transparent px-4 text-sm font-semibold text-white hover:bg-white/15 hover:text-white" />
              </div>
              {(caption || short.category) && (
                <div className="pointer-events-auto mt-2.5 text-sm leading-snug">
                  <p className={cn(!captionOpen && "line-clamp-1")}>
                    {caption}
                    {short.category && <span className="text-white/80">{caption ? " " : ""}#{short.category}</span>}
                  </p>
                  {(longCaption || captionOpen) && (
                    <button type="button" onClick={() => setCaptionOpen((v) => !v)} className="mt-0.5 text-sm font-semibold text-white/80" aria-expanded={captionOpen}>
                      {captionOpen ? "less" : "… more"}
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Mute, bottom right of the picture */}
            <button type="button" aria-label={isMuted ? "Unmute" : "Mute"} onClick={toggleMute} className="absolute bottom-4 right-3 z-20 grid h-8 w-8 place-items-center rounded-full bg-black/55 text-white">
              {isMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>

            {/* Thin progress line along the bottom edge */}
            <div role="progressbar" aria-label="Video progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)} className="absolute inset-x-0 bottom-0 z-20 h-[3px] bg-white/25">
              <div className="h-full bg-white" style={{ width: `${progress}%` }} />
            </div>
          </div>

          {/* Action rail: like, comment, repost, send, save, more */}
          <div className="absolute bottom-24 right-2 z-20 flex flex-col items-center gap-4 md:static md:gap-5 md:pb-1">
            <div className="flex flex-col items-center gap-1">
              <button type="button" aria-label={isLiked ? "Unlike" : "Like"} aria-pressed={isLiked} onClick={handleLike} disabled={!user} className={railBtn}>
                <Heart className={cn("h-7 w-7", isLiked && "fill-clay text-clay")} />
              </button>
              {likesCount > 0 ? (
                <button type="button" onClick={() => setShowLikers(true)} className={cn(railCount, "hover:underline")} aria-label={`${likesCount} likes. See who liked`}>{formatCount(likesCount)}</button>
              ) : (
                <span className={railCount}>{formatCount(likesCount)}</span>
              )}
            </div>

            <button type="button" aria-label="Comments" onClick={() => setShowComments(true)} className={railBtn}>
              <MessageCircle className="h-7 w-7" />
              <span className={railCount}>{formatCount(short.comments_count)}</span>
            </button>

            <RepostButton kind={kind} id={short.id} ownerId={short.creator_id} variant="rail" />

            <button type="button" aria-label="Share" onClick={() => setShowShare(true)} className={railBtn}>
              <Send className="h-7 w-7" />
            </button>

            <button type="button" aria-label={saved ? "Remove from saved" : "Save"} aria-pressed={saved} onClick={handleSave} disabled={!user} className={railBtn}>
              <Bookmark className={cn("h-7 w-7", saved && "fill-white")} />
            </button>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" aria-label="More options" className={railBtn}><MoreHorizontal className="h-7 w-7" /></button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" side="top" className="w-48">
                <DropdownMenuItem onSelect={() => void copyLink()} className="gap-2"><Link2 className="h-4 w-4" />Copy link</DropdownMenuItem>
                <DropdownMenuItem asChild className="gap-2"><Link to={profileTo}><UserRound className="h-4 w-4" />View profile</Link></DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            <Link to={profileTo} aria-label={`Open @${handle}'s profile`} className="hidden md:block">
              <Avatar className="h-7 w-7 rounded-md border-2 border-white/80">
                <AvatarImage src={short.creator?.avatar_url || undefined} className="rounded-sm" />
                <AvatarFallback className="rounded-sm bg-primary text-[10px] text-primary-foreground">{getInitials(short.creator?.full_name)}</AvatarFallback>
              </Avatar>
            </Link>
          </div>
        </div>
      </div>

      {/* Comments Sheet */}
      <Sheet open={showComments} onOpenChange={setShowComments}>
        <SheetContent side="bottom" className="h-[70vh] rounded-t-lg">
          <SheetHeader className="pb-4">
            <SheetTitle>Comments ({short.comments_count})</SheetTitle>
          </SheetHeader>
          <div className="overflow-y-auto h-[calc(100%-60px)]">
            <CommentSection
              targetType={kind}
              targetId={short.id}
              ownerId={short.creator_id}
            />
          </div>
        </SheetContent>
      </Sheet>

      {/* Share Dialog */}
      <ShareDialog
        open={showShare}
        onOpenChange={setShowShare}
        title={short.title}
        url={short.source === "post" ? postUrl(short.id) : shortUrl(short.id)}
        postId={short.source === "post" ? short.id : undefined}
        shortId={short.source === "post" ? undefined : short.id}
        ownerId={short.creator_id}
      />

      <LikersDialog
        open={showLikers}
        onOpenChange={setShowLikers}
        targetId={short.id}
        targetType={kind}
      />
    </>
  );
}
