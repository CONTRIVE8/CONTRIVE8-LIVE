-- Admin-task stand-ins: startups + jobs, copied from the original migration so their policies are the production ones.
CREATE TABLE IF NOT EXISTS public.startups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  founder_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  name text NOT NULL,
  tagline text,
  description text NOT NULL,
  logo_url text,
  industry text NOT NULL,
  stage text NOT NULL CHECK (stage IN ('idea', 'mvp', 'growth', 'scaling')),
  founded_date date,
  website_url text,
  pitch_deck_url text,
  funding_status text DEFAULT 'bootstrapped',
  amount_raised numeric(15,2) DEFAULT 0,
  seeking_investment boolean DEFAULT false,
  investment_amount_sought numeric(15,2),
  user_count integer,
  revenue numeric(15,2),
  growth_rate text,
  is_verified boolean DEFAULT false,
  is_featured boolean DEFAULT false,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  posted_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  company_name text NOT NULL,
  company_logo_url text,
  title text NOT NULL,
  description text NOT NULL,
  requirements text,
  location text NOT NULL,
  work_type text NOT NULL CHECK (work_type IN ('remote', 'onsite', 'hybrid')),
  job_type text NOT NULL CHECK (job_type IN ('full-time', 'part-time', 'contract', 'internship')),
  salary_min numeric(12,2),
  salary_max numeric(12,2),
  salary_currency text DEFAULT 'USD',
  skills_required text[] DEFAULT '{}',
  experience_level text CHECK (experience_level IN ('entry', 'mid', 'senior', 'lead', 'executive')),
  is_active boolean DEFAULT true,
  applications_count integer DEFAULT 0,
  views_count integer DEFAULT 0,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);
ALTER TABLE public.startups ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Anyone can view startups" ON public.startups FOR SELECT USING (true);
CREATE POLICY "Founders can manage their startups" ON public.startups FOR ALL USING (auth.uid() = founder_id);
ALTER TABLE public.jobs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Anyone can view active jobs" ON public.jobs FOR SELECT USING (is_active = true);
CREATE POLICY "Recruiters can manage their jobs" ON public.jobs FOR ALL USING (auth.uid() = posted_by);
-- ai_settings, ai_usage_log, broadcast_messages: original definitions (20260603154832)
-- 1. ai_settings (singleton)
CREATE TABLE IF NOT EXISTS public.ai_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  singleton boolean NOT NULL DEFAULT true UNIQUE,
  validation_weights jsonb NOT NULL DEFAULT '{"demand":40,"feasibility":30,"innovation":20,"scalability":10}'::jsonb,
  match_weights jsonb NOT NULL DEFAULT '{"mentor":{"skill":50,"domain":30,"experience":20},"investor":{"industry":50,"stage":30,"funding":20},"idea":{"similarity_threshold":75}}'::jsonb,
  modules_enabled jsonb NOT NULL DEFAULT '{"validation":true,"strategy":true,"chat":true,"match":true}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
GRANT SELECT ON public.ai_settings TO authenticated;
GRANT ALL ON public.ai_settings TO service_role;
ALTER TABLE public.ai_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Authenticated read settings" ON public.ai_settings FOR SELECT TO authenticated USING (true);
CREATE POLICY "Admins manage settings" ON public.ai_settings FOR ALL TO authenticated
  USING (public.has_role(auth.uid(),'admin'))
  WITH CHECK (public.has_role(auth.uid(),'admin'));

INSERT INTO public.ai_settings (singleton) VALUES (true) ON CONFLICT DO NOTHING;

-- 2. ai_usage_log
CREATE TABLE IF NOT EXISTS public.ai_usage_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid,
  module text NOT NULL,
  tokens_in integer NOT NULL DEFAULT 0,
  tokens_out integer NOT NULL DEFAULT 0,
  latency_ms integer NOT NULL DEFAULT 0,
  cache_hit boolean NOT NULL DEFAULT false,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.ai_usage_log TO authenticated;
GRANT ALL ON public.ai_usage_log TO service_role;
ALTER TABLE public.ai_usage_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins read usage" ON public.ai_usage_log FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(),'admin'));
CREATE INDEX IF NOT EXISTS ai_usage_log_created_idx ON public.ai_usage_log (created_at DESC);
CREATE INDEX IF NOT EXISTS ai_usage_log_module_idx ON public.ai_usage_log (module, created_at DESC);

-- 3. platform_insights
-- 5. broadcast_messages
CREATE TABLE IF NOT EXISTS public.broadcast_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_id uuid NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  target_roles text[] NOT NULL DEFAULT '{}',
  recipients_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT ON public.broadcast_messages TO authenticated;
GRANT ALL ON public.broadcast_messages TO service_role;
ALTER TABLE public.broadcast_messages ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins read broadcasts" ON public.broadcast_messages FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(),'admin'));
CREATE POLICY "Admins create broadcasts" ON public.broadcast_messages FOR INSERT TO authenticated
  WITH CHECK (public.has_role(auth.uid(),'admin') AND sender_id = auth.uid());

-- =========================================================
-- Realtime: add tables to supabase_realtime publication
-- admin policies that exist in production (20260308124727, 20260308162418)
CREATE POLICY "Admins can delete startups" ON public.startups FOR DELETE TO authenticated USING (has_role(auth.uid(), 'admin'::app_role));
CREATE POLICY "Admins can view all jobs" ON public.jobs FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Admins can update jobs" ON public.jobs FOR UPDATE TO authenticated USING (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Admins can delete jobs" ON public.jobs FOR DELETE TO authenticated USING (public.has_role(auth.uid(), 'admin'));
-- admin moderation policies that exist in production (20260308124727)
CREATE POLICY "Admins can update posts" ON public.posts FOR UPDATE TO authenticated USING (has_role(auth.uid(), 'admin'::app_role));
CREATE POLICY "Admins can delete posts" ON public.posts FOR DELETE TO authenticated USING (has_role(auth.uid(), 'admin'::app_role));
CREATE POLICY "Admins can update ideas" ON public.ideas FOR UPDATE TO authenticated USING (has_role(auth.uid(), 'admin'::app_role));
CREATE POLICY "Admins can delete ideas" ON public.ideas FOR DELETE TO authenticated USING (has_role(auth.uid(), 'admin'::app_role));
CREATE POLICY "Admins can update shorts" ON public.shorts FOR UPDATE TO authenticated USING (has_role(auth.uid(), 'admin'::app_role));
CREATE POLICY "Admins can delete shorts" ON public.shorts FOR DELETE TO authenticated USING (has_role(auth.uid(), 'admin'::app_role));
