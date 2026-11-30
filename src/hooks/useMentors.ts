import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { applicationError, type DocRef } from "@/lib/mentorApplication";

interface Mentor {
  id: string;
  user_id: string;
  expertise: string[];
  bio: string | null;
  years_experience: number | null;
  linkedin_url: string | null;
  availability: string;
  rating: number;
  total_reviews: number;
  is_verified: boolean;
  verified_at: string | null;
  created_at: string;
}

export interface MentorApplication {
  id: string;
  user_id: string;
  expertise_areas: string[];
  years_experience: number;
  linkedin_url: string | null;
  bio: string;
  motivation: string;
  status: "pending" | "approved" | "rejected" | "suspended";
  admin_feedback: string | null;
  created_at: string;
  reviewed_at: string | null;
  updated_at?: string | null;
  // the fuller application (older applications have these empty)
  full_name?: string | null; headline?: string | null; organization?: string | null; job_title?: string | null; industry?: string | null; location?: string | null;
  professional_email?: string | null; links?: { label?: string; url: string }[]; skills?: string[]; industries?: string[];
  experience?: Record<string, string>[]; education?: Record<string, string>[]; certifications?: Record<string, string>[]; achievements?: string | null;
  audiences?: string[]; formats?: string[]; languages?: string[]; availability_notes?: string | null; outcomes?: string | null; approach?: string | null;
  documents?: DocRef[]; declaration_accepted_at?: string | null;
}

/**
 * The signed-in person's own mentor state: their application (with the reviewer's reason if it was declined) and their mentor profile.
 * The mentor directory, profiles, requests and sessions live in useMentorPlatform.ts and always come from the database:
 * there is no placeholder data here, so an empty or failing list is shown as exactly that.
 */
export function useMentors() {
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data: myApplication, isLoading: applicationLoading, isError: applicationError_ } = useQuery({
    queryKey: ["mentor-application", user?.id],
    queryFn: async () => {
      if (!user) return null;
      const { data, error } = await supabase
        .from("mentor_applications")
        .select("*")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return data as MentorApplication | null;
    },
    enabled: !!user,
    // While an application is waiting, notice the decision without a page reload.
    refetchInterval: (q) => (q.state.data?.status === "pending" ? 60_000 : false),
  });

  const { data: myMentorProfile } = useQuery({
    queryKey: ["my-mentor-profile", user?.id],
    queryFn: async () => {
      if (!user) return null;
      const { data, error } = await supabase.from("mentors").select("*").eq("user_id", user.id).maybeSingle();
      if (error) throw error;
      return data as Mentor | null;
    },
    enabled: !!user,
  });

  // The ONLY way an application is created: one validated, idempotent database function (it also tells the admins).
  // Nothing says "submitted" until the database has answered.
  const applyAsMentor = useMutation({
    mutationFn: async (payload: Record<string, unknown>) => {
      if (!user) throw new Error("Please sign in first");
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc("submit_mentor_application", { _payload: payload });
      if (error) throw error;
      return data as { id: string; status: string; created: boolean; submitted_at: string };
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["mentor-application"] });
      toast(res.created
        ? { title: "Application submitted", description: "The CONTRIVE8 team will review it. You'll be notified of the decision." }
        : { title: "Already submitted", description: "You already have an application waiting for review." });
    },
    onError: (error: Error) => {
      toast({ title: "Could not submit", description: applicationError(error), variant: "destructive" });
    },
  });

  return {
    myApplication,
    applicationLoading,
    applicationFailed: applicationError_,
    myMentorProfile,
    applyAsMentor,
    isMentor: !!myMentorProfile?.is_verified,
    hasApplied: !!myApplication,
    applicationStatus: myApplication?.status,
  };
}
