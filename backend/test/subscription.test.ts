import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { cachedLookup, FreeUsage, NOT_SUBSCRIBED, readSubscription, type Entitlement } from "../src/subscription.js";

// Stand-ins for the AI provider and Razorpay, so the real routes run from start to finish.
let aiFails = false;
const recipe = { title: "Toast", ingredients: [{ name: "bread", quantity: "2" }], steps: ["Toast it"] };
const fakeAi = createServer((_req, res) => {
  res.writeHead(aiFails ? 400 : 200, { "Content-Type": "application/json" });
  res.end(JSON.stringify(aiFails ? { error: { message: "down" } } : {
    choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(recipe) } }],
  }));
});

const PAID = "sub_paid0000000001", UNPAID = "sub_unpaid00000001", OTHER = "sub_othershop00001", FAKE = "sub_fake0000000001";
const later = Math.floor(Date.UTC(2099, 0, 1) / 1000);
const subscription = (over: object = {}) => ({ status: "active", current_end: later, created_at: 1, paid_count: 1, remaining_count: 5, notes: { app: "ai-recipe-generator" }, ...over });
let razorpayDown = false;
const calls: { path: string; auth?: string; body: any }[] = [];
const fakeRazorpay = createServer(async (req, res) => {
  let text = ""; for await (const chunk of req) text += chunk;
  const path = req.url!.replace("/v1", ""), body = text ? JSON.parse(text) : null;
  calls.push({ path, auth: req.headers.authorization, body });
  const send = (status: number, value: unknown) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(value)); };
  if (razorpayDown) return send(500, {});
  if (path === "/plans/plan_m") return send(200, { item: { amount: 9900, currency: "INR" } });
  if (path === "/plans/plan_y") return send(200, { item: { amount: 49900, currency: "INR" } });
  if (path === "/subscriptions") return send(200, { id: UNPAID, status: "created" });
  if (path === `/subscriptions/${PAID}` || path === `/subscriptions/${PAID}/cancel`) return send(200, subscription());
  if (path === `/subscriptions/${UNPAID}`) return send(200, subscription({ status: "created", current_end: null, paid_count: 0 }));
  if (path === `/subscriptions/${OTHER}`) return send(200, subscription({ notes: [] }));
  return send(400, { error: { code: "BAD_REQUEST_ERROR" } });
});
await Promise.all([fakeAi, fakeRazorpay].map(s => new Promise<void>(done => s.listen(0, done))));
const port = (s: { address(): unknown }) => (s.address() as AddressInfo).port;

Object.assign(process.env, {
  AI_PROVIDER: "groq", GROQ_API_KEY: "test", GROQ_BASE_URL: `http://127.0.0.1:${port(fakeAi)}/v1`, AI_RATE_LIMIT: "1000",
  SUBSCRIPTION_ENABLED: "true", FREE_RECIPES: "2", RAZORPAY_KEY_ID: "rzp_test_id", RAZORPAY_KEY_SECRET: "very-secret",
  RAZORPAY_PLAN_MONTHLY: "plan_m", RAZORPAY_PLAN_YEARLY: "plan_y", RAZORPAY_BASE_URL: `http://127.0.0.1:${port(fakeRazorpay)}/v1`,
});
const { app } = await import("../src/server.js");
const server = app.listen(0);
const base = `http://127.0.0.1:${port(server)}`;
after(() => { server.close(); fakeAi.close(); fakeRazorpay.close(); });

const active: Entitlement = { state: "active", expiresAt: "2099-01-01T00:00:00.000Z", willRenew: true };
beforeEach(() => { aiFails = false; razorpayDown = false; calls.length = 0; });
let n = 0;
const newPerson = () => `test-install-id-${String(++n).padStart(4, "0")}`;
const headers = (id: string, code?: string) => ({ "Content-Type": "application/json", "x-install-id": id, ...(code ? { "x-premium-code": code } : {}) });
const post = (path: string, body: unknown, id = newPerson(), code?: string) => fetch(`${base}${path}`, { method: "POST", body: JSON.stringify(body), headers: headers(id, code) });
const generate = (id: string, code?: string) => post("/api/recipes/generate", { ingredients: ["bread"] }, id, code);

test("asks for a subscription after the free recipes, per person", async () => {
  const id = newPerson();
  assert.equal((await generate(id)).status, 200);
  assert.equal((await generate(id)).status, 200);
  const blocked = await generate(id);
  assert.equal(blocked.status, 402);
  assert.equal((await blocked.json()).code, "free_limit");
  assert.equal((await generate(newPerson())).status, 200);
});

test("subscribers keep going, and codes that aren't paid for don't help", async () => {
  const id = newPerson();
  for (let i = 0; i < 4; i++) assert.equal((await generate(id, PAID)).status, 200);
  assert.equal((await generate(id)).status, 200, "paid recipes must not use up the free ones");
  assert.equal((await generate(id)).status, 200);
  for (const code of [UNPAID, OTHER, FAKE, "sub_../plans/x", ""]) assert.equal((await generate(id, code)).status, 402, code);
  razorpayDown = true;
  assert.equal((await generate(id, "sub_notcached00001")).status, 200, "a Razorpay outage must not lock out a subscriber");
});

test("a failed recipe doesn't use up a free one", async () => {
  const id = newPerson();
  aiFails = true;
  assert.equal((await generate(id)).status, 502);
  aiFails = false;
  const status = await (await fetch(`${base}/api/subscription`, { headers: { "x-install-id": id } })).json();
  assert.equal(status.used, 0);
});

test("subscription status tells the app the limit, the plans and the prices", async () => {
  const body = await (await fetch(`${base}/api/subscription`, { headers: headers(newPerson(), PAID) })).json();
  assert.deepEqual(body, { enabled: true, plans: [{ id: "monthly", price: "₹99" }, { id: "yearly", price: "₹499" }], freeLimit: 2, used: 0, ...active });
});

test("checkout starts the chosen plan and never reveals the secret", async () => {
  const r = await post("/api/subscription/checkout", { plan: "yearly" });
  assert.equal(r.status, 201);
  assert.deepEqual(await r.json(), { code: UNPAID, keyId: "rzp_test_id" });
  assert.deepEqual(calls[0].body, { plan_id: "plan_y", total_count: 10, customer_notify: true, notes: { app: "ai-recipe-generator" } });
  assert.equal(calls[0].auth, `Basic ${Buffer.from("rzp_test_id:very-secret").toString("base64")}`);
  assert.equal((await post("/api/subscription/checkout", { plan: "free" })).status, 400);
});

test("cancelling stops the renewal at the end of the paid time, only for this app's subscriptions", async () => {
  assert.equal((await post("/api/subscription/cancel", {}, newPerson(), PAID)).status, 200);
  assert.deepEqual(calls.at(-1), { path: `/subscriptions/${PAID}/cancel`, auth: calls[0].auth, body: { cancel_at_cycle_end: true } });
  calls.length = 0;
  assert.equal((await post("/api/subscription/cancel", {}, newPerson(), OTHER)).status, 502);
  assert.equal((await post("/api/subscription/cancel", {})).status, 404);
  assert.ok(!calls.some(c => c.path.endsWith("/cancel")));
});

test("reads Razorpay subscription states", () => {
  const now = Date.UTC(2026, 11, 22), day = 86400;
  const state = (over: object) => readSubscription(subscription({ created_at: now / 1000, current_end: now / 1000 + day, ...over }), now);
  assert.equal(state({ status: "active" }).willRenew, true);
  assert.equal(state({ status: "active", remaining_count: 0 }).willRenew, false);
  assert.equal(state({ status: "pending" }).state, "active", "Razorpay is retrying a renewal");
  assert.equal(state({ status: "authenticated", current_end: null, paid_count: 0 }).state, "active");
  assert.equal(state({ status: "authenticated", created_at: now / 1000 - 4 * day }).state, "none");
  assert.equal(state({ status: "created", current_end: null }).state, "pending");
  assert.deepEqual(state({ status: "cancelled" }), { state: "active", expiresAt: "2026-12-23T00:00:00.000Z", willRenew: false });
  assert.equal(state({ status: "cancelled", current_end: now / 1000 - 1 }).state, "none");
  assert.equal(state({ status: "cancelled", paid_count: 0 }).state, "none");
  for (const s of ["halted", "expired"]) assert.equal(state({ status: s }).state, "none", s);
});

test("the pages Razorpay needs are there, and the privacy page leads to no payment", async () => {
  for (const p of ["about", "contact", "terms", "refunds"]) assert.equal((await fetch(`${base}/${p}`)).status, 200, p);
  assert.match(await (await fetch(`${base}/pricing`)).text(), /₹99 per month[\s\S]*₹499 per year/);
  const links = [...(await (await fetch(`${base}/privacy`)).text()).matchAll(/href="([^"]*)"/g)].map(m => m[1]);
  assert.ok(links.length > 0 && links.every(l => /^(https:\/\/(groq|pollinations|render|razorpay)\.|mailto:)/.test(l)), links.join(" "));
});

test("caches answers, but not past the end of the plan, and never caches a failure", async () => {
  let time = 0, calls = 0, fail = false;
  const lookup = cachedLookup(async () => { calls++; if (fail) throw new Error("test outage"); return { ...active, expiresAt: new Date(60_000).toISOString() }; }, () => time);
  await lookup("t"); await lookup("t");
  assert.equal(calls, 1);
  time = 61_000; fail = true;
  assert.equal((await lookup("t")).state, "unverified");
  fail = false;
  assert.equal((await lookup("t")).state, "active");
});

test("free usage forgets the oldest person when full", () => {
  const usage = new FreeUsage(1, 2);
  for (const p of ["a", "b", "c"]) assert.ok(usage.take(p));
  assert.equal(usage.take("c"), false);
  assert.equal(usage.used("a"), 0);
});
