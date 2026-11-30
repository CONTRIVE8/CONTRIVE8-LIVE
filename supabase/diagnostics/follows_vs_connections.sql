-- READ-ONLY diagnostic. Safe to run in the Supabase SQL Editor: it only counts, it changes nothing.
--
-- Why this exists: the profile used to show a "Following (2)" tab. CONTRIVER now uses LinkedIn-style
-- CONNECTIONS only. Nothing in the app creates a follow when two people connect, so those follow rows
-- are old-style data, separate from your connections. This shows how the two relate in YOUR database,
-- so you can decide what (if anything) to do with the old follow rows. Nothing is deleted or converted.
select what, n
from (
  select 1 as sort, 'follow rows (old Following system)' as what, count(*) as n from public.follows
  union all
  select 2, 'people who follow at least one person', count(distinct follower_id) from public.follows
  union all
  select 3, 'follow rows where the two people are ALSO connected', count(*)
  from public.follows f
  where exists (select 1 from public.connections c
                where (c.user_a = f.follower_id and c.user_b = f.following_id)
                   or (c.user_a = f.following_id and c.user_b = f.follower_id))
  union all
  select 4, 'follow rows where the two people are NOT connected', count(*)
  from public.follows f
  where not exists (select 1 from public.connections c
                    where (c.user_a = f.follower_id and c.user_b = f.following_id)
                       or (c.user_a = f.following_id and c.user_b = f.follower_id))
  union all
  select 5, 'mutual follow pairs (A follows B and B follows A)', count(*) / 2
  from public.follows a join public.follows b on a.follower_id = b.following_id and a.following_id = b.follower_id
  union all
  select 6, 'mutual follow pairs with NO connection between them', count(*) / 2
  from public.follows a join public.follows b on a.follower_id = b.following_id and a.following_id = b.follower_id
  where not exists (select 1 from public.connections c
                    where (c.user_a = a.follower_id and c.user_b = a.following_id)
                       or (c.user_a = a.following_id and c.user_b = a.follower_id))
  union all
  select 7, 'accepted connections (the CONNECTIONS model - what the profile counts)', count(*) from public.connections
) t
order by sort;
