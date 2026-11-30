# Learning content: publishing and moderation

**Mentors publish directly. There is no approval queue.** Moderation is reactive: users report, admins decide.

## Two separate status fields
| Field | Values | Meaning |
|---|---|---|
| `learning_content.status` (publication) | draft, published, unpublished, archived, deleted | Whether learners can see it |
| `learning_content.moderation_status` | none, changes_requested, hidden, rejected | The admin restriction, if any |

## Admin actions (`learning_moderate`, admins only, always logged)
| Action | Reason | Effect |
|---|---|---|
| `dismiss_report` | optional internal note | Report closed; content untouched; mentor not told |
| `request_changes` | **required (10+ chars)** | Stays published; mentor notified; mentor can edit and press "I've made the changes" |
| `hide` | **required (5+)** | status -> unpublished, moderation hidden; mentor cannot republish |
| `reject` | **required (5+)** | status -> deleted (soft), moderation rejected; read-only for mentor, history kept |
| `restore` | optional | hidden -> published (if ever published) else unpublished; rejected -> unpublished |
| `resolve` | optional | Closes a changes-requested case |

History lives in `learning_moderation_log` (append-only, no insert/update/delete for users): content, admin, action, reason, report id, previous/resulting moderation and publication status, time.

## Reporting
Categories: inappropriate, misleading, spam, copyright, harmful, other (explanation required). Enforced by a database trigger (published content only, not your own, no duplicate open report, 10 per 24 h, text length). Admins get an in-app notification (at most one per content per hour). Reports never change the content.

## Notifications
In-app only, to the mentor (links to the studio, `?step=6`) and to admins (link to the review page). **Email is not sent: the project has no email delivery infrastructure.** In-app notifications are unaffected by any email preference.

## Apply
Run `supabase/migrations/20261104100000_learning_moderation.sql` in the Supabase SQL editor (idempotent, backward compatible; legacy `unpublished`/`removed` moderation values are converted to `hidden`/`rejected`). No edge function changes.

## Tests
`bash supabase/tests/messaging/run_moderation_tests.sh` (164 checks) and vitest: `learningModeration.test.ts`, `ReportDialog.test.tsx`, `learningModerationUi.test.tsx`, `studio.test.tsx`, `notificationRules.test.ts`.
