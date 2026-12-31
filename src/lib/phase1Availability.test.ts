import { it, expect } from "vitest";
import { phase1Available } from "./phase1Availability";
it("only exposes schema-dependent features on the development backend", () => {
  expect(phase1Available()).toBe(false);
  expect(phase1Available("https://hgbuphpufacjkcjquupd.supabase.co")).toBe(false);
  expect(phase1Available("https://pvtjbwhwehujmywfgtjj.supabase.co.attacker.invalid")).toBe(false);
  expect(phase1Available("https://pvtjbwhwehujmywfgtjj.supabase.co/")).toBe(true);
});
