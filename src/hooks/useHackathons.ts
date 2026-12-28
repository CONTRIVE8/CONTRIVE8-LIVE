import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { LISTING_COLUMNS } from "@/hooks/useHackRadar";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any; // new HackRadar columns are newer than the generated types

export interface Hackathon {
  id: string;
  creator_id: string;
  title: string;
  description: string;
  organizer: string;
  status: "upcoming" | "live" | "completed";
  prize: string | null;
  start_date: string;
  end_date: string;
  registration_deadline: string | null;
  location: string | null;
  max_participants: number | null;
  tags: string[];
  is_verified: boolean;
  image_url: string | null;
  created_at: string;
  creator?: {
    id: string;
    full_name: string | null;
    avatar_url: string | null;
  };
  registrations_count?: number;
  is_registered?: boolean;
}

export interface HackathonRegistration {
  id: string;
  hackathon_id: string;
  user_id: string;
  team_name: string | null;
  status: string;
  created_at: string;
  hackathon?: Hackathon;
}

/** Add a hackathon to your own list inside CONTRIVE8. (This is NOT a registration with the organiser: that happens on their site.) */
export function useRegisterForHackathon() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { toast } = useToast();
  return useMutation({
    mutationFn: async ({ hackathonId, teamName }: { hackathonId: string; teamName?: string }) => {
      if (!user) throw new Error("Not authenticated");

      const { data, error } = await supabase
        .from("hackathon_registrations")
        .insert({
          hackathon_id: hackathonId,
          user_id: user.id,
          team_name: teamName || null,
        })
        .select()
        .single();

      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["hackathons"] });
      queryClient.invalidateQueries({ queryKey: ["hackathon-registrations"] });
      queryClient.invalidateQueries({ queryKey: ["hackradar"] });
      toast({
        title: "Added to your list",
        description: "It now shows under Registered. Remember to also register on the organiser's own page.",
      });
    },
    onError: (error) => {
      toast({
        variant: "destructive",
        title: "Registration failed",
        description: error.message,
      });
    },
  });
}

/** Just "my registrations" (the Registered tab) - without loading the whole hackathon list. Same key as useHackathons. */
export function useMyRegistrations() {
  const { user } = useAuth();
  const q = useQuery({
    queryKey: ["hackathon-registrations", user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await db
        .from("hackathon_registrations")
        .select(`*, hackathon:hackathons(id, title, organizer)`)
        .eq("user_id", user!.id)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data || []) as HackathonRegistration[];
    },
  });
  return { myRegistrations: q.data || [], isLoading: q.isLoading };
}

export function useHackathons(status?: string) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { toast } = useToast();

  const { data: hackathons, isLoading, error, refetch } = useQuery({
    queryKey: ["hackathons", status],
    queryFn: async () => {
      let query = db
        .from("hackathons")
        .select(`
          ${LISTING_COLUMNS},
          creator:profiles!hackathons_creator_id_fkey(id, full_name, avatar_url)
        `)
        .neq("lifecycle", "archived")
        .order("start_date", { ascending: true })
        .limit(300);

      if (status && status !== "all") {
        query = query.eq("status", status);
      }

      const { data, error } = await query;
      if (error) throw error;

      // Get registration counts and check if user is registered
      if (data && data.length > 0) {
        const hackathonIds = data.map(h => h.id);
        
        const { data: regCounts } = await supabase
          .from("hackathon_registrations")
          .select("hackathon_id")
          .in("hackathon_id", hackathonIds);

        const countMap = new Map<string, number>();
        regCounts?.forEach(r => {
          countMap.set(r.hackathon_id, (countMap.get(r.hackathon_id) || 0) + 1);
        });

        const userRegistrations = new Set<string>();
        if (user) {
          const { data: userRegs } = await supabase
            .from("hackathon_registrations")
            .select("hackathon_id")
            .eq("user_id", user.id)
            .in("hackathon_id", hackathonIds);
          
          userRegs?.forEach(r => userRegistrations.add(r.hackathon_id));
        }

        return data.map(h => ({
          ...h,
          registrations_count: countMap.get(h.id) || 0,
          is_registered: userRegistrations.has(h.id),
        })) as Hackathon[];
      }

      return data as Hackathon[];
    },
  });

  const { data: myRegistrations, isLoading: loadingRegistrations } = useQuery({
    queryKey: ["hackathon-registrations", user?.id],
    queryFn: async () => {
      if (!user) return [];

      const { data, error } = await supabase
        .from("hackathon_registrations")
        .select(`
          *,
          hackathon:hackathons(*)
        `)
        .eq("user_id", user.id)
        .order("created_at", { ascending: false });

      if (error) throw error;
      return data as HackathonRegistration[];
    },
    enabled: !!user,
  });

  const createHackathon = useMutation({
    mutationFn: async (hackathon: {
      title: string;
      description: string;
      organizer: string;
      prize?: string;
      start_date: string;
      end_date: string;
      registration_deadline?: string;
      location?: string;
      max_participants?: number;
      tags?: string[];
      image_url?: string;
    }) => {
      if (!user) throw new Error("Not authenticated");

      const { data, error } = await supabase
        .from("hackathons")
        .insert({
          creator_id: user.id,
          ...hackathon,
          is_verified: false,
        })
        .select()
        .single();

      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["hackathons"] });
      toast({
        title: "Hackathon submitted",
        description: "Your hackathon has been submitted for verification.",
      });
    },
    onError: (error) => {
      toast({
        variant: "destructive",
        title: "Error",
        description: error.message,
      });
    },
  });

  const registerForHackathon = useRegisterForHackathon();

  const withdrawRegistration = useMutation({
    mutationFn: async (hackathonId: string) => {
      if (!user) throw new Error("Not authenticated");

      const { error } = await supabase
        .from("hackathon_registrations")
        .delete()
        .eq("hackathon_id", hackathonId)
        .eq("user_id", user.id);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["hackathons"] });
      queryClient.invalidateQueries({ queryKey: ["hackathon-registrations"] });
      toast({
        title: "Withdrawn",
        description: "You have withdrawn from the hackathon.",
      });
    },
  });

  const verifyHackathon = useMutation({
    mutationFn: async (hackathonId: string) => {
      if (!user) throw new Error("Not authenticated");

      const { error } = await supabase
        .from("hackathons")
        .update({ is_verified: true, verified_by: user.id })
        .eq("id", hackathonId);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["hackathons"] });
      toast({
        title: "Hackathon verified",
        description: "The hackathon is now visible to all users.",
      });
    },
  });

  return {
    hackathons: hackathons ?? [],      // real data only: demo events with fake ids used to appear here when the table was empty
    myRegistrations: myRegistrations || [],
    isLoading,
    loadingRegistrations,
    error,
    refetch,
    createHackathon,
    registerForHackathon,
    withdrawRegistration,
    verifyHackathon,
  };
}
