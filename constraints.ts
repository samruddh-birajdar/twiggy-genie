import type { Profile } from "./commerce.ts";

export type Limits = {
  budget?: number;
  diet?: Profile["diet"];
  allergens?: string[];
  eta?: number;
};
const diets = ["jain", "veg", "eggetarian", "nonveg"];
function stricter(a: Profile["diet"], b: Profile["diet"]) {
  return diets.indexOf(a) < diets.indexOf(b) ? a : b;
}
export function applyLimits(p: Profile, l: Limits) {
  return {
    ...p,
    budget: Math.min(p.budget, l.budget ?? Infinity),
    diet: stricter(p.diet, l.diet ?? "nonveg"),
    allergens: [...new Set([...p.allergens, ...(l.allergens ?? [])])],
    maxEta: l.eta,
  };
}
// Extract explicit constraints independently of model tool arguments.
export function parseLimits(raw: string, prior: Limits = {}): Limits {
  const s = raw
    .normalize("NFKC")
    .toLowerCase()
    .replace(/(\d),(?=\d{3})/g, "$1");
  const l = { ...prior };
  const money =
    /(under|below|less than|within|up to|at most|max(?:imum)?|budget(?: is| of)?|no more than)\s*[:=]?\s*(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d+)?)(?![\d.]|\s*(?:min|minute|hour|hr))/g;
  for (const [, op, n] of s.matchAll(money)) {
    const amount = /^(under|below|less than)$/.test(op)
      ? Math.ceil(+n) - 1
      : Math.floor(+n);
    l.budget = Math.max(0, Math.min(amount, l.budget ?? 1000000));
  }
  const local =
    /₹?\s*(\d+)\s*(?:rupees?|rs|rupaye|रुपये)?\s*(mein|me\b|ke andar|se kam|के अंदर|से कम|में|or less|max\b)/.exec(
      s,
    );
  if (local)
    l.budget = Math.min(
      +local[1] - Number(/kam|कम/.test(local[2])),
      l.budget ?? Infinity,
    );
  const time = /(under |less than )?(\d+)\s*(?:minutes?|mins?|मिनट)/.exec(s);
  if (time) l.eta = Math.min(+time[2] - Number(!!time[1]), l.eta ?? Infinity);
  const diet = /\bjain\b|जैन/.test(s)
    ? "jain"
    : /\b(veg|vegetarian|pure veg|no meat)\b|शाकाहारी/.test(
          s.replace(/non[- ]?veg(etarian)?/g, ""),
        )
      ? "veg"
      : /eggetarian/.test(s)
        ? "eggetarian"
        : null;
  if (diet) l.diet = stricter(diet, l.diet ?? "nonveg");
  const exclusions = [...(prior.allergens ?? [])];
  for (const match of s.matchAll(
    /\b(no|without|avoid|exclude|allergic to|allergy to|can't eat|do not add)\s+([^.,;!?]{1,60})/g,
  )) {
    const terms = match[2].split(
      /\b(?:and|or|please|with|but|under|within|add|order)\b/,
    );
    for (const term of terms)
      if (term.trim() && !/^(more than|meat|non-?veg|spicy)/.test(term.trim()))
        exclusions.push(term.trim());
  }
  for (const m of s.matchAll(
    /(gluten|dairy|soy|shellfish|peanuts?|groundnuts?|nuts?|eggs?|anda|moongphali|मूंगफली|अंडे?)\s*[- ]?(?:free|allerg|nahi|mat|नहीं|से एलर्जी)/g,
  ))
    exclusions.push(m[1]);
  if (exclusions.length) l.allergens = [...new Set(exclusions)];
  if ((l.allergens?.length ?? 0) > 64) throw Error("Too many exclusions");
  if (l.budget !== undefined)
    l.budget = Math.max(0, Math.min(1000000, l.budget));
  return l;
}
