export type ModelKey = 'modelHigh' | 'modelMedium' | 'modelLow';
export type ModelBucket = 'gemini-helium' | 'flash' | 'flash-lite';

// Map ModelKey to concrete Gemini model names.
// - modelHigh: the streamed final report; two of the three consensus
//   opinions; rank+questions, where it is faster than 3.8 Flash and
//   actually reasons at LOW. Gemini Helium
//   (Gemini 4 generation, Dec 18, 2026) replaced Hydrogen at the same price:
//   ~1s faster per call, and Hydrogen was timing out (504) on rank+questions
//   in Dec 19 tests. Helium defaults to HIGH thinking: every call site must
//   set a level. `gemini-helium` is the ID Google's docs list (no 4- prefix).
// - modelMedium: the third consensus opinion, from a different model
//   generation so the three opinions don't all share one model's blind spots.
// - modelLow: simple short tasks (identification, no-plant message) at
//   MINIMAL thinking (3.8 Flash has no MINIMAL level; Helium does).
export const MODEL_BY_KEY: Record<ModelKey, string> = {
  modelHigh: 'gemini-helium',
  modelMedium: 'gemini-3.8-flash',
  modelLow: 'gemini-3.5-flash-lite',
};

// Map ModelKey to pricing bucket
export const BUCKET_BY_KEY: Record<ModelKey, ModelBucket> = {
  modelHigh: 'gemini-helium',
  modelMedium: 'flash',
  modelLow: 'flash-lite',
};

// Pricing per 1M tokens in USD (Paid Tier, aistudio.google.com/docs/pricing).
// gemini-3.8-flash is at an introductory rate through Dec 31, 2026; from
// Jan 1, 2027 it becomes input 1.5 / output 7.5 — the same as Helium.
// Thinking tokens are billed at the output rate.
export const PRICES: Record<ModelBucket, { input: number; output: number }> = {
  'gemini-helium': { input: 1.5, output: 7.5 },
  flash: { input: 0.75, output: 3.75 },
  'flash-lite': { input: 0.3, output: 2.5 },
};
