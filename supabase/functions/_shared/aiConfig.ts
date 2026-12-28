// Reads the admin-controlled AI settings (public.ai_settings) and turns "module disabled" into a real HTTP refusal.
// The settings table is only written by admin_update_ai_settings(), so what is read here is what an admin saved.
import { corsHeaders } from "./cors.ts";
import { parseValidationWeights, type ValidationWeights } from "./aiMath.ts";

export type AiModule = "validation" | "strategy" | "chat" | "match" | "ideas_hub";

type SettingsReader = {
  from(name: "ai_settings"): {
    select(columns: string): {
      maybeSingle(): PromiseLike<{ data: { modules_enabled?: unknown; validation_weights?: unknown; match_weights?: unknown } | null; error: unknown }>;
    };
  };
};

export type AiConfig = {
  /** false when the settings could not be read (the defaults below are then used) */
  loaded: boolean;
  modules: Record<AiModule, boolean>;
  validationWeights: ValidationWeights;
  matchWeights: Record<string, Record<string, number>>;
};

const DEFAULT_MODULES: Record<AiModule, boolean> = { validation: true, strategy: true, chat: true, match: true, ideas_hub: true };

export async function loadAiConfig(client: SettingsReader): Promise<AiConfig> {
  try {
    const { data, error } = await client.from("ai_settings").select("modules_enabled, validation_weights, match_weights").maybeSingle();
    if (error || !data) throw error ?? new Error("no ai_settings row");
    const m = (data.modules_enabled ?? {}) as Record<string, unknown>;
    return {
      loaded: true,
      // a module is off only when an admin saved exactly `false`; anything else keeps the feature available
      modules: {
        validation: m.validation !== false, strategy: m.strategy !== false, chat: m.chat !== false, match: m.match !== false,
        ideas_hub: m.ideas_hub !== false,
      },
      validationWeights: parseValidationWeights(data.validation_weights),
      matchWeights: (data.match_weights ?? {}) as Record<string, Record<string, number>>,
    };
  } catch (e) {
    // Fail safe for users: if the settings cannot be read we do NOT lock every AI feature, we log it and use the built-in defaults.
    console.error("ai_settings could not be read; using defaults:", e instanceof Error ? e.message : e);
    return { loaded: false, modules: { ...DEFAULT_MODULES }, validationWeights: parseValidationWeights(null), matchWeights: {} };
  }
}

export function moduleDisabledResponse(module: AiModule): Response {
  return new Response(
    JSON.stringify({
      error: module === "ideas_hub"
        ? "The AI ideas generator is temporarily unavailable. Please try again later."
        : `The ${module} AI module is switched off by an administrator.`,
      code: "module_disabled", module,
    }),
    { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } },
  );
}

/** Returns a 503 Response when an admin switched the module off, otherwise the loaded config. */
export async function guardModule(client: SettingsReader, module: AiModule): Promise<{ blocked: Response | null; config: AiConfig }> {
  const config = await loadAiConfig(client);
  return { blocked: config.modules[module] ? null : moduleDisabledResponse(module), config };
}
