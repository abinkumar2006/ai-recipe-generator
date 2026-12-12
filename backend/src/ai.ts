import OpenAI from "openai";
import { detectionJsonSchema, extractJson, recipeJsonSchema } from "./recipe.js";

/**
 * One interface over the AI providers. Groq speaks the OpenAI Chat Completions protocol,
 * so both run on the official openai SDK; only the base URL, models and JSON mode differ.
 */
export interface AiProvider {
  name: "openai" | "groq";
  textModel: string;
  visionModel: string;
  /** Returns the model's answer parsed as JSON (not yet validated). */
  json(opts: { system: string; user: string; image?: { base64: string; mimeType: string }; schemaName: "recipe" | "detected_ingredients" }): Promise<unknown>;
}

export interface AiEnv {
  AI_PROVIDER?: "openai" | "groq" | "auto";
  OPENAI_API_KEY?: string;
  OPENAI_MODEL: string;
  GROQ_API_KEY?: string;
  GROQ_MODEL: string;
  GROQ_VISION_MODEL: string;
  GROQ_BASE_URL?: string;
}

const schemas = { recipe: recipeJsonSchema, detected_ingredients: detectionJsonSchema } as const;

export function createProvider(env: AiEnv): AiProvider | null {
  const wanted = env.AI_PROVIDER && env.AI_PROVIDER !== "auto"
    ? env.AI_PROVIDER
    : env.GROQ_API_KEY ? "groq" : env.OPENAI_API_KEY ? "openai" : null;

  if (wanted === "groq" && env.GROQ_API_KEY) {
    const client = new OpenAI({ apiKey: env.GROQ_API_KEY, baseURL: env.GROQ_BASE_URL ?? "https://api.groq.com/openai/v1", timeout: 60_000, maxRetries: 1 });
    return {
      name: "groq", textModel: env.GROQ_MODEL, visionModel: env.GROQ_VISION_MODEL,
      async json({ system, user, image, schemaName }) {
        // Groq's JSON mode guarantees valid JSON; the exact shape is spelled out in the prompt and validated by zod afterwards.
        const shape = `Reply with only one JSON object matching this JSON Schema:\n${JSON.stringify(schemas[schemaName])}`;
        const completion = await client.chat.completions.create({
          model: image ? env.GROQ_VISION_MODEL : env.GROQ_MODEL,
          temperature: 0.7,
          max_completion_tokens: 2500,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: `${system}\n${shape}` },
            image
              ? { role: "user", content: [
                  { type: "text", text: user },
                  { type: "image_url", image_url: { url: `data:${image.mimeType};base64,${image.base64}` } },
                ] }
              : { role: "user", content: user },
          ],
        });
        return extractJson(completion.choices[0]?.message?.content ?? "");
      },
    };
  }

  if (wanted === "openai" && env.OPENAI_API_KEY) {
    const client = new OpenAI({ apiKey: env.OPENAI_API_KEY, timeout: 60_000, maxRetries: 1 });
    return {
      name: "openai", textModel: env.OPENAI_MODEL, visionModel: env.OPENAI_MODEL,
      async json({ system, user, image, schemaName }) {
        const response = await client.responses.create({
          model: env.OPENAI_MODEL,
          instructions: system,
          input: image
            ? [{ role: "user", content: [
                { type: "input_text", text: user },
                { type: "input_image", image_url: `data:${image.mimeType};base64,${image.base64}`, detail: "auto" },
              ] }]
            : user,
          text: { format: { type: "json_schema", name: schemaName, strict: true, schema: schemas[schemaName] } },
        });
        return extractJson(response.output_text);
      },
    };
  }
  return null;
}
