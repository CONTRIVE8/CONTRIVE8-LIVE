import { describe, it, expect } from "vitest";
import { describeSaveError, errorMessage, readFunctionError } from "./errors";

describe("errorMessage - Supabase errors are plain objects, not Error instances", () => {
  it("reads the real reason from a PostgREST error object (this was thrown away before)", () => {
    expect(errorMessage({ message: "permission denied for table profile_private", code: "42501" })).toBe("permission denied for table profile_private");
  });
  it("reads Error instances and strings, and falls back politely", () => {
    expect(errorMessage(new Error("boom"))).toBe("boom");
    expect(errorMessage("plain")).toBe("plain");
    expect(errorMessage(null)).toBe("Please try again.");
    expect(errorMessage({})).toBe("Please try again.");
  });
});
describe("describeSaveError", () => {
  it("a taken username says so", () => expect(describeSaveError({ code: "23505", message: 'duplicate key value violates unique constraint "profiles_username_key"' })).toMatch(/username was just taken/));
  it("a permission problem is not shown as a raw SQL message", () => expect(describeSaveError({ code: "42501", message: "permission denied for table x" })).toBe("You don't have permission to change that."));
  it("network failures are explained", () => expect(describeSaveError(new Error("TypeError: Failed to fetch"))).toMatch(/connection/));
  it("anything else shows the actual message", () => expect(describeSaveError({ message: "Enter a valid phone number" })).toBe("Enter a valid phone number"));
});
describe("readFunctionError", () => {
  it("shows the reason the Edge Function sent back", async () => {
    const context = new Response(JSON.stringify({ error: "Type DELETE to confirm." }), { status: 400 });
    expect(await readFunctionError({ message: "Edge Function returned a non-2xx status code", context })).toBe("Type DELETE to confirm.");
  });
  it("falls back when there is no body", async () => expect(await readFunctionError({ message: "x" }, "fallback")).toBe("fallback"));
  it("a network failure is described plainly", async () => expect(await readFunctionError({ message: "Failed to send a request to the Edge Function" })).toMatch(/connection/));
});
