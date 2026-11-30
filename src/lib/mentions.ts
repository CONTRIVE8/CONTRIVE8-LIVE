import { supabase } from "@/integrations/supabase/client";
import { devError } from "@/lib/logger";

// Matches @username tokens (3-30 chars, matching the username format rules).
const MENTION_REGEX = /@([a-z0-9](?:[a-z0-9._]{1,28})[a-z0-9])\b/gi;

export function extractMentionedUsernames(text: string): string[] {
  const matches = text.matchAll(MENTION_REGEX);
  const usernames = new Set<string>();
  for (const m of matches) usernames.add(m[1].toLowerCase());
  return Array.from(usernames);
}

/**
 * After a post/comment is created, resolve any @username mentions in its
 * text to real users and record them as structured rows (the database turns each into a notification).
 * Best-effort: failures here never block the post/comment itself.
 */
export async function recordMentions(opts: {
  text: string;
  sourceType: "post" | "comment";
  sourceId: string;
  mentioningUserId: string;
}) {
  try {
    const usernames = extractMentionedUsernames(opts.text);
    if (usernames.length === 0) return;

    const { data: mentionedProfiles } = await supabase
      .from("profiles")
      .select("id, username, full_name")
      .in("username", usernames);

    if (!mentionedProfiles || mentionedProfiles.length === 0) return;

    const rows = mentionedProfiles
      .filter((p) => p.id !== opts.mentioningUserId)
      .map((p) => ({
        source_type: opts.sourceType,
        source_id: opts.sourceId,
        mentioning_user_id: opts.mentioningUserId,
        mentioned_user_id: p.id,
      }));

    if (rows.length === 0) return;

    await supabase.from("mentions").insert(rows);
    // The notification for the mentioned person is created by the database (a trigger on
    // `mentions`), and only if they are allowed to see the post - nothing is created here.
  } catch (e) {
    devError("recordMentions error", e);
  }
}
