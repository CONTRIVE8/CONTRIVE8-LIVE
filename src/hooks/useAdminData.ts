import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";

interface Profile {
  id: string;
  full_name: string | null;
  avatar_url: string | null;
  headline: string | null;
  is_mentor: boolean;
  created_at: string;
}

interface MentorApplication {
  id: string;
  user_id: string;
  expertise_areas: string[];
  years_experience: number;
  linkedin_url: string | null;
  bio: string;
  motivation: string;
  status: string;
  admin_feedback: string | null;
  created_at: string;
  reviewed_at: string | null;
  profile?: Profile;
}

// Mentor applications only. Everything else the admin panel needs lives in hooks/useAdmin.ts and goes through audited
// database functions; this hook no longer writes any table directly.
export function useAdminData() {
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  // Fetch pending mentor applications
  const { data: mentorApplications = [], isLoading: loadingApplications } = useQuery({
    queryKey: ["admin", "mentor-applications"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("mentor_applications")
        .select("*")
        .order("created_at", { ascending: false });

      if (error) throw error;

      // Fetch applicant profiles
      const userIds = data.map(a => a.user_id);
      const { data: profiles } = await supabase
        .from("profiles")
        .select("*")
        .in("id", userIds);

      const profileMap = new Map(profiles?.map(p => [p.id, p]) || []);

      return data.map(app => ({
        ...app,
        profile: profileMap.get(app.user_id),
      })) as MentorApplication[];
    },
    enabled: !!user,
  });

  // Approve / reject a mentor application. Everything happens in ONE database
  // transaction (admin check, status, mentor profile, flags, role, notification),
  // so a failure part-way can never leave a half-approved mentor behind.
  const approveMentorApplication = useMutation({
    mutationFn: async ({ applicationId, feedback }: { applicationId: string; feedback?: string }) => {
      const { error } = await (supabase as unknown as { rpc: (n: string, a?: object) => Promise<{ error: { message: string } | null }> }).rpc("admin_review_mentor_application", {
        _application_id: applicationId,
        _approve: true,
        _feedback: feedback?.trim() || null,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin"] });
      toast({ title: "Application approved", description: "The applicant is now a verified mentor." });
    },
    onError: (error: Error) => {
      toast({ title: "Could not approve", description: error.message, variant: "destructive" });
    },
  });

  const rejectMentorApplication = useMutation({
    mutationFn: async ({ applicationId, feedback }: { applicationId: string; feedback: string }) => {
      if (!feedback.trim()) throw new Error("Please give the applicant a reason.");
      const { error } = await (supabase as unknown as { rpc: (n: string, a?: object) => Promise<{ error: { message: string } | null }> }).rpc("admin_review_mentor_application", {
        _application_id: applicationId,
        _approve: false,
        _feedback: feedback.trim(),
      });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin"] });
      toast({ title: "Application declined", description: "The applicant was told why and can re-apply." });
    },
    onError: (error: Error) => {
      toast({ title: "Could not decline", description: error.message, variant: "destructive" });
    },
  });

  return {
    mentorApplications,
    loadingApplications,
    approveMentorApplication,
    rejectMentorApplication,
  };
}
