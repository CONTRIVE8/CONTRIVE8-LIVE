-- Batch C stand-ins, copied from the real migrations (original, permissive policies included),
-- so the production-hardening migration is tested against the real starting point.
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS ban_reason text;
CREATE POLICY "Users can insert own profile" ON public.profiles FOR INSERT WITH CHECK (auth.uid() = id);

CREATE TABLE public.talents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
  title text NOT NULL, bio text, skills text[] NOT NULL DEFAULT '{}', experience_years integer,
  resume_url text, portfolio_url text,
  availability text DEFAULT 'available' CHECK (availability IN ('available', 'open', 'not_available')),
  preferred_work_type text[] DEFAULT '{}',
  expected_salary_min numeric(12,2), expected_salary_max numeric(12,2),
  is_featured boolean DEFAULT false, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now()
);
ALTER TABLE public.talents ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Anyone can view available talents" ON public.talents FOR SELECT USING (availability != 'not_available' OR auth.uid() = user_id);
CREATE POLICY "Users can manage their talent profile" ON public.talents FOR ALL USING (auth.uid() = user_id);
CREATE POLICY "Admins can view all talents" ON public.talents FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Admins can update talents" ON public.talents FOR UPDATE TO authenticated USING (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Admins can delete talents" ON public.talents FOR DELETE TO authenticated USING (public.has_role(auth.uid(), 'admin'));

-- hackathons / hackathon_saves: the REAL schema is loaded by rebuild.sh (see 'real HackRadar schema')

CREATE TABLE public.subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subscriber_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  creator_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now(), UNIQUE(subscriber_id, creator_id)
);
ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Anyone can view subscriptions" ON public.subscriptions FOR SELECT USING (true);
CREATE POLICY "Authenticated users can subscribe" ON public.subscriptions FOR INSERT WITH CHECK (auth.uid() = subscriber_id);
CREATE POLICY "Users can unsubscribe" ON public.subscriptions FOR DELETE USING (auth.uid() = subscriber_id);

CREATE TABLE public.likes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  target_type TEXT NOT NULL CHECK (target_type IN ('post', 'short', 'comment')),
  target_id UUID NOT NULL, created_at TIMESTAMPTZ DEFAULT now(), UNIQUE(user_id, target_type, target_id)
);
ALTER TABLE public.likes ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Anyone can view likes" ON public.likes FOR SELECT USING (true);
CREATE POLICY "Authenticated users can like" ON public.likes FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users can unlike" ON public.likes FOR DELETE USING (auth.uid() = user_id);
CREATE POLICY "Authenticated users can comment" ON public.comments FOR INSERT WITH CHECK (auth.uid() = user_id);

-- Supabase platform pieces HackRadar's schedules use (pg_cron, Vault, pg_net) - minimal stand-ins that RECORD what they are asked to do.
CREATE SCHEMA IF NOT EXISTS cron;
CREATE TABLE IF NOT EXISTS cron.job (jobid bigserial PRIMARY KEY, jobname text UNIQUE, schedule text, command text, active boolean DEFAULT true);
CREATE OR REPLACE FUNCTION cron.schedule(job_name text, schedule text, command text) RETURNS bigint LANGUAGE sql AS $$
  INSERT INTO cron.job (jobname, schedule, command) VALUES (job_name, schedule, command)
  ON CONFLICT (jobname) DO UPDATE SET schedule = EXCLUDED.schedule, command = EXCLUDED.command RETURNING jobid $$;
CREATE SCHEMA IF NOT EXISTS vault;
CREATE TABLE IF NOT EXISTS vault.decrypted_secrets (name text PRIMARY KEY, decrypted_secret text);
CREATE SCHEMA IF NOT EXISTS net;
CREATE TABLE IF NOT EXISTS net._calls (id bigserial PRIMARY KEY, url text, headers jsonb, body jsonb);
CREATE OR REPLACE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}', params jsonb DEFAULT '{}', headers jsonb DEFAULT '{}', timeout_milliseconds int DEFAULT 5000)
RETURNS bigint LANGUAGE sql AS $$ INSERT INTO net._calls (url, headers, body) VALUES (url, headers, body) RETURNING id $$;
