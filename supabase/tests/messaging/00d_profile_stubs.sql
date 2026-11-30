-- Stand-ins for the profile-related tables, copied verbatim from the real migrations.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS is_banned boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS email text, ADD COLUMN IF NOT EXISTS phone text,
  ADD COLUMN IF NOT EXISTS headline text, ADD COLUMN IF NOT EXISTS bio text, ADD COLUMN IF NOT EXISTS location text,
  ADD COLUMN IF NOT EXISTS avatar_url text,
  ADD COLUMN IF NOT EXISTS skills text[], ADD COLUMN IF NOT EXISTS interests text[], ADD COLUMN IF NOT EXISTS tech_stack text[],
  ADD COLUMN IF NOT EXISTS is_mentor boolean DEFAULT false, ADD COLUMN IF NOT EXISTS is_talent boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_verified boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS website text, ADD COLUMN IF NOT EXISTS linkedin_url text, ADD COLUMN IF NOT EXISTS github_url text,
  ADD COLUMN IF NOT EXISTS twitter_url text, ADD COLUMN IF NOT EXISTS portfolio_url text,
  ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now();

CREATE TABLE public.posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  content_type TEXT NOT NULL CHECK (content_type IN ('image', 'video', 'text')),
  media_url TEXT,
  thumbnail_url TEXT,
  caption TEXT,
  description TEXT,
  likes_count INTEGER DEFAULT 0,
  comments_count INTEGER DEFAULT 0,
  shares_count INTEGER DEFAULT 0,
  is_published BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

ALTER TABLE public.posts ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.shorts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  video_url TEXT NOT NULL,
  thumbnail_url TEXT,
  title TEXT NOT NULL,
  description TEXT,
  category TEXT NOT NULL CHECK (category IN ('innovation', 'tech', 'startups', 'business', 'other')),
  duration_seconds INTEGER,
  views_count INTEGER DEFAULT 0,
  likes_count INTEGER DEFAULT 0,
  comments_count INTEGER DEFAULT 0,
  shares_count INTEGER DEFAULT 0,
  is_published BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT now()
);

ALTER TABLE public.shorts ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.saved_posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  target_type TEXT NOT NULL CHECK (target_type IN ('post', 'short')),
  target_id UUID NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(user_id, target_type, target_id)
);

ALTER TABLE public.saved_posts ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.ideas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title text NOT NULL,
  description text NOT NULL,
  domain text NOT NULL,
  target_market text,
  problem_statement text,
  solution text,
  is_ai_generated boolean DEFAULT false,
  votes_count integer DEFAULT 0,
  comments_count integer DEFAULT 0,
  is_published boolean DEFAULT true,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

ALTER TABLE public.ideas ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_a uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  user_b uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  connection_type text NOT NULL DEFAULT 'professional',
  created_at timestamptz DEFAULT now(),
  UNIQUE(user_a, user_b),
  CHECK (user_a < user_b) -- Ensure consistent ordering
);

ALTER TABLE public.connections ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.connection_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  receiver_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined')),
  message text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  UNIQUE(sender_id, receiver_id)
);

ALTER TABLE public.connection_requests ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.accept_connection_request(request_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  req RECORD;
  user_a_id uuid;
  user_b_id uuid;
BEGIN
  -- Get the request
  SELECT * INTO req FROM public.connection_requests WHERE id = request_id;
  
  IF req IS NULL THEN
    RAISE EXCEPTION 'Connection request not found';
  END IF;
  
  IF req.receiver_id != auth.uid() THEN
    RAISE EXCEPTION 'Not authorized to accept this request';
  END IF;
  
  IF req.status != 'pending' THEN
    RAISE EXCEPTION 'Request is not pending';
  END IF;
  
  -- Ensure consistent ordering (user_a < user_b)
  IF req.sender_id < req.receiver_id THEN
    user_a_id := req.sender_id;
    user_b_id := req.receiver_id;
  ELSE
    user_a_id := req.receiver_id;
    user_b_id := req.sender_id;
  END IF;
  
  -- Create the connection
  INSERT INTO public.connections (user_a, user_b) 
  VALUES (user_a_id, user_b_id)
  ON CONFLICT (user_a, user_b) DO NOTHING;
  
  -- Update request status
  UPDATE public.connection_requests SET status = 'accepted', updated_at = now() 
  WHERE id = request_id;
  
  -- Create notifications for both users
  INSERT INTO public.notifications (user_id, type, title, message, actor_id, target_type, target_id)
  VALUES 
    (req.sender_id, 'connection_accepted', 'Connection Accepted', 
     'Your connection request was accepted', req.receiver_id, 'connection', request_id);
END;
$$;


-- the policies exactly as they stand today
CREATE POLICY "Anyone can view published posts" ON public.posts FOR SELECT USING (is_published = true);
CREATE POLICY "Users can create their own posts" ON public.posts FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users can update their own posts" ON public.posts FOR UPDATE USING (auth.uid() = user_id);
CREATE POLICY "Users can delete their own posts" ON public.posts FOR DELETE USING (auth.uid() = user_id);
CREATE POLICY "Anyone can view published shorts" ON public.shorts FOR SELECT USING (is_published = true);
CREATE POLICY "Users can create their own shorts" ON public.shorts FOR INSERT WITH CHECK (auth.uid() = creator_id);
CREATE POLICY "Users can view their own saved posts" ON public.saved_posts FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Authenticated users can save posts" ON public.saved_posts FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users can unsave their posts" ON public.saved_posts FOR DELETE USING (auth.uid() = user_id);
CREATE POLICY "Anyone can view published ideas" ON public.ideas FOR SELECT USING (is_published = true);
CREATE POLICY "Users can create ideas" ON public.ideas FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users can view their connections" ON public.connections FOR SELECT USING (auth.uid() = user_a OR auth.uid() = user_b);
CREATE POLICY "Users can delete their connections" ON public.connections FOR DELETE USING (auth.uid() = user_a OR auth.uid() = user_b);
CREATE POLICY "Users can view their connection requests" ON public.connection_requests FOR SELECT USING (auth.uid() = sender_id OR auth.uid() = receiver_id);
CREATE POLICY "Authenticated users can send requests" ON public.connection_requests FOR INSERT WITH CHECK (auth.uid() = sender_id);
CREATE POLICY "Users can update their received requests" ON public.connection_requests FOR UPDATE USING (auth.uid() = receiver_id);
CREATE POLICY "Users can delete their requests" ON public.connection_requests FOR DELETE USING (auth.uid() = sender_id);


CREATE POLICY "Users can update own profile" ON public.profiles FOR UPDATE USING (auth.uid() = id);

-- the later migration that lets the Idea Hub save ideas (target_type: post | short | idea)
ALTER TABLE public.saved_posts DROP CONSTRAINT saved_posts_target_type_check;
ALTER TABLE public.saved_posts ADD CONSTRAINT saved_posts_target_type_check 
  CHECK (target_type = ANY (ARRAY['post'::text, 'short'::text, 'idea'::text]));

-- the old follow table (only for the read-only diagnostic's test)
CREATE TABLE public.follows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  follower_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  following_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(follower_id, following_id),
  CHECK (follower_id != following_id)
);
ALTER TABLE public.follows ENABLE ROW LEVEL SECURITY;
-- the follow table's original policies (copied from the real migration)
CREATE POLICY "Anyone can view follows" ON public.follows
  FOR SELECT USING (true);
CREATE POLICY "Authenticated users can follow" ON public.follows
  FOR INSERT WITH CHECK (auth.uid() = follower_id);
CREATE POLICY "Users can unfollow" ON public.follows
  FOR DELETE USING (auth.uid() = follower_id);

-- comments and mentions (copied from the real migrations) and the realtime publication
CREATE TABLE public.comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  target_type TEXT NOT NULL CHECK (target_type IN ('post', 'short')),
  target_id UUID NOT NULL,
  parent_id UUID REFERENCES public.comments(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  likes_count INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT now()
);
ALTER TABLE public.comments ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public.mentions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_type TEXT NOT NULL CHECK (source_type IN ('post', 'comment')),
  source_id UUID NOT NULL,
  mentioning_user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  mentioned_user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);
ALTER TABLE public.mentions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Anyone can view mentions" ON public.mentions FOR SELECT USING (true);
CREATE POLICY "Users can create their own mentions" ON public.mentions FOR INSERT WITH CHECK (auth.uid() = mentioning_user_id);
CREATE POLICY "Users can delete their own mentions" ON public.mentions FOR DELETE USING (auth.uid() = mentioning_user_id);
CREATE POLICY "Anyone can view comments" ON public.comments FOR SELECT USING (true);
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN CREATE PUBLICATION supabase_realtime; END IF; END $$;

-- what the signup trigger depends on (copied from the real username migration)
CREATE TABLE IF NOT EXISTS public.reserved_usernames (
  username text PRIMARY KEY
);
INSERT INTO public.reserved_usernames (username) VALUES
  ('admin'), ('administrator'), ('api'), ('app'), ('auth'), ('dashboard'),
  ('settings'), ('profile'), ('support'), ('help'), ('about'), ('contact'),
  ('privacy'), ('terms'), ('root'), ('null'), ('undefined'), ('contriver'),
  ('mentor'), ('mentors'), ('investor'), ('founder'), ('student'), ('system')
ON CONFLICT DO NOTHING;
CREATE UNIQUE INDEX IF NOT EXISTS profiles_username_lower_unique ON public.profiles (lower(username)) WHERE username IS NOT NULL;
CREATE OR REPLACE FUNCTION public.is_username_available(check_username text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  normalized text := lower(trim(check_username));
BEGIN
  IF normalized IS NULL OR length(normalized) < 3 OR length(normalized) > 30 THEN
    RETURN false;
  END IF;
  IF normalized !~ '^[a-z0-9](?:[a-z0-9._]{1,28})[a-z0-9]$' THEN
    RETURN false;
  END IF;
  IF EXISTS (SELECT 1 FROM public.reserved_usernames WHERE username = normalized) THEN
    RETURN false;
  END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE lower(username) = normalized) THEN
    RETURN false;
  END IF;
  RETURN true;
END;
$$;

-- reposts exactly as in the original migration (20260205124445), so the repost migration replaces them like it does for real
CREATE TABLE public.reposts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  original_post_id UUID REFERENCES public.posts(id) ON DELETE CASCADE,
  original_short_id UUID REFERENCES public.shorts(id) ON DELETE CASCADE,
  caption TEXT,
  created_at TIMESTAMPTZ DEFAULT now(),
  CHECK (original_post_id IS NOT NULL OR original_short_id IS NOT NULL)
);
ALTER TABLE public.reposts ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Anyone can view reposts" ON public.reposts FOR SELECT USING (true);
CREATE POLICY "Authenticated users can create reposts" ON public.reposts FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users can delete their reposts" ON public.reposts FOR DELETE USING (auth.uid() = user_id);
