import { useState, useEffect, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";

export interface MentionSuggestion {
  id: string;
  full_name: string | null;
  username: string | null;
  avatar_url: string | null;
}

/**
 * Tracks an active "@query" token at the caret in a text input/textarea and
 * returns matching users to show in an autocomplete dropdown, plus a helper
 * to apply a selection by replacing just that token in the text.
 */
export function useMentionAutocomplete(value: string, caretPosition: number) {
  const [query, setQuery] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<MentionSuggestion[]>([]);

  useEffect(() => {
    const textBeforeCaret = value.slice(0, caretPosition);
    const match = textBeforeCaret.match(/@([a-z0-9._]{0,29})$/i);
    setQuery(match ? match[1] : null);
  }, [value, caretPosition]);

  useEffect(() => {
    if (query === null || query.length === 0) {
      setSuggestions([]);
      return;
    }
    const timeout = setTimeout(async () => {
      const { data } = await supabase
        .from("profiles")
        .select("id, full_name, username, avatar_url")
        .not("username", "is", null)
        .ilike("username", `${query}%`)
        .limit(6);
      setSuggestions(data ?? []);
    }, 200);
    return () => clearTimeout(timeout);
  }, [query]);

  /** Replaces the active @query token in `value` with the chosen username. */
  const applyMention = useCallback(
    (username: string): { newValue: string; newCaretPosition: number } => {
      const textBeforeCaret = value.slice(0, caretPosition);
      const textAfterCaret = value.slice(caretPosition);
      const replaced = textBeforeCaret.replace(/@([a-z0-9._]{0,29})$/i, `@${username} `);
      return {
        newValue: replaced + textAfterCaret,
        newCaretPosition: replaced.length,
      };
    },
    [value, caretPosition],
  );

  return {
    isActive: query !== null,
    suggestions,
    applyMention,
  };
}
