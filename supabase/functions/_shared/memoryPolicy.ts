// Offline policy only. Scope IDs and owner must come from verified database rows.
// No caller may supply its own identity, authorization or similarity scores.
export type Scope = "conversation" | "project" | "personal";
export type Policy = Record<Scope | "write" | "retrieve", boolean>;
export const memoryOff: Readonly<Policy> = Object.freeze({
  conversation: false, project: false, personal: false, write: false, retrieve: false,
});
type Context = { owner: string; project: string | null; conversation: string };
export type Memory = {
  id: string; owner: string; project: string | null; conversation: string | null;
  scope: Scope; approved: boolean; sensitive: boolean; deleted: boolean;
  revision: number; text: string;
};
function eligible(ctx: Context, row: Memory, flags: Policy) {
  if (!ctx.owner || !ctx.conversation || ctx.owner !== row.owner ||
      row.deleted !== false || row.sensitive !== false || row.approved !== true ||
      flags[row.scope] !== true || !row.id || !Number.isSafeInteger(row.revision) ||
      row.revision < 1 || !row.text.trim() || row.text.length > 4000) return false;
  switch (row.scope) {
    case "conversation": return row.conversation === ctx.conversation && row.project === ctx.project;
    case "project": return !!ctx.project && row.project === ctx.project && row.conversation === null;
    case "personal": return row.project === null && row.conversation === null;
    default: return false;
  }
}
export function mayIndex(ctx: Context, row: Memory, flags: Policy = memoryOff) {
  return flags.write === true && eligible(ctx, row, flags);
}
type Hit = { row: Memory; indexedRevision: number; similarity: number };
export function rankContext(ctx: Context, hits: readonly Hit[], threshold: number, flags: Policy = memoryOff) {
  if (flags.retrieve !== true || !Number.isFinite(threshold) || threshold < 0 || threshold > 1) return [];
  const seen = new Set<string>();
  return hits.filter(({ row, indexedRevision, similarity }) =>
    eligible(ctx, row, flags) && row.revision === indexedRevision &&
    Number.isFinite(similarity) && similarity >= threshold && similarity <= 1
  ).sort((a,b) => b.similarity - a.similarity || a.row.id.localeCompare(b.row.id))
    .filter(({row}) => {
      const key = "text:" + row.text.trim().normalize("NFC");
      if (seen.has(key) || seen.has("id:" + row.id)) return false;
      seen.add(key); seen.add("id:" + row.id);
      return true;
    }).slice(0, 8).map(({row}) => ({id: row.id, scope: row.scope, text: row.text}));
}
