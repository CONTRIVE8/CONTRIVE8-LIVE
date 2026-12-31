export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.1"
  }
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          extensions?: Json
          operationName?: string
          query?: string
          variables?: Json
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      ai_cache: {
        Row: {
          action: string
          created_at: string
          expires_at: string
          input: Json
          key: string
          model: string | null
          output: Json
        }
        Insert: {
          action: string
          created_at?: string
          expires_at?: string
          input?: Json
          key: string
          model?: string | null
          output?: Json
        }
        Update: {
          action?: string
          created_at?: string
          expires_at?: string
          input?: Json
          key?: string
          model?: string | null
          output?: Json
        }
        Relationships: []
      }
      ai_chat_sessions: {
        Row: {
          created_at: string | null
          id: string
          messages: Json
          session_type: string
          title: string | null
          updated_at: string | null
          user_id: string
        }
        Insert: {
          created_at?: string | null
          id?: string
          messages?: Json
          session_type: string
          title?: string | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          created_at?: string | null
          id?: string
          messages?: Json
          session_type?: string
          title?: string | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_chat_sessions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_context_memory: {
        Row: {
          data: Json
          id: string
          last_score: number | null
          last_stage: string | null
          role: string
          summary: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          data?: Json
          id?: string
          last_score?: number | null
          last_stage?: string | null
          role?: string
          summary?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          data?: Json
          id?: string
          last_score?: number | null
          last_stage?: string | null
          role?: string
          summary?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      ai_conversations: {
        Row: {
          created_at: string
          id: string
          is_favorite: boolean
          is_pinned: boolean
          is_shared: boolean
          module_type: string
          share_slug: string | null
          title: string
          updated_at: string
          user_id: string
          project_id: string | null
          workspace_id: string | null
        }
        Insert: {
          created_at?: string
          id?: string
          is_favorite?: boolean
          is_pinned?: boolean
          is_shared?: boolean
          module_type: string
          share_slug?: string | null
          title?: string
          updated_at?: string
          user_id: string
          project_id?: string | null
          workspace_id?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          is_favorite?: boolean
          is_pinned?: boolean
          is_shared?: boolean
          module_type?: string
          share_slug?: string | null
          title?: string
          updated_at?: string
          user_id?: string
          project_id?: string | null
          workspace_id?: string | null
        }
        Relationships: []
      }
      ai_projects: {
        Row: {
          id: string
          user_id: string
          name: string
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          user_id: string
          name: string
          created_at?: string
          updated_at?: string
        }
        Update: {
          name?: string
        }
        Relationships: []
      }
      ai_settings: {
        Row: {
          id: string
          match_weights: Json
          modules_enabled: Json
          singleton: boolean
          updated_at: string
          updated_by: string | null
          validation_weights: Json
        }
        Insert: {
          id?: string
          match_weights?: Json
          modules_enabled?: Json
          singleton?: boolean
          updated_at?: string
          updated_by?: string | null
          validation_weights?: Json
        }
        Update: {
          id?: string
          match_weights?: Json
          modules_enabled?: Json
          singleton?: boolean
          updated_at?: string
          updated_by?: string | null
          validation_weights?: Json
        }
        Relationships: []
      }
      ai_tasks: {
        Row: {
          answers: Json
          conversation_id: string | null
          created_at: string
          error: string | null
          id: string
          module_type: string
          original_request: string
          result: Json | null
          status: string
          task_type: string
          updated_at: string
          user_id: string
          workspace_id: string | null
        }
        Insert: {
          answers?: Json
          conversation_id?: string | null
          created_at?: string
          error?: string | null
          id?: string
          module_type: string
          original_request?: string
          result?: Json | null
          status?: string
          task_type: string
          updated_at?: string
          user_id: string
          workspace_id?: string | null
        }
        Update: {
          answers?: Json
          conversation_id?: string | null
          created_at?: string
          error?: string | null
          id?: string
          module_type?: string
          original_request?: string
          result?: Json | null
          status?: string
          task_type?: string
          updated_at?: string
          user_id?: string
          workspace_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ai_tasks_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "ai_conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_tasks_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "idea_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_usage_log: {
        Row: {
          cache_hit: boolean
          created_at: string
          id: string
          latency_ms: number
          metadata: Json
          module: string
          tokens_in: number
          tokens_out: number
          user_id: string | null
        }
        Insert: {
          cache_hit?: boolean
          created_at?: string
          id?: string
          latency_ms?: number
          metadata?: Json
          module: string
          tokens_in?: number
          tokens_out?: number
          user_id?: string | null
        }
        Update: {
          cache_hit?: boolean
          created_at?: string
          id?: string
          latency_ms?: number
          metadata?: Json
          module?: string
          tokens_in?: number
          tokens_out?: number
          user_id?: string | null
        }
        Relationships: []
      }
      appearance_settings: {
        Row: {
          accent: string
          animations: boolean
          density: string
          theme: string
          updated_at: string
          user_id: string
        }
        Insert: {
          accent?: string
          animations?: boolean
          density?: string
          theme?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          accent?: string
          animations?: boolean
          density?: string
          theme?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      broadcast_messages: {
        Row: {
          body: string
          created_at: string
          id: string
          recipients_count: number
          sender_id: string
          target_roles: string[]
          title: string
        }
        Insert: {
          body: string
          created_at?: string
          id?: string
          recipients_count?: number
          sender_id: string
          target_roles?: string[]
          title: string
        }
        Update: {
          body?: string
          created_at?: string
          id?: string
          recipients_count?: number
          sender_id?: string
          target_roles?: string[]
          title?: string
        }
        Relationships: []
      }
      chat_message_embeddings: {
        Row: {
          content: string
          created_at: string
          embedding: string
          id: string
          role: string
          session_id: string | null
          user_id: string
        }
        Insert: {
          content: string
          created_at?: string
          embedding: string
          id?: string
          role: string
          session_id?: string | null
          user_id: string
        }
        Update: {
          content?: string
          created_at?: string
          embedding?: string
          id?: string
          role?: string
          session_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "chat_message_embeddings_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "ai_chat_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chat_message_embeddings_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      comments: {
        Row: {
          content: string
          created_at: string | null
          id: string
          likes_count: number | null
          parent_id: string | null
          target_id: string
          target_type: string
          user_id: string
        }
        Insert: {
          content: string
          created_at?: string | null
          id?: string
          likes_count?: number | null
          parent_id?: string | null
          target_id: string
          target_type: string
          user_id: string
        }
        Update: {
          content?: string
          created_at?: string | null
          id?: string
          likes_count?: number | null
          parent_id?: string | null
          target_id?: string
          target_type?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "comments_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "comments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comments_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      connection_requests: {
        Row: {
          created_at: string | null
          id: string
          message: string | null
          receiver_id: string
          sender_id: string
          status: string
          updated_at: string | null
        }
        Insert: {
          created_at?: string | null
          id?: string
          message?: string | null
          receiver_id: string
          sender_id: string
          status?: string
          updated_at?: string | null
        }
        Update: {
          created_at?: string | null
          id?: string
          message?: string | null
          receiver_id?: string
          sender_id?: string
          status?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "connection_requests_receiver_id_fkey"
            columns: ["receiver_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "connection_requests_sender_id_fkey"
            columns: ["sender_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      connections: {
        Row: {
          connection_type: string
          created_at: string | null
          id: string
          user_a: string
          user_b: string
        }
        Insert: {
          connection_type?: string
          created_at?: string | null
          id?: string
          user_a: string
          user_b: string
        }
        Update: {
          connection_type?: string
          created_at?: string | null
          id?: string
          user_a?: string
          user_b?: string
        }
        Relationships: [
          {
            foreignKeyName: "connections_user_a_fkey"
            columns: ["user_a"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "connections_user_b_fkey"
            columns: ["user_b"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      content_reports: {
        Row: {
          content_id: string
          content_type: string
          created_at: string | null
          description: string | null
          id: string
          reason: string
          reporter_id: string
          resolution: string | null
          resolved_at: string | null
          reviewed_by: string | null
          status: string
        }
        Insert: {
          content_id: string
          content_type: string
          created_at?: string | null
          description?: string | null
          id?: string
          reason: string
          reporter_id: string
          resolution?: string | null
          resolved_at?: string | null
          reviewed_by?: string | null
          status?: string
        }
        Update: {
          content_id?: string
          content_type?: string
          created_at?: string | null
          description?: string | null
          id?: string
          reason?: string
          reporter_id?: string
          resolution?: string | null
          resolved_at?: string | null
          reviewed_by?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "content_reports_reporter_id_fkey"
            columns: ["reporter_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "content_reports_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      conversation_member_prefs: {
        Row: {
          cleared_at: string | null
          conversation_id: string
          muted_until: string | null
          updated_at: string | null
          user_id: string
        }
        Insert: {
          cleared_at?: string | null
          conversation_id: string
          muted_until?: string | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          cleared_at?: string | null
          conversation_id?: string
          muted_until?: string | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "conversation_member_prefs_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversation_member_prefs_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      conversation_messages: {
        Row: {
          content: string
          conversation_id: string
          created_at: string
          id: string
          metadata: Json
          role: string
        }
        Insert: {
          content: string
          conversation_id: string
          created_at?: string
          id?: string
          metadata?: Json
          role: string
        }
        Update: {
          content?: string
          conversation_id?: string
          created_at?: string
          id?: string
          metadata?: Json
          role?: string
        }
        Relationships: [
          {
            foreignKeyName: "conversation_messages_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "ai_conversations"
            referencedColumns: ["id"]
          },
        ]
      }
      conversation_participants: {
        Row: {
          conversation_id: string
          created_at: string | null
          id: string
          is_accepted: boolean
          last_read_at: string | null
          member_tag: string | null
          role: string
          user_id: string
        }
        Insert: {
          conversation_id: string
          created_at?: string | null
          id?: string
          is_accepted?: boolean
          last_read_at?: string | null
          member_tag?: string | null
          role?: string
          user_id: string
        }
        Update: {
          conversation_id?: string
          created_at?: string | null
          id?: string
          is_accepted?: boolean
          last_read_at?: string | null
          member_tag?: string | null
          role?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "conversation_participants_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversation_participants_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      conversations: {
        Row: {
          avatar_url: string | null
          created_at: string | null
          created_by: string | null
          description: string | null
          id: string
          is_group: boolean
          members_can_edit_info: boolean
          name: string | null
          only_admins_can_send: boolean
          updated_at: string | null
        }
        Insert: {
          avatar_url?: string | null
          created_at?: string | null
          created_by?: string | null
          description?: string | null
          id?: string
          is_group?: boolean
          members_can_edit_info?: boolean
          name?: string | null
          only_admins_can_send?: boolean
          updated_at?: string | null
        }
        Update: {
          avatar_url?: string | null
          created_at?: string | null
          created_by?: string | null
          description?: string | null
          id?: string
          is_group?: boolean
          members_can_edit_info?: boolean
          name?: string | null
          only_admins_can_send?: boolean
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "conversations_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      follows: {
        Row: {
          created_at: string | null
          follower_id: string
          following_id: string
          id: string
        }
        Insert: {
          created_at?: string | null
          follower_id: string
          following_id: string
          id?: string
        }
        Update: {
          created_at?: string | null
          follower_id?: string
          following_id?: string
          id?: string
        }
        Relationships: [
          {
            foreignKeyName: "follows_follower_id_fkey"
            columns: ["follower_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "follows_following_id_fkey"
            columns: ["following_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      group_events: {
        Row: {
          actor_id: string | null
          conversation_id: string
          created_at: string
          event_type: string
          id: string
          metadata: Json
          target_user_id: string | null
        }
        Insert: {
          actor_id?: string | null
          conversation_id: string
          created_at?: string
          event_type: string
          id?: string
          metadata?: Json
          target_user_id?: string | null
        }
        Update: {
          actor_id?: string | null
          conversation_id?: string
          created_at?: string
          event_type?: string
          id?: string
          metadata?: Json
          target_user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "group_events_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_events_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_events_target_user_id_fkey"
            columns: ["target_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      hackathon_alerts: {
        Row: {
          alert_type: string
          created_at: string
          fire_at: string
          hackathon_id: string
          id: string
          sent_at: string | null
          user_id: string
          window_hours: number
        }
        Insert: {
          alert_type?: string
          created_at?: string
          fire_at: string
          hackathon_id: string
          id?: string
          sent_at?: string | null
          user_id: string
          window_hours?: number
        }
        Update: {
          alert_type?: string
          created_at?: string
          fire_at?: string
          hackathon_id?: string
          id?: string
          sent_at?: string | null
          user_id?: string
          window_hours?: number
        }
        Relationships: [
          {
            foreignKeyName: "hackathon_alerts_hackathon_id_fkey"
            columns: ["hackathon_id"]
            isOneToOne: false
            referencedRelation: "hackathons"
            referencedColumns: ["id"]
          },
        ]
      }
      hackathon_events: {
        Row: {
          channel: string
          created_at: string
          event_day: string
          hackathon_id: string
          id: string
          kind: string
          user_id: string
        }
        Insert: {
          channel?: string
          created_at?: string
          event_day?: string
          hackathon_id: string
          id?: string
          kind: string
          user_id: string
        }
        Update: {
          channel?: string
          created_at?: string
          event_day?: string
          hackathon_id?: string
          id?: string
          kind?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "hackathon_events_hackathon_id_fkey"
            columns: ["hackathon_id"]
            isOneToOne: false
            referencedRelation: "hackathons"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "hackathon_events_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      hackathon_ingestion_runs: {
        Row: {
          ai_classified: number | null
          ai_failed: number | null
          duration_ms: number | null
          error: string | null
          error_details: Json | null
          finished_at: string | null
          id: string
          inserted_count: number | null
          notes: string | null
          records_seen: number | null
          skipped_count: number | null
          source_slug: string
          stale_marked: number | null
          started_at: string
          status: string
          trigger: string | null
          triggered_by: string | null
          updated_count: number | null
        }
        Insert: {
          ai_classified?: number | null
          ai_failed?: number | null
          duration_ms?: number | null
          error?: string | null
          error_details?: Json | null
          finished_at?: string | null
          id?: string
          inserted_count?: number | null
          notes?: string | null
          records_seen?: number | null
          skipped_count?: number | null
          source_slug: string
          stale_marked?: number | null
          started_at?: string
          status?: string
          trigger?: string | null
          triggered_by?: string | null
          updated_count?: number | null
        }
        Update: {
          ai_classified?: number | null
          ai_failed?: number | null
          duration_ms?: number | null
          error?: string | null
          error_details?: Json | null
          finished_at?: string | null
          id?: string
          inserted_count?: number | null
          notes?: string | null
          records_seen?: number | null
          skipped_count?: number | null
          source_slug?: string
          stale_marked?: number | null
          started_at?: string
          status?: string
          trigger?: string | null
          triggered_by?: string | null
          updated_count?: number | null
        }
        Relationships: []
      }
      hackathon_registrations: {
        Row: {
          created_at: string | null
          hackathon_id: string
          id: string
          status: string | null
          team_name: string | null
          user_id: string
        }
        Insert: {
          created_at?: string | null
          hackathon_id: string
          id?: string
          status?: string | null
          team_name?: string | null
          user_id: string
        }
        Update: {
          created_at?: string | null
          hackathon_id?: string
          id?: string
          status?: string | null
          team_name?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "hackathon_registrations_hackathon_id_fkey"
            columns: ["hackathon_id"]
            isOneToOne: false
            referencedRelation: "hackathons"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "hackathon_registrations_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      hackathon_saves: {
        Row: {
          created_at: string
          hackathon_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          hackathon_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          hackathon_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "hackathon_saves_hackathon_id_fkey"
            columns: ["hackathon_id"]
            isOneToOne: false
            referencedRelation: "hackathons"
            referencedColumns: ["id"]
          },
        ]
      }
      hackathon_sources: {
        Row: {
          base_url: string | null
          config: Json
          created_at: string
          display_name: string
          id: string
          is_active: boolean
          last_run_at: string | null
          last_status: string | null
          slug: string
          type: string
          updated_at: string
        }
        Insert: {
          base_url?: string | null
          config?: Json
          created_at?: string
          display_name: string
          id?: string
          is_active?: boolean
          last_run_at?: string | null
          last_status?: string | null
          slug: string
          type: string
          updated_at?: string
        }
        Update: {
          base_url?: string | null
          config?: Json
          created_at?: string
          display_name?: string
          id?: string
          is_active?: boolean
          last_run_at?: string | null
          last_status?: string | null
          slug?: string
          type?: string
          updated_at?: string
        }
        Relationships: []
      }
      hackathon_team_applications: {
        Row: {
          applicant_id: string
          created_at: string
          id: string
          message: string | null
          role: string | null
          status: string
          team_id: string
          updated_at: string
        }
        Insert: {
          applicant_id: string
          created_at?: string
          id?: string
          message?: string | null
          role?: string | null
          status?: string
          team_id: string
          updated_at?: string
        }
        Update: {
          applicant_id?: string
          created_at?: string
          id?: string
          message?: string | null
          role?: string | null
          status?: string
          team_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "hackathon_team_applications_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "hackathon_teams"
            referencedColumns: ["id"]
          },
        ]
      }
      hackathon_team_invites: {
        Row: {
          created_at: string
          id: string
          invitee_id: string
          inviter_id: string
          message: string | null
          role: string | null
          status: string
          team_id: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          invitee_id: string
          inviter_id: string
          message?: string | null
          role?: string | null
          status?: string
          team_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          invitee_id?: string
          inviter_id?: string
          message?: string | null
          role?: string | null
          status?: string
          team_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "hackathon_team_invites_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "hackathon_teams"
            referencedColumns: ["id"]
          },
        ]
      }
      hackathon_team_members: {
        Row: {
          joined_at: string
          role: string | null
          status: string
          team_id: string
          user_id: string
        }
        Insert: {
          joined_at?: string
          role?: string | null
          status?: string
          team_id: string
          user_id: string
        }
        Update: {
          joined_at?: string
          role?: string | null
          status?: string
          team_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "hackathon_team_members_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "hackathon_teams"
            referencedColumns: ["id"]
          },
        ]
      }
      hackathon_teammate_posts: {
        Row: {
          availability: string | null
          created_at: string
          hackathon_id: string
          headline: string
          id: string
          looking_for_skills: string[] | null
          message: string | null
          role_preference: string | null
          status: string
          team_id: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          availability?: string | null
          created_at?: string
          hackathon_id: string
          headline: string
          id?: string
          looking_for_skills?: string[] | null
          message?: string | null
          role_preference?: string | null
          status?: string
          team_id?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          availability?: string | null
          created_at?: string
          hackathon_id?: string
          headline?: string
          id?: string
          looking_for_skills?: string[] | null
          message?: string | null
          role_preference?: string | null
          status?: string
          team_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "hackathon_teammate_posts_hackathon_id_fkey"
            columns: ["hackathon_id"]
            isOneToOne: false
            referencedRelation: "hackathons"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "hackathon_teammate_posts_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "hackathon_teams"
            referencedColumns: ["id"]
          },
        ]
      }
      hackathon_teams: {
        Row: {
          created_at: string
          description: string | null
          hackathon_id: string
          id: string
          is_open: boolean | null
          looking_for: string[] | null
          max_size: number | null
          name: string
          owner_id: string
          pitch: string | null
          required_skills: string[] | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          description?: string | null
          hackathon_id: string
          id?: string
          is_open?: boolean | null
          looking_for?: string[] | null
          max_size?: number | null
          name: string
          owner_id: string
          pitch?: string | null
          required_skills?: string[] | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          hackathon_id?: string
          id?: string
          is_open?: boolean | null
          looking_for?: string[] | null
          max_size?: number | null
          name?: string
          owner_id?: string
          pitch?: string | null
          required_skills?: string[] | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "hackathon_teams_hackathon_id_fkey"
            columns: ["hackathon_id"]
            isOneToOne: false
            referencedRelation: "hackathons"
            referencedColumns: ["id"]
          },
        ]
      }
      hackathon_watchlist_items: {
        Row: {
          created_at: string
          hackathon_id: string
          watchlist_id: string
        }
        Insert: {
          created_at?: string
          hackathon_id: string
          watchlist_id: string
        }
        Update: {
          created_at?: string
          hackathon_id?: string
          watchlist_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "hackathon_watchlist_items_hackathon_id_fkey"
            columns: ["hackathon_id"]
            isOneToOne: false
            referencedRelation: "hackathons"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "hackathon_watchlist_items_watchlist_id_fkey"
            columns: ["watchlist_id"]
            isOneToOne: false
            referencedRelation: "hackathon_watchlists"
            referencedColumns: ["id"]
          },
        ]
      }
      hackathon_watchlists: {
        Row: {
          created_at: string
          id: string
          name: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          name: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          user_id?: string
        }
        Relationships: []
      }
      hackathons: {
        Row: {
          ai_classified_at: string | null
          ai_meta: Json | null
          allows_solo: boolean | null
          city: string | null
          country: string | null
          created_at: string | null
          creator_id: string | null
          currency: string | null
          dedupe_hash: string | null
          description: string
          difficulty: string | null
          eligibility: string[] | null
          end_date: string
          external_id: string | null
          external_url: string | null
          first_seen_at: string | null
          id: string
          image_url: string | null
          is_beginner_friendly: boolean | null
          is_student_only: boolean | null
          is_verified: boolean | null
          last_seen_at: string | null
          lifecycle: string
          location: string | null
          max_participants: number | null
          missing_checked_at: string | null
          missing_runs: number
          mode: string
          organizer: string
          popularity_score: number | null
          popularity_updated_at: string | null
          prize: string | null
          prize_pool_inr: number | null
          prize_pool_text: string | null
          raw: Json | null
          register_clicks_count: number
          registration_deadline: string | null
          registration_url: string | null
          saves_count: number | null
          score_breakdown: Json | null
          search_tsv: unknown
          searchable_text: string | null
          shares_count: number
          source_missing_since: string | null
          source_slug: string
          start_date: string
          status: string
          tags: string[] | null
          team_size_max: number | null
          team_size_min: number | null
          themes: string[]
          title: string
          updated_at: string | null
          verified_by: string | null
          views_count: number | null
          website_url: string | null
        }
        Insert: {
          ai_classified_at?: string | null
          ai_meta?: Json | null
          allows_solo?: boolean | null
          city?: string | null
          country?: string | null
          created_at?: string | null
          creator_id?: string | null
          currency?: string | null
          dedupe_hash?: string | null
          description: string
          difficulty?: string | null
          eligibility?: string[] | null
          end_date: string
          external_id?: string | null
          external_url?: string | null
          first_seen_at?: string | null
          id?: string
          image_url?: string | null
          is_beginner_friendly?: boolean | null
          is_student_only?: boolean | null
          is_verified?: boolean | null
          last_seen_at?: string | null
          lifecycle?: string
          location?: string | null
          max_participants?: number | null
          missing_checked_at?: string | null
          missing_runs?: number
          mode?: string
          organizer: string
          popularity_score?: number | null
          popularity_updated_at?: string | null
          prize?: string | null
          prize_pool_inr?: number | null
          prize_pool_text?: string | null
          raw?: Json | null
          register_clicks_count?: number
          registration_deadline?: string | null
          registration_url?: string | null
          saves_count?: number | null
          score_breakdown?: Json | null
          search_tsv?: unknown
          searchable_text?: string | null
          shares_count?: number
          source_missing_since?: string | null
          source_slug?: string
          start_date: string
          status?: string
          tags?: string[] | null
          team_size_max?: number | null
          team_size_min?: number | null
          themes?: string[]
          title: string
          updated_at?: string | null
          verified_by?: string | null
          views_count?: number | null
          website_url?: string | null
        }
        Update: {
          ai_classified_at?: string | null
          ai_meta?: Json | null
          allows_solo?: boolean | null
          city?: string | null
          country?: string | null
          created_at?: string | null
          creator_id?: string | null
          currency?: string | null
          dedupe_hash?: string | null
          description?: string
          difficulty?: string | null
          eligibility?: string[] | null
          end_date?: string
          external_id?: string | null
          external_url?: string | null
          first_seen_at?: string | null
          id?: string
          image_url?: string | null
          is_beginner_friendly?: boolean | null
          is_student_only?: boolean | null
          is_verified?: boolean | null
          last_seen_at?: string | null
          lifecycle?: string
          location?: string | null
          max_participants?: number | null
          missing_checked_at?: string | null
          missing_runs?: number
          mode?: string
          organizer?: string
          popularity_score?: number | null
          popularity_updated_at?: string | null
          prize?: string | null
          prize_pool_inr?: number | null
          prize_pool_text?: string | null
          raw?: Json | null
          register_clicks_count?: number
          registration_deadline?: string | null
          registration_url?: string | null
          saves_count?: number | null
          score_breakdown?: Json | null
          search_tsv?: unknown
          searchable_text?: string | null
          shares_count?: number
          source_missing_since?: string | null
          source_slug?: string
          start_date?: string
          status?: string
          tags?: string[] | null
          team_size_max?: number | null
          team_size_min?: number | null
          themes?: string[]
          title?: string
          updated_at?: string | null
          verified_by?: string | null
          views_count?: number | null
          website_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "hackathons_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "hackathons_verified_by_fkey"
            columns: ["verified_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      hackradar_digest_log: {
        Row: {
          sent_at: string
          user_id: string
          week_start: string
        }
        Insert: {
          sent_at?: string
          user_id: string
          week_start: string
        }
        Update: {
          sent_at?: string
          user_id?: string
          week_start?: string
        }
        Relationships: []
      }
      hackradar_job_log: {
        Row: {
          detail: Json | null
          id: number
          job: string
          ok: boolean
          ran_at: string
        }
        Insert: {
          detail?: Json | null
          id?: number
          job: string
          ok: boolean
          ran_at?: string
        }
        Update: {
          detail?: Json | null
          id?: number
          job?: string
          ok?: boolean
          ran_at?: string
        }
        Relationships: []
      }
      hackradar_preferences: {
        Row: {
          city: string | null
          created_at: string
          has_completed_review: boolean | null
          interests: string[] | null
          max_distance_km: number | null
          notify_deadline_hours: number[] | null
          notify_new_match: boolean | null
          preferred_mode: string | null
          preferred_team_size: string | null
          skill_level: string | null
          updated_at: string
          user_id: string
          weekly_digest: boolean | null
        }
        Insert: {
          city?: string | null
          created_at?: string
          has_completed_review?: boolean | null
          interests?: string[] | null
          max_distance_km?: number | null
          notify_deadline_hours?: number[] | null
          notify_new_match?: boolean | null
          preferred_mode?: string | null
          preferred_team_size?: string | null
          skill_level?: string | null
          updated_at?: string
          user_id: string
          weekly_digest?: boolean | null
        }
        Update: {
          city?: string | null
          created_at?: string
          has_completed_review?: boolean | null
          interests?: string[] | null
          max_distance_km?: number | null
          notify_deadline_hours?: number[] | null
          notify_new_match?: boolean | null
          preferred_mode?: string | null
          preferred_team_size?: string | null
          skill_level?: string | null
          updated_at?: string
          user_id?: string
          weekly_digest?: boolean | null
        }
        Relationships: []
      }
      idea_details: {
        Row: {
          created_at: string | null
          data: Json
          id: string
          section: string
          updated_at: string | null
          workspace_id: string
        }
        Insert: {
          created_at?: string | null
          data?: Json
          id?: string
          section: string
          updated_at?: string | null
          workspace_id: string
        }
        Update: {
          created_at?: string | null
          data?: Json
          id?: string
          section?: string
          updated_at?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "idea_details_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "idea_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      idea_documents: {
        Row: {
          storage_path: string | null
          created_at: string | null
          file_size: number | null
          file_type: string | null
          file_url: string
          id: string
          name: string
          user_id: string
          workspace_id: string
        }
        Insert: {
          created_at?: string | null
          file_size?: number | null
          file_type?: string | null
          file_url: string
          id?: string
          name: string
          user_id: string
          workspace_id: string
        }
        Update: {
          created_at?: string | null
          file_size?: number | null
          file_type?: string | null
          file_url?: string
          id?: string
          name?: string
          user_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "idea_documents_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "idea_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      idea_feedback: {
        Row: {
          content: string
          created_at: string | null
          feedback_type: string
          id: string
          user_id: string
          workspace_id: string
        }
        Insert: {
          content: string
          created_at?: string | null
          feedback_type?: string
          id?: string
          user_id: string
          workspace_id: string
        }
        Update: {
          content?: string
          created_at?: string | null
          feedback_type?: string
          id?: string
          user_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "idea_feedback_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "idea_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      idea_notes: {
        Row: {
          content: string
          created_at: string
          id: string
          title: string
          updated_at: string
          user_id: string
          workspace_id: string
        }
        Insert: {
          content?: string
          created_at?: string
          id?: string
          title?: string
          updated_at?: string
          user_id: string
          workspace_id: string
        }
        Update: {
          content?: string
          created_at?: string
          id?: string
          title?: string
          updated_at?: string
          user_id?: string
          workspace_id?: string
        }
        Relationships: []
      }
      idea_tasks: {
        Row: {
          completed_at: string | null
          completed_by: string | null
          updated_by: string | null
          created_at: string | null
          description: string | null
          due_date: string | null
          id: string
          priority: string
          status: string
          title: string
          updated_at: string | null
          user_id: string
          workspace_id: string
        }
        Insert: {
          created_at?: string | null
          description?: string | null
          due_date?: string | null
          id?: string
          priority?: string
          status?: string
          title: string
          updated_at?: string | null
          user_id: string
          workspace_id: string
        }
        Update: {
          created_at?: string | null
          description?: string | null
          due_date?: string | null
          id?: string
          priority?: string
          status?: string
          title?: string
          updated_at?: string | null
          user_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "idea_tasks_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "idea_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      idea_validations: {
        Row: {
          breakdown: Json
          confidence: number
          created_at: string | null
          id: string
          overall_score: number
          risk_level: string
          suggestions: Json | null
          user_id: string
          version_id: string | null
          workspace_id: string
        }
        Insert: {
          breakdown?: Json
          confidence?: number
          created_at?: string | null
          id?: string
          overall_score?: number
          risk_level?: string
          suggestions?: Json | null
          user_id: string
          version_id?: string | null
          workspace_id: string
        }
        Update: {
          breakdown?: Json
          confidence?: number
          created_at?: string | null
          id?: string
          overall_score?: number
          risk_level?: string
          suggestions?: Json | null
          user_id?: string
          version_id?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "idea_validations_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "idea_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      idea_versions: {
        Row: {
          breakdown: Json
          confidence: number
          created_at: string
          diff_from_prev: Json | null
          id: string
          idea_snapshot: Json
          risk: string
          score: number
          user_id: string
          version: number
          workspace_id: string
        }
        Insert: {
          breakdown?: Json
          confidence?: number
          created_at?: string
          diff_from_prev?: Json | null
          id?: string
          idea_snapshot?: Json
          risk?: string
          score?: number
          user_id: string
          version?: number
          workspace_id: string
        }
        Update: {
          breakdown?: Json
          confidence?: number
          created_at?: string
          diff_from_prev?: Json | null
          id?: string
          idea_snapshot?: Json
          risk?: string
          score?: number
          user_id?: string
          version?: number
          workspace_id?: string
        }
        Relationships: []
      }
      idea_votes: {
        Row: {
          created_at: string | null
          id: string
          idea_id: string
          user_id: string
          vote_type: string
        }
        Insert: {
          created_at?: string | null
          id?: string
          idea_id: string
          user_id: string
          vote_type: string
        }
        Update: {
          created_at?: string | null
          id?: string
          idea_id?: string
          user_id?: string
          vote_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "idea_votes_idea_id_fkey"
            columns: ["idea_id"]
            isOneToOne: false
            referencedRelation: "ideas"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "idea_votes_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      idea_workspaces: {
        Row: {
          created_at: string | null
          domain: string
          health_score: number | null
          id: string
          idea_name: string
          one_liner: string | null
          progress_percent: number
          stage: string
          updated_at: string | null
          user_id: string
        }
        Insert: {
          created_at?: string | null
          domain?: string
          health_score?: number | null
          id?: string
          idea_name: string
          one_liner?: string | null
          progress_percent?: number
          stage?: string
          updated_at?: string | null
          user_id: string
        }
        Update: {
          created_at?: string | null
          domain?: string
          health_score?: number | null
          id?: string
          idea_name?: string
          one_liner?: string | null
          progress_percent?: number
          stage?: string
          updated_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      ideas: {
        Row: {
          comments_count: number | null
          created_at: string | null
          description: string
          domain: string
          id: string
          is_ai_generated: boolean | null
          is_published: boolean | null
          problem_statement: string | null
          solution: string | null
          target_market: string | null
          title: string
          updated_at: string | null
          user_id: string
          votes_count: number | null
        }
        Insert: {
          comments_count?: number | null
          created_at?: string | null
          description: string
          domain: string
          id?: string
          is_ai_generated?: boolean | null
          is_published?: boolean | null
          problem_statement?: string | null
          solution?: string | null
          target_market?: string | null
          title: string
          updated_at?: string | null
          user_id: string
          votes_count?: number | null
        }
        Update: {
          comments_count?: number | null
          created_at?: string | null
          description?: string
          domain?: string
          id?: string
          is_ai_generated?: boolean | null
          is_published?: boolean | null
          problem_statement?: string | null
          solution?: string | null
          target_market?: string | null
          title?: string
          updated_at?: string | null
          user_id?: string
          votes_count?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "ideas_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      investor_matches: {
        Row: {
          created_at: string | null
          id: string
          investor_id: string
          match_score: number
          user_id: string
          workspace_id: string
        }
        Insert: {
          created_at?: string | null
          id?: string
          investor_id: string
          match_score?: number
          user_id: string
          workspace_id: string
        }
        Update: {
          created_at?: string | null
          id?: string
          investor_id?: string
          match_score?: number
          user_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "investor_matches_investor_id_fkey"
            columns: ["investor_id"]
            isOneToOne: false
            referencedRelation: "investors"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "investor_matches_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "idea_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      investors: {
        Row: {
          avatar_url: string | null
          bio: string | null
          created_at: string | null
          firm: string | null
          focus_domains: string[] | null
          id: string
          location: string | null
          name: string
          past_investments: Json | null
          stage_preference: string[] | null
          ticket_size_max: number | null
          ticket_size_min: number | null
          user_id: string | null
        }
        Insert: {
          avatar_url?: string | null
          bio?: string | null
          created_at?: string | null
          firm?: string | null
          focus_domains?: string[] | null
          id?: string
          location?: string | null
          name: string
          past_investments?: Json | null
          stage_preference?: string[] | null
          ticket_size_max?: number | null
          ticket_size_min?: number | null
          user_id?: string | null
        }
        Update: {
          avatar_url?: string | null
          bio?: string | null
          created_at?: string | null
          firm?: string | null
          focus_domains?: string[] | null
          id?: string
          location?: string | null
          name?: string
          past_investments?: Json | null
          stage_preference?: string[] | null
          ticket_size_max?: number | null
          ticket_size_min?: number | null
          user_id?: string | null
        }
        Relationships: []
      }
      job_applications: {
        Row: {
          applicant_id: string
          cover_letter: string | null
          created_at: string | null
          id: string
          job_id: string
          resume_url: string | null
          status: string
          updated_at: string | null
        }
        Insert: {
          applicant_id: string
          cover_letter?: string | null
          created_at?: string | null
          id?: string
          job_id: string
          resume_url?: string | null
          status?: string
          updated_at?: string | null
        }
        Update: {
          applicant_id?: string
          cover_letter?: string | null
          created_at?: string | null
          id?: string
          job_id?: string
          resume_url?: string | null
          status?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "job_applications_applicant_id_fkey"
            columns: ["applicant_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_applications_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      jobs: {
        Row: {
          applications_count: number | null
          company_logo_url: string | null
          company_name: string
          created_at: string | null
          description: string
          experience_level: string | null
          id: string
          is_active: boolean | null
          job_type: string
          location: string
          posted_by: string
          requirements: string | null
          salary_currency: string | null
          salary_max: number | null
          salary_min: number | null
          skills_required: string[] | null
          title: string
          updated_at: string | null
          views_count: number | null
          work_type: string
        }
        Insert: {
          applications_count?: number | null
          company_logo_url?: string | null
          company_name: string
          created_at?: string | null
          description: string
          experience_level?: string | null
          id?: string
          is_active?: boolean | null
          job_type: string
          location: string
          posted_by: string
          requirements?: string | null
          salary_currency?: string | null
          salary_max?: number | null
          salary_min?: number | null
          skills_required?: string[] | null
          title: string
          updated_at?: string | null
          views_count?: number | null
          work_type: string
        }
        Update: {
          applications_count?: number | null
          company_logo_url?: string | null
          company_name?: string
          created_at?: string | null
          description?: string
          experience_level?: string | null
          id?: string
          is_active?: boolean | null
          job_type?: string
          location?: string
          posted_by?: string
          requirements?: string | null
          salary_currency?: string | null
          salary_max?: number | null
          salary_min?: number | null
          skills_required?: string[] | null
          title?: string
          updated_at?: string | null
          views_count?: number | null
          work_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "jobs_posted_by_fkey"
            columns: ["posted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      learning_attempts: {
        Row: {
          answers: Json | null
          content_id: string
          expires_at: string | null
          id: string
          max_score: number | null
          passed: boolean | null
          percent: number | null
          question_ids: string[]
          review: Json | null
          score: number | null
          started_at: string
          submitted_at: string | null
          timed_out: boolean
          user_id: string
        }
        Insert: {
          answers?: Json | null
          content_id: string
          expires_at?: string | null
          id?: string
          max_score?: number | null
          passed?: boolean | null
          percent?: number | null
          question_ids?: string[]
          review?: Json | null
          score?: number | null
          started_at?: string
          submitted_at?: string | null
          timed_out?: boolean
          user_id: string
        }
        Update: {
          answers?: Json | null
          content_id?: string
          expires_at?: string | null
          id?: string
          max_score?: number | null
          passed?: boolean | null
          percent?: number | null
          question_ids?: string[]
          review?: Json | null
          score?: number | null
          started_at?: string
          submitted_at?: string | null
          timed_out?: boolean
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "learning_attempts_content_id_fkey"
            columns: ["content_id"]
            isOneToOne: false
            referencedRelation: "learning_content"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "learning_attempts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      learning_categories: {
        Row: {
          created_at: string
          description: string | null
          id: string
          is_active: boolean
          name: string
          slug: string
          sort_order: number
        }
        Insert: {
          created_at?: string
          description?: string | null
          id?: string
          is_active?: boolean
          name: string
          slug: string
          sort_order?: number
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: string
          is_active?: boolean
          name?: string
          slug?: string
          sort_order?: number
        }
        Relationships: []
      }
      learning_certificates: {
        Row: {
          code: string
          content_id: string
          id: string
          issued_at: string
          kind: string
          score_percent: number | null
          title: string
          user_id: string
        }
        Insert: {
          code?: string
          content_id: string
          id?: string
          issued_at?: string
          kind: string
          score_percent?: number | null
          title: string
          user_id: string
        }
        Update: {
          code?: string
          content_id?: string
          id?: string
          issued_at?: string
          kind?: string
          score_percent?: number | null
          title?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "learning_certificates_content_id_fkey"
            columns: ["content_id"]
            isOneToOne: false
            referencedRelation: "learning_content"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "learning_certificates_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      learning_content: {
        Row: {
          allow_comments: boolean
          allow_download: boolean
          body: string | null
          captions_path: string | null
          category_id: string | null
          comments_count: number
          completions_count: number
          created_at: string
          creator_id: string
          data: Json
          deleted_at: string | null
          description: string
          difficulty: string | null
          duration_minutes: number | null
          external_url: string | null
          id: string
          is_featured: boolean
          is_pinned: boolean
          likes_count: number
          max_attempts: number | null
          media_path: string | null
          moderated_at: string | null
          moderated_by: string | null
          moderation_reason: string | null
          moderation_status: string
          page_count: number | null
          passing_percent: number
          published_at: string | null
          saves_count: number
          search_text: string
          skills: string[]
          status: string
          thumbnail_path: string | null
          time_limit_minutes: number | null
          title: string
          topics: string[]
          transcript: string | null
          type: string
          updated_at: string
          views_count: number
          visibility: string
        }
        Insert: {
          allow_comments?: boolean
          allow_download?: boolean
          body?: string | null
          captions_path?: string | null
          category_id?: string | null
          comments_count?: number
          completions_count?: number
          created_at?: string
          creator_id: string
          data?: Json
          deleted_at?: string | null
          description?: string
          difficulty?: string | null
          duration_minutes?: number | null
          external_url?: string | null
          id?: string
          is_featured?: boolean
          is_pinned?: boolean
          likes_count?: number
          max_attempts?: number | null
          media_path?: string | null
          moderated_at?: string | null
          moderated_by?: string | null
          moderation_reason?: string | null
          moderation_status?: string
          page_count?: number | null
          passing_percent?: number
          published_at?: string | null
          saves_count?: number
          search_text?: string
          skills?: string[]
          status?: string
          thumbnail_path?: string | null
          time_limit_minutes?: number | null
          title: string
          topics?: string[]
          transcript?: string | null
          type: string
          updated_at?: string
          views_count?: number
          visibility?: string
        }
        Update: {
          allow_comments?: boolean
          allow_download?: boolean
          body?: string | null
          captions_path?: string | null
          category_id?: string | null
          comments_count?: number
          completions_count?: number
          created_at?: string
          creator_id?: string
          data?: Json
          deleted_at?: string | null
          description?: string
          difficulty?: string | null
          duration_minutes?: number | null
          external_url?: string | null
          id?: string
          is_featured?: boolean
          is_pinned?: boolean
          likes_count?: number
          max_attempts?: number | null
          media_path?: string | null
          moderated_at?: string | null
          moderated_by?: string | null
          moderation_reason?: string | null
          moderation_status?: string
          page_count?: number | null
          passing_percent?: number
          published_at?: string | null
          saves_count?: number
          search_text?: string
          skills?: string[]
          status?: string
          thumbnail_path?: string | null
          time_limit_minutes?: number | null
          title?: string
          topics?: string[]
          transcript?: string | null
          type?: string
          updated_at?: string
          views_count?: number
          visibility?: string
        }
        Relationships: [
          {
            foreignKeyName: "learning_content_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "learning_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "learning_content_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "learning_content_moderated_by_fkey"
            columns: ["moderated_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      learning_history: {
        Row: {
          action: string
          content_id: string
          created_at: string
          detail: Json
          id: string
          user_id: string
        }
        Insert: {
          action: string
          content_id: string
          created_at?: string
          detail?: Json
          id?: string
          user_id: string
        }
        Update: {
          action?: string
          content_id?: string
          created_at?: string
          detail?: Json
          id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "learning_history_content_id_fkey"
            columns: ["content_id"]
            isOneToOne: false
            referencedRelation: "learning_content"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "learning_history_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      learning_links: {
        Row: {
          child_id: string
          is_required: boolean
          parent_id: string
          position: number
          section: string | null
        }
        Insert: {
          child_id: string
          is_required?: boolean
          parent_id: string
          position?: number
          section?: string | null
        }
        Update: {
          child_id?: string
          is_required?: boolean
          parent_id?: string
          position?: number
          section?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "learning_links_child_id_fkey"
            columns: ["child_id"]
            isOneToOne: false
            referencedRelation: "learning_content"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "learning_links_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "learning_content"
            referencedColumns: ["id"]
          },
        ]
      }
      learning_moderation_log: {
        Row: {
          action: string
          actor_id: string | null
          content_id: string
          created_at: string
          id: string
          reason: string | null
        }
        Insert: {
          action: string
          actor_id?: string | null
          content_id: string
          created_at?: string
          id?: string
          reason?: string | null
        }
        Update: {
          action?: string
          actor_id?: string | null
          content_id?: string
          created_at?: string
          id?: string
          reason?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "learning_moderation_log_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "learning_moderation_log_content_id_fkey"
            columns: ["content_id"]
            isOneToOne: false
            referencedRelation: "learning_content"
            referencedColumns: ["id"]
          },
        ]
      }
      learning_progress: {
        Row: {
          completed_at: string | null
          content_id: string
          first_opened_at: string
          last_opened_at: string
          percent: number
          position_seconds: number
          status: string
          user_id: string
        }
        Insert: {
          completed_at?: string | null
          content_id: string
          first_opened_at?: string
          last_opened_at?: string
          percent?: number
          position_seconds?: number
          status?: string
          user_id: string
        }
        Update: {
          completed_at?: string | null
          content_id?: string
          first_opened_at?: string
          last_opened_at?: string
          percent?: number
          position_seconds?: number
          status?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "learning_progress_content_id_fkey"
            columns: ["content_id"]
            isOneToOne: false
            referencedRelation: "learning_content"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "learning_progress_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      learning_question_keys: {
        Row: {
          accepted: string[]
          correct: Json
          explanation: string | null
          question_id: string
        }
        Insert: {
          accepted?: string[]
          correct?: Json
          explanation?: string | null
          question_id: string
        }
        Update: {
          accepted?: string[]
          correct?: Json
          explanation?: string | null
          question_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "learning_question_keys_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: true
            referencedRelation: "learning_questions"
            referencedColumns: ["id"]
          },
        ]
      }
      learning_questions: {
        Row: {
          content_id: string
          created_at: string
          id: string
          kind: string
          options: Json
          points: number
          position: number
          prompt: string
          section: string | null
        }
        Insert: {
          content_id: string
          created_at?: string
          id?: string
          kind: string
          options?: Json
          points?: number
          position?: number
          prompt: string
          section?: string | null
        }
        Update: {
          content_id?: string
          created_at?: string
          id?: string
          kind?: string
          options?: Json
          points?: number
          position?: number
          prompt?: string
          section?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "learning_questions_content_id_fkey"
            columns: ["content_id"]
            isOneToOne: false
            referencedRelation: "learning_content"
            referencedColumns: ["id"]
          },
        ]
      }
      learning_saves: {
        Row: {
          content_id: string
          created_at: string
          user_id: string
        }
        Insert: {
          content_id: string
          created_at?: string
          user_id: string
        }
        Update: {
          content_id?: string
          created_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "learning_saves_content_id_fkey"
            columns: ["content_id"]
            isOneToOne: false
            referencedRelation: "learning_content"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "learning_saves_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      learning_submissions: {
        Row: {
          body: string
          content_id: string
          created_at: string
          feedback: string | null
          file_path: string | null
          id: string
          links: string[]
          reviewed_at: string | null
          reviewer_id: string | null
          status: string
          updated_at: string
          user_id: string
        }
        Insert: {
          body?: string
          content_id: string
          created_at?: string
          feedback?: string | null
          file_path?: string | null
          id?: string
          links?: string[]
          reviewed_at?: string | null
          reviewer_id?: string | null
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          body?: string
          content_id?: string
          created_at?: string
          feedback?: string | null
          file_path?: string | null
          id?: string
          links?: string[]
          reviewed_at?: string | null
          reviewer_id?: string | null
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "learning_submissions_content_id_fkey"
            columns: ["content_id"]
            isOneToOne: false
            referencedRelation: "learning_content"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "learning_submissions_reviewer_id_fkey"
            columns: ["reviewer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "learning_submissions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      learning_tracks: {
        Row: {
          created_at: string | null
          description: string | null
          id: string
          lessons: Json
          level: string
          title: string
        }
        Insert: {
          created_at?: string | null
          description?: string | null
          id?: string
          lessons?: Json
          level?: string
          title: string
        }
        Update: {
          created_at?: string | null
          description?: string | null
          id?: string
          lessons?: Json
          level?: string
          title?: string
        }
        Relationships: []
      }
      learning_views: {
        Row: {
          content_id: string
          day: string
          user_id: string
        }
        Insert: {
          content_id: string
          day?: string
          user_id: string
        }
        Update: {
          content_id?: string
          day?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "learning_views_content_id_fkey"
            columns: ["content_id"]
            isOneToOne: false
            referencedRelation: "learning_content"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "learning_views_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      likes: {
        Row: {
          created_at: string | null
          id: string
          target_id: string
          target_type: string
          user_id: string
        }
        Insert: {
          created_at?: string | null
          id?: string
          target_id: string
          target_type: string
          user_id: string
        }
        Update: {
          created_at?: string | null
          id?: string
          target_id?: string
          target_type?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "likes_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      match_scores: {
        Row: {
          breakdown: Json
          computed_at: string
          id: string
          score: number
          target_id: string
          target_type: string
          user_id: string
        }
        Insert: {
          breakdown?: Json
          computed_at?: string
          id?: string
          score?: number
          target_id: string
          target_type: string
          user_id: string
        }
        Update: {
          breakdown?: Json
          computed_at?: string
          id?: string
          score?: number
          target_id?: string
          target_type?: string
          user_id?: string
        }
        Relationships: []
      }
      mentions: {
        Row: {
          created_at: string | null
          id: string
          mentioned_user_id: string
          mentioning_user_id: string
          source_id: string
          source_type: string
        }
        Insert: {
          created_at?: string | null
          id?: string
          mentioned_user_id: string
          mentioning_user_id: string
          source_id: string
          source_type: string
        }
        Update: {
          created_at?: string | null
          id?: string
          mentioned_user_id?: string
          mentioning_user_id?: string
          source_id?: string
          source_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "mentions_mentioned_user_id_fkey"
            columns: ["mentioned_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mentions_mentioning_user_id_fkey"
            columns: ["mentioning_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      mentor_applications: {
        Row: {
          admin_feedback: string | null
          bio: string
          created_at: string | null
          expertise_areas: string[]
          id: string
          linkedin_url: string | null
          motivation: string
          reviewed_at: string | null
          reviewed_by: string | null
          status: string
          user_id: string
          years_experience: number
        }
        Insert: {
          admin_feedback?: string | null
          bio: string
          created_at?: string | null
          expertise_areas: string[]
          id?: string
          linkedin_url?: string | null
          motivation: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          user_id: string
          years_experience: number
        }
        Update: {
          admin_feedback?: string | null
          bio?: string
          created_at?: string | null
          expertise_areas?: string[]
          id?: string
          linkedin_url?: string | null
          motivation?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          user_id?: string
          years_experience?: number
        }
        Relationships: [
          {
            foreignKeyName: "mentor_applications_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mentor_applications_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      mentor_availability: {
        Row: {
          end_minute: number
          id: string
          mentor_id: string
          start_minute: number
          weekday: number
        }
        Insert: {
          end_minute: number
          id?: string
          mentor_id: string
          start_minute: number
          weekday: number
        }
        Update: {
          end_minute?: number
          id?: string
          mentor_id?: string
          start_minute?: number
          weekday?: number
        }
        Relationships: [
          {
            foreignKeyName: "mentor_availability_mentor_id_fkey"
            columns: ["mentor_id"]
            isOneToOne: false
            referencedRelation: "mentors"
            referencedColumns: ["id"]
          },
        ]
      }
      mentor_blocks: {
        Row: {
          blocked_user_id: string
          created_at: string
          mentor_user_id: string
          reason: string | null
        }
        Insert: {
          blocked_user_id: string
          created_at?: string
          mentor_user_id: string
          reason?: string | null
        }
        Update: {
          blocked_user_id?: string
          created_at?: string
          mentor_user_id?: string
          reason?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "mentor_blocks_blocked_user_id_fkey"
            columns: ["blocked_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mentor_blocks_mentor_user_id_fkey"
            columns: ["mentor_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      mentor_feedback: {
        Row: {
          action_items: Json
          challenges: string | null
          created_at: string
          id: string
          mentee_id: string
          mentor_id: string
          mentorship_id: string | null
          next_goals: string | null
          progress: string | null
          session_id: string | null
          strengths: string | null
          updated_at: string
        }
        Insert: {
          action_items?: Json
          challenges?: string | null
          created_at?: string
          id?: string
          mentee_id: string
          mentor_id: string
          mentorship_id?: string | null
          next_goals?: string | null
          progress?: string | null
          session_id?: string | null
          strengths?: string | null
          updated_at?: string
        }
        Update: {
          action_items?: Json
          challenges?: string | null
          created_at?: string
          id?: string
          mentee_id?: string
          mentor_id?: string
          mentorship_id?: string | null
          next_goals?: string | null
          progress?: string | null
          session_id?: string | null
          strengths?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "mentor_feedback_mentee_id_fkey"
            columns: ["mentee_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mentor_feedback_mentor_id_fkey"
            columns: ["mentor_id"]
            isOneToOne: false
            referencedRelation: "mentors"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mentor_feedback_mentorship_id_fkey"
            columns: ["mentorship_id"]
            isOneToOne: false
            referencedRelation: "mentorships"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mentor_feedback_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "mentor_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      mentor_notes: {
        Row: {
          created_at: string
          feedback_id: string | null
          id: string
          mentee_id: string
          mentor_id: string
          note: string
        }
        Insert: {
          created_at?: string
          feedback_id?: string | null
          id?: string
          mentee_id: string
          mentor_id: string
          note: string
        }
        Update: {
          created_at?: string
          feedback_id?: string | null
          id?: string
          mentee_id?: string
          mentor_id?: string
          note?: string
        }
        Relationships: [
          {
            foreignKeyName: "mentor_notes_feedback_id_fkey"
            columns: ["feedback_id"]
            isOneToOne: false
            referencedRelation: "mentor_feedback"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mentor_notes_mentee_id_fkey"
            columns: ["mentee_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mentor_notes_mentor_id_fkey"
            columns: ["mentor_id"]
            isOneToOne: false
            referencedRelation: "mentors"
            referencedColumns: ["id"]
          },
        ]
      }
      mentor_requests: {
        Row: {
          area: string | null
          created_at: string
          id: string
          intent: string
          kind: string
          links: string[]
          mentor_id: string
          mentorship_id: string | null
          message: string
          preferred_format: string | null
          project: string | null
          requester_id: string
          responded_at: string | null
          response: string | null
          status: string
          subject: string
          updated_at: string
        }
        Insert: {
          area?: string | null
          created_at?: string
          id?: string
          intent?: string
          kind: string
          links?: string[]
          mentor_id: string
          mentorship_id?: string | null
          message: string
          preferred_format?: string | null
          project?: string | null
          requester_id: string
          responded_at?: string | null
          response?: string | null
          status?: string
          subject: string
          updated_at?: string
        }
        Update: {
          area?: string | null
          created_at?: string
          id?: string
          intent?: string
          kind?: string
          links?: string[]
          mentor_id?: string
          mentorship_id?: string | null
          message?: string
          preferred_format?: string | null
          project?: string | null
          requester_id?: string
          responded_at?: string | null
          response?: string | null
          status?: string
          subject?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "mentor_requests_mentor_id_fkey"
            columns: ["mentor_id"]
            isOneToOne: false
            referencedRelation: "mentors"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mentor_requests_mentorship_fk"
            columns: ["mentorship_id"]
            isOneToOne: false
            referencedRelation: "mentorships"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mentor_requests_requester_id_fkey"
            columns: ["requester_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      mentor_resource_shares: {
        Row: {
          mentee_id: string
          resource_id: string
          shared_at: string
        }
        Insert: {
          mentee_id: string
          resource_id: string
          shared_at?: string
        }
        Update: {
          mentee_id?: string
          resource_id?: string
          shared_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "mentor_resource_shares_mentee_id_fkey"
            columns: ["mentee_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mentor_resource_shares_resource_id_fkey"
            columns: ["resource_id"]
            isOneToOne: false
            referencedRelation: "mentor_resources"
            referencedColumns: ["id"]
          },
        ]
      }
      mentor_resources: {
        Row: {
          created_at: string
          description: string | null
          file_name: string | null
          id: string
          kind: string
          mentor_id: string
          mime_type: string | null
          size_bytes: number | null
          storage_path: string | null
          title: string
          updated_at: string
          url: string | null
        }
        Insert: {
          created_at?: string
          description?: string | null
          file_name?: string | null
          id?: string
          kind: string
          mentor_id: string
          mime_type?: string | null
          size_bytes?: number | null
          storage_path?: string | null
          title: string
          updated_at?: string
          url?: string | null
        }
        Update: {
          created_at?: string
          description?: string | null
          file_name?: string | null
          id?: string
          kind?: string
          mentor_id?: string
          mime_type?: string | null
          size_bytes?: number | null
          storage_path?: string | null
          title?: string
          updated_at?: string
          url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "mentor_resources_mentor_id_fkey"
            columns: ["mentor_id"]
            isOneToOne: false
            referencedRelation: "mentors"
            referencedColumns: ["id"]
          },
        ]
      }
      mentor_reviews: {
        Row: {
          body: string | null
          created_at: string
          hidden_reason: string | null
          id: string
          is_hidden: boolean
          mentor_id: string
          rating: number
          reviewer_id: string
          session_id: string
        }
        Insert: {
          body?: string | null
          created_at?: string
          hidden_reason?: string | null
          id?: string
          is_hidden?: boolean
          mentor_id: string
          rating: number
          reviewer_id: string
          session_id: string
        }
        Update: {
          body?: string | null
          created_at?: string
          hidden_reason?: string | null
          id?: string
          is_hidden?: boolean
          mentor_id?: string
          rating?: number
          reviewer_id?: string
          session_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mentor_reviews_mentor_id_fkey"
            columns: ["mentor_id"]
            isOneToOne: false
            referencedRelation: "mentors"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mentor_reviews_reviewer_id_fkey"
            columns: ["reviewer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mentor_reviews_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "mentor_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      mentor_session_events: {
        Row: {
          at: string
          detail: Json
          event: string
          id: number
          session_id: string
          user_id: string | null
        }
        Insert: {
          at?: string
          detail?: Json
          event: string
          id?: number
          session_id: string
          user_id?: string | null
        }
        Update: {
          at?: string
          detail?: Json
          event?: string
          id?: number
          session_id?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "mentor_session_events_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "mentor_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mentor_session_events_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      mentor_session_messages: {
        Row: {
          body: string
          created_at: string
          id: string
          sender_id: string
          session_id: string
        }
        Insert: {
          body: string
          created_at?: string
          id?: string
          sender_id: string
          session_id: string
        }
        Update: {
          body?: string
          created_at?: string
          id?: string
          sender_id?: string
          session_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mentor_session_messages_sender_id_fkey"
            columns: ["sender_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mentor_session_messages_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "mentor_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      mentor_session_participants: {
        Row: {
          admitted: boolean
          created_at: string
          invited_by: string | null
          role: string
          session_id: string
          status: string
          updated_at: string
          user_id: string
        }
        Insert: {
          admitted?: boolean
          created_at?: string
          invited_by?: string | null
          role?: string
          session_id: string
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          admitted?: boolean
          created_at?: string
          invited_by?: string | null
          role?: string
          session_id?: string
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mentor_session_participants_invited_by_fkey"
            columns: ["invited_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mentor_session_participants_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "mentor_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mentor_session_participants_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      mentor_sessions: {
        Row: {
          agenda: string | null
          allow_invites: boolean
          cancel_reason: string | null
          cancelled_by: string | null
          capacity: number
          created_at: string
          created_by: string
          decision_note: string | null
          ended_at: string | null
          ends_at: string
          format: string
          id: string
          meeting_room: string | null
          mentor_id: string
          mentorship_id: string | null
          participants_can_share: boolean
          started_at: string | null
          starts_at: string
          status: string
          timezone: string
          title: string
          updated_at: string
          waiting_room: boolean
        }
        Insert: {
          agenda?: string | null
          allow_invites?: boolean
          cancel_reason?: string | null
          cancelled_by?: string | null
          capacity?: number
          created_at?: string
          created_by: string
          decision_note?: string | null
          ended_at?: string | null
          ends_at: string
          format?: string
          id?: string
          meeting_room?: string | null
          mentor_id: string
          mentorship_id?: string | null
          participants_can_share?: boolean
          started_at?: string | null
          starts_at: string
          status?: string
          timezone?: string
          title: string
          updated_at?: string
          waiting_room?: boolean
        }
        Update: {
          agenda?: string | null
          allow_invites?: boolean
          cancel_reason?: string | null
          cancelled_by?: string | null
          capacity?: number
          created_at?: string
          created_by?: string
          decision_note?: string | null
          ended_at?: string | null
          ends_at?: string
          format?: string
          id?: string
          meeting_room?: string | null
          mentor_id?: string
          mentorship_id?: string | null
          participants_can_share?: boolean
          started_at?: string | null
          starts_at?: string
          status?: string
          timezone?: string
          title?: string
          updated_at?: string
          waiting_room?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "mentor_sessions_cancelled_by_fkey"
            columns: ["cancelled_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mentor_sessions_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mentor_sessions_mentor_id_fkey"
            columns: ["mentor_id"]
            isOneToOne: false
            referencedRelation: "mentors"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mentor_sessions_mentorship_id_fkey"
            columns: ["mentorship_id"]
            isOneToOne: false
            referencedRelation: "mentorships"
            referencedColumns: ["id"]
          },
        ]
      }
      mentor_stories: {
        Row: {
          comments_count: number | null
          content: string
          created_at: string | null
          id: string
          is_published: boolean | null
          likes_count: number | null
          media_url: string | null
          mentor_id: string
          story_type: string
          title: string
          updated_at: string | null
        }
        Insert: {
          comments_count?: number | null
          content: string
          created_at?: string | null
          id?: string
          is_published?: boolean | null
          likes_count?: number | null
          media_url?: string | null
          mentor_id: string
          story_type: string
          title: string
          updated_at?: string | null
        }
        Update: {
          comments_count?: number | null
          content?: string
          created_at?: string | null
          id?: string
          is_published?: boolean | null
          likes_count?: number | null
          media_url?: string | null
          mentor_id?: string
          story_type?: string
          title?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "mentor_stories_mentor_id_fkey"
            columns: ["mentor_id"]
            isOneToOne: false
            referencedRelation: "mentors"
            referencedColumns: ["id"]
          },
        ]
      }
      mentors: {
        Row: {
          accepts_guidance: boolean
          accepts_mentees: boolean
          allow_mentee_invites: boolean
          auto_confirm: boolean
          availability: string | null
          bio: string | null
          booking_window_days: number
          buffer_minutes: number
          created_at: string | null
          direct_booking: boolean
          expertise: string[]
          followup_days: number
          id: string
          is_verified: boolean | null
          linkedin_url: string | null
          max_active_mentees: number | null
          max_group_size: number
          min_notice_hours: number
          rating: number | null
          session_durations: number[]
          session_formats: string[]
          specialization: string | null
          timezone: string
          total_reviews: number | null
          updated_at: string | null
          user_id: string
          verified_at: string | null
          website_url: string | null
          years_experience: number | null
        }
        Insert: {
          accepts_guidance?: boolean
          accepts_mentees?: boolean
          allow_mentee_invites?: boolean
          auto_confirm?: boolean
          availability?: string | null
          bio?: string | null
          booking_window_days?: number
          buffer_minutes?: number
          created_at?: string | null
          direct_booking?: boolean
          expertise?: string[]
          followup_days?: number
          id?: string
          is_verified?: boolean | null
          linkedin_url?: string | null
          max_active_mentees?: number | null
          max_group_size?: number
          min_notice_hours?: number
          rating?: number | null
          session_durations?: number[]
          session_formats?: string[]
          specialization?: string | null
          timezone?: string
          total_reviews?: number | null
          updated_at?: string | null
          user_id: string
          verified_at?: string | null
          website_url?: string | null
          years_experience?: number | null
        }
        Update: {
          accepts_guidance?: boolean
          accepts_mentees?: boolean
          allow_mentee_invites?: boolean
          auto_confirm?: boolean
          availability?: string | null
          bio?: string | null
          booking_window_days?: number
          buffer_minutes?: number
          created_at?: string | null
          direct_booking?: boolean
          expertise?: string[]
          followup_days?: number
          id?: string
          is_verified?: boolean | null
          linkedin_url?: string | null
          max_active_mentees?: number | null
          max_group_size?: number
          min_notice_hours?: number
          rating?: number | null
          session_durations?: number[]
          session_formats?: string[]
          specialization?: string | null
          timezone?: string
          total_reviews?: number | null
          updated_at?: string | null
          user_id?: string
          verified_at?: string | null
          website_url?: string | null
          years_experience?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "mentors_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      mentorships: {
        Row: {
          created_at: string
          end_reason: string | null
          ended_at: string | null
          ended_by: string | null
          goals: string | null
          id: string
          mentee_id: string
          mentor_id: string
          origin_request_id: string | null
          project: string | null
          started_at: string
          status: string
        }
        Insert: {
          created_at?: string
          end_reason?: string | null
          ended_at?: string | null
          ended_by?: string | null
          goals?: string | null
          id?: string
          mentee_id: string
          mentor_id: string
          origin_request_id?: string | null
          project?: string | null
          started_at?: string
          status?: string
        }
        Update: {
          created_at?: string
          end_reason?: string | null
          ended_at?: string | null
          ended_by?: string | null
          goals?: string | null
          id?: string
          mentee_id?: string
          mentor_id?: string
          origin_request_id?: string | null
          project?: string | null
          started_at?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "mentorships_ended_by_fkey"
            columns: ["ended_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mentorships_mentee_id_fkey"
            columns: ["mentee_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mentorships_mentor_id_fkey"
            columns: ["mentor_id"]
            isOneToOne: false
            referencedRelation: "mentors"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mentorships_origin_request_id_fkey"
            columns: ["origin_request_id"]
            isOneToOne: false
            referencedRelation: "mentor_requests"
            referencedColumns: ["id"]
          },
        ]
      }
      message_reactions: {
        Row: {
          created_at: string | null
          emoji: string
          id: string
          message_id: string
          user_id: string
        }
        Insert: {
          created_at?: string | null
          emoji: string
          id?: string
          message_id: string
          user_id: string
        }
        Update: {
          created_at?: string | null
          emoji?: string
          id?: string
          message_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "message_reactions_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "message_reactions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      message_user_deletions: {
        Row: {
          created_at: string | null
          message_id: string
          user_id: string
        }
        Insert: {
          created_at?: string | null
          message_id: string
          user_id: string
        }
        Update: {
          created_at?: string | null
          message_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "message_user_deletions_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "message_user_deletions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      messages: {
        Row: {
          attachment_mime: string | null
          attachment_name: string | null
          attachment_size: number | null
          attachment_type: string | null
          attachment_url: string | null
          content: string
          conversation_id: string
          created_at: string | null
          forwarded_from_sender_id: string | null
          id: string
          is_deleted: boolean
          is_read: boolean | null
          reply_to_id: string | null
          sender_id: string
        }
        Insert: {
          attachment_mime?: string | null
          attachment_name?: string | null
          attachment_size?: number | null
          attachment_type?: string | null
          attachment_url?: string | null
          content: string
          conversation_id: string
          created_at?: string | null
          forwarded_from_sender_id?: string | null
          id?: string
          is_deleted?: boolean
          is_read?: boolean | null
          reply_to_id?: string | null
          sender_id: string
        }
        Update: {
          attachment_mime?: string | null
          attachment_name?: string | null
          attachment_size?: number | null
          attachment_type?: string | null
          attachment_url?: string | null
          content?: string
          conversation_id?: string
          created_at?: string | null
          forwarded_from_sender_id?: string | null
          id?: string
          is_deleted?: boolean
          is_read?: boolean | null
          reply_to_id?: string | null
          sender_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "messages_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_forwarded_from_sender_id_fkey"
            columns: ["forwarded_from_sender_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_reply_to_id_fkey"
            columns: ["reply_to_id"]
            isOneToOne: false
            referencedRelation: "messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_sender_id_fkey"
            columns: ["sender_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_preferences: {
        Row: {
          conn_accepted: boolean
          conn_requests: boolean
          hackradar: boolean
          idea_updates: boolean
          mentor_updates: boolean
          msg_group: boolean
          msg_new: boolean
          msg_requests: boolean
          post_comments: boolean
          post_likes: boolean
          post_mentions: boolean
          post_reposts: boolean
          post_shares: boolean
          shorts_connections: boolean
          shorts_recommended: boolean
          updated_at: string
          user_id: string
        }
        Insert: {
          conn_accepted?: boolean
          conn_requests?: boolean
          hackradar?: boolean
          idea_updates?: boolean
          mentor_updates?: boolean
          msg_group?: boolean
          msg_new?: boolean
          msg_requests?: boolean
          post_comments?: boolean
          post_likes?: boolean
          post_mentions?: boolean
          post_reposts?: boolean
          post_shares?: boolean
          shorts_connections?: boolean
          shorts_recommended?: boolean
          updated_at?: string
          user_id: string
        }
        Update: {
          conn_accepted?: boolean
          conn_requests?: boolean
          hackradar?: boolean
          idea_updates?: boolean
          mentor_updates?: boolean
          msg_group?: boolean
          msg_new?: boolean
          msg_requests?: boolean
          post_comments?: boolean
          post_likes?: boolean
          post_mentions?: boolean
          post_reposts?: boolean
          post_shares?: boolean
          shorts_connections?: boolean
          shorts_recommended?: boolean
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      notifications: {
        Row: {
          actor_id: string | null
          created_at: string | null
          id: string
          is_read: boolean | null
          message: string | null
          snippet: string | null
          target_id: string | null
          target_type: string | null
          title: string
          type: string
          user_id: string
        }
        Insert: {
          actor_id?: string | null
          created_at?: string | null
          id?: string
          is_read?: boolean | null
          message?: string | null
          snippet?: string | null
          target_id?: string | null
          target_type?: string | null
          title: string
          type: string
          user_id: string
        }
        Update: {
          actor_id?: string | null
          created_at?: string | null
          id?: string
          is_read?: boolean | null
          message?: string | null
          snippet?: string | null
          target_id?: string | null
          target_type?: string | null
          title?: string
          type?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      pitch_deck_sources: {
        Row: {
          created_at: string | null
          extracted_text: string | null
          file_name: string
          file_url: string
          id: string
          pitch_deck_id: string
          user_id: string
        }
        Insert: {
          created_at?: string | null
          extracted_text?: string | null
          file_name: string
          file_url: string
          id?: string
          pitch_deck_id: string
          user_id: string
        }
        Update: {
          created_at?: string | null
          extracted_text?: string | null
          file_name?: string
          file_url?: string
          id?: string
          pitch_deck_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pitch_deck_sources_pitch_deck_id_fkey"
            columns: ["pitch_deck_id"]
            isOneToOne: false
            referencedRelation: "pitch_decks"
            referencedColumns: ["id"]
          },
        ]
      }
      pitch_decks: {
        Row: {
          created_at: string | null
          id: string
          mode: string
          slides: Json
          speaker_notes: Json
          style: string
          title: string
          updated_at: string | null
          user_id: string
          workspace_id: string
        }
        Insert: {
          created_at?: string | null
          id?: string
          mode?: string
          slides?: Json
          speaker_notes?: Json
          style?: string
          title?: string
          updated_at?: string | null
          user_id: string
          workspace_id: string
        }
        Update: {
          created_at?: string | null
          id?: string
          mode?: string
          slides?: Json
          speaker_notes?: Json
          style?: string
          title?: string
          updated_at?: string | null
          user_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pitch_decks_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "idea_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      pitch_feedback: {
        Row: {
          clarity_score: number | null
          created_at: string | null
          feedback: Json
          funding_stage: string | null
          id: string
          persuasiveness_score: number | null
          pitch_content: string
          startup_id: string | null
          target_audience: string | null
          user_id: string
        }
        Insert: {
          clarity_score?: number | null
          created_at?: string | null
          feedback: Json
          funding_stage?: string | null
          id?: string
          persuasiveness_score?: number | null
          pitch_content: string
          startup_id?: string | null
          target_audience?: string | null
          user_id: string
        }
        Update: {
          clarity_score?: number | null
          created_at?: string | null
          feedback?: Json
          funding_stage?: string | null
          id?: string
          persuasiveness_score?: number | null
          pitch_content?: string
          startup_id?: string | null
          target_audience?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pitch_feedback_startup_id_fkey"
            columns: ["startup_id"]
            isOneToOne: false
            referencedRelation: "startups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pitch_feedback_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      pitch_shares: {
        Row: {
          created_at: string | null
          id: string
          investor_id: string
          message: string | null
          pitch_deck_id: string | null
          status: string
          user_id: string
          workspace_id: string
        }
        Insert: {
          created_at?: string | null
          id?: string
          investor_id: string
          message?: string | null
          pitch_deck_id?: string | null
          status?: string
          user_id: string
          workspace_id: string
        }
        Update: {
          created_at?: string | null
          id?: string
          investor_id?: string
          message?: string | null
          pitch_deck_id?: string | null
          status?: string
          user_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pitch_shares_investor_id_fkey"
            columns: ["investor_id"]
            isOneToOne: false
            referencedRelation: "investors"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pitch_shares_pitch_deck_id_fkey"
            columns: ["pitch_deck_id"]
            isOneToOne: false
            referencedRelation: "pitch_decks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pitch_shares_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "idea_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_insights: {
        Row: {
          body: string | null
          created_at: string
          id: string
          kind: string
          metadata: Json
          severity: string
          title: string
        }
        Insert: {
          body?: string | null
          created_at?: string
          id?: string
          kind: string
          metadata?: Json
          severity?: string
          title: string
        }
        Update: {
          body?: string | null
          created_at?: string
          id?: string
          kind?: string
          metadata?: Json
          severity?: string
          title?: string
        }
        Relationships: []
      }
      posts: {
        Row: {
          caption: string | null
          comments_count: number | null
          content_type: string
          created_at: string | null
          description: string | null
          id: string
          is_published: boolean | null
          likes_count: number | null
          media_url: string | null
          shares_count: number | null
          thumbnail_url: string | null
          updated_at: string | null
          user_id: string
          visibility: string
        }
        Insert: {
          caption?: string | null
          comments_count?: number | null
          content_type: string
          created_at?: string | null
          description?: string | null
          id?: string
          is_published?: boolean | null
          likes_count?: number | null
          media_url?: string | null
          shares_count?: number | null
          thumbnail_url?: string | null
          updated_at?: string | null
          user_id: string
          visibility?: string
        }
        Update: {
          caption?: string | null
          comments_count?: number | null
          content_type?: string
          created_at?: string | null
          description?: string | null
          id?: string
          is_published?: boolean | null
          likes_count?: number | null
          media_url?: string | null
          shares_count?: number | null
          thumbnail_url?: string | null
          updated_at?: string | null
          user_id?: string
          visibility?: string
        }
        Relationships: [
          {
            foreignKeyName: "posts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      privacy_settings: {
        Row: {
          allow_reposts: boolean
          connection_requests: string
          default_post_visibility: string
          message_policy: string
          show_connections: boolean
          show_mutual_connections: boolean
          show_online_status: boolean
          updated_at: string
          user_id: string
        }
        Insert: {
          allow_reposts?: boolean
          connection_requests?: string
          default_post_visibility?: string
          message_policy?: string
          show_connections?: boolean
          show_mutual_connections?: boolean
          show_online_status?: boolean
          updated_at?: string
          user_id: string
        }
        Update: {
          allow_reposts?: boolean
          connection_requests?: string
          default_post_visibility?: string
          message_policy?: string
          show_connections?: boolean
          show_mutual_connections?: boolean
          show_online_status?: boolean
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      profile_achievements: {
        Row: {
          achieved_on: string | null
          created_at: string
          description: string | null
          id: string
          title: string
          url: string | null
          user_id: string
        }
        Insert: {
          achieved_on?: string | null
          created_at?: string
          description?: string | null
          id?: string
          title: string
          url?: string | null
          user_id: string
        }
        Update: {
          achieved_on?: string | null
          created_at?: string
          description?: string | null
          id?: string
          title?: string
          url?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "profile_achievements_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      profile_private: {
        Row: {
          created_at: string
          email: string | null
          id: string
          phone: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          email?: string | null
          id: string
          phone?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          email?: string | null
          id?: string
          phone?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "profile_private_id_fkey"
            columns: ["id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      profile_views: {
        Row: {
          id: string
          profile_id: string
          viewed_on: string
          viewer_id: string
        }
        Insert: {
          id?: string
          profile_id: string
          viewed_on?: string
          viewer_id: string
        }
        Update: {
          id?: string
          profile_id?: string
          viewed_on?: string
          viewer_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "profile_views_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profile_views_viewer_id_fkey"
            columns: ["viewer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          availability: string | null
          avatar_url: string | null
          ban_reason: string | null
          bio: string | null
          branch: string | null
          college: string | null
          company_name: string | null
          cover_url: string | null
          created_at: string | null
          education: string | null
          experience_years: number | null
          full_name: string | null
          github_url: string | null
          headline: string | null
          id: string
          interests: string[] | null
          is_banned: boolean
          is_investor: boolean | null
          is_mentor: boolean | null
          is_onboarded: boolean | null
          is_recruiter: boolean | null
          is_talent: boolean | null
          is_verified: boolean | null
          linkedin_url: string | null
          location: string | null
          portfolio_url: string | null
          profile_visibility: string
          skills: string[] | null
          tech_stack: string[] | null
          timezone: string | null
          twitter_url: string | null
          updated_at: string | null
          username: string | null
          website: string | null
        }
        Insert: {
          availability?: string | null
          avatar_url?: string | null
          ban_reason?: string | null
          bio?: string | null
          branch?: string | null
          college?: string | null
          company_name?: string | null
          cover_url?: string | null
          created_at?: string | null
          education?: string | null
          experience_years?: number | null
          full_name?: string | null
          github_url?: string | null
          headline?: string | null
          id: string
          interests?: string[] | null
          is_banned?: boolean
          is_investor?: boolean | null
          is_mentor?: boolean | null
          is_onboarded?: boolean | null
          is_recruiter?: boolean | null
          is_talent?: boolean | null
          is_verified?: boolean | null
          linkedin_url?: string | null
          location?: string | null
          portfolio_url?: string | null
          profile_visibility?: string
          skills?: string[] | null
          tech_stack?: string[] | null
          timezone?: string | null
          twitter_url?: string | null
          updated_at?: string | null
          username?: string | null
          website?: string | null
        }
        Update: {
          availability?: string | null
          avatar_url?: string | null
          ban_reason?: string | null
          bio?: string | null
          branch?: string | null
          college?: string | null
          company_name?: string | null
          cover_url?: string | null
          created_at?: string | null
          education?: string | null
          experience_years?: number | null
          full_name?: string | null
          github_url?: string | null
          headline?: string | null
          id?: string
          interests?: string[] | null
          is_banned?: boolean
          is_investor?: boolean | null
          is_mentor?: boolean | null
          is_onboarded?: boolean | null
          is_recruiter?: boolean | null
          is_talent?: boolean | null
          is_verified?: boolean | null
          linkedin_url?: string | null
          location?: string | null
          portfolio_url?: string | null
          profile_visibility?: string
          skills?: string[] | null
          tech_stack?: string[] | null
          timezone?: string | null
          twitter_url?: string | null
          updated_at?: string | null
          username?: string | null
          website?: string | null
        }
        Relationships: []
      }
      reposts: {
        Row: {
          caption: string | null
          created_at: string | null
          id: string
          original_post_id: string | null
          original_short_id: string | null
          user_id: string
        }
        Insert: {
          caption?: string | null
          created_at?: string | null
          id?: string
          original_post_id?: string | null
          original_short_id?: string | null
          user_id: string
        }
        Update: {
          caption?: string | null
          created_at?: string | null
          id?: string
          original_post_id?: string | null
          original_short_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "reposts_original_post_id_fkey"
            columns: ["original_post_id"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reposts_original_short_id_fkey"
            columns: ["original_short_id"]
            isOneToOne: false
            referencedRelation: "shorts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reposts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      reserved_usernames: {
        Row: {
          username: string
        }
        Insert: {
          username: string
        }
        Update: {
          username?: string
        }
        Relationships: []
      }
      risk_analysis: {
        Row: {
          ai_risks: Json
          created_at: string
          id: string
          risk_level: string
          rule_flags: Json
          user_id: string
          version_id: string | null
          workspace_id: string
        }
        Insert: {
          ai_risks?: Json
          created_at?: string
          id?: string
          risk_level?: string
          rule_flags?: Json
          user_id: string
          version_id?: string | null
          workspace_id: string
        }
        Update: {
          ai_risks?: Json
          created_at?: string
          id?: string
          risk_level?: string
          rule_flags?: Json
          user_id?: string
          version_id?: string | null
          workspace_id?: string
        }
        Relationships: []
      }
      saved_posts: {
        Row: {
          created_at: string | null
          id: string
          target_id: string
          target_type: string
          user_id: string
        }
        Insert: {
          created_at?: string | null
          id?: string
          target_id: string
          target_type: string
          user_id: string
        }
        Update: {
          created_at?: string | null
          id?: string
          target_id?: string
          target_type?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "saved_posts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      shorts: {
        Row: {
          category: string
          comments_count: number | null
          created_at: string | null
          creator_id: string
          description: string | null
          duration_seconds: number | null
          id: string
          is_published: boolean | null
          likes_count: number | null
          shares_count: number | null
          thumbnail_url: string | null
          title: string
          video_url: string
          views_count: number | null
          visibility: string
        }
        Insert: {
          category: string
          comments_count?: number | null
          created_at?: string | null
          creator_id: string
          description?: string | null
          duration_seconds?: number | null
          id?: string
          is_published?: boolean | null
          likes_count?: number | null
          shares_count?: number | null
          thumbnail_url?: string | null
          title: string
          video_url: string
          views_count?: number | null
          visibility?: string
        }
        Update: {
          category?: string
          comments_count?: number | null
          created_at?: string | null
          creator_id?: string
          description?: string | null
          duration_seconds?: number | null
          id?: string
          is_published?: boolean | null
          likes_count?: number | null
          shares_count?: number | null
          thumbnail_url?: string | null
          title?: string
          video_url?: string
          views_count?: number | null
          visibility?: string
        }
        Relationships: [
          {
            foreignKeyName: "shorts_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      starred_messages: {
        Row: {
          created_at: string | null
          message_id: string
          user_id: string
        }
        Insert: {
          created_at?: string | null
          message_id: string
          user_id: string
        }
        Update: {
          created_at?: string | null
          message_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "starred_messages_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "starred_messages_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      startup_interests: {
        Row: {
          created_at: string | null
          id: string
          interest_type: string
          investor_id: string
          message: string | null
          startup_id: string
        }
        Insert: {
          created_at?: string | null
          id?: string
          interest_type?: string
          investor_id: string
          message?: string | null
          startup_id: string
        }
        Update: {
          created_at?: string | null
          id?: string
          interest_type?: string
          investor_id?: string
          message?: string | null
          startup_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "startup_interests_investor_id_fkey"
            columns: ["investor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "startup_interests_startup_id_fkey"
            columns: ["startup_id"]
            isOneToOne: false
            referencedRelation: "startups"
            referencedColumns: ["id"]
          },
        ]
      }
      startup_team_members: {
        Row: {
          avatar_url: string | null
          created_at: string | null
          id: string
          linkedin_url: string | null
          name: string
          role: string
          startup_id: string
          user_id: string | null
        }
        Insert: {
          avatar_url?: string | null
          created_at?: string | null
          id?: string
          linkedin_url?: string | null
          name: string
          role: string
          startup_id: string
          user_id?: string | null
        }
        Update: {
          avatar_url?: string | null
          created_at?: string | null
          id?: string
          linkedin_url?: string | null
          name?: string
          role?: string
          startup_id?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "startup_team_members_startup_id_fkey"
            columns: ["startup_id"]
            isOneToOne: false
            referencedRelation: "startups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "startup_team_members_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      startups: {
        Row: {
          amount_raised: number | null
          created_at: string | null
          description: string
          founded_date: string | null
          founder_id: string
          funding_status: string | null
          growth_rate: string | null
          id: string
          industry: string
          investment_amount_sought: number | null
          is_featured: boolean | null
          is_verified: boolean | null
          logo_url: string | null
          name: string
          pitch_deck_url: string | null
          revenue: number | null
          seeking_investment: boolean | null
          stage: string
          tagline: string | null
          updated_at: string | null
          user_count: number | null
          website_url: string | null
        }
        Insert: {
          amount_raised?: number | null
          created_at?: string | null
          description: string
          founded_date?: string | null
          founder_id: string
          funding_status?: string | null
          growth_rate?: string | null
          id?: string
          industry: string
          investment_amount_sought?: number | null
          is_featured?: boolean | null
          is_verified?: boolean | null
          logo_url?: string | null
          name: string
          pitch_deck_url?: string | null
          revenue?: number | null
          seeking_investment?: boolean | null
          stage: string
          tagline?: string | null
          updated_at?: string | null
          user_count?: number | null
          website_url?: string | null
        }
        Update: {
          amount_raised?: number | null
          created_at?: string | null
          description?: string
          founded_date?: string | null
          founder_id?: string
          funding_status?: string | null
          growth_rate?: string | null
          id?: string
          industry?: string
          investment_amount_sought?: number | null
          is_featured?: boolean | null
          is_verified?: boolean | null
          logo_url?: string | null
          name?: string
          pitch_deck_url?: string | null
          revenue?: number | null
          seeking_investment?: boolean | null
          stage?: string
          tagline?: string | null
          updated_at?: string | null
          user_count?: number | null
          website_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "startups_founder_id_fkey"
            columns: ["founder_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      strategy_plans: {
        Row: {
          budget_constraints: string | null
          created_at: string | null
          id: string
          idea_description: string
          idea_id: string | null
          strategy: Json
          target_market: string | null
          title: string
          updated_at: string | null
          user_id: string
        }
        Insert: {
          budget_constraints?: string | null
          created_at?: string | null
          id?: string
          idea_description: string
          idea_id?: string | null
          strategy: Json
          target_market?: string | null
          title: string
          updated_at?: string | null
          user_id: string
        }
        Update: {
          budget_constraints?: string | null
          created_at?: string | null
          id?: string
          idea_description?: string
          idea_id?: string | null
          strategy?: Json
          target_market?: string | null
          title?: string
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "strategy_plans_idea_id_fkey"
            columns: ["idea_id"]
            isOneToOne: false
            referencedRelation: "ideas"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "strategy_plans_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      subscriptions: {
        Row: {
          created_at: string | null
          creator_id: string
          id: string
          subscriber_id: string
        }
        Insert: {
          created_at?: string | null
          creator_id: string
          id?: string
          subscriber_id: string
        }
        Update: {
          created_at?: string | null
          creator_id?: string
          id?: string
          subscriber_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "subscriptions_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscriptions_subscriber_id_fkey"
            columns: ["subscriber_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      talents: {
        Row: {
          availability: string | null
          bio: string | null
          created_at: string | null
          expected_salary_max: number | null
          expected_salary_min: number | null
          experience_years: number | null
          id: string
          is_featured: boolean | null
          portfolio_url: string | null
          preferred_work_type: string[] | null
          resume_name: string | null
          resume_size: number | null
          resume_uploaded_at: string | null
          resume_url: string | null
          skills: string[]
          title: string
          updated_at: string | null
          user_id: string
        }
        Insert: {
          availability?: string | null
          bio?: string | null
          created_at?: string | null
          expected_salary_max?: number | null
          expected_salary_min?: number | null
          experience_years?: number | null
          id?: string
          is_featured?: boolean | null
          portfolio_url?: string | null
          preferred_work_type?: string[] | null
          resume_name?: string | null
          resume_size?: number | null
          resume_uploaded_at?: string | null
          resume_url?: string | null
          skills?: string[]
          title: string
          updated_at?: string | null
          user_id: string
        }
        Update: {
          availability?: string | null
          bio?: string | null
          created_at?: string | null
          expected_salary_max?: number | null
          expected_salary_min?: number | null
          experience_years?: number | null
          id?: string
          is_featured?: boolean | null
          portfolio_url?: string | null
          preferred_work_type?: string[] | null
          resume_name?: string | null
          resume_size?: number | null
          resume_uploaded_at?: string | null
          resume_url?: string | null
          skills?: string[]
          title?: string
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "talents_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      user_ai_memory: {
        Row: {
          goals: string[]
          industry: string | null
          interests: string[]
          memory_summary: string | null
          preferred_ai_style: string | null
          preferred_industry: string | null
          role: string | null
          startup_description: string | null
          startup_name: string | null
          startup_stage: string | null
          target_users: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          goals?: string[]
          industry?: string | null
          interests?: string[]
          memory_summary?: string | null
          preferred_ai_style?: string | null
          preferred_industry?: string | null
          role?: string | null
          startup_description?: string | null
          startup_name?: string | null
          startup_stage?: string | null
          target_users?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          goals?: string[]
          industry?: string | null
          interests?: string[]
          memory_summary?: string | null
          preferred_ai_style?: string | null
          preferred_industry?: string | null
          role?: string | null
          startup_description?: string | null
          startup_name?: string | null
          startup_stage?: string | null
          target_users?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      user_progress: {
        Row: {
          badges: Json
          completed_lessons: Json
          created_at: string | null
          id: string
          last_active: string | null
          points: number
          streak_days: number
          track_id: string | null
          user_id: string
        }
        Insert: {
          badges?: Json
          completed_lessons?: Json
          created_at?: string | null
          id?: string
          last_active?: string | null
          points?: number
          streak_days?: number
          track_id?: string | null
          user_id: string
        }
        Update: {
          badges?: Json
          completed_lessons?: Json
          created_at?: string | null
          id?: string
          last_active?: string | null
          points?: number
          streak_days?: number
          track_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_progress_track_id_fkey"
            columns: ["track_id"]
            isOneToOne: false
            referencedRelation: "learning_tracks"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          assigned_at: string | null
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Insert: {
          assigned_at?: string | null
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          assigned_at?: string | null
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      workspace_cache_version: {
        Row: {
          updated_at: string
          version: number
          workspace_id: string
        }
        Insert: {
          updated_at?: string
          version?: number
          workspace_id: string
        }
        Update: {
          updated_at?: string
          version?: number
          workspace_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      talents_page: {
        Args: { _search?: string; _skills?: string[]; _availability?: string; _min_experience?: number; _limit?: number; _offset?: number }
        Returns: Json
      }
      unread_message_count: { Args: never; Returns: number }
      accept_connection_request: {
        Args: { request_id: string }
        Returns: undefined
      }
      admin_ban_user: {
        Args: { _banned: boolean; _reason?: string; _user_id: string }
        Returns: undefined
      }
      admin_list_reported_mentor_reviews: { Args: never; Returns: Json }
      admin_review_mentor_application: {
        Args: { _application_id: string; _approve: boolean; _feedback?: string }
        Returns: Json
      }
      admin_set_mentor_review_hidden: {
        Args: { _hidden: boolean; _reason?: string; _review_id: string }
        Returns: Json
      }
      admin_set_talent_featured: {
        Args: { _featured: boolean; _talent: string }
        Returns: undefined
      }
      apply_to_team: {
        Args: { _message?: string; _role?: string; _team: string }
        Returns: string
      }
      are_connected: { Args: { _a: string; _b: string }; Returns: boolean }
      assign_admin_role: { Args: { _user_id: string }; Returns: undefined }
      attachment_path_conversation: { Args: { _name: string }; Returns: string }
      attachment_path_is_well_formed: {
        Args: { _name: string }
        Returns: boolean
      }
      can_access_message: {
        Args: { _message_id: string; _user_id: string }
        Returns: boolean
      }
      can_edit_group_info: {
        Args: { _conversation_id: string; _user_id: string }
        Returns: boolean
      }
      can_repost: {
        Args: { _post: string; _short: string; _user: string }
        Returns: boolean
      }
      can_send_in_conversation: {
        Args: { _conversation_id: string; _user_id: string }
        Returns: boolean
      }
      can_view_item: {
        Args: { _owner: string; _viewer: string; _visibility: string }
        Returns: boolean
      }
      can_view_profile_content: {
        Args: { _owner: string; _viewer: string }
        Returns: boolean
      }
      can_view_resume: {
        Args: { _owner: string; _viewer: string }
        Returns: boolean
      }
      can_view_talent: {
        Args: { _availability: string; _owner: string; _viewer: string }
        Returns: boolean
      }
      cancel_team_invite: { Args: { _invite: string }; Returns: undefined }
      clear_conversation: {
        Args: { _conversation_id: string }
        Returns: undefined
      }
      clear_my_resume: { Args: never; Returns: undefined }
      connection_count: { Args: { _user: string }; Returns: number }
      connection_state: { Args: { _other: string }; Returns: string }
      conversation_has_participants: {
        Args: { _conversation_id: string }
        Returns: boolean
      }
      create_hackathon_team: {
        Args: {
          _hackathon: string
          _looking_for?: string[]
          _max_size?: number
          _name: string
          _pitch?: string
          _required_skills?: string[]
        }
        Returns: string
      }
      get_profile: {
        Args: { _id?: string; _username?: string }
        Returns: {
          avatar_url: string
          bio: string
          branch: string
          can_view_content: boolean
          college: string
          cover_url: string
          created_at: string
          education: string
          full_name: string
          github_url: string
          headline: string
          id: string
          interests: string[]
          is_mentor: boolean
          is_talent: boolean
          is_verified: boolean
          linkedin_url: string
          location: string
          portfolio_url: string
          profile_visibility: string
          skills: string[]
          tech_stack: string[]
          twitter_url: string
          username: string
          website: string
        }[]
      }
      get_public_post: {
        Args: { _id: string }
        Returns: {
          author_avatar: string
          author_headline: string
          author_name: string
          author_username: string
          caption: string
          comments_count: number
          content_type: string
          created_at: string
          description: string
          id: string
          likes_count: number
          media_url: string
          thumbnail_url: string
          user_id: string
        }[]
      }
      get_public_short: {
        Args: { _id: string }
        Returns: {
          author_avatar: string
          author_headline: string
          author_name: string
          author_username: string
          category: string
          comments_count: number
          created_at: string
          creator_id: string
          description: string
          id: string
          likes_count: number
          thumbnail_url: string
          title: string
          video_url: string
          views_count: number
        }[]
      }
      get_user_role: {
        Args: { _user_id: string }
        Returns: Database["public"]["Enums"]["app_role"]
      }
      group_storage_usage: {
        Args: { _conversation_id: string }
        Returns: {
          bytes: number
          items: number
          kind: string
        }[]
      }
      hackradar_absolute_url: {
        Args: { _source: string; _url: string }
        Returns: string
      }
      hackradar_admin_overview: { Args: never; Returns: Json }
      hackradar_maintenance: { Args: never; Returns: undefined }
      hackradar_notify: {
        Args: {
          _actor?: string
          _hackathon: string
          _message: string
          _title: string
          _user: string
        }
        Returns: undefined
      }
      has_mutual_connection: {
        Args: { _a: string; _b: string }
        Returns: boolean
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      invite_to_team: {
        Args: {
          _invitee: string
          _message?: string
          _role?: string
          _team: string
        }
        Returns: string
      }
      invoke_hackradar_ingest: { Args: never; Returns: undefined }
      is_conversation_creator: {
        Args: { _conversation_id: string; _user_id: string }
        Returns: boolean
      }
      is_conversation_participant: {
        Args: { _conversation_id: string; _user_id: string }
        Returns: boolean
      }
      is_group_admin: {
        Args: { _conversation_id: string; _user_id: string }
        Returns: boolean
      }
      is_group_conversation: {
        Args: { _conversation_id: string }
        Returns: boolean
      }
      is_username_available: {
        Args: { check_username: string }
        Returns: boolean
      }
      join_team_internal: {
        Args: { _role: string; _team: string; _user: string }
        Returns: undefined
      }
      learning_admin_learners: {
        Args: { _limit?: number; _q?: string }
        Returns: Json
      }
      learning_admin_list: {
        Args: {
          _limit?: number
          _offset?: number
          _q?: string
          _status?: string
          _type?: string
        }
        Returns: Json
      }
      learning_admin_overview: { Args: never; Returns: Json }
      learning_assert_publishable: {
        Args: { c: Database["public"]["Tables"]["learning_content"]["Row"] }
        Returns: undefined
      }
      learning_attempt_paper: {
        Args: { a: Database["public"]["Tables"]["learning_attempts"]["Row"] }
        Returns: Json
      }
      learning_attempt_result: { Args: { _attempt: string }; Returns: Json }
      learning_can_view: {
        Args: { _id: string; _uid: string }
        Returns: boolean
      }
      learning_card: {
        Args: {
          _uid: string
          c: Database["public"]["Tables"]["learning_content"]["Row"]
        }
        Returns: Json
      }
      learning_creator_stats: { Args: never; Returns: Json }
      learning_get: { Args: { _id: string }; Returns: Json }
      learning_history_list: {
        Args: { _limit?: number; _offset?: number }
        Returns: Json
      }
      learning_home: { Args: never; Returns: Json }
      learning_is_admin: { Args: { _u: string }; Returns: boolean }
      learning_is_correct: {
        Args: { _accepted: string[]; _ans: Json; _correct: Json; _kind: string }
        Returns: boolean
      }
      learning_is_creator: { Args: { _u: string }; Returns: boolean }
      learning_issue_certificate: {
        Args: { _content: string; _percent: number; _uid: string }
        Returns: Json
      }
      learning_list: {
        Args: {
          _category?: string
          _creator?: string
          _difficulty?: string
          _limit?: number
          _max_minutes?: number
          _min_minutes?: number
          _offset?: number
          _q?: string
          _skill?: string
          _sort?: string
          _types?: string[]
        }
        Returns: Json
      }
      learning_list_submissions: { Args: { _content: string }; Returns: Json }
      learning_log: {
        Args: {
          _action: string
          _content: string
          _detail?: Json
          _uid: string
        }
        Returns: undefined
      }
      learning_mark_completed: {
        Args: {
          _content: string
          _depth?: number
          _percent?: number
          _uid: string
        }
        Returns: boolean
      }
      learning_moderate: {
        Args: { _action: string; _content: string; _reason?: string }
        Returns: undefined
      }
      learning_my_content: { Args: { _status?: string }; Returns: Json }
      learning_my_library: { Args: { _kind: string }; Returns: Json }
      learning_open: { Args: { _id: string }; Returns: Json }
      learning_recommendations: { Args: { _limit?: number }; Returns: Json }
      learning_recompute_container: {
        Args: { _container: string; _depth?: number; _uid: string }
        Returns: undefined
      }
      learning_record_progress: {
        Args: {
          _complete?: boolean
          _id: string
          _percent?: number
          _position?: number
        }
        Returns: Json
      }
      learning_refresh_parents: {
        Args: { _child: string; _depth?: number; _uid: string }
        Returns: undefined
      }
      learning_related: {
        Args: { _id: string; _limit?: number }
        Returns: Json
      }
      learning_review_submission: {
        Args: { _feedback?: string; _id: string; _status: string }
        Returns: undefined
      }
      learning_search: { Args: { _limit?: number; _q: string }; Returns: Json }
      learning_start_attempt: { Args: { _content: string }; Returns: Json }
      learning_submit_attempt: {
        Args: { _answers: Json; _attempt: string }
        Returns: Json
      }
      learning_submit_project: {
        Args: {
          _body: string
          _content: string
          _file_path?: string
          _links?: string[]
        }
        Returns: Json
      }
      learning_verify_certificate: { Args: { _code: string }; Returns: Json }
      leave_team: { Args: { _team: string }; Returns: undefined }
      list_connections: {
        Args: { _limit?: number; _offset?: number; _user: string }
        Returns: {
          avatar_url: string
          connected_at: string
          full_name: string
          headline: string
          id: string
          username: string
        }[]
      }
      list_mutual_connections: {
        Args: { _limit?: number; _offset?: number; _other: string }
        Returns: {
          avatar_url: string
          full_name: string
          headline: string
          id: string
          total_count: number
          username: string
        }[]
      }
      list_reposters: {
        Args: { _id: string; _kind: string; _limit?: number; _offset?: number }
        Returns: {
          avatar_url: string
          caption: string
          created_at: string
          full_name: string
          headline: string
          total_count: number
          user_id: string
          username: string
        }[]
      }
      mark_conversation_read: {
        Args: { _conversation_id: string }
        Returns: undefined
      }
      mark_source_missing: {
        Args: { _seen: string[]; _source: string }
        Returns: Json
      }
      match_chat_memories: {
        Args: {
          match_count?: number
          match_user_id: string
          query_embedding: string
        }
        Returns: {
          content: string
          created_at: string
          id: string
          role: string
          similarity: number
        }[]
      }
      mentor_available_slots: {
        Args: {
          _duration?: number
          _from: string
          _mentor_id: string
          _to: string
        }
        Returns: Json
      }
      mentor_block_user: {
        Args: { _reason?: string; _user_id: string }
        Returns: Json
      }
      mentor_book_session: {
        Args: {
          _agenda?: string
          _duration: number
          _format?: string
          _mentor_id: string
          _starts_at: string
          _title: string
        }
        Returns: Json
      }
      mentor_can_apply: { Args: never; Returns: boolean }
      mentor_can_read_chat: { Args: { _session: string }; Returns: boolean }
      mentor_can_read_resource_file: {
        Args: { _path: string }
        Returns: boolean
      }
      mentor_cancel_session: {
        Args: { _reason?: string; _session_id: string }
        Returns: Json
      }
      mentor_create_request: {
        Args: {
          _area?: string
          _format?: string
          _intent?: string
          _kind: string
          _links?: string[]
          _mentor_id: string
          _message: string
          _project?: string
          _subject: string
        }
        Returns: string
      }
      mentor_dashboard: { Args: never; Returns: Json }
      mentor_decide_session: {
        Args: { _action: string; _note?: string; _session_id: string }
        Returns: Json
      }
      mentor_delete_resource: { Args: { _id: string }; Returns: Json }
      mentor_directory: {
        Args: {
          _expertise?: string
          _limit?: number
          _offset?: number
          _only_open?: boolean
          _q?: string
          _sort?: string
        }
        Returns: Json
      }
      mentor_end_mentorship: {
        Args: { _mentorship_id: string; _reason?: string }
        Returns: Json
      }
      mentor_feedback_list: {
        Args: { _limit?: number; _mentee_id?: string }
        Returns: Json
      }
      mentor_get_availability: { Args: never; Returns: Json }
      mentor_i_attendance: {
        Args: { _session: string }
        Returns: {
          host_attended: boolean
          others: number
        }[]
      }
      mentor_i_blocked: {
        Args: { _mentor_user: string; _other: string }
        Returns: boolean
      }
      mentor_i_cancel_session: {
        Args: {
          _by: string
          _force?: boolean
          _reason: string
          _session_id: string
        }
        Returns: undefined
      }
      mentor_i_card: {
        Args: { m: Database["public"]["Tables"]["mentors"]["Row"] }
        Returns: Json
      }
      mentor_i_clean_items: { Args: { _items: Json }; Returns: Json }
      mentor_i_clean_links: { Args: { _links: string[] }; Returns: string[] }
      mentor_i_finish: { Args: { _session_id: string }; Returns: string }
      mentor_i_in_session: {
        Args: { _session: string; _u: string }
        Returns: boolean
      }
      mentor_i_is_admin: { Args: { _u: string }; Returns: boolean }
      mentor_i_like: { Args: { _q: string }; Returns: string }
      mentor_i_log: {
        Args: {
          _detail?: Json
          _event: string
          _session: string
          _user: string
        }
        Returns: undefined
      }
      mentor_i_me: {
        Args: never
        Returns: {
          accepts_guidance: boolean
          accepts_mentees: boolean
          allow_mentee_invites: boolean
          auto_confirm: boolean
          availability: string | null
          bio: string | null
          booking_window_days: number
          buffer_minutes: number
          created_at: string | null
          direct_booking: boolean
          expertise: string[]
          followup_days: number
          id: string
          is_verified: boolean | null
          linkedin_url: string | null
          max_active_mentees: number | null
          max_group_size: number
          min_notice_hours: number
          rating: number | null
          session_durations: number[]
          session_formats: string[]
          specialization: string | null
          timezone: string
          total_reviews: number | null
          updated_at: string | null
          user_id: string
          verified_at: string | null
          website_url: string | null
          years_experience: number | null
        }
        SetofOptions: {
          from: "*"
          to: "mentors"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      mentor_i_new_room: { Args: never; Returns: string }
      mentor_i_notify: {
        Args: {
          _message: string
          _target_id: string
          _target_type: string
          _title: string
          _to: string
          _type: string
        }
        Returns: undefined
      }
      mentor_i_person: { Args: { _u: string }; Returns: Json }
      mentor_i_recompute_rating: {
        Args: { _mentor: string }
        Returns: undefined
      }
      mentor_i_reconcile: { Args: { _uid: string }; Returns: undefined }
      mentor_i_reminders: { Args: { _uid: string }; Returns: undefined }
      mentor_i_session_json: {
        Args: {
          _uid: string
          s: Database["public"]["Tables"]["mentor_sessions"]["Row"]
        }
        Returns: Json
      }
      mentor_i_session_role: {
        Args: { _session: string; _u: string }
        Returns: string
      }
      mentor_i_slots: {
        Args: {
          _duration: number
          _from: string
          _mentor_id: string
          _to: string
        }
        Returns: string[]
      }
      mentor_i_tz_ok: { Args: { _tz: string }; Returns: boolean }
      mentor_i_uid: { Args: never; Returns: string }
      mentor_incoming_requests: {
        Args: { _kind?: string; _status?: string }
        Returns: Json
      }
      mentor_list_blocks: { Args: never; Returns: Json }
      mentor_meeting_end: { Args: { _session_id: string }; Returns: Json }
      mentor_meeting_join: { Args: { _session_id: string }; Returns: Json }
      mentor_meeting_leave: { Args: { _session_id: string }; Returns: Json }
      mentor_meeting_room: { Args: { _session_id: string }; Returns: string }
      mentor_my_mentees: {
        Args: { _q?: string; _status?: string }
        Returns: Json
      }
      mentor_my_mentors: { Args: never; Returns: Json }
      mentor_my_requests: { Args: never; Returns: Json }
      mentor_my_resources: { Args: never; Returns: Json }
      mentor_my_reviews: { Args: never; Returns: Json }
      mentor_public_profile: { Args: { _mentor_id: string }; Returns: Json }
      mentor_public_reviews: {
        Args: { _limit?: number; _mentor_id: string; _offset?: number }
        Returns: Json
      }
      mentor_received_reviews: { Args: never; Returns: Json }
      mentor_report_review: {
        Args: { _reason: string; _review_id: string }
        Returns: Json
      }
      mentor_reschedule_session: {
        Args: { _new_starts_at: string; _session_id: string }
        Returns: Json
      }
      mentor_resources_shared_with_me: { Args: never; Returns: Json }
      mentor_respond_request: {
        Args: { _action: string; _request_id: string; _response?: string }
        Returns: Json
      }
      mentor_save_availability: { Args: { _rules: Json }; Returns: Json }
      mentor_save_feedback: {
        Args: {
          _action_items?: Json
          _challenges: string
          _mentee_id: string
          _next_goals: string
          _private_note?: string
          _progress: string
          _session_id?: string
          _strengths: string
        }
        Returns: string
      }
      mentor_save_resource: {
        Args: {
          _description: string
          _file_name: string
          _id: string
          _kind: string
          _mentee_ids: string[]
          _mime_type: string
          _size_bytes: number
          _storage_path: string
          _title: string
          _url: string
        }
        Returns: string
      }
      mentor_schedule_session: {
        Args: {
          _agenda?: string
          _duration: number
          _format?: string
          _mentee_id: string
          _starts_at: string
          _title: string
        }
        Returns: Json
      }
      mentor_search_invitees: {
        Args: { _q: string; _session_id: string }
        Returns: Json
      }
      mentor_session_get: { Args: { _session_id: string }; Returns: Json }
      mentor_session_invite: {
        Args: { _session_id: string; _user_ids: string[] }
        Returns: Json
      }
      mentor_session_manage: {
        Args: { _action: string; _session_id: string; _user_id: string }
        Returns: Json
      }
      mentor_session_send_message: {
        Args: { _body: string; _session_id: string }
        Returns: string
      }
      mentor_sessions_list: {
        Args: { _as?: string; _limit?: number; _scope?: string }
        Returns: Json
      }
      mentor_set_mentorship_goals: {
        Args: { _goals: string; _mentorship_id: string }
        Returns: Json
      }
      mentor_student_overview: { Args: never; Returns: Json }
      mentor_submit_review: {
        Args: { _body?: string; _rating: number; _session_id: string }
        Returns: string
      }
      mentor_toggle_action_item: {
        Args: { _done: boolean; _feedback_id: string; _index: number }
        Returns: Json
      }
      mentor_unblock_user: { Args: { _user_id: string }; Returns: Json }
      mentor_withdraw_request: { Args: { _request_id: string }; Returns: Json }
      message_allowed: {
        Args: { _recipient: string; _sender: string }
        Returns: boolean
      }
      message_unsend_window: { Args: never; Returns: string }
      message_visible_after_clear: {
        Args: {
          _conversation_id: string
          _created_at: string
          _user_id: string
        }
        Returns: boolean
      }
      my_profile_view_count: { Args: { _days?: number }; Returns: number }
      notification_enabled: {
        Args: { _kind: string; _user: string }
        Returns: boolean
      }
      prepare_account_deletion: { Args: { _uid: string }; Returns: undefined }
      profile_completion: { Args: { _user?: string }; Returns: Json }
      profile_counts: {
        Args: { _user: string }
        Returns: {
          connections: number
          posts: number
          projects: number
        }[]
      }
      recalculate_hackathon_popularity: { Args: never; Returns: number }
      record_group_event: {
        Args: {
          _conversation_id: string
          _meta: Json
          _target: string
          _type: string
        }
        Returns: undefined
      }
      record_hackathon_event: {
        Args: { _channel?: string; _hackathon: string; _kind: string }
        Returns: boolean
      }
      record_profile_view: { Args: { _profile: string }; Returns: undefined }
      refresh_hackathon_lifecycle: { Args: never; Returns: number }
      remove_team_member: {
        Args: { _team: string; _user: string }
        Returns: undefined
      }
      repost_allowed_by_author: { Args: { _author: string }; Returns: boolean }
      repost_summary: {
        Args: { _ids: string[]; _kind: string }
        Returns: {
          last_repost_at: string
          recent: Json
          repost_count: number
          reposted_by_me: boolean
          target_id: string
        }[]
      }
      repost_target_visible: {
        Args: { _post: string; _short: string; _viewer: string }
        Returns: boolean
      }
      repost_visible: {
        Args: {
          _post: string
          _reposter: string
          _short: string
          _viewer: string
        }
        Returns: boolean
      }
      respond_team_application: {
        Args: { _accept: boolean; _app: string }
        Returns: string
      }
      respond_team_invite: {
        Args: { _accept: boolean; _invite: string }
        Returns: string
      }
      save_my_talent: {
        Args: {
          _availability: string
          _bio: string
          _experience_years: number
          _portfolio_url: string
          _preferred_work_type?: string[]
          _skills: string[]
          _title: string
        }
        Returns: string
      }
      send_hackathon_deadline_alerts: { Args: never; Returns: number }
      send_hackradar_weekly_digest: { Args: never; Returns: number }
      set_my_phone: { Args: { _phone: string }; Returns: undefined }
      set_my_resume: {
        Args: { _name: string; _size: number }
        Returns: undefined
      }
      share_to_connection: {
        Args: {
          _link: string
          _message: string
          _post?: string
          _recipient: string
          _short?: string
        }
        Returns: string
      }
      team_member_count: { Args: { _team: string }; Returns: number }
      unread_message_conversations: { Args: never; Returns: number }
      user_team_in_hackathon: {
        Args: { _hackathon: string; _user: string }
        Returns: string
      }
      withdraw_team_application: { Args: { _app: string }; Returns: undefined }
    }
    Enums: {
      app_role:
        | "admin"
        | "student"
        | "innovator"
        | "startup"
        | "mentor"
        | "investor"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {
      app_role: [
        "admin",
        "student",
        "innovator",
        "startup",
        "mentor",
        "investor",
      ],
    },
  },
} as const
