/**
 * Three channels, never mixed:
 *   My Network  -> pending incoming connection requests
 *   Bell        -> mentions and other social activity (everything EXCEPT the types below)
 *   Messages    -> unread conversations
 */
import { profilePath } from "@/lib/profileRules";
export const NON_BELL_TYPES = ["message", "connection_request", "connection_accepted"] as const;
/** For PostgREST: .not("type", "in", NON_BELL_FILTER) */
/**
 * Notification types the app no longer creates because the Follow model is retired (connections only).
 * Old rows stay in the database, but are never shown in the bell or counted in its badge.
 */
export const RETIRED_TYPES = ["follow"] as const;
const EXCLUDED_FROM_BELL: readonly string[] = [...NON_BELL_TYPES, ...RETIRED_TYPES];
export const NON_BELL_FILTER = `(${EXCLUDED_FROM_BELL.join(",")})`;
export const isBellType = (type: string) => !EXCLUDED_FROM_BELL.includes(type);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface RoutableNotification {
  type: string;
  target_type: string | null;
  target_id: string | null;
  actor_id: string | null;
  actor?: { username?: string | null } | null;
}

/** Where a notification leads. A comment first has to be looked up to find the post it is on. */
export type Destination = { href: string } | { commentId: string } | null;

export function notificationDestination(n: RoutableNotification): Destination {
  const id = n.target_id && UUID_RE.test(n.target_id) ? n.target_id : null;
  switch (n.target_type) {
    case "post": return id ? { href: `/dashboard/post/${id}` } : null;
    case "comment": return id ? { commentId: id } : null;
    case "story": return id ? { href: `/dashboard/mentors/stories/${id}` } : null;   // a like / comment / reply on a mentor story
    case "idea": return id ? { href: `/dashboard/ideas?idea=${id}` } : null;
    case "short": return { href: "/dashboard/shorts" };  // SeedShorts has no page per video, so a repost of one opens the feed
    case "hackathon": return id ? { href: `/dashboard/hackathon/${id}` } : null;   // HackRadar deadline alerts / team updates
    case "learning": return id ? { href: `/dashboard/learning/c/${id}` } : null;           // comments, reviews, moderation notes on learning content
    case "learning_studio": return id ? { href: `/dashboard/learning/studio/${id}?step=6` } : { href: "/dashboard/learning/studio" };   // mentor: a moderator's decision on your content
    case "learning_review": return id ? { href: `/admin/learning/review/${id}` } : { href: "/admin/learning" };   // admins: a report / "changes done" to review
    case "teammate": return id ? { href: `/dashboard/hackathon/${id}#teams` } : null;   // a teammate-alert match or a response to your post
    case "hackradar": return { href: "/dashboard/hackradar" };                     // the weekly digest
    // Hackathon Organizer Portal
    case "organizer_event": return id ? { href: `/dashboard/organizer/${id}` } : { href: "/dashboard/organizer" };   // a decision on your event, a new registration
    case "organizer_profile": return { href: "/admin/hackathons?tab=organizers" };   // admins: a new organizer to verify
    case "organizer_review": return id ? { href: `/admin/hackathons?review=${id}` } : { href: "/admin/hackathons" };  // admins: a hackathon waiting for review
    // Mentor platform. Each of these leads to the screen where the person can act on it.
    case "mentor_home": return { href: "/dashboard/mentor" };                      // your mentor application was approved
    case "mentor_apply": return { href: "/dashboard/mentors/apply" };              // declined: read the reason, improve, apply again
    case "mentor_application": return id ? { href: `/admin/approvals/${id}` } : { href: "/admin/approvals" };  // admins: the full review page of that application
    case "mentor_request": return id ? { href: `/dashboard/mentor/requests?request=${id}` } : { href: "/dashboard/mentor/requests" };   // a student requested a session: open and highlight that request
    case "mentor_request_in": return { href: "/dashboard/mentor/requests" };       // someone asked you for a session / guidance
    case "mentor_request_out": return { href: "/dashboard/mentors/sessions" };  // a mentor answered your request
    case "mentor_session": return id ? { href: `/dashboard/session/${id}` } : null;
    case "mentorship_in": return { href: "/dashboard/mentor/requests" };
    case "mentorship_out":
      return { href: "/dashboard/mentors/sessions" };
    // Admin replied to your platform feedback: open that conversation in My Feedback on the right dashboard
    case "feedback_student": return id ? { href: `/dashboard/my-feedback?open=${id}` } : { href: "/dashboard/my-feedback" };
    case "feedback_mentor": return id ? { href: `/dashboard/mentor/my-feedback?open=${id}` } : { href: "/dashboard/mentor/my-feedback" };
    // Team workspaces (My Ideas). An invitation leads to the invitations tab; the rest open the workspace.
    case "workspace_invite": return { href: "/dashboard/my-ideas?tab=invitations" };
    case "workspace": return id ? { href: `/dashboard/workspace/${id}` } : { href: "/dashboard/my-ideas" };
    case "workspace_tasks": return id ? { href: `/dashboard/workspace/${id}?tab=tasks` } : { href: "/dashboard/my-ideas" };
    case "workspace_members": return id ? { href: `/dashboard/workspace/${id}?tab=team` } : { href: "/dashboard/my-ideas" };
    case "profile": return n.actor_id && UUID_RE.test(n.actor_id) ? { href: profilePath({ id: n.actor_id, username: n.actor?.username }) } : null;
    default: return null; // frozen features (startups, jobs) and anything unknown: just mark read
  }
}

/** The page a comment lives on (the comment's own target). */
export function commentParentHref(parent: { target_type: string; target_id: string } | null): string | null {
  if (!parent || !UUID_RE.test(parent.target_id)) return null;
  if (parent.target_type === "post") return `/dashboard/post/${parent.target_id}?comments=1`;
  if (parent.target_type === "idea") return `/dashboard/ideas?idea=${parent.target_id}`;
  if (parent.target_type === "short") return "/dashboard/shorts";
  if (parent.target_type === "learning") return `/dashboard/learning/c/${parent.target_id}`;
  return null;
}

export const formatBadge = (n: number): string => (n > 99 ? "99+" : String(n));
