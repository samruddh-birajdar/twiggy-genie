import { execFile } from "node:child_process";
import { promisify } from "node:util";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
const dir = mkdtempSync(tmpdir() + "/twiggy-mcp-");
const base = "https://twiggy-genie-snowy.vercel.app";
const cli = "mcp-inspector";
async function user() {
  const resp = await fetch(base + "/api/eval/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      diet: "veg",
      allergens: ["peanuts"],
      budget: 500,
      city: "Bengaluru",
    }),
  });
  assert.equal(resp.status, 200);
  const { token } = await resp.json();
  assert.ok(token);
  return {
    type: "http",
    url: base + "/mcp",
    headers: { Authorization: "Bearer " + token },
  };
}
async function inspect(server, name, params = {}) {
  const args = [
    "--cli",
    "--config",
    dir + "/config.json",
    "--server",
    server,
    "--method",
    name ? "tools/call" : "tools/list",
  ];
  if (name)
    args.push(
      "--tool-name",
      name,
      ...Object.entries(params).flatMap(([k, v]) => [
        "--tool-arg",
        k + "=" + v,
      ]),
    );
  const result = await promisify(execFile)(cli, args, { timeout: 25000 }).catch(
    (e) => e,
  );
  const out = result.stdout || "",
    err = result.stderr || "";
  if (server === "anon") {
    assert.ok(/401|Unauthorized|auth_required/i.test(err + out));
    console.log("PASS unauthorized request rejected");
    return;
  }
  let data;
  try {
    data = JSON.parse(out);
  } catch {
    throw Error("No JSON from Inspector for " + (name || "tools/list"));
  }
  console.log(server, name || "tools/list", data.isError ? "rejected" : "ok");
  return data;
}
try {
  writeFileSync(
    dir + "/config.json",
    JSON.stringify({
      mcpServers: {
        anon: { type: "http", url: base + "/mcp" },
        a: await user(),
        b: await user(),
      },
    }),
    { mode: 0o600 },
  );
  await inspect("anon");
  const listed = await inspect("a");
  const menu = await inspect("a", "get_menu", { restaurantId: "R001" });
  assert.ok(menu.structuredContent.items.some((d) => d.id === "D0001"));
  const expected = [
    "search_restaurants",
    "get_menu",
    "add_to_cart",
    "view_cart",
    "preview_order",
    "place_order",
    "track_order",
    "cancel_order",
  ];
  assert.deepEqual(listed.tools.map((t) => t.name).sort(), expected.sort());
  assert.ok(
    listed.tools.every(
      (t) =>
        t.inputSchema?.type === "object" && t.outputSchema?.type === "object",
    ),
  );
  const a = (name, params) => inspect("a", name, params);
  // Official R001 starts at 35 minutes from the default Bengaluru location.
  const fastest = Math.min(
    ...menu.structuredContent.items.map((d) => d.minutes),
  );
  assert.equal(fastest, 35);
  async function search(maxEta) {
    const result = await a("search_restaurants", {
      veg: true,
      maxEta,
      maxPrice: 500,
    });
    const rows = result.structuredContent.restaurants;
    assert.ok(rows.length > 0);
    assert.ok(rows.every((r) => r.etaMinutes <= maxEta));
    return rows.find((r) => r.id === "R001");
  }
  assert.equal(await search(30), undefined);
  assert.equal((await search(fastest))?.etaMinutes, fastest);
  for (const [dishId, quantity] of [
    ["D0010", 1],
    ["D0002", 1],
    ["D0001", 2],
  ]) {
    assert.equal((await a("add_to_cart", { dishId, quantity })).isError, true);
  }
  assert.equal((await a("view_cart")).structuredContent.total, 0);
  assert.equal(
    (await a("add_to_cart", { dishId: "D0001", quantity: 1 })).structuredContent
      .total,
    373,
  );
  assert.equal((await inspect("b", "view_cart")).structuredContent.total, 0);
  assert.equal(
    (await a("place_order", { confirmationId: "invalid" })).isError,
    true,
  );
  const preview = (await a("preview_order")).structuredContent;
  assert.equal(preview.total, 373);
  const confirmationId = preview.confirmationId;
  assert.ok(confirmationId);
  const placed = (await a("place_order", { confirmationId })).structuredContent;
  assert.equal(placed.status, "PLACED");
  const orderId = placed.orderId;
  assert.ok(orderId);
  assert.equal((await a("place_order", { confirmationId })).isError, true);
  assert.equal((await inspect("b", "track_order", { orderId })).isError, true);
  assert.equal((await inspect("b", "cancel_order", { orderId })).isError, true);
  assert.equal(
    (await a("track_order", { orderId })).structuredContent.orderId,
    orderId,
  );
  assert.equal(
    (await a("cancel_order", { orderId })).structuredContent.status,
    "CANCELLED",
  );
  console.log(
    "PASS: 8 tools, typed schemas, restrictions, checkout, replay, isolation, tracking and cancellation",
  );
} finally {
  rmSync(dir, { recursive: true });
}
