import { describe, it, expect } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { patchLikeEverywhere } from "./interactionCache";

const mk = () => {
  const qc = new QueryClient();
  qc.setQueryData(["posts", "me"], [{ id: "v1", is_liked: false, likes_count: 2 }, { id: "p2", is_liked: false, likes_count: 0 }]);
  qc.setQueryData(["shorts", "all", null], [{ id: "v1", source: "post", is_liked: false, likes_count: 2 }, { id: "v1", source: "short", is_liked: false, likes_count: 9 }]);
  return qc;
};
const posts = (qc: QueryClient) => qc.getQueryData<{ id: string; is_liked: boolean; likes_count: number }[]>(["posts", "me"])!;
const shorts = (qc: QueryClient) => qc.getQueryData<{ source: string; is_liked: boolean; likes_count: number }[]>(["shorts", "all", null])!;

describe("a like is patched in BOTH feeds at once", () => {
  it("liking a video post in Home updates its SeedShorts copy (source post) - and not a different short with the same id", () => {
    const qc = mk();
    patchLikeEverywhere(qc, "post", "v1", true);
    expect(posts(qc)[0]).toMatchObject({ is_liked: true, likes_count: 3 });
    expect(shorts(qc)[0]).toMatchObject({ is_liked: true, likes_count: 3 });
    expect(shorts(qc)[1]).toMatchObject({ is_liked: false, likes_count: 9 });
    expect(posts(qc)[1]).toMatchObject({ is_liked: false, likes_count: 0 });
  });
  it("unliking in SeedShorts updates Home, never below zero", () => {
    const qc = mk();
    patchLikeEverywhere(qc, "post", "v1", true);
    patchLikeEverywhere(qc, "post", "v1", false);
    expect(posts(qc)[0]).toMatchObject({ is_liked: false, likes_count: 2 });
    patchLikeEverywhere(qc, "post", "p2", false);
    expect(posts(qc)[1].likes_count).toBe(0);
  });
  it("a real short only touches the shorts cache", () => {
    const qc = mk();
    patchLikeEverywhere(qc, "short", "v1", true);
    expect(shorts(qc)[1]).toMatchObject({ is_liked: true, likes_count: 10 });
    expect(shorts(qc)[0].is_liked).toBe(false);
    expect(posts(qc)[0].is_liked).toBe(false);
  });
  it("undo restores everything when the database refuses", () => {
    const qc = mk();
    const undo = patchLikeEverywhere(qc, "post", "v1", true);
    undo();
    expect(posts(qc)[0]).toMatchObject({ is_liked: false, likes_count: 2 });
    expect(shorts(qc)[0]).toMatchObject({ is_liked: false, likes_count: 2 });
  });
});
