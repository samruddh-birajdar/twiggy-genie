import { recommendations } from "./recommendations.ts";
import { setTimeout as delay } from "node:timers/promises";
import { menuItem, allowed, menu, shop, eta } from "./commerce.ts";
import { randomUUID } from "node:crypto";
import express from "express";
import cookieParser from "cookie-parser";
import { rateLimit } from "express-rate-limit";
import { hash as passwordHash, verify } from "@node-rs/argon2";
import { z } from "zod";
import { database, hash } from "./database.ts";
import { profile } from "./commerce.ts";

const credentials = z.strictObject({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  password: z.string().min(12).max(128),
});
const details = profile.extend({ address: z.string().trim().min(3).max(300) });
const signup = credentials.extend(details.shape);
const secure = process.env.NODE_ENV === "production";
export const cookie = secure ? "__Host-twiggy" : "twiggy";
const options = {
  httpOnly: true,
  secure,
  sameSite: "strict" as const,
  path: "/",
};
const digest = (value: string) =>
  passwordHash(value, { memoryCost: 19456, timeCost: 2, parallelism: 1 });
const dummy = digest(randomUUID());

export function accounts(db?: ReturnType<typeof database>) {
  const router = express.Router();
  router.use(cookieParser());
  router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!db) return res.status(503).json({ error: "Database required" });
    if (
      req.method !== "GET" &&
      (!req.is("application/json") ||
        (req.get("sec-fetch-site") &&
          req.get("sec-fetch-site") !== "same-origin"))
    )
      return res.sendStatus(403);
    next();
  });
  if (!db) return router;
  const { sql } = db;
  router.use(
    "/auth",
    rateLimit({
      windowMs: 60000,
      limit: 15,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: "Please wait a minute before trying again." },
    }),
  );
  // Guest rows have no usable password and cannot sign in via email.
  router.post("/auth/guest", async (_, res) => {
    const token = randomUUID(),
      id = randomUUID();
    const prefs = { city: "Pune", diet: "veg", budget: 500, allergens: [] };
    const address = "Demo address, FC Road";
    await sql.begin(async (tx) => {
      await tx`DELETE FROM twiggy_users u USING twiggy_accounts a WHERE u.id=a.user_id AND a.password_hash='!guest' AND u.expires_at<=now()`;
      await tx`INSERT INTO twiggy_users(id,profile,token_hash) VALUES (${id},${tx.json(prefs)},${hash(token)})`;
      await tx`INSERT INTO twiggy_accounts(user_id,email,password_hash,address) VALUES (${id},${id + "@guest.invalid"},'!guest',${address})`;
    });
    res
      .cookie(cookie, token, options)
      .status(201)
      .json({ email: null, address, ...prefs });
  });
  router.post("/auth/signup", async (req, res) => {
    const input = signup.safeParse(req.body);
    if (!input.success)
      return res
        .status(400)
        .json({ error: "Check email, password and delivery preferences." });
    const { email, password, address, ...prefs } = input.data;
    const token = randomUUID(),
      id = randomUUID(),
      encoded = await digest(password);
    try {
      await sql.begin(async (tx) => {
        await tx`INSERT INTO twiggy_users(id,profile,token_hash) VALUES (${id},${tx.json(prefs)},${hash(token)})`;
        await tx`INSERT INTO twiggy_accounts VALUES (${id},${email},${encoded},${address})`;
      });
    } catch (e) {
      if (
        e instanceof Error &&
        "code" in e &&
        e.code === "23505" &&
        "constraint_name" in e &&
        e.constraint_name === "twiggy_accounts_email_key"
      )
        return res.status(409).json({
          error:
            "This email is already registered. Sign in or use a different email.",
        });
      throw e;
    }
    res
      .cookie(cookie, token, options)
      .status(201)
      .json({ email, address, ...prefs });
  });
  router.post("/auth/login", async (req, res) => {
    const input = credentials.safeParse(req.body);
    if (!input.success) return res.sendStatus(401);
    const { email, password } = input.data;
    const [account] =
      await sql`SELECT user_id,password_hash FROM twiggy_accounts WHERE email=${email} AND password_hash<>'!guest'`;
    const valid = await verify(
      account?.password_hash ?? (await dummy),
      password,
    );
    if (!account || !valid) return res.sendStatus(401);
    const token = randomUUID();
    await sql`UPDATE twiggy_users SET token_hash=${hash(token)},expires_at=now()+interval '24 hours',confirmation=NULL WHERE id=${account.user_id}`;
    res.cookie(cookie, token, options).sendStatus(204);
  });
  router.use(async (req, res, next) => {
    const token = req.cookies[cookie];
    if (typeof token !== "string") return res.sendStatus(401);
    res.locals.key = hash(token);
    next();
  });
  router.post("/auth/logout", async (_, res) => {
    await sql`UPDATE twiggy_users SET expires_at=now(),confirmation=NULL WHERE token_hash=${res.locals.key}`;
    res.clearCookie(cookie, options).sendStatus(204);
  });
  // A short stream fits serverless hosts. EventSource reconnects for active orders.
  router.get("/orders/events", async (req, res) => {
    res.set({
      "Content-Type": "text/event-stream",
      "Cache-Control": "private, no-store, no-transform",
    });
    const stop = new AbortController();
    res.once("close", () => stop.abort());
    let last = "";
    for (let i = 0; i < 4 && !stop.signal.aborted; i++) {
      try {
        const { orders } = (await db.run(req.cookies[cookie], ({ c }) => {
          const recent = c
            .state()
            .orders.sort((a, b) => b[1].created - a[1].created);
          return {
            orders: recent
              .map(([id]) => c.track(id))
              .filter(
                (o, index) =>
                  index < 3 || !["CANCELLED", "DELIVERED"].includes(o.status),
              ),
          };
        })) as { orders: { status: string }[] };
        const data = JSON.stringify(orders);
        if (last !== data) res.write("retry: 3000\ndata: " + data + "\n\n");
        else res.write(": heartbeat\n\n");
        last = data;
        if (orders.every((o) => ["DELIVERED", "CANCELLED"].includes(o.status)))
          break;
      } catch (e) {
        if (e instanceof Error && e.message === "Expired session")
          res.write("event: expired\ndata: {}\n\n");
        break;
      }
      if (i < 3)
        await delay(7000, undefined, { signal: stop.signal }).catch(() => {});
    }
    res.end();
  });
  router.post("/demo", async (req, res) => {
    const input = z
      .union([
        z.strictObject({
          dishId: z.string(),
          quantity: z.int().min(0).max(99),
        }),
        z.strictObject({}),
      ])
      .safeParse(req.body);
    if (!input.success) return res.sendStatus(400);
    const change = input.data;
    try {
      const result = await db.run(req.cookies[cookie], ({ p, c }) => {
        const items =
          c.local() && shop.open
            ? menu.filter(
                (d) => allowed(p, d) && d.price + shop.fee <= p.budget,
              )
            : [];
        const cart =
          "dishId" in change
            ? c.edit(change.dishId, change.quantity)
            : c.view();
        return {
          items: [
            ...items,
            ...cart.lines.filter((l) => !items.some((i) => i.id === l.id)),
          ].map((d) => ({ ...menuItem(d), minutes: eta(d.prep) })),
          cart,
          budget: p.budget,
          fee: shop.fee,
          suggestions: recommendations(p, c),
          hasOrders: c.state().orders.length > 0,
        };
      });
      res.json(result);
    } catch (e) {
      if (e instanceof Error && e.message === "Expired session")
        return res.sendStatus(401);
      if (e instanceof Error && e.message.startsWith("Over budget"))
        return res
          .status(400)
          .json({ error: "That exceeds your budget including delivery." });
      throw e;
    }
  });
  router.get("/profile", async (_, res) => {
    const [row] =
      await sql`SELECT CASE WHEN password_hash<>'!guest' THEN email END AS email,address,profile FROM twiggy_users u JOIN twiggy_accounts a ON u.id=a.user_id WHERE token_hash=${res.locals.key} AND expires_at>now()`;
    if (!row) return res.sendStatus(401);
    res.json({ email: row.email, address: row.address, ...row.profile });
  });
  router.put("/profile", async (req, res) => {
    const input = details.safeParse(req.body);
    if (!input.success)
      return res.status(400).json({ error: "Invalid profile" });
    const { address, ...prefs } = input.data;
    const saved = await sql.begin(async (tx) => {
      const [row] =
        await tx`UPDATE twiggy_users u SET profile=${tx.json(prefs)},confirmation=NULL,chat_limits='{}',
      cart=CASE WHEN profile IS DISTINCT FROM ${tx.json(prefs)}::jsonb THEN '[]'::jsonb ELSE cart END
      FROM twiggy_accounts a WHERE a.user_id=u.id AND token_hash=${res.locals.key} AND expires_at>now() RETURNING u.id,CASE WHEN a.password_hash<>'!guest' THEN a.email END AS email`;
      if (!row) return;
      await tx`UPDATE twiggy_accounts SET address=${address} WHERE user_id=${row.id}`;
      return { email: row.email, ...input.data };
    });
    if (!saved) return res.sendStatus(401);
    res.json(saved);
  });
  return router;
}
