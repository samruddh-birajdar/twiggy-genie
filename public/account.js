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
      show("profile", await request("auth/guest", "POST", {}));
    } finally {
      guest.textContent = "Try as guest →";
    }
  });
let mode;
function show(next, user) {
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
  if (user) show("profile", user);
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
      notice.textContent = editing ? "Preferences saved." : "Account created.";
    }
  });
};
busy(load);
