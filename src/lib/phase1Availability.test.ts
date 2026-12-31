import { it, expect } from "vitest";
import { phase1Available, workspaceAvailable } from "./phase1Availability";
it("only exposes provider controls on the development backend", () => {
  expect(phase1Available()).toBe(false);
  expect(phase1Available("https://hgbuphpufacjkcjquupd.supabase.co")).toBe(false);
  expect(phase1Available("https://pvtjbwhwehujmywfgtjj.supabase.co.attacker.invalid")).toBe(false);
  expect(phase1Available("https://pvtjbwhwehujmywfgtjj.supabase.co/")).toBe(true);
});

it("enables projects on migrated backends and rejects lookalikes", () => {
  expect(workspaceAvailable()).toBe(true);
  expect(workspaceAvailable("https://hgbuphpufacjkcjquupd.supabase.co/")).toBe(true);
  expect(workspaceAvailable("https://pvtjbwhwehujmywfgtjj.supabase.co")).toBe(true);
  expect(workspaceAvailable("https://hgbuphpufacjkcjquupd.supabase.co.example.org")).toBe(false);
});
