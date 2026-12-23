import { picksSchema, recommendations } from "./recommendations.ts";
import { speech } from "./speech.ts";
import { chat } from "./genie.ts";
import { rateLimit } from "express-rate-limit";
import { accounts, cookie } from "./auth.ts";
import { fileURLToPath } from "node:url";
import express from "express";
import { randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import {
  menuItem,
  profile,
  commerce,
  shop,
  visible,
  stores,
  allowed,
  eta,
} from "./commerce.ts";

import { database, hash, type User } from "./database.ts";
export const db = process.env.DATABASE_URL
  ? database(process.env.DATABASE_URL)
  : undefined;
const app = express();
if (process.env.VERCEL) app.set("trust proxy", 1);
app.use(express.json({ limit: "8kb" }));
function user(p: z.infer<typeof profile>) {
  return { p, c: commerce(p) };
}
const users = new Map<string, ReturnType<typeof user>>();
app.post("/api/eval/token", async (req, res) => {
  const parsed = profile.safeParse(req.body);
  if (!parsed.success) return res.sendStatus(400);
  const token = randomUUID();
  if (db) await db.create(parsed.data, token);
  else users.set(hash(token), user(parsed.data));
  res.set("Cache-Control", "no-store").json({ token });
});
app.use("/api/voice", speech(db, cookie));
app.use("/api", accounts(db));
app.post(
  "/api/chat",
  rateLimit({ windowMs: 60000, limit: 10, legacyHeaders: false }),
  async (req, res, next) => {
    if (!db || !(await db.valid(req.cookies[cookie])))
      return res.sendStatus(401);
    next();
  },
  chat(tools, cookie, db),
);
app.use(express.static(fileURLToPath(new URL("./public", import.meta.url))));
const num = z.number(),
  str = z.string(),
  bool = z.boolean();
const dish = z.object({
  id: str,
  name: str,
  price: num,
  veg: bool,
  jain: bool,
  egg: bool,
  allergens: z.array(str),
  prep: num,
  cuisine: str.optional(),
  restaurantId: str.optional(),
  restaurant: str.optional(),
  spice: num.optional(),
  rating: num.optional(),
  minutes: num.optional(),
});
const receipt = z.object({
  lines: z.array(dish.extend({ quantity: num })),
  fee: num,
  total: num,
  extraConfirmation: bool,
  blocked: bool.optional(),
});
const order = z.object({ orderId: str, status: str, receipt });
export function tools(token: string) {
  const server = new McpServer({ name: "twiggy", version: "0.1.0" });
  function tool<T extends z.ZodRawShape>(
    name: string,
    description: string,
    shape: T,
    output: z.ZodObject,
    run: (args: z.infer<z.ZodObject<T>>, user: User) => object,
  ) {
    const input = z.strictObject(shape);
    server.registerTool<z.ZodObject, z.ZodObject>(
      name,
      { description, inputSchema: input, outputSchema: output },
      async (args) => {
        const action = (u: User) => output.parse(run(input.parse(args), u));
        const data = db
          ? await db.run(token, action)
          : action(users.get(hash(token))!);
        return {
          structuredContent: data,
          content: [{ type: "text" as const, text: JSON.stringify(data) }],
        };
      },
    );
  }
  tool(
    "search_restaurants",
    "Find restaurants with eligible dishes. Prices include delivery.",
    {
      cuisine: str.optional(),
      veg: bool.optional(),
      maxPrice: num.optional(),
      minRating: num.optional(),
      maxEta: num.optional(),
    },
    z.object({
      restaurants: z.array(
        z.object({
          id: str,
          name: str,
          rating: num,
          cuisine: str,
          etaMinutes: num,
        }),
      ),
    }),
    (a, u) => {
      const matches = visible(u.p).filter(
        (d) =>
          (!a.veg || d.veg) &&
          d.price + shop.fee <= (a.maxPrice ?? Infinity) &&
          eta(u.p, d) <= (a.maxEta ?? Infinity),
      );
      return {
        restaurants: stores.flatMap(({ id, name, cuisine, rating }) => {
          const eligible = matches.filter((d) => d.restaurantId === id);
          if (
            !eligible.length ||
            rating < (a.minRating ?? 0) ||
            (a.cuisine &&
              cuisine.toLowerCase() !== a.cuisine.trim().toLowerCase())
          )
            return [];
          return [
            {
              id,
              name,
              cuisine,
              rating,
              etaMinutes: Math.min(...eligible.map((d) => eta(u.p, d))),
            },
          ];
        }),
      };
    },
  );
  tool(
    "get_menu",
    "List eligible items for one restaurant or search all local menus when omitted",
    { restaurantId: str.min(1).optional() },
    z.object({ items: z.array(dish), suggestions: picksSchema, budget: num }),
    ({ restaurantId }, u) => ({
      items: visible(
        u.p,
        restaurantId ?? u.c.view().lines[0]?.restaurantId,
      ).map((d) => ({
        ...menuItem(d),
        cuisine: stores.find((r) => r.id === d.restaurantId)?.cuisine,
        minutes: eta(u.p, d),
      })),
      suggestions: recommendations(u.p, u.c, Date.now(), restaurantId),
      budget: u.p.budget,
    }),
  );
  tool(
    "add_to_cart",
    "Set absolute quantity, zero removes. For an atomic swap also pass replaceDishId.",
    {
      dishId: str,
      quantity: z.int().min(0).max(99),
      replaceDishId: str.optional(),
    },
    receipt,
    (a, { c }) => c.edit(a.dishId, a.quantity, a.replaceDishId),
  );
  tool("view_cart", "Read cart", {}, receipt, (_, { c }) => c.view());
  tool(
    "preview_order",
    "Show receipt and ask. Above INR 2000 pass the first ID as previousId after approval, show new preview and ask again.",
    { previousId: str.optional() },
    receipt.extend({ confirmationId: str, expires: num }),
    (a, { c }) => c.preview(a.previousId),
  );
  tool(
    "place_order",
    "Only after explicit yes. Above INR 2000 use second preview ID and confirmedAgain=true after both approvals.",
    { confirmationId: str, confirmedAgain: bool.optional() },
    order,
    (a, { c }) => c.place(a.confirmationId, !!a.confirmedAgain),
  );
  tool("track_order", "Read status", { orderId: str }, order, (a, { c }) =>
    c.track(a.orderId),
  );
  tool(
    "cancel_order",
    "Cancel before preparation",
    { orderId: str },
    order,
    (a, { c }) => c.track(a.orderId, true),
  );
  return server;
}
app.post("/mcp", async (req, res) => {
  const token = req.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token || !(db ? await db.valid(token) : users.has(hash(token))))
    return res.sendStatus(401);
  const server = tools(token);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  res.on("close", () => void server.close());
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});
app.all("/mcp", (_, res) => res.set("Allow", "POST").sendStatus(405));
app.use(((err, req, res, next) => {
  if (res.headersSent) return next(err);
  res
    .status(err.status === 413 ? 413 : err.status === 400 ? 400 : 500)
    .json({ error: "Request failed" });
}) as express.ErrorRequestHandler);
export default app;
if (!process.env.VERCEL && import.meta.main) app.listen(3000, "127.0.0.1");
