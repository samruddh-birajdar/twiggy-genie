import { applyLimits, parseLimits } from "./constraints.ts";
import postgres from "postgres";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { commerce, profile, type Profile, type State } from "./commerce.ts";

export type User = { p: Profile; c: ReturnType<typeof commerce> };
export const hash = (token: string) =>
  createHash("sha256").update(token).digest("hex");
export function database(url: string) {
  const local = new URL(url).hostname === "localhost";
  const sql = postgres(url, {
    max: 5,
    prepare: false,
    idle_timeout: 15,
    connect_timeout: 10,
    ...(local
      ? { path: process.env.PG_SOCKET }
      : { ssl: "verify-full" as const }),
  });
  return {
    sql,
    close: () => sql.end(),
    async migrate() {
      const ddl = await readFile(
        new URL("./schema.sql", import.meta.url),
        "utf8",
      );
      await sql.begin(async (tx) => {
        await tx.unsafe(ddl).simple();
      });
    },
    async create(p: Profile, token: string) {
      await sql`INSERT INTO twiggy_users(id,profile,token_hash) VALUES (${randomUUID()},${sql.json(p)},${hash(token)})`;
    },
    async restrict(token: string, message: string) {
      return sql.begin(async (tx) => {
        const [row] =
          await tx`SELECT id,chat_limits FROM twiggy_users WHERE token_hash=${hash(token)} AND expires_at>now() FOR UPDATE`;
        if (!row) throw Error("Expired session");
        const limits =
          message === "reset filters"
            ? {}
            : parseLimits(message, row.chat_limits);
        await tx`UPDATE twiggy_users SET chat_limits=${tx.json(limits)},confirmation=NULL WHERE id=${row.id}`;
      });
    },
    async valid(token: string) {
      return !!(
        await sql`SELECT 1 FROM twiggy_users WHERE token_hash=${hash(token)} AND expires_at>now()`
      ).length;
    },
    async run(token: string, action: (user: User) => Record<string, unknown>) {
      return sql.begin(async (tx) => {
        // Serialize edits and single-use checkouts for this user only.
        const [row] =
          await tx`SELECT * FROM twiggy_users WHERE token_hash=${hash(token)} AND expires_at>now() FOR UPDATE`;
        if (!row) throw Error("Expired session");
        const history =
          await tx`SELECT * FROM twiggy_orders WHERE user_id=${row.id}`;
        const p = applyLimits(
          profile.parse(row.profile),
          row.chat_limits ?? {},
        );
        const state: State = {
          cart: row.cart,
          confirmation: row.confirmation ?? undefined,
          orders: history.map((o) => [
            o.id,
            {
              created: Number(o.created_ms),
              receipt: o.receipt,
              cancelled: o.cancelled,
            },
          ]),
        };
        const c = commerce(p, Date.now, state);
        const result = action({ p, c });
        const next = c.state();
        if (
          JSON.stringify(next.cart) !== JSON.stringify(state.cart) ||
          next.confirmation !== state.confirmation
        ) {
          await tx`UPDATE twiggy_users SET cart=${tx.json(next.cart)},confirmation=${next.confirmation ? tx.json(next.confirmation) : null} WHERE id=${row.id}`;
        }
        for (const [id, o] of next.orders) {
          const previous = history.find((r) => r.id === id);
          if (!previous)
            await tx`INSERT INTO twiggy_orders(user_id,id,created_ms,receipt,cancelled) VALUES (${row.id},${id},${o.created},${tx.json(o.receipt)},${o.cancelled})`;
          else if (previous.cancelled !== o.cancelled)
            await tx`UPDATE twiggy_orders SET cancelled=${o.cancelled} WHERE user_id=${row.id} AND id=${id}`;
        }
        return result;
      });
    },
  };
}
if (import.meta.main) {
  const url = process.env.DATABASE_URL;
  if (!url) throw Error("Set DATABASE_URL first");
  const db = database(url);
  try {
    await db.migrate();
  } finally {
    await db.close();
  }
}
