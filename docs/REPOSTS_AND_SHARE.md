# Reposts, Connect states and Share (Batch A)

- Repost = a row in `reposts` pointing at the ORIGINAL post/short (never a copy). Unique per (user, target).
- RLS: only public, published, non-own content of a public profile can be reposted (`can_repost`). Reposts are only visible to people who can see the original.
- Notifications: "X reposted your post / SeedShort (with thoughts)" via trigger `notify_repost`.
- Share to a connection: RPC `share_to_connection` (security definer, requires a connection) reuses/creates the 1:1 conversation. RLS stays on.
- Share links use `VITE_APP_URL` (see `.env.example`).
- Stubs replaced in Batch B: `repost_allowed_by_author()`, `notification_enabled()` (both return true for now).
