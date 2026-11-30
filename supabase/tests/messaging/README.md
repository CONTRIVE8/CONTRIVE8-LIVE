# Messaging database security tests

These tests run the **real migrations** against a throw-away PostgreSQL database
and act as three different logged-in users (Alice, Bob, Carol) to check both
legitimate use and attacks: spoofed senders, rewriting other people's messages,
reading or writing other people's attachments, unsending outside the time
window, hiding messages on someone else's behalf, and - for group chats -
ordinary members promoting themselves, adding or removing people, renaming the
group, forging the activity history, or reading another member's private
settings. Group sections cover admin/owner rules, leaving and ownership hand-over,
mute, clear chat, starred messages and group reports.

They need a local PostgreSQL (14+) and `bash`. On Windows use WSL or Docker.
They never touch your Supabase project - they create and drop a database called
`msgtest` on whatever server `psql` connects to.

```bash
# from the repo root; psql must be able to connect and create databases
bash supabase/tests/messaging/run_all.sh

# or with an explicit connection:
PSQL="psql -h localhost -U postgres" PGPASSWORD=postgres bash supabase/tests/messaging/run_all.sh
```

Expected last line: `RESULT: 805 passed, 0 failed`.

What is real and what is stubbed: the table definitions and policies for
conversations, participants and messages are copied verbatim from the original
migration (`01_base.sql`), and every migration under test is applied unmodified.
Supabase-specific pieces are stubbed minimally: `auth.uid()` (reads the session
setting `request.jwt.claim.sub`), `storage.objects` / `storage.buckets`, and the
`authenticated` role. These tests prove the SQL rules; they do not prove that
Supabase's hosted Storage/Realtime services behave the same way.
