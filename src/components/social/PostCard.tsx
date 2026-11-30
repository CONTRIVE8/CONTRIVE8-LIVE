import { profilePath } from "@/lib/profileRules";
import { useState, useRef, useEffect, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { formatDistanceToNow } from "date-fns";
import {
  Heart,
  MessageCircle,
  Share2,
  MoreHorizontal,
  Bookmark,
  Volume2,
  VolumeX,
} from "lucide-react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Post } from "@/hooks/usePosts";
import { usePostActions } from "@/hooks/usePostActions";
import { useAuth } from "@/contexts/AuthContext";
import { CommentSection } from "./CommentSection";
import { ShareDialog } from "./ShareDialog";
import { LikersDialog } from "./LikersDialog";
import { RepostButton } from "./RepostButton";
import { RepostBanner } from "./RepostBanner";
import { ConnectButton } from "@/components/connections/ConnectButton";
import { postUrl } from "@/lib/appUrl";
import { MentionText } from "./MentionText";
import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";
import { playWithPreferredSound, useMuted } from "@/lib/videoSound";

interface PostCardProps {
  post: Post;
  onDelete?: (postId: string) => void;
  /** "Not interested": hides this post from the person's feeds (their own choice; the post is not touched) */
  onHide?: (postId: string) => void;
  /** Open with the comments section showing (used when arriving from a mention in a comment). */
  defaultShowComments?: boolean;
  /** the Reposts tab already says who reposted, so don't say it twice */
  hideRepostBanner?: boolean;
}

export function PostCard({ post, onDelete, onHide, defaultShowComments = false, hideRepostBanner = false }: PostCardProps) {
  const { user } = useAuth();
  const { isLiked, likesCount, toggleLike: handleLike, saved, toggleSave: handleSave, shareOpen: showShare, setShareOpen: setShowShare } =
    usePostActions({ kind: "post", id: post.id, ownerId: post.user_id, liked: post.is_liked || false, likes: post.likes_count });
  const [showComments, setShowComments] = useState(defaultShowComments);
  const [showLikers, setShowLikers] = useState(false);
  const [showHeart, setShowHeart] = useState(false);
  // sound is on by default and shared by every video
  const [isMuted, setSoundMuted] = useMuted();
  
  const videoRef = useRef<HTMLVideoElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const lastTapRef = useRef<number>(0);
  const doubleTapTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const isOwner = user?.id === post.user_id;
  const isVideo = post.content_type === "video";

  // Autoplay video with IntersectionObserver
  useEffect(() => {
    if (!isVideo || !videoRef.current || !containerRef.current) return;

    const video = videoRef.current;
    const container = containerRef.current;

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.7) {
            void playWithPreferredSound(video);
          } else {
            video.pause();
          }
        });
      },
      { threshold: [0.7] }
    );

    observer.observe(container);
    return () => observer.disconnect();
  }, [isVideo]);

  // the shared sound setting reaches the video element (React does not update `muted` after the first render)
  useEffect(() => { if (videoRef.current) videoRef.current.muted = isMuted; }, [isMuted]);

  const getInitials = (name: string | null) => {
    if (!name) return "U";
    return name
      .split(" ")
      .map((n) => n[0])
      .join("")
      .toUpperCase()
      .slice(0, 2);
  };

  // Double tap (or double click) anywhere on the post's content (caption, picture, video, description) likes it, like Reels.
  // One tap on a video switches its sound. Buttons, links and fields inside the content keep doing their own job.
  const handleContentTap = useCallback((e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest("button, a, input, textarea, select, [role='button'], [role='menuitem']")) return;
    const now = Date.now();
    if (now - lastTapRef.current < 300) {
      if (doubleTapTimeoutRef.current) { clearTimeout(doubleTapTimeoutRef.current); doubleTapTimeoutRef.current = null; }
      lastTapRef.current = 0;
      if (user) {
        if (!isLiked) handleLike();
        setShowHeart(true);
        setTimeout(() => setShowHeart(false), 800);
      }
      return;
    }
    if (isVideo && target.closest("[data-post-video]")) {
      doubleTapTimeoutRef.current = setTimeout(() => { setSoundMuted(!isMuted); doubleTapTimeoutRef.current = null; }, 300);
    }
    lastTapRef.current = now;
  }, [isVideo, isMuted, user, isLiked, handleLike, setSoundMuted]);

  return (
    <>
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3 }}
      >
        <Card className="bg-card border-border/50 overflow-hidden">
          {!hideRepostBanner && <div className="px-6 pt-4 empty:hidden"><RepostBanner kind="post" id={post.id} /></div>}
          <CardHeader className="flex flex-row items-center gap-3 pb-3">
            <Link to={isOwner ? "/dashboard/profile" : profilePath({ id: post.user_id, username: post.author?.username })}>
              <Avatar className="h-11 w-11 ring-2 ring-primary/20">
                <AvatarImage src={post.author?.avatar_url || undefined} />
                <AvatarFallback className="bg-primary/10 text-primary font-medium">
                  {getInitials(post.author?.full_name)}
                </AvatarFallback>
              </Avatar>
            </Link>
            <div className="flex-1 min-w-0">
              <Link
                to={isOwner ? "/dashboard/profile" : profilePath({ id: post.user_id, username: post.author?.username })}
                className="-my-1 inline-block max-w-full py-1 font-semibold text-foreground hover:text-primary transition-colors [overflow-wrap:anywhere]"
              >
                {post.author?.full_name || "Unknown User"}
              </Link>
              {post.author?.username && (
                <p className="text-xs text-muted-foreground -mt-0.5">@{post.author.username}</p>
              )}
              {post.author?.headline && (
                <p className="text-xs text-muted-foreground/80 -mt-0.5">{post.author.headline}</p>
              )}
              <p className="text-xs text-muted-foreground">
                {formatDistanceToNow(new Date(post.created_at), { addSuffix: true })}
              </p>
            </div>
            {!isOwner && user && (
              <ConnectButton userId={post.user_id} size="sm" variant="outline" name={post.author?.full_name} className="shrink-0" />
            )}
            {!isOwner && user && onHide && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label="Post options">
                    <MoreHorizontal className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onClick={() => onHide(post.id)}>Not interested</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {isOwner && onDelete && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label="Post options">
                    <MoreHorizontal className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    className="text-destructive focus:text-destructive"
                    onClick={() => onDelete(post.id)}
                  >
                    Delete Post
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </CardHeader>

          <CardContent className="space-y-4 pt-0">
            {/* Caption, media and description: a double tap anywhere here likes the post */}
            <div className="relative space-y-4 [touch-action:manipulation]" onClick={handleContentTap} onMouseDown={(e) => { if (e.detail > 1) e.preventDefault(); }} data-testid="post-content">
            {post.caption && (
              <p className="text-foreground whitespace-pre-wrap"><MentionText text={post.caption} /></p>
            )}

            {/* Media */}
            {post.media_url && (
              <div 
                ref={containerRef}
                className="rounded-md overflow-hidden bg-secondary/30 relative"
                data-post-video={isVideo ? "" : undefined}
              >
                {isVideo ? (
                  <>
                    <video
                      ref={videoRef}
                      src={post.media_url}
                      preload="metadata"
                      loop
                      muted={isMuted}
                      playsInline
                      className="w-full max-h-[500px] object-contain cursor-pointer"
                      poster={post.thumbnail_url || undefined}
                    />
                    
                    {/* Mute indicator */}
                    <button
                      aria-label={isMuted ? "Turn sound on" : "Turn sound off"}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSoundMuted(!isMuted);
                      }}
                      className="absolute bottom-3 right-3 p-2 rounded-full bg-black/50"
                    >
                      {isMuted ? (
                        <VolumeX className="h-4 w-4 text-white" />
                      ) : (
                        <Volume2 className="h-4 w-4 text-white" />
                      )}
                    </button>
                  </>
                ) : (
                  <img
                    src={post.media_url}
                    alt={post.caption || "Post image"}
                    className="w-full max-h-[500px] object-contain"
                  />
                )}
              </div>
            )}

            {/* Description */}
            {post.description && (
              <p className="text-sm text-muted-foreground"><MentionText text={post.description} /></p>
            )}

            {/* Double-tap heart */}
            <AnimatePresence>
              {showHeart && (
                <motion.div
                  initial={{ opacity: 0, scale: 0.4 }}
                  animate={{ opacity: 1, scale: 1.1 }}
                  exit={{ opacity: 0, scale: 0.9 }}
                  transition={{ duration: 0.25 }}
                  className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center"
                  data-testid="double-tap-heart"
                >
                  <Heart className="h-20 w-20 fill-clay text-clay drop-shadow-lg" aria-hidden />
                </motion.div>
              )}
            </AnimatePresence>
            </div>

            {/* Engagement */}
            <div className="flex items-center justify-between pt-2 border-t border-border/50">
              <div className="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleLike}
                  aria-label={isLiked ? "Unlike" : "Like"}
                  aria-pressed={isLiked}
                  className={cn(
                    "gap-1.5 hover:text-destructive transition-colors",
                    isLiked && "text-destructive"
                  )}
                  disabled={!user}
                >
                  <Heart
                    className={cn("h-5 w-5", isLiked && "fill-current")}
                  />
                </Button>
                {likesCount > 0 ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowLikers(true);
                    }}
                    className="min-h-6 min-w-6 text-sm font-medium hover:underline px-1"
                  >
                    {likesCount}
                  </button>
                ) : (
                  <span className="text-sm font-medium px-1">{likesCount}</span>
                )}

                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowComments(!showComments)}
                  aria-label={`${post.comments_count} ${post.comments_count === 1 ? "comment" : "comments"}`}
                  aria-expanded={showComments}
                  className="gap-1.5"
                >
                  <MessageCircle className="h-5 w-5" />
                  <span className="text-sm font-medium">{post.comments_count}</span>
                </Button>

                <RepostButton kind="post" id={post.id} ownerId={post.user_id} />

                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowShare(true)}
                  aria-label="Share post"
                  className="gap-1.5"
                >
                  <Share2 className="h-5 w-5" />
                  <span className="hidden text-xs font-medium sm:inline">Share</span>
                </Button>
              </div>

              <Button 
                variant="ghost" 
                size="icon" 
                className={cn("h-8 w-8", saved && "text-primary")}
                onClick={handleSave}
                disabled={!user}
                aria-label={saved ? "Remove from saved" : "Save post"}
                aria-pressed={!!saved}
              >
                <Bookmark className={cn("h-5 w-5", saved && "fill-current")} />
              </Button>
            </div>

            {/* Comments Section */}
            {showComments && (
              <CommentSection
                targetType="post"
                targetId={post.id}
                ownerId={post.user_id}
              />
            )}
          </CardContent>
        </Card>
      </motion.div>

      <ShareDialog
        open={showShare}
        onOpenChange={setShowShare}
        title={post.caption || "Check out this post"}
        url={postUrl(post.id)}
        ownerId={post.user_id}
        postId={post.id}
      />

      <LikersDialog
        open={showLikers}
        onOpenChange={setShowLikers}
        targetId={post.id}
        targetType="post"
      />
    </>
  );
}
