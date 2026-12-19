export const SIZES = {
  "832x1216": "832 × 1216 · Portrait",
  "1024x1024": "1024 × 1024 · Square",
  "1216x832": "1216 × 832 · Landscape",
  "512x768": "512 × 768 · Small portrait",
} as const;

export const SAMPLERS = {
  k_euler_ancestral: "Euler Ancestral",
  k_euler: "Euler",
  k_dpmpp_2m: "DPM++ 2M",
} as const;

export type SizeId = keyof typeof SIZES;
export type SamplerId = keyof typeof SAMPLERS;

/** Request families the image endpoint treats differently. */
export type ModelFamily = "v5" | "v4.5";

export interface ModelReferences {
  /** Outfit ("costume") references. V4.5 only knows character, style, and character&style. */
  outfit: boolean;
  /** "Prefer same outfit" caption. V4.5 downgrades it to a plain character reference. */
  preferSameOutfit: boolean;
  /** Largest accepted Precise Reference strength. */
  maxStrength: number;
  /** `director_reference_secondary_strength_values`. V4.5 reads it as fidelity = 1 − value. */
  secondaryStrength: number;
}

export interface ModelSpec {
  label: string;
  family: ModelFamily;
  /** Native alpha output: `straight_alpha` plus the transparent-background prompt tag. */
  alpha: boolean;
  /** Precise Reference support, or `null` when the model does not accept `director_reference_*`. */
  references: ModelReferences | null;
  /** Settings the model fixes regardless of the saved project settings. */
  forced?: { steps: number; sampler: SamplerId };
  /** Fixed undesired-content preset that replaces the project's negative prompts. */
  fixedNegative?: string;
  /** Anlas price: base formula multiplier, plus the step count and divisor of fixed-step models. */
  pricing: { multiplier: number; pricingSteps?: number; divisor?: number };
  /** Opus free generations draw from the V5 usage meter; other families are unmetered. */
  metered: boolean;
}

export interface Settings {
  model: ModelId;
  size: SizeId;
  sampler: SamplerId;
  steps: number;
  guidance: number;
  seed: number | null;
  transparent: boolean;
}

const v5References = { outfit: true, preferSameOutfit: true, maxStrength: 5, secondaryStrength: 0 };
const v45References = { outfit: false, preferSameOutfit: false, maxStrength: 1, secondaryStrength: 0 };

const modelSpecs = {
  "nai-diffusion-5-curated": {
    label: "V5 Curated", family: "v5", alpha: true, references: v5References,
    pricing: { multiplier: 1.5 }, metered: true,
  },
  "nai-diffusion-5-full": {
    label: "V5 Full · High", family: "v5", alpha: true, references: v5References,
    pricing: { multiplier: 1.5 }, metered: true,
  },
  // Medium effort does not support Precise Reference; saved references are omitted for this model.
  "nai-diffusion-5-full-medium": {
    label: "V5 Full · Medium", family: "v5", alpha: true, references: null,
    forced: { steps: 14, sampler: "k_euler_ancestral" },
    fixedNegative: "lowres, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, "
      + "very displeasing, chromatic aberration, dithering, halftone, screentone, multiple views, logo, "
      + "too many watermarks, negative space, blank page",
    pricing: { multiplier: 1.5, pricingSteps: 23, divisor: 1.75 }, metered: true,
  },
  // V4.5 runs a 16-channel VAE, so it has no native transparency and no Outfit Reference. Precise
  // Reference still applies: strength stops at 1, and the secondary value is its Fidelity slider.
  "nai-diffusion-4-5-full": {
    label: "V4.5 Full", family: "v4.5", alpha: false, references: v45References,
    pricing: { multiplier: 1 }, metered: false,
  },
  "nai-diffusion-4-5-curated": {
    label: "V4.5 Curated", family: "v4.5", alpha: false, references: v45References,
    pricing: { multiplier: 1 }, metered: false,
  },
} satisfies Record<string, ModelSpec>;

export type ModelId = keyof typeof modelSpecs;
export const MODELS: Readonly<Record<ModelId, ModelSpec>> = modelSpecs;

export function modelSpec(model: ModelId): ModelSpec {
  const spec = MODELS[model];
  if (!spec) throw new Error("Unknown NovelAI model: " + model);
  return spec;
}

export function dimensionsForSize(size: SizeId) {
  const [width, height] = size.split("x").map(Number);
  return { width, height };
}

/** The settings a generation actually uses, after the model's own fixed values. */
export function effectiveSettings(settings: Settings): Settings {
  const { forced } = modelSpec(settings.model);
  return forced ? { ...settings, steps: forced.steps, sampler: forced.sampler } : { ...settings };
}

interface ModelReference {
  type: "character" | "style" | "outfit";
  strength: number;
}

/** The references a model accepts, with strengths clamped to the range it supports. */
export function referencesForModel<T extends ModelReference>(model: ModelId, references: readonly T[]): T[] {
  const { references: caps } = modelSpec(model);
  if (!caps) return [];
  return references
    .filter((reference) => reference.type !== "outfit" || caps.outfit)
    .map((reference) => ({ ...reference, strength: Math.min(reference.strength, caps.maxStrength) }));
}
