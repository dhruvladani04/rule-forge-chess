export interface DiffEntry {
  /** Dotted path; list items keyed by id use `triggers[id=to_wild]` so reordering is not a rewrite. */
  path: string;
  op: "add" | "remove" | "change";
  before?: unknown;
  after?: unknown;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const idOf = (v: unknown): string | undefined =>
  isObj(v) && typeof v.id === "string" ? v.id : undefined;
const join = (base: string, key: string) => (base ? `${base}.${key}` : key);

/** Structural diff of two specs (FR-SPEC-12). Pass normalized specs so defaults do not show up. */
export function specDiff(a: unknown, b: unknown): DiffEntry[] {
  const out: DiffEntry[] = [];
  walk(a, b, "", out);
  return out;
}

function walk(a: unknown, b: unknown, path: string, out: DiffEntry[]): void {
  if (a === b) return;
  if (Array.isArray(a) && Array.isArray(b)) {
    const keyed = [...a, ...b].length > 0 && [...a, ...b].every((v) => idOf(v) !== undefined);
    if (keyed) {
      const left = new Map(a.map((v) => [idOf(v) as string, v]));
      const right = new Map(b.map((v) => [idOf(v) as string, v]));
      for (const [id, v] of left) {
        const p = `${path}[id=${id}]`;
        if (!right.has(id)) out.push({ path: p, op: "remove", before: v });
        else walk(v, right.get(id), p, out);
      }
      for (const [id, v] of right)
        if (!left.has(id)) out.push({ path: `${path}[id=${id}]`, op: "add", after: v });
      return;
    }
    const n = Math.max(a.length, b.length);
    for (let i = 0; i < n; i++) {
      const p = join(path, String(i));
      if (i >= a.length) out.push({ path: p, op: "add", after: b[i] });
      else if (i >= b.length) out.push({ path: p, op: "remove", before: a[i] });
      else walk(a[i], b[i], p, out);
    }
    return;
  }
  if (isObj(a) && isObj(b)) {
    for (const k of Object.keys(a).sort()) {
      const p = join(path, k);
      if (!(k in b)) out.push({ path: p, op: "remove", before: a[k] });
      else walk(a[k], b[k], p, out);
    }
    for (const k of Object.keys(b).sort())
      if (!(k in a)) out.push({ path: join(path, k), op: "add", after: b[k] });
    return;
  }
  out.push({ path, op: "change", before: a, after: b });
}
