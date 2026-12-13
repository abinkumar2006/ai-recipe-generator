import { z } from "zod";

/** Shape the mobile app relies on. Every AI response is validated against it. */
export const recipeSchema = z.object({
  title: z.string().min(1),
  description: z.string().default(""),
  cuisine: z.string().default("Any"),
  mealType: z.string().default(""),
  prepMinutes: z.coerce.number().nonnegative().default(0),
  cookMinutes: z.coerce.number().nonnegative().default(0),
  servings: z.coerce.number().int().positive().default(2),
  difficulty: z.enum(["Easy", "Medium", "Hard"]).catch("Medium"),
  ingredients: z.array(z.object({ name: z.string(), quantity: z.string().default("") })).min(1),
  steps: z.array(z.string()).min(1),
  nutrition: z.object({
    calories: z.coerce.number().nonnegative().default(0),
    proteinGrams: z.coerce.number().nonnegative().default(0),
    carbsGrams: z.coerce.number().nonnegative().default(0),
    fatGrams: z.coerce.number().nonnegative().default(0),
  }).default({ calories: 0, proteinGrams: 0, carbsGrams: 0, fatGrams: 0 }),
  tips: z.array(z.string()).default([]),
  allergenNotes: z.string().default("Verify every ingredient label for allergens."),
  /** English description of the finished dish, used to show a picture of it. */
  imagePrompt: z.string().max(400).default(""),
});
export type Recipe = z.infer<typeof recipeSchema>;

export const detectionSchema = z.object({
  ingredients: z.array(z.string()).default([]),
  uncertainItems: z.array(z.string()).default([]),
});

/** JSON Schema handed to the model (structured outputs) so it cannot return free text. */
export const recipeJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["title", "description", "cuisine", "mealType", "prepMinutes", "cookMinutes", "servings",
    "difficulty", "ingredients", "steps", "nutrition", "tips", "allergenNotes", "imagePrompt"],
  properties: {
    title: { type: "string" },
    description: { type: "string" },
    cuisine: { type: "string" },
    mealType: { type: "string" },
    prepMinutes: { type: "number" },
    cookMinutes: { type: "number" },
    servings: { type: "number" },
    difficulty: { type: "string", enum: ["Easy", "Medium", "Hard"] },
    ingredients: {
      type: "array",
      items: {
        type: "object", additionalProperties: false, required: ["name", "quantity"],
        properties: { name: { type: "string" }, quantity: { type: "string" } },
      },
    },
    steps: { type: "array", items: { type: "string" } },
    imagePrompt: { type: "string" },
    nutrition: {
      type: "object", additionalProperties: false,
      required: ["calories", "proteinGrams", "carbsGrams", "fatGrams"],
      properties: {
        calories: { type: "number" }, proteinGrams: { type: "number" },
        carbsGrams: { type: "number" }, fatGrams: { type: "number" },
      },
    },
    tips: { type: "array", items: { type: "string" } },
    allergenNotes: { type: "string" },
  },
} as const;

export const detectionJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["ingredients", "uncertainItems"],
  properties: {
    ingredients: { type: "array", items: { type: "string" } },
    uncertainItems: { type: "array", items: { type: "string" } },
  },
} as const;

/** Parses model output even if it arrives wrapped in a markdown fence or with stray text around it. */
export function extractJson(raw: string): unknown {
  const text = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    return JSON.parse(text);
  } catch {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(text.slice(start, end + 1));
    throw new Error("Model did not return JSON");
  }
}

/** Removes characters that could be used to break out of the prompt structure. */
export function cleanUserText(value: string): string {
  return value.replace(/[\u0000-\u001f`{}<>]/g, " ").replace(/\s+/g, " ").trim();
}
