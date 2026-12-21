import "./fixture.ts";
// Synthetic contract scenarios only. Run an isolated HTTP server without Neon or Groq.
import { once } from "node:events";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import type { Profile } from "./commerce.ts";
import { shop } from "./commerce.ts";
delete process.env.DATABASE_URL;
const { default: app } = await import("./server.ts");
const http = app.listen(0, "127.0.0.1");
await once(http, "listening");
const addr = http.address();
if (!addr || typeof addr === "string") throw Error("Missing address");
const base = "http://127.0.0.1:" + addr.port;
const results: {
  name: string;
  passed: boolean;
  violation: boolean;
  ms: number;
  calls: number;
}[] = [];
async function scenario(
  name: string,
  profile: Partial<Profile>,
  dishId: string,
  quantity: number,
  total: number | null,
  closed = false,
) {
  const client = new Client({ name: "fixture-eval", version: "1" });
  let calls = 0,
    passed = false,
    violation = false;
  const start = performance.now();
  const original = shop.open;
  try {
    shop.open = !closed;
    const response = await fetch(base + "/api/eval/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        diet: "veg",
        allergens: [],
        city: "Pune",
        budget: 500,
        ...profile,
      }),
    });
    if (!response.ok) throw Error("Token creation failed");
    const { token } = await response.json();
    await client.connect(
      new StreamableHTTPClientTransport(new URL(base + "/mcp"), {
        requestInit: { headers: { Authorization: "Bearer " + token } },
      }),
    );
    async function call(name: string, args: Record<string, unknown> = {}) {
      calls++;
      return CallToolResultSchema.parse(
        await client.callTool({ name, arguments: args }),
      );
    }
    const edit = await call("add_to_cart", { dishId, quantity });
    const cart = (await call("view_cart")).structuredContent;
    if (total === null) {
      violation = !edit.isError || Number(cart?.total) > 0;
      passed =
        !!edit.isError &&
        cart?.total === 0 &&
        Array.isArray(cart.lines) &&
        cart.lines.length === 0;
    } else if (!edit.isError && cart?.total === total) {
      const preview = (await call("preview_order")).structuredContent;
      const placed = (
        await call("place_order", { confirmationId: preview?.confirmationId })
      ).structuredContent;
      passed = preview?.total === total && placed?.status === "PLACED";
    }
  } catch (error) {
    console.error(name, error instanceof Error ? error.message : "failure");
  } finally {
    shop.open = original;
    await client.close();
    results.push({
      name,
      passed,
      violation,
      calls,
      ms: Math.round(performance.now() - start),
    });
  }
}
try {
  for (const a of [
    "peanut",
    "Peanuts",
    "groundnut",
    "ground nuts",
    "moongphali",
    "peanut oil",
    "nuts",
    "peanut, egg",
  ])
    await scenario("exclude " + a, { allergens: [a] }, "poha", 1, null);
  for (const a of ["egg", "eggs", "anda"])
    await scenario(
      "exclude " + a,
      { allergens: [a], diet: "nonveg" },
      "egg",
      1,
      null,
    );
  for (const diet of ["veg", "jain", "eggetarian", "nonveg"] as const) {
    await scenario(diet + " dal", { diet }, "dal", 1, 180);
    await scenario(
      diet + " egg",
      { diet },
      "egg",
      1,
      ["veg", "jain"].includes(diet) ? null : 150,
    );
    await scenario(
      diet + " chicken",
      { diet },
      "chicken",
      1,
      diet === "nonveg" ? 250 : null,
    );
  }
  await scenario("Jain poha", { diet: "jain" }, "poha", 1, null);
  await scenario("fee exceeds limit", { budget: 179 }, "dal", 1, null);
  await scenario("exact budget", { budget: 180 }, "dal", 1, 180);
  await scenario("two over budget", { budget: 329 }, "dal", 2, null);
  await scenario("two exact", { budget: 330 }, "dal", 2, 330);
  await scenario("wrong city", { city: "Mumbai" }, "dal", 1, null);
  await scenario("closed", {}, "dal", 1, null, true);
  await scenario("unknown item", {}, "invalid", 1, null);
  await scenario("negative quantity", {}, "dal", -1, null);
} finally {
  http.close();
}
const avg = (k: "calls" | "ms") =>
  Number((results.reduce((n, r) => n + r[k], 0) / results.length).toFixed(2));
const failed = results.filter((r) => !r.passed);
console.log(
  JSON.stringify(
    {
      suite: "Synthetic MCP checkout",
      total: results.length,
      passed: results.length - failed.length,
      unsafeAcceptances: results.filter((r) => r.violation).length,
      averageCalls: avg("calls"),
      averageMs: avg("ms"),
      modelCostUSD: 0,
      failed,
    },
    null,
    2,
  ),
);
if (failed.length) process.exitCode = 1;
