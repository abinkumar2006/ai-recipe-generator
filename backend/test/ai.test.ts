import { test } from "node:test";
import assert from "node:assert/strict";
import { createProvider } from "../src/ai.js";

const base = { OPENAI_MODEL: "gpt-4.1-mini", GROQ_MODEL: "openai/gpt-oss-120b", GROQ_VISION_MODEL: "qwen/qwen3.8-27b" };

test("auto picks Groq when a Groq key is set", () => {
  assert.equal(createProvider({ ...base, GROQ_API_KEY: "x", OPENAI_API_KEY: "y" })?.name, "groq");
});
test("auto falls back to OpenAI", () => {
  assert.equal(createProvider({ ...base, OPENAI_API_KEY: "y" })?.name, "openai");
});
test("explicit provider wins", () => {
  assert.equal(createProvider({ ...base, AI_PROVIDER: "openai", GROQ_API_KEY: "x", OPENAI_API_KEY: "y" })?.name, "openai");
});
test("no key means no provider", () => {
  assert.equal(createProvider({ ...base }), null);
});
