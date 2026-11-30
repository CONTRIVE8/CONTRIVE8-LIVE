/**
 * A small in-memory stand-in for the Supabase client, so hooks can run for real against
 * mixed data. It applies filters (eq / in / not-in / neq), counts, ordering, limits,
 * update / delete, rpc, and records realtime channels.
 */
import { vi } from "vitest";

export type Row = Record<string, unknown>;
export interface FakeChannel { topic: string; handlers: { event: string; filter: Record<string, unknown>; cb: (payload?: unknown) => void }[]; removed: boolean; status?: (s: string) => void }

export function createFakeSupabase(db: Record<string, Row[]>, opts: { session?: { user: { id: string; email?: string | null } } | null } = {}) {
  const channels: FakeChannel[] = [];
  const calls: { table: string; op: string; filters: string[]; cols?: string; payload?: Row | Row[] }[] = [];
  const failNext: Record<string, string | null> = {}; // table:op -> error message

  const parseList = (s: string) => s.replace(/^\(|\)$/g, "").split(",").map((x) => x.trim());

  function builder(table: string) {
    const filters: ((r: Row) => boolean)[] = [];
    const desc: string[] = [];
    let op: "select" | "update" | "delete" | "insert" | "upsert" = "select"; let cols: string | undefined; let inserted: Row[] = [];
    let patch: Row = {}; let head = false; let wantCount = false; const order: { c: string; asc: boolean }[] = []; let lim: number | null = null;
    // Only the columns that were asked for come back, exactly like the real thing. A "*" returns
    // every column; joins (a:b(...)) are ignored. This is what lets a test prove a query never fetches private fields.
    const project = (r: Row): Row => {
      if (!cols) return r;
      const tokens: string[] = []; let depth = 0; let cur = "";
      for (const ch of cols) { if (ch === "(") depth++; if (ch === ")") depth--; if (ch === "," && depth === 0) { tokens.push(cur.trim()); cur = ""; } else cur += ch; }
      if (cur.trim()) tokens.push(cur.trim());
      if (tokens.includes("*")) return r;
      const out: Row = {};
      for (const t of tokens) if (!t.includes("(") && !t.includes(":")) out[t] = r[t];
      return out;
    };
    const run = () => {
      const key = `${table}:${op}`;
      calls.push({ table, op, filters: [...desc], cols, payload: op === "update" ? patch : op === "insert" || op === "upsert" ? inserted : undefined });
      if (failNext[key]) { const message = failNext[key]!; failNext[key] = null; return { data: null, error: new Error(message), count: null }; }
      if (op === "upsert") { const t = (db[table] ??= []); for (const r of inserted) { const ex = t.find((x) => x.id === r.id); if (ex) Object.assign(ex, r); else t.push({ ...r }); } return { data: inserted, error: null, count: inserted.length }; }
      if (op === "insert") { (db[table] ??= []).push(...inserted); return { data: inserted, error: null, count: inserted.length }; }
      const all = db[table] ?? [];
      const matched = all.filter((r) => filters.every((f) => f(r)));
      if (op === "update") { matched.forEach((r) => Object.assign(r, patch)); return { data: matched, error: null, count: matched.length }; }
      if (op === "delete") { db[table] = all.filter((r) => !matched.includes(r)); return { data: matched, error: null, count: matched.length }; }
      let rows = [...matched];
      if (order.length) rows.sort((a, b) => { for (const o of order) { const x = String(a[o.c]), y = String(b[o.c]); if (x !== y) return (x < y ? -1 : 1) * (o.asc ? 1 : -1); } return 0; });
      const total = rows.length;
      if (lim != null) rows = rows.slice(0, lim);
      return { data: head ? null : rows.map(project), error: null, count: wantCount ? total : null };
    };
    const api: Record<string, unknown> = {
      select: (c?: string, o?: { count?: string; head?: boolean }) => { cols = c; head = !!o?.head; wantCount = !!o?.count; return api; },
      update: (p: Row) => { op = "update"; patch = p; return api; },
      delete: () => { op = "delete"; return api; },
      insert: (rows: Row | Row[]) => { op = "insert"; inserted = Array.isArray(rows) ? rows : [rows]; return api; },
      upsert: (rows: Row | Row[]) => { op = "upsert"; inserted = Array.isArray(rows) ? rows : [rows]; return api; },
      eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); desc.push(`eq ${c}=${String(v)}`); return api; },
      neq: (c: string, v: unknown) => { filters.push((r) => r[c] !== v); desc.push(`neq ${c}=${String(v)}`); return api; },
      in: (c: string, vs: unknown[]) => { filters.push((r) => vs.includes(r[c])); desc.push(`in ${c}`); return api; },
      not: (c: string, o: string, v: string) => { if (o === "in") { const list = parseList(v); filters.push((r) => !list.includes(String(r[c]))); desc.push(`not ${c} in ${v}`); } return api; },
      order: (c: string, o?: { ascending?: boolean }) => { order.push({ c, asc: o?.ascending !== false }); return api; },
      lt: (c: string, v: unknown) => { filters.push((r) => String(r[c]) < String(v)); desc.push(`lt ${c}=${String(v)}`); return api; },
      // only the keyset form used for newest-first paging: "created_at.lt.X,and(created_at.eq.X,id.lt.Y)"
      or: (expr: string) => { const m = /^(\w+)\.lt\.([^,]+),and\((\w+)\.eq\.([^,]+),(\w+)\.lt\.([^)]+)\)$/.exec(expr); if (m) { const [, c1, v1, c2, v2, c3, v3] = m; filters.push((r) => String(r[c1]) < v1 || (String(r[c2]) === v2 && String(r[c3]) < v3)); } desc.push(`or ${expr}`); return api; },
      limit: (n: number) => { lim = n; return api; },
      maybeSingle: () => { const r = run(); return Promise.resolve({ data: ((r.data as Row[] | null) ?? [])[0] ?? null, error: r.error }); },
      single: () => (api.maybeSingle as () => Promise<unknown>)(),
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej),
    };
    return api;
  }

  const rpcs: Record<string, (args?: Row) => unknown> = {};
  const supabase = {
    from: (t: string) => builder(t),
    rpc: vi.fn((name: string, args?: Row) => {
      const fn = rpcs[name];
      if (!fn) return Promise.resolve({ data: null, error: new Error(`rpc ${name} not faked`) });
      try { return Promise.resolve({ data: fn(args), error: null }); } catch (e) { return Promise.resolve({ data: null, error: e as Error }); }
    }),
    channel: (topic: string) => {
      const ch: FakeChannel = { topic, handlers: [], removed: false };
      channels.push(ch);
      const api = {
        on: (_type: string, filter: Record<string, unknown>, cb: (payload?: unknown) => void) => { ch.handlers.push({ event: String(filter.event), filter, cb }); return api; },
        subscribe: (cb?: (s: string) => void) => { ch.status = cb; return api; },
      };
      return Object.assign(api, { __ch: ch });
    },
    removeChannel: vi.fn((c: { __ch: FakeChannel }) => { c.__ch.removed = true; }),
    auth: {
      getSession: () => Promise.resolve({ data: { session: opts.session ?? null } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
      signOut: vi.fn(() => Promise.resolve({ error: null })),
    },
  };

  return { supabase, channels, calls, rpcs, failNext, fire: (topicPrefix: string, event: string, payload?: unknown) => channels.filter((c) => c.topic.startsWith(topicPrefix) && !c.removed).forEach((c) => c.handlers.filter((h) => h.event === event).forEach((h) => h.cb(payload))),
    /** the realtime connection (re)established */
    reconnect: (topicPrefix: string) => channels.filter((c) => c.topic.startsWith(topicPrefix) && !c.removed).forEach((c) => c.status?.("SUBSCRIBED")) };
}
