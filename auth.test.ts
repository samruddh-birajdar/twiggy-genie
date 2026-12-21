import "./fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import app, { db } from "./server.ts";

test("account lifecycle and commerce isolation", { skip: !db }, async (t) => {
  if (!db) return;
  const server = app.listen(0, "127.0.0.1");
  t.after(async () => {
    server.close();
    await db?.close();
  });
  await once(server, "listening");
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  const port = addr.port;
  const email = randomUUID() + "@example.invalid",
    password = randomUUID();
  const other = randomUUID() + "@example.invalid";
  const prefs = {
    city: "Pune",
    budget: 500,
    allergens: [],
    diet: "veg",
    address: "Test street",
  };
  const data = { email, password, ...prefs };
  async function request(
    path: string,
    status: number,
    cookie = "",
    body?: object,
  ) {
    const res = await fetch("http://127.0.0.1:" + port + "/api/" + path, {
      method: body ? (path === "profile" ? "PUT" : "POST") : "GET",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    assert.equal(res.status, status, path);
    return res;
  }
  const session = (r: Response) => r.headers.get("set-cookie")!.split(";")[0];
  const token = (s: string) => s.split("=")[1];
  try {
    const g = session(await request("auth/guest", 201, "", {}));
    const h = session(await request("auth/guest", 201, "", {}));
    assert.equal(
      (
        await (
          await request("demo", 200, g, { dishId: "dal", quantity: 1 })
        ).json()
      ).cart.total,
      180,
    );
    assert.equal(
      (await (await request("demo", 200, h, {})).json()).cart.total,
      0,
    );
    await request("profile", 200, g, { ...prefs, budget: 350 });
    const otherGuest = await (await request("profile", 200, h)).json();
    assert.equal(otherGuest.email, null);
    assert.equal(otherGuest.budget, 500);
    await request("auth/logout", 204, g, {});
    await request("profile", 401, g);
    await request("auth/logout", 204, h, {});
    await request("profile", 401);
    await request("auth/signup", 400, "", { ...data, password: "short" });
    const signup = await request("auth/signup", 201, "", data);
    assert.match(signup.headers.get("set-cookie")!, /HttpOnly/);
    const a = session(signup);
    await request("auth/signup", 409, "", {
      ...data,
      email: email.toUpperCase(),
    });
    const b = session(
      await request("auth/signup", 201, "", { ...data, email: other }),
    );
    await db.run(token(a), ({ c }) => c.edit("dal", 1));
    const id = (await db.run(token(a), ({ c }) => c.preview())).confirmationId;
    const order = await db.run(token(a), ({ c }) => c.place(String(id), false));
    await assert.rejects(
      db.run(token(b), ({ c }) => c.track(String(order.orderId))),
      /Order not found/,
    );
    await db.run(token(a), ({ c }) => c.edit("poha", 1));
    assert.equal((await db.run(token(b), ({ c }) => c.view())).total, 0);
    await request("profile", 400, a, { ...prefs, email: other });
    await request("profile", 200, a, { ...prefs, allergens: ["peanut"] });
    assert.equal((await db.run(token(a), ({ c }) => c.view())).total, 0);
    await assert.rejects(
      db.run(token(a), ({ c }) => c.edit("poha", 1)),
      /unavailable/,
    );
    await request("auth/login", 401, "", { email, password: randomUUID() });
    const fresh = session(
      await request("auth/login", 204, "", { email, password }),
    );
    await request("profile", 401, a);
    assert.deepEqual(await (await request("profile", 200, fresh)).json(), {
      email,
      ...prefs,
      allergens: ["peanut"],
    });
    await request("auth/logout", 204, fresh, {});
    await request("profile", 401, fresh);
    await request("profile", 200, b);
  } finally {
    await db.sql`DELETE FROM twiggy_users WHERE id IN (SELECT user_id FROM twiggy_accounts WHERE email IN (${email},${other}))`;
  }
});
