# Learning

Learning is a mentor-driven library of courses, videos, PDFs, articles, quizzes, tests, projects, links and learning paths.
Students and innovators learn; approved mentors publish; admins moderate. There is no demo data: everything shown is real content from real mentors.

## Who can do what

| | Learner (student / innovator) | Mentor | Admin |
|---|---|---|---|
| Browse, search, open public content | yes | yes | yes |
| Progress, history, saved, certificates (private) | yes | yes | yes |
| Like, comment, share, report, connect | yes | yes | yes |
| Create / edit / publish own content | no | **yes (Learning Studio)** | yes |
| Unpublish / remove / feature / pin | no | no | **yes, with a written reason** |
| Manage categories | no | no | yes |

* Mentors publish **directly**. There is no approval queue and no "Pending review" state.
* An admin can unpublish or remove content. A reason is required; the mentor is notified, sees the reason, can edit and republish
  (removed content stays removed until an admin restores it).
* Statuses: `draft`, `published`, `unpublished`, `archived`, `deleted` (soft).

## Where things are

| Screen | Route |
|---|---|
| Home, Courses, Videos, Resources, Tests, Paths | `/dashboard/learning`, `/courses`, `/videos`, `/resources`, `/tests`, `/paths` |
| Search | `/dashboard/learning/search?q=` |
| Any item (every type) | `/dashboard/learning/c/:id` (inside a course: `?in=<courseId>`) |
| My learning (in progress, completed, saved, liked, history, certificates) | `/dashboard/learning/my/:section` |
| Public share link | `/learning/:id` (signed-out visitors see the details; signed-in people are sent into the app) |
| Learning Studio | `/dashboard/learning/studio`, `/studio/new`, `/studio/:id` |
| Admin | `/admin/learning` |

## How it is built (and why it can't be cheated)

All of it lives in one migration, `supabase/migrations/20260924100000_learning_platform.sql` (safe to run more than once).

* **Row-level security everywhere.** Drafts are private to their author and admins. Students can't write progress, attempts, history rows or certificates; only the server's own functions do.
* **Quizzes and tests are graded in the database.** Correct answers live in `learning_question_keys`, which students cannot read. A started attempt returns questions without answers; `learning_submit_attempt` grades, enforces the time limit (2-minute grace), attempt limits, and issues the certificate for a passed *test*. The browser cannot send a score.
* **Progress is derived.** Videos can only be completed at 90% or more; a course or path is computed from its required, published children; quizzes/projects complete only through their own rules.
* **History** is written by the server (the same action on the same item inside 30 minutes is one entry). You can delete one entry or all of yours; progress is unaffected.
* **Existing systems are reused**: `likes` and `comments` (with a new `learning` target), `content_reports`, `notifications`, Connect, `PersonLink` profile links, and the share links helper. Counters (views, likes, comments, saves, completions) are kept by the database and can't be set from the browser.
* **Recommendations are deterministic** (profile skills, what you opened/saved/finished, and your *own* ideas and idea workspaces). Idea text is only read for the signed-in user and is never returned.
* **Files**: lesson files go to the private `learning-media` bucket and are opened through short-lived signed URLs; thumbnails go to the public `learning-thumbnails` bucket. The Supabase **free plan allows 50 MB per file**, which is the limit set on both buckets. For bigger videos, upgrade the plan or add the video as an external link.

## Legacy demo data

The old `learning_tracks` / `user_progress` tables are retired by the migration (nobody can write progress to them; the table is marked LEGACY). The three seeded demo tracks are removed only when you run `docs/learning_remove_legacy_tracks.sql` yourself. The old `lesson-verifier` edge function is no longer called; it can be deleted from Supabase when convenient.

## Tests

* Database: `supabase/tests/messaging/run_tests.sh` section **LR** (about 200 checks: visibility, forging, grading, attempts, progress, moderation, storage, recommendations privacy). Run with `bash run_all.sh` as described in `docs/HACKRADAR.md`.
* Front end: `src/lib/learning.test.ts`, `src/lib/learningArchitecture.test.ts`, `src/pages/learning/studio/studio.test.tsx`, `src/lib/notificationRules.test.ts`.

## Not covered / known limits

* Nothing here has been exercised against a live Supabase project or in a real browser by the author; run through the checklist below after deploying.
* Signed-out visitors can read a shared item's details but not play files (storage reads need a signed-in user).
* "Send to a connection in Messages" is not offered for Learning; sharing is copy link, the device share sheet, WhatsApp, LinkedIn, X and email.
* A project submission counts as the learner's completion; the mentor's review (accepted / needs changes) is feedback on top.

## Smoke test after deploy

1. As a mentor, Studio → Create → Article → write 50+ characters → Publish. It appears on Learning Home.
2. As a student, open it: history gets an entry; read to the end → completed.
3. Create a quiz with 2 questions, publish, take it as a student: wrong answers fail, right answers pass; the student can't see answers beforehand.
4. As admin, `/admin/learning` → Content → Unpublish with a reason → the mentor gets a notification and sees the reason.
