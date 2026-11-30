-- mentors / mentor_applications / mentor_stories exactly as in the original migration (tables + policies), so the mentor migration repairs the REAL starting point
CREATE TABLE public.mentors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
  expertise text[] NOT NULL DEFAULT '{}',
  bio text,
  years_experience integer,
  linkedin_url text,
  availability text DEFAULT 'available',
  rating numeric(3,2) DEFAULT 0,
  total_reviews integer DEFAULT 0,
  is_verified boolean DEFAULT false,
  verified_at timestamptz,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE TABLE public.mentor_applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  expertise_areas text[] NOT NULL,
  years_experience integer NOT NULL,
  linkedin_url text,
  bio text NOT NULL,
  motivation text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  admin_feedback text,
  reviewed_by uuid REFERENCES public.profiles(id),
  reviewed_at timestamptz,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE public.mentor_stories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mentor_id uuid NOT NULL REFERENCES public.mentors(id) ON DELETE CASCADE,
  title text NOT NULL,
  content text NOT NULL,
  story_type text NOT NULL CHECK (story_type IN ('success', 'failure', 'insight')),
  media_url text,
  likes_count integer DEFAULT 0,
  comments_count integer DEFAULT 0,
  is_published boolean DEFAULT true,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

-- Mentors
ALTER TABLE public.mentors ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Anyone can view verified mentors"
ON public.mentors FOR SELECT
USING (is_verified = true OR auth.uid() = user_id);

CREATE POLICY "Users can manage their mentor profile"
ON public.mentors FOR ALL
USING (auth.uid() = user_id);

-- Mentor Applications
ALTER TABLE public.mentor_applications ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view own applications"
ON public.mentor_applications FOR SELECT
USING (auth.uid() = user_id OR public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Users can create applications"
ON public.mentor_applications FOR INSERT
WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Admins can update applications"
ON public.mentor_applications FOR UPDATE
USING (public.has_role(auth.uid(), 'admin'));

-- Mentor Stories
ALTER TABLE public.mentor_stories ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Anyone can view published stories"
ON public.mentor_stories FOR SELECT
USING (is_published = true);

CREATE POLICY "Mentors can manage their stories"
ON public.mentor_stories FOR ALL
USING (EXISTS (
  SELECT 1 FROM public.mentors 
  WHERE mentors.id = mentor_stories.mentor_id 
  AND mentors.user_id = auth.uid()
));

