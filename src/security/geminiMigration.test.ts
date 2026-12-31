import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = (file: string) => readFileSync("supabase/functions/" + file, "utf8");
describe("Gemini migration boundaries", () => {
  it("does not activate embeddings when a generation key exists", () => {
    const chat = source("ai-chat/index.ts");
    expect(chat).not.toMatch(/embedContent|embedText|text-embedding-004|match_chat_memories|chat_message_embeddings/);
    expect(chat).toContain("messages.slice(-20)");
    expect(chat).toContain('eq("user_id", userId)');
    expect(chat).not.toMatch(/summarizeAndSaveMemory|user_ai_memory|LOVABLE_API_KEY/);
  });
});
