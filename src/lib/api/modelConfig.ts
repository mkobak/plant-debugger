export type ModelKey = 'modelHigh' | 'modelMedium' | 'modelLow';
export type ModelBucket = 'gemini-helium' | 'flash' | 'flash-lite';

// Map ModelKey to concrete Gemini model names.
// - modelHigh: one consensus opinion from a different model generation (more
//   independent of the two modelMedium opinions), plus rank+questions, where
//   it is faster than 3.8 Flash and actually reasons at LOW. Gemini Helium
//   (Gemini 4 generation, Dec 18, 2026) replaced Hydrogen at the same price:
//   ~1s faster per call, and Hydrogen was timing out (504) on rank+questions
//   in Dec 19 tests. Helium defaults to HIGH thinking: every call site must
//   set a level. `gemini-helium` is the ID Google's docs list (no 4- prefix).
// - modelMedium: consensus opinions x2 and the streamed final report.
// - modelLow: simple short tasks (identification, no-plant message); the only
//   tier that supports MINIMAL thinking.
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
// Jan 1, 2027 it becomes input 1.5 / output 7.5 — the same as Helium. A Dec 6
// test of Hydrogen on the final report was slower to first text and ~3x the
// cost (thinking tokens), so modelMedium stays on 3.8 Flash for now.
// Thinking tokens are billed at the output rate.
export const PRICES: Record<ModelBucket, { input: number; output: number }> = {
  'gemini-helium': { input: 1.5, output: 7.5 },
  flash: { input: 0.75, output: 3.75 },
  'flash-lite': { input: 0.3, output: 2.5 },
};
