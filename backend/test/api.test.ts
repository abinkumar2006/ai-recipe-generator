import { test, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { app, buildRecipePrompt } from "../src/server.js";
import { extractJson, recipeSchema, cleanUserText } from "../src/recipe.js";

const server = app.listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
after(() => server.close());

test("health reports status", async () => {
  const r = await fetch(`${base}/health`);
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.status, "ok");
  assert.equal(typeof body.aiConfigured, "boolean");
});

test("generate rejects empty ingredients", async () => {
  const r = await fetch(`${base}/api/recipes/generate`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ingredients: [] }),
  });
  assert.equal(r.status, 400);
});

test("detect rejects missing image", async () => {
  const r = await fetch(`${base}/api/ingredients/detect`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}),
  });
  assert.equal(r.status, 400);
});

test("unknown route is 404", async () => {
  assert.equal((await fetch(`${base}/nope`)).status, 404);
});

test("extractJson handles fenced and noisy output", () => {
  assert.deepEqual(extractJson('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(extractJson('Here you go: {"a":2} enjoy'), { a: 2 });
  assert.throws(() => extractJson("no json here"));
});

test("recipeSchema fills safe defaults", () => {
  const r = recipeSchema.parse({ title: "Toast", ingredients: [{ name: "bread" }], steps: ["Toast it"], difficulty: "weird" });
  assert.equal(r.difficulty, "Medium");
  assert.equal(r.nutrition.calories, 0);
  assert.equal(r.ingredients[0].quantity, "");
});

test("prompt includes constraints and strips injection characters", () => {
  assert.equal(cleanUserText("egg`{}<x>"), "egg x");
  const p = buildRecipePrompt({ ingredients: ["egg"], preferences: { avoid: "peanuts", maxMinutes: 20, cuisine: "Any" } });
  assert.match(p, /NEVER use these.*peanuts/);
  assert.match(p, /at most 20 minutes/);
  assert.doesNotMatch(p, /Cuisine/);
});

test("prompt asks for the chosen language", () => {
  assert.match(buildRecipePrompt({ ingredients: ["egg"], language: "Tamil" }), /in Tamil, using its native script/);
  assert.doesNotMatch(buildRecipePrompt({ ingredients: ["egg"], language: "English" }), /native script/);
});

test("rejects an unknown language", async () => {
  const r = await fetch(`${base}/api/recipes/generate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ingredients: ["egg"], language: "Klingon" }) });
  assert.equal(r.status, 400);
});

test("serves the web app at /", async () => {
  const r = await fetch(`${base}/`);
  assert.equal(r.status, 200);
  assert.match(await r.text(), /AI Recipe Generator/);
});

test("health reports the AI provider", async () => {
  const body = await (await fetch(`${base}/health`)).json();
  assert.ok("provider" in body);
});

test("accepts a recipe report and rejects an unknown reason", async () => {
  const send = (reason: string) => fetch(`${base}/api/reports`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason, recipe: { title: "Toast" } }),
  });
  assert.equal((await send("offensive")).status, 201);
  assert.equal((await send("bogus")).status, 400);
});

test("serves the privacy policy", async () => {
  const r = await fetch(`${base}/privacy`);
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /Privacy policy/);
  assert.match(html, /Devqora/);
});
