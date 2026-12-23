import { renderReply } from "./reply.js?v=2";
import { lang, resetVoice, speak } from "./voice.js?v=2";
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
let mode,
  confirmationId,
  history = [];
const thread = $("#thread"),
  promptBox = $("#prompt");

function show(next, user) {
  $("#menu").hidden = $("#edit").hidden = true;
  submit.hidden = false;
  $("#chat").hidden = true;
  confirmationId = undefined;
  history = [];
  thread.replaceChildren();
  stopTracking();
  $("#orders").replaceChildren();
  lastStatus.clear();
  resetVoice();
  mode = next;
  form.dataset.screen = next;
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
      ? "What’s cooking?"
      : "Create an account";
  $("#identity").textContent = login
    ? "Tell Genie your cravings, budget and preferences. Review your cart before you order."
    : (user?.email ??
      (signed
        ? "Guest demo · Signing out ends access. Use sample details."
        : ""));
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
  if (promptBox.readOnly) resetVoice();
  $("#send").disabled =
    guest.disabled =
    submit.disabled =
    toggle.disabled =
      true;
  notice.textContent = "";
  try {
    await fn();
  } catch (error) {
    if (form.hidden) show("login");
    notice.textContent = error.message;
  } finally {
    $("#send").disabled =
      guest.disabled =
      submit.disabled =
      toggle.disabled =
        false;
  }
}
async function load() {
  const user = await request("profile", "GET");
  if (user) {
    show("profile", user);
    await openDemo();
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
      const coords = values.address.match(
        /(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)$/,
      );
      if (coords)
        values.location = { lat: Number(coords[1]), lng: Number(coords[2]) };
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
      await openDemo();
      notice.textContent = editing ? "Preferences saved." : "Account created.";
    }
  });
};

const menuPanel = $("#menu");
$("#edit").onclick = () => {
  resetVoice();
  $("#chat").hidden = menuPanel.hidden = $("#edit").hidden = true;
  $("#details").hidden = submit.hidden = false;
  form.dataset.screen = "profile";
  $("h1").textContent = "Your preferences";
  $("#identity").textContent = "Update your delivery and food preferences.";
  notice.textContent = "";
};
async function openDemo(change = {}) {
  if (change.dishId) confirmationId = undefined;
  const { city, items, cart, budget, fee, hasOrders, suggestions } =
    await request("demo", "POST", change);
  $("#details").hidden = submit.hidden = true;
  $("#chat").hidden = menuPanel.hidden = $("#edit").hidden = false;
  form.dataset.screen = "kitchen";
  $("h1").textContent = cart.lines[0]?.restaurant || "Explore " + city;
  $("#suggestions").hidden = !!thread.childElementCount;

  $("#identity").textContent = city + " · ₹" + fee + " delivery";
  $("#suggestions button:last-child").hidden = !cart.total;
  menuPanel.replaceChildren();
  const pick = items.find((d) => d.id === suggestions.pickId);
  const usual = items.find((d) => d.id === suggestions.usualId);
  if (pick && !cart.blocked) {
    const box = document.createElement("section");
    box.className = "picks";
    function choice(label, dish, query) {
      const button = document.createElement("button");
      button.type = "button";
      const reason = document.createElement("small");
      reason.textContent = label;
      const title = document.createElement("strong");
      title.textContent = dish.name + " · ₹" + dish.price + " ↗";
      button.append(reason, title);
      button.onclick = () => suggest(query);
      box.append(button);
    }
    choice(
      (suggestions.matchedTime ? suggestions.meal + " pick" : "Available now") +
        " · IST",
      pick,
      "What should I eat now?",
    );
    if (usual)
      choice(
        suggestions.count > 1
          ? "Your usual · " + suggestions.count + " orders"
          : "Ordered before",
        usual,
        "What's my usual?",
      );
    menuPanel.append(box);
    items.sort((a, b) => Number(b.id === pick.id) - Number(a.id === pick.id));
  }
  if (!items.length)
    menuPanel.textContent =
      "No matches in your city. Check preferences or type reset filters.";
  if (cart.blocked) {
    const warning = document.createElement("p");
    warning.textContent =
      "Checkout paused. Remove items that conflict with your filters, or type reset filters to use your saved profile.";
    menuPanel.append(warning);
  }
  const search = document.createElement("input");
  search.placeholder = "Filter by dish, ID or restaurant";
  search.type = "search";
  search.setAttribute("aria-label", search.placeholder);
  search.oninput = () => {
    for (const row of menuPanel.querySelectorAll("article"))
      row.hidden = !row.textContent
        .toLowerCase()
        .includes(search.value.trim().toLowerCase());
  };
  if (items.length > 4) menuPanel.append(search);
  for (const d of items) {
    const n = cart.lines.find((l) => l.id === d.id)?.quantity ?? 0;
    const row = document.createElement("article");
    const label = document.createElement("strong");
    label.textContent = d.name;
    const desc = document.createElement("small");
    desc.textContent =
      "₹" +
      d.price +
      " · " +
      d.minutes +
      " min · " +
      d.restaurant +
      " · " +
      d.id +
      " · " +
      (d.veg ? "Veg" : d.egg ? "Egg" : "Non-veg") +
      " · Spice " +
      d.spice +
      "/5";
    label.append(desc);
    if (["dal", "poha"].includes(d.id)) {
      const image = document.createElement("img");
      image.src = "/" + d.id + ".webp";
      image.alt = "";
      row.append(image);
    }
    row.append(label);
    const group = document.createElement("div");
    row.append(group);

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
      b.setAttribute(
        "aria-label",
        text === "Add"
          ? "Add " + d.name
          : (q > n ? "Increase " : "Decrease ") + d.name,
      );
      group.append(b);
    }
    if (n) {
      action(cart.blocked ? "Remove" : "−", cart.blocked ? 0 : n - 1);
      group.append(String(n));
    }
    if (!cart.blocked) action(n ? "+" : "Add", n + 1);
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
  if (cart.total) {
    summary.replaceChildren();
    for (const line of cart.lines) {
      const p = document.createElement("p");
      p.textContent =
        line.quantity + " × " + line.name + " · ₹" + line.price * line.quantity;
      summary.append(p);
    }
    const strong = document.createElement("strong");
    strong.textContent =
      "Total ₹" + cart.total + " · ₹" + (budget - cart.total) + " left";
    const small = document.createElement("small");
    small.textContent = "Includes ₹" + fee + " delivery";
    const checkout = document.createElement("button");
    checkout.type = "button";
    checkout.textContent = "Review order →";
    checkout.onclick = () => suggest("Preview cart");
    summary.append(strong, small);
    if (!cart.blocked) summary.append(checkout);
  }
  menuPanel.append(summary);
  if (hasOrders && !source) trackOrders();
}
function bubble(tag, text) {
  $("#suggestions").hidden = true;
  const el = document.createElement(tag);
  el.textContent = text;
  thread.append(el);
  thread.scrollTop = thread.scrollHeight;
  return el;
}
promptBox.onkeydown = (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    $("#send").click();
  }
};
$("#send").onclick = () =>
  busy(async () => {
    const message = promptBox.value.trim();
    if (!message) return;
    $("#voiceStatus").textContent = "";
    const payload = { message, history, confirmationId, language: lang() };
    confirmationId = undefined;
    promptBox.value = "";
    bubble("p", message).className = "question";
    const trace = bubble("small", "Connecting…");
    const response = bubble("p", "");
    const calls = [];
    menuPanel.inert = true;
    $("#edit").disabled = true;
    try {
      const r = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(45000),
      });
      if (r.status === 401) {
        show("login");
        throw Error("Please sign in again.");
      }
      if (!r.ok)
        throw Error(
          r.status === 429
            ? "Please wait a minute before sending more messages."
            : "Chat unavailable. Try again shortly.",
        );
      const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "",
        reply = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const lines = (buffer + value).split("\n");
        buffer = lines.pop();
        for (const line of lines) {
          const event = JSON.parse(line);
          if (event.refreshOrders) stopTracking();
          if (event.tool) calls.push(event.tool);
          trace.textContent = calls.join(" → ");
          if (event.text) {
            reply += event.text;
            renderReply(response, reply);
          }
          if (event.confirmationId) confirmationId = event.confirmationId;
          thread.scrollTop = thread.scrollHeight;
        }
      }
      if (!response.textContent || buffer)
        throw Error("Incomplete reply. Check the cart.");
      speak(response.textContent);
      history = [
        ...history,
        { role: "user", content: message },
        { role: "assistant", content: response.textContent.slice(0, 600) },
      ].slice(-6);
    } catch (e) {
      trace.textContent = "";
      response.textContent = e.message;
      if (mode === "login") throw e;
    } finally {
      menuPanel.inert = false;
      $("#edit").disabled = false;
      if (mode === "profile") await openDemo();
    }
  });

let source;
const lastStatus = new Map();
const stages = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];
function stopTracking() {
  source?.close();
  source = undefined;
}
function trackOrders() {
  const stream = new EventSource("/api/orders/events");
  source = stream;
  stream.addEventListener("expired", () => {
    stopTracking();
    show("login");
  });
  stream.onmessage = ({ data }) => {
    if (source !== stream) return;
    const list = JSON.parse(data);
    const panel = $("#orders");
    panel.replaceChildren();
    let active = false;
    for (const { orderId, status, receipt } of list) {
      const label = status.replaceAll("_", " ").toLowerCase();
      const title = "Order " + orderId.slice(0, 8) + " · " + label;
      if (
        status !== "CANCELLED" &&
        lastStatus.has(orderId) &&
        lastStatus.get(orderId) !== status
      )
        bubble("p", title);
      lastStatus.set(orderId, status);
      const card = document.createElement("article");
      const heading = document.createElement("strong");
      heading.textContent = title;
      const summary = document.createElement("small");
      summary.textContent =
        receipt.lines.map((l) => l.quantity + " × " + l.name).join(", ") +
        " · ₹" +
        receipt.total;
      card.append(heading, summary);
      const step = stages.indexOf(status);
      if (step >= 0) {
        const progress = document.createElement("progress");
        progress.max = stages.length;
        progress.value = step + 1;
        progress.setAttribute("aria-label", title);
        card.append(progress);
      }
      if (step >= 0 && step < 4) active = true;
      if (step === 0 || step === 1) {
        const cancel = document.createElement("button");
        cancel.type = "button";
        cancel.textContent = "Cancel order";
        cancel.onclick = () => {
          if (
            $("#send").disabled ||
            !confirm("Cancel simulated order " + orderId.slice(0, 8) + "?")
          )
            return;
          const draft = promptBox.value;
          promptBox.value = "cancel order " + orderId;
          $("#send").click();
          promptBox.value = draft;
        };
        card.append(cancel);
      }
      panel.append(card);
    }
    if (!active) stopTracking();
  };
}
function suggest(text) {
  if ($("#send").disabled) return;
  if (matchMedia("(max-width:740px)").matches)
    $("#chat").scrollIntoView({ block: "start" });
  if (lang() === "hinglish") {
    if (text === "What should I eat now?") text = "Abhi kya khaun?";
    if (text === "What's my usual?") text = "Mera usual kya hai?";
  }
  promptBox.value = text;
  $("#send").click();
}
for (const chip of document.querySelectorAll("#suggestions button"))
  chip.onclick = () => suggest(chip.textContent);
busy(load);
