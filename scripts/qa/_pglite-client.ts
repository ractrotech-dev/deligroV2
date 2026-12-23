/**
 * A stand-in for the Supabase client over PGlite, for tests that run the app's own data
 * modules. Only the calls those modules make, turned into SQL as service_role, with the two
 * limits of the hosted API that a small fixture never meets:
 *   - a select answers with at most 1,000 rows and says nothing about the rest;
 *   - an `in.(…)` list travels in the URL, and too many ids is refused (measured on the
 *     live project: 600 uuids pass, 800 do not).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
const ROW_CAP = 1000;
const MAX_IN_IDS = 600;

type Answer = { data: any; error: any; count?: number | null };

const lit = (v: unknown): string => {
  if (v === null || v === undefined) return "null";
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return `'${(typeof v === "object" ? JSON.stringify(v) : String(v)).replace(/'/g, "''")}'`;
};

/** table → how it joins to `t`, for the embeds used here. Everything else is `t.<name>_id = x.id`. */
const CHILD_OF: Record<string, string> = { "orders.deliveries": "order_id", "vendor_settlements.vendor_settlement_orders": "settlement_id" };
const PARENT_KEY: Record<string, string> = { restaurants: "restaurant_id", orders: "order_id" };

function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

interface Embed { alias: string; table: string; inner: boolean; cols: string }
function embedOf(col: string): Embed | null {
  const m = /^(?:(\w+):)?(\w+)(?:!(\w+))?\(([\s\S]*)\)$/.exec(col);
  return m ? { alias: m[1] ?? m[2], table: m[2], inner: m[3] === "inner", cols: m[4] } : null;
}

export function pgliteClient(db: any) {
  let queue: Promise<unknown> = Promise.resolve();
  const run = (sql: string): Promise<any[]> => {
    const p = queue.then(async () => {
      await db.exec(`reset role; select set_config('test.jwt','{"role":"service_role"}',false); set role service_role;`);
      try {
        return (await db.query(sql)).rows;
      } finally {
        await db.exec(`reset role; select set_config('test.jwt','',false);`);
      }
    });
    queue = p.catch(() => undefined);
    return p;
  };
  const failed = (e: any): Answer => ({ data: null, error: { message: String(e.message), code: e.code ?? "XX000", details: null } });

  class Query implements PromiseLike<Answer> {
    private filters: { col: string; sql: (ref: string) => string }[] = [];
    private sort: string[] = [];
    private window: [number, number] | null = null;
    private max: number | null = null;
    private one: "no" | "maybe" | "must" = "no";
    private cols = "*";
    private opt: { count?: string; head?: boolean } = {};
    private op: "select" | "insert" | "update" | "delete" = "select";
    private body: any = null;
    private returning = false;
    private refused: string | null = null;
    constructor(private table: string) {}

    select(cols = "*", opt: any = {}) { this.cols = cols; this.opt = opt; this.returning = true; return this; }
    insert(body: any) { this.op = "insert"; this.body = body; return this; }
    update(body: any) { this.op = "update"; this.body = body; return this; }
    delete() { this.op = "delete"; return this; }
    private where(col: string, sql: (ref: string) => string) { this.filters.push({ col, sql }); return this; }
    eq(c: string, v: unknown) { return this.where(c, (r) => `${r} = ${lit(v)}`); }
    neq(c: string, v: unknown) { return this.where(c, (r) => `${r} <> ${lit(v)}`); }
    gt(c: string, v: unknown) { return this.where(c, (r) => `${r} > ${lit(v)}`); }
    gte(c: string, v: unknown) { return this.where(c, (r) => `${r} >= ${lit(v)}`); }
    lt(c: string, v: unknown) { return this.where(c, (r) => `${r} < ${lit(v)}`); }
    lte(c: string, v: unknown) { return this.where(c, (r) => `${r} <= ${lit(v)}`); }
    is(c: string, v: unknown) { return this.where(c, (r) => `${r} is ${lit(v)}`); }
    not(c: string, op: string, v: unknown) {
      if (op !== "is") throw new Error(`not.${op} is not supported here`);
      return this.where(c, (r) => `${r} is not ${lit(v)}`);
    }
    in(c: string, v: unknown[]) {
      if (v.length > MAX_IN_IDS) this.refused = `Bad Request: ${v.length} ids in ${this.table}.${c}`;
      return this.where(c, (r) => (v.length ? `${r}::text in (${v.map((x) => lit(String(x))).join(",")})` : "false"));
    }
    /** `a.is.null,b.eq.x` only. */
    or(expr: string) {
      const parts = expr.split(",").map((p) => {
        const [col, op, ...rest] = p.split(".");
        const value = rest.join(".");
        if (op === "is" && value === "null") return `t.${col} is null`;
        if (op === "eq") return `t.${col}::text = ${lit(value)}`;
        throw new Error(`or(${p}) is not supported here`);
      });
      return this.where("", () => `(${parts.join(" or ")})`);
    }
    order(c: string, o: { ascending?: boolean } = {}) { this.sort.push(`t.${c} ${o.ascending === false ? "desc" : "asc"}`); return this; }
    range(from: number, to: number) { this.window = [from, to]; return this; }
    limit(n: number) { this.max = n; return this; }
    single() { this.one = "must"; return this; }
    maybeSingle() { this.one = "maybe"; return this; }
    overrideTypes() { return this; }
    returns() { return this; }

    private join(e: Embed): string {
      const child = CHILD_OF[`${this.table}.${e.table}`];
      return child ? `x.${child} = t.id` : `x.id = t.${PARENT_KEY[e.table] ?? `${e.table}_id`}`;
    }
    private compile(): { cols: string; where: string } {
      const parts = splitTop(this.cols);
      const embeds = parts.map(embedOf).filter((e): e is Embed => e !== null);
      const conds: string[] = [];
      const inside = (e: Embed) =>
        [this.join(e), ...this.filters.filter((f) => f.col.startsWith(`${e.alias}.`)).map((f) => f.sql(`x.${f.col.slice(e.alias.length + 1)}`))].join(" and ");
      for (const f of this.filters) {
        if (f.col.includes(".")) continue;
        const e = embeds.find((x) => x.alias === f.col);
        // `.is("alias", null)`: keep the rows whose embed came back empty.
        if (e) conds.push(`not exists (select 1 from public.${e.table} x where ${inside(e)})`);
        else conds.push(f.sql(`t.${f.col}`));
      }
      for (const e of embeds) if (e.inner) conds.push(`exists (select 1 from public.${e.table} x where ${inside(e)})`);
      const cols = parts
        .map((p) => {
          const e = embedOf(p);
          if (!e) return p === "*" ? "t.*" : `t.${p}`;
          if (e.cols.trim() === "count") return `(select json_build_array(json_build_object('count', count(*))) from public.${e.table} x where ${inside(e)}) as ${e.alias}`;
          const inner = splitTop(e.cols)
            .map((c) => {
              const n = embedOf(c);
              if (!n) return `x.${c}`;
              const child = CHILD_OF[`${e.table}.${n.table}`];
              const on = child ? `y.${child} = x.id` : `y.id = x.${PARENT_KEY[n.table] ?? `${n.table}_id`}`;
              return `(select row_to_json(z) from (select ${n.cols} from public.${n.table} y where ${on} limit 1) z) as ${n.alias}`;
            })
            .join(", ");
          return `(select row_to_json(w) from (select ${inner} from public.${e.table} x where ${inside(e)} limit 1) w) as ${e.alias}`;
        })
        .join(", ");
      return { cols, where: conds.length ? ` where ${conds.join(" and ")}` : "" };
    }

    private async answer(): Promise<Answer> {
      if (this.refused) return { data: null, error: { message: this.refused, code: "" } };
      try {
        const { cols, where } = this.compile();
        let rows: any[];
        if (this.op === "select") {
          const count = this.opt.count ? Number((await run(`select count(*) c from public.${this.table} t${where}`))[0].c) : null;
          if (this.opt.head) return { data: null, error: null, count };
          const limit = Math.min(ROW_CAP, this.max ?? ROW_CAP, this.window ? this.window[1] - this.window[0] + 1 : ROW_CAP);
          const order = this.sort.length ? ` order by ${this.sort.join(", ")}` : "";
          rows = (await run(`select row_to_json(z) j from (select ${cols} from public.${this.table} t${where}${order} limit ${limit} offset ${this.window?.[0] ?? 0}) z`)).map((r) => r.j);
          if (this.one === "must" && rows.length !== 1) return { data: null, error: { code: "PGRST116", message: "not one row" } };
          return { data: this.one === "no" ? rows : (rows[0] ?? null), error: null, count };
        }
        if (this.op === "insert") {
          const list = Array.isArray(this.body) ? this.body : [this.body];
          const keys = Object.keys(list[0]);
          rows = await run(`insert into public.${this.table} as t (${keys.join(",")}) values ${list.map((b: any) => `(${keys.map((k) => lit(b[k])).join(",")})`).join(",")} returning row_to_json(t) j`);
        } else if (this.op === "update") {
          rows = await run(`update public.${this.table} t set ${Object.entries(this.body).map(([k, v]) => `${k} = ${lit(v)}`).join(", ")}${where} returning row_to_json(t) j`);
        } else rows = await run(`delete from public.${this.table} t${where} returning row_to_json(t) j`);
        rows = rows.map((r) => r.j);
        return { data: this.returning ? (this.one === "no" ? rows : (rows[0] ?? null)) : null, error: null };
      } catch (e) {
        return failed(e);
      }
    }
    then<A, B>(ok?: ((v: Answer) => A | PromiseLike<A>) | null, bad?: ((e: unknown) => B | PromiseLike<B>) | null) {
      return this.answer().then(ok, bad);
    }
  }

  return {
    from: (table: string) => new Query(table),
    rpc: async (name: string, args: Record<string, unknown> = {}): Promise<Answer> => {
      const arg = (v: unknown) => (Array.isArray(v) ? `array[${v.map(lit).join(",")}]::uuid[]` : lit(v));
      try {
        const call = Object.entries(args).map(([k, v]) => `${k} => ${arg(v)}`).join(", ");
        return { data: (await run(`select to_json(public.${name}(${call})) j`))[0]?.j ?? null, error: null };
      } catch (e) {
        return failed(e);
      }
    },
  };
}
