import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/** Guards the Learning design: no mock data left, answers never fetched by student code, private media only through signed URLs. */
const SRC = join(process.cwd(), "src");
function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(f) ? [p] : [];
  });
}
const files = walk(SRC).filter((f) => !/\.test\.tsx?$/.test(f) && !f.replace(/\\/g, "/").includes("integrations/supabase"));
const read = (f: string) => readFileSync(f, "utf8");
const rel = (f: string) => relative(SRC, f).replace(/\\/g, "/");

describe("learning architecture", () => {
  it("no code reads the old mock tables", () => {
    const bad = files.filter((f) => /learning_tracks|user_progress|lesson-verifier/.test(read(f))).map(rel);
    expect(bad).toEqual([]);
  });
  it("answer keys are only touched by the mentor's question editor hook", () => {
    const users = files.filter((f) => read(f).includes("learning_question_keys")).map(rel);
    expect(users).toEqual(["hooks/useLearning.ts"]);
    // and inside that hook only the author-side functions (questions + duplicate) use them
    const src = read(join(SRC, "hooks/useLearning.ts"));
    const student = src.slice(src.indexOf("// ---- quizzes") > -1 ? src.indexOf("// ---- quizzes") : 0, src.indexOf("useQuizRunner"));
    expect(student).not.toContain("learning_question_keys");
  });
  it("private lesson files are only opened through signed URLs", () => {
    const hook = read(join(SRC, "hooks/useLearning.ts"));
    expect(hook).toContain("createSignedUrl");
    const publicMedia = files.filter((f) => /\.from\(\s*(MEDIA_BUCKET|["'`]learning-media["'`])\s*\)\s*\.getPublicUrl/.test(read(f))).map(rel);
    expect(publicMedia).toEqual([]);
  });
  it("progress, attempts and history are never written straight to their tables", () => {
    const writers = files.filter((f) => /from\(["'`]learning_(progress|attempts|history|certificates)["'`]\)\s*\.(insert|update|upsert)/.test(read(f))).map(rel);
    expect(writers).toEqual([]);
  });
  it("nothing in the student UI sets a score or completion itself", () => {
    const quiz = read(join(SRC, "components/learning/viewers/QuizRunner.tsx"));
    expect(quiz).toContain("useQuizRunner");
    expect(quiz).not.toMatch(/passed:\s*true|percent:\s*100/);
  });
});
