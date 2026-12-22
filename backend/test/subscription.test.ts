import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { cachedLookup, FreeUsage, NOT_SUBSCRIBED, readPlayPurchase, type Entitlement } from "../src/subscription.js";

// A stand-in for the AI provider, so the real generate route runs from start to finish.
let aiFails = false;
const recipe = { title: "Toast", ingredients: [{ name: "bread", quantity: "2" }], steps: ["Toast it"] };
const fakeAi = createServer((_req, res) => {
  res.writeHead(aiFails ? 400 : 200, { "Content-Type": "application/json" });
  const text = JSON.stringify(recipe);
  res.end(JSON.stringify(aiFails ? { error: { message: "down" } } : {
    choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: text } }],
  }));
});
await new Promise<void>(done => fakeAi.listen(0, done));

Object.assign(process.env, {
  AI_PROVIDER: "groq", GROQ_API_KEY: "test", GROQ_BASE_URL: `http://127.0.0.1:${(fakeAi.address() as AddressInfo).port}/v1`,
  AI_RATE_LIMIT: "1000", SUBSCRIPTION_ENABLED: "true", FREE_RECIPES: "2", GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: "test@example.com", private_key: "test" }),
});
const { app, setPurchaseLookup } = await import("../src/server.js");
const server = app.listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
after(() => { server.close(); fakeAi.close(); });

const active: Entitlement = { state: "active", expiresAt: "2099-01-01T00:00:00Z", willRenew: true };
beforeEach(() => {
  aiFails = false;
  setPurchaseLookup(async token => token === "good" ? active : token === "down" ? { ...NOT_SUBSCRIBED, state: "unverified" } : NOT_SUBSCRIBED);
});
let n = 0;
const newPerson = () => `test-install-id-${String(++n).padStart(4, "0")}`;
const generate = (id: string, token?: string) => fetch(`${base}/api/recipes/generate`, {
  method: "POST", body: JSON.stringify({ ingredients: ["bread"] }),
  headers: { "Content-Type": "application/json", "x-install-id": id, ...(token ? { "x-purchase-token": token } : {}) },
});

test("asks for a subscription after the free recipes, per person", async () => {
  const id = newPerson();
  assert.equal((await generate(id)).status, 200);
  assert.equal((await generate(id)).status, 200);
  const blocked = await generate(id);
  assert.equal(blocked.status, 402);
  assert.equal((await blocked.json()).code, "free_limit");
  assert.equal((await generate(newPerson())).status, 200);
});

test("subscribers keep going, and a made-up purchase doesn't help", async () => {
  const id = newPerson();
  for (let i = 0; i < 4; i++) assert.equal((await generate(id, "good")).status, 200);
  assert.equal((await generate(id)).status, 200, "paid recipes must not use up the free ones");
  assert.equal((await generate(id, "fake")).status, 200);
  assert.equal((await generate(id, "fake")).status, 402);
  assert.equal((await generate(id, "down")).status, 200, "a Google outage must not lock out a subscriber");
});

test("a failed recipe doesn't use up a free one", async () => {
  const id = newPerson();
  aiFails = true;
  assert.equal((await generate(id)).status, 502);
  aiFails = false;
  const status = await (await fetch(`${base}/api/subscription`, { headers: { "x-install-id": id } })).json();
  assert.equal(status.used, 0);
});

test("subscription status tells the app the limit and the plan", async () => {
  const body = await (await fetch(`${base}/api/subscription`, { headers: { "x-install-id": newPerson(), "x-purchase-token": "good" } })).json();
  assert.deepEqual(body, { enabled: true, productId: "premium", freeLimit: 2, used: 0, ...active });
});

test("reads Google Play purchase states", () => {
  const now = Date.parse("2026-12-22T00:00:00Z");
  const purchase = (state: string, expiryTime = "2027-01-22T00:00:00Z", productId = "premium") =>
    readPlayPurchase({ subscriptionState: `SUBSCRIPTION_STATE_${state}`, lineItems: [{ productId, expiryTime, autoRenewingPlan: { autoRenewEnabled: state === "ACTIVE" } }] }, "premium", now);
  assert.deepEqual(purchase("ACTIVE"), { state: "active", expiresAt: "2027-01-22T00:00:00Z", willRenew: true });
  assert.equal(purchase("IN_GRACE_PERIOD").state, "active");
  assert.equal(purchase("CANCELED").state, "active");
  assert.equal(purchase("CANCELED", "2026-12-01T00:00:00Z").state, "none");
  assert.equal(purchase("PENDING").state, "pending");
  for (const s of ["ON_HOLD", "PAUSED", "EXPIRED"]) assert.equal(purchase(s).state, "none", s);
  assert.equal(purchase("ACTIVE", undefined, "something-else").state, "none");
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
