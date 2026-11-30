# Mentor Stories & Experiences

One story system, two views: mentors write in **My Stories & Experiences** (Mentor Dashboard), everyone reads in **Find Mentor → Stories & Experiences**.
It extends the existing `mentor_stories` table and the shared `likes` / `comments` / `notifications` / moderation tables. Nothing was rebuilt; old stories still open (they are read as plain text).

## What was added

| Layer | What |
|---|---|
| Database (`20261126100000_stories_platform.sql`) | `story_categories` (12 seeded, admin-editable table), new columns on `mentor_stories` (subtitle, cover, category, tags, references, status draft/published/archived, reading time, published_at, views / shares counters), `story_views` (per-person impressions + opens), `story_shares`, a single write guard trigger, like / comment validation, comment edit, notifications, feed / article / comments / dashboard functions |
| Screens | `/dashboard/mentor/stories` (workspace), `/new` and `/:id/edit` (editor), `/dashboard/mentors/stories` (feed, all roles), `/dashboard/mentors/stories/:id` (article, shared link) |
| Navigation | "My Stories & Experiences" in the mentor menu, after My Learning Content. Notifications for story likes / comments / replies open the article |

## Rules the database enforces (not the screen)

* Only the story's own **approved** mentor can publish (`mentor_story_guard` + RLS). Students and unapproved mentors cannot, even by calling the API directly.
* Mentors publish directly (no approval queue). Publishing needs a 5+ character title, text (the screens ask for 50+ characters, the database refuses under 30) and a category; a **draft** can be saved with only a title. Incomplete drafts are never published.
* Drafts, archived and moderated stories are invisible to everyone but the author (table policy **and** every function check). A shared link to one shows "not available".
* Counters (likes, comments, shares, views) are written only by the server. One like per person (unique constraint). Comments 1-2000 characters, replies one level deep, edit/delete your own only.
* Cover and inline images go to the `mentor-stories` bucket in the mentor's own folder, images only, 5 MB, content-sniffed by the existing upload guard.
* Links in a story and references must be https (or mailto in the text); video only from YouTube, Vimeo and Loom through their embed addresses; raw HTML in a story is never rendered.

## The feed ("fresh every visit")

`story_feed(limit, cursor, as_of, category, q, mentor, tag)` ranks up to the 400 most recent stories per request:

* **recency** (half-life 10 days) + **unseen boost** (+40) + small boost for categories you like / open + penalty for stories you already opened (they sink, never disappear) + **each extra story from one mentor is pushed down** so nobody fills the top.
* Cursor (keyset) pagination on `(score, published_at, id)`. The score is frozen for one visit by `as_of` and by only counting history older than `as_of`, so scrolling never repeats or skips stories while impressions are being recorded.
* Opening the page starts a new visit (new `as_of`), so the order is fresh. Coming straight back from an article (< 45 s) keeps the same visit, so the list and scroll position are unchanged. A tab in the background for > 5 min refreshes on return. The Refresh button starts a new visit at once. New stories appear on the next visit/refresh without reloading the app; the theme and other screens are untouched.
* Shown stories are saved once per visit through `story_record_impressions` (one small call, up to 40 ids).

## Moderation

Reuses the existing system: users **Report** a story or comment (existing `content_reports`), admins **hide / remove / restore** from Admin → Moderation (`admin_moderate_content('story', …)`), every action keeps its reason in `content_moderation_log` and the Activity Log, and the mentor is told. A hidden story leaves the feed and shared links immediately; the author sees the reason and cannot republish it.

## Tests

`supabase/tests/messaging/run_stories_tests.sh` (137 checks, part of `run_all.sh`): publishing rules, drafts/archive visibility, author-only edit/delete, feed (other mentors, pagination without duplicates while recording impressions, freshness, mentor diversity, search/category/mentor filters), likes (one per person, counts, notification once), comments/replies/edit/delete/pagination, shares/views/overview, send-to-connection, reports and moderation, approval withdrawn, categories.
UI: `StoriesPage`, `StoryDetailPage`, `MyStories`, `StoryEditor`, `ArticleBody`, `useStories`, `lib/stories*` unit tests.

## Known limits

* The editor is a Markdown editor with a formatting toolbar and a live preview (not a WYSIWYG canvas). Images and videos are inserted with dialogs.
* Admins can add / rename / hide categories in the `story_categories` table (admin-only policy); there is no admin screen for it yet.
* Comment likes are not included (the existing comment-like architecture is not wired for stories).
* The student **Home** feed does not show stories yet.
