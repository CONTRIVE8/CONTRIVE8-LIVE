-- The HackerEarth adapter used to give every listing start = "the moment it was scraped" and end = start + 30 days,
-- because its list page carries no event dates. Those dates were invented, so such rows must not appear as "upcoming".
-- They are ARCHIVED (hidden from Upcoming and HackRadar), never deleted: saves, registrations and links keep working,
-- and a later real ingestion of the same listing (same source_slug + external_id) can un-archive it with verified dates.
-- Backward-compatible and idempotent: only touches rows that carry that exact fingerprint.
UPDATE public.hackathons
SET lifecycle = 'archived'
WHERE source_slug = 'hackerearth'
  AND creator_id IS NULL
  AND lifecycle <> 'archived'
  AND first_seen_at IS NOT NULL
  AND abs(extract(epoch FROM (start_date - first_seen_at))) < 86400 * 2
  AND (end_date - start_date) BETWEEN interval '29 days 23 hours' AND interval '30 days 1 hour';

-- The dashboard "Upcoming" card filters on end_date and lifecycle; make that cheap.
CREATE INDEX IF NOT EXISTS hackathons_upcoming_idx ON public.hackathons (end_date) WHERE lifecycle <> 'archived' AND status <> 'completed';
