const $ = (selector) => document.querySelector(selector);
const form = $("form"),
  notice = $("#status"),
  toggle = $("#switch"),
  submit = $("[type=submit]");
const guest = $("#guest");
guest.onclick = () =>
  busy(async () => {
    guest.textContent = "Opening demo…";
    try {
      const created = await request("auth/guest", "POST", {});
      show("profile", created);
      await openDemo();
    } finally {
      guest.textContent = "Try as guest →";
    }
  });
let mode;
function show(next, user) {
  $("#menu").hidden = $("#edit").hidden = true;
  submit.hidden = false;
  mode = next;
  form.reset();
  $("#cart-warning").hidden = mode !== "profile";
  const signed = mode === "profile",
    login = mode === "login";
  $("#quick").hidden = !login;
  $("#hint").hidden = login;
  for (const [section, hidden] of [
    [$("#credentials"), signed],
    [$("#details"), login],
  ]) {
    section.hidden = hidden;
    for (const field of section.querySelectorAll("input,select"))
      field.disabled = hidden;
  }
  form.elements.password.autocomplete = login
    ? "current-password"
    : "new-password";
  $("h1").textContent = signed
    ? "Your preferences"
    : login
      ? "Welcome to Twiggy"
      : "Create an account";
  $("#identity").textContent =
    user?.email ??
    (signed ? "Guest demo · Signing out ends access. Use sample details." : "");
  submit.textContent = signed
    ? "Save preferences"
    : login
      ? "Sign in"
      : "Create account";
  toggle.textContent = signed
    ? "Sign out"
    : login
      ? "Create an account"
      : "Already registered? Sign in";
  notice.textContent = "";
  if (signed)
    for (const key of ["address", "city", "budget", "diet", "allergens"]) {
      form.elements[key].value =
        key === "allergens" ? user[key].join(", ") : user[key];
    }
  form.hidden = false;
}
async function request(path, method, body) {
  const response = await fetch("/api/" + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (response.status === 401 && path === "demo") {
    show("login");
    throw Error("Please open a new guest session.");
  }
  if (response.status === 401) {
    if (path === "profile") {
      show("login");
      return;
    }
    throw Error("Check your email and password.");
  }
  if (!response.ok)
    throw Error(
      (await response.json().catch(() => null))?.error ?? "Please try again.",
    );
  if (response.status !== 204) return response.json();
}
async function busy(fn) {
  guest.disabled = submit.disabled = toggle.disabled = true;
  notice.textContent = "";
  try {
    await fn();
  } catch (error) {
    if (form.hidden) show("login");
    notice.textContent = error.message;
  } finally {
    guest.disabled = submit.disabled = toggle.disabled = false;
  }
}
async function load() {
  const user = await request("profile", "GET");
  if (user) {
    show("profile", user);
    if (user.email === null) await openDemo();
  }
}
toggle.onclick = () =>
  busy(async () => {
    if (mode === "profile") await request("auth/logout", "POST", {});
    const email = form.elements.email.value;
    show(mode === "login" ? "signup" : "login");
    form.elements.email.value = email;
    if (mode === "login") form.elements.password.focus();
  });
form.onsubmit = (event) => {
  event.preventDefault();
  busy(async () => {
    const values = Object.fromEntries(new FormData(form));
    if (mode !== "login") {
      values.budget = Number(values.budget);
      values.allergens = values.allergens
        .split(",")
        .map((a) => a.trim())
        .filter(Boolean);
    }
    if (mode === "login") {
      await request("auth/login", "POST", values);
      return load();
    }
    const editing = mode === "profile";
    const user = await request(
      editing ? "profile" : "auth/signup",
      editing ? "PUT" : "POST",
      values,
    );
    if (user) {
      show("profile", user);
      if (user.email === null) await openDemo();
      notice.textContent = editing ? "Preferences saved." : "Account created.";
    }
  });
};

const menuPanel = $("#menu");
$("#edit").onclick = () => {
  menuPanel.hidden = $("#edit").hidden = true;
  $("#details").hidden = submit.hidden = false;
  $("h1").textContent = "Your preferences";
  notice.textContent = "";
};
async function openDemo(change = {}) {
  const { items, cart, budget, fee } = await request("demo", "POST", change);
  $("#details").hidden = submit.hidden = true;
  menuPanel.hidden = $("#edit").hidden = false;
  $("h1").textContent = "Demo Kitchen";
  $("#identity").textContent =
    "Guest · Pune sample menu · ₹" + fee + " delivery";
  menuPanel.replaceChildren();
  if (!items.length)
    menuPanel.textContent =
      "No matching dishes. Check your preferences. This sample menu serves Pune only.";
  for (const d of items) {
    const n = cart.lines.find((l) => l.id === d.id)?.quantity ?? 0;
    const row = document.createElement("article");
    const label = document.createElement("strong");
    label.textContent = d.name;
    const desc = document.createElement("small");
    desc.textContent = "₹" + d.price + " · " + d.minutes + " min";
    label.append(desc);
    row.append(label);
    function action(text, q) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = text;
      b.onclick = () =>
        busy(async () => {
          menuPanel.inert = true;
          $("#edit").disabled = true;
          try {
            await openDemo({ dishId: d.id, quantity: q });
          } finally {
            menuPanel.inert = false;
            $("#edit").disabled = false;
          }
        });
      row.append(b);
    }
    if (n) {
      action("−", n - 1);
      row.append(String(n));
    }
    action(n ? "+" : "Add", n + 1);
    menuPanel.append(row);
  }
  const summary = document.createElement("footer");
  summary.textContent = cart.total
    ? "Cart total ₹" +
      cart.total +
      " including delivery · ₹" +
      (budget - cart.total) +
      " left"
    : "Your cart is empty · ₹" + budget + " budget";
  menuPanel.append(summary);
}
busy(load);
