import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { MODELS, SAMPLERS, SIZES, type Settings } from "../shared/models.js";
import {
  DEFAULT_SETTINGS, DEFAULT_STYLE_PROMPT, characterForOutfits, expressionForOutfits, expressionOutfitIds,
  expressionsNamed, findSelection, projectWideExpression, requireCharacterOutfits, slotKey,
  slotsForCharacter, slotsForEmotion, slugify,
  type Candidate, type Edit, type Emotion, type ExpressionScope, type Named, type Project, type Reference, type Selection, type Slot,
} from "../shared/project.js";

const originalEmotionPresets = [
  ["Neutral", "relaxed expression, closed mouth"],
  ["Happy", "gentle smile, lifted cheeks"],
  ["Angry", "furrowed brows, tight lips"],
  ["Surprised", "wide eyes, raised eyebrows, parted lips"],
  ["Sad", "downcast eyes, small frown"],
  ["Thinking", "thoughtful expression, eyes glancing aside"],
];

const emotionPresets: ReadonlyArray<readonly [
  slug: string, name: string, prompt: string, version3Prompt: string, version2Prompt: string,
]> = [
  ["neutral", "Neutral",
    "expressionless, closed mouth, arms at sides, open hands, legs together",
    "expressionless, closed mouth, arms at sides",
    "relaxed expression, closed mouth"],
  ["admiration", "Admiration",
    "sparkling eyes, wide-eyed, raised eyebrows, open mouth, grin, own hands clasped, leaning forward, head tilt",
    "sparkling eyes, light smile, head tilt, own hands clasped",
    "bright attentive eyes, raised eyebrows, soft impressed smile"],
  ["amusement", "Amusement",
    "stifled laugh, grin, squinting, cocked eyebrow, hand to own mouth, hand on own hip, head tilt, leaning forward",
    "stifled laugh, squinting, hand to own mouth",
    "playful grin, one eyebrow raised, stifled laughter"],
  ["anger", "Anger",
    "angry, furious, glaring, furrowed brow, shouting, open mouth, teeth, " +
    "pointing at viewer, clenched hand, leaning forward, legs apart",
    "angry, glaring, clenched teeth, arms at sides, clenched hands",
    "furrowed brows, glaring eyes, tight lips"],
  ["annoyance", "Annoyance",
    "annoyed, unamused, half-closed eyes, sideways glance, pout, puffy cheeks, hand on own hip, contrapposto",
    "annoyed, half-closed eyes, sideways glance, hand on own hip",
    "half-lidded sideways look, slight scowl, pursed lips"],
  ["approval", "Approval",
    "grin, teeth, one eye closed, thumbs up, hand up, hand on own hip, contrapposto",
    "light smile, thumbs up",
    "small approving smile, slight nod, relaxed brows"],
  ["caring", "Caring",
    "worried, raised inner eyebrows, light smile, head tilt, leaning forward, outstretched hand, open hand",
    "light smile, leaning forward, outstretched hand",
    "gentle concerned eyes, soft reassuring smile, one hand over heart"],
  ["confusion", "Confusion",
    "confused, cocked eyebrow, furrowed brow, parted lips, head tilt, shrugging, hands up, open hands",
    "confused, head tilt, shrugging, parted lips",
    "tilted head, uneven eyebrows, slightly open mouth"],
  ["curiosity", "Curiosity",
    "thinking, raised eyebrow, wide-eyed, parted lips, head tilt, leaning forward, hand on own chin",
    "raised eyebrow, hand on own chin, leaning forward",
    "keen gaze, raised eyebrows, head tilted in interest"],
  ["desire", "Desire",
    "parted lips, half-closed eyes, blush, raised inner eyebrows, leaning forward, hand on own neck, outstretched hand",
    "parted lips, half-closed eyes, hand on own neck, leaning forward",
    "longing gaze, softened eyes, lips slightly parted"],
  ["disappointment", "Disappointment",
    "disappointed, frown, closed mouth, looking down, head down, slouching, arms at sides, open hands",
    "disappointed, frown, head down, slouching",
    "lowered gaze, drooping shoulders, downturned mouth"],
  ["disapproval", "Disapproval",
    "disdain, serious, frown, closed mouth, furrowed brow, half-closed eyes, crossed arms, legs apart",
    "frown, furrowed brow, crossed arms",
    "stern look, tight frown, arms crossed"],
  ["disgust", "Disgust",
    "disgust, grimace, squinting, furrowed brow, head back, leaning back, hand up, open hand",
    "disgust, grimace, leaning back, open hand",
    "wrinkled nose, raised upper lip, recoiling slightly"],
  ["embarrassment", "Embarrassment",
    "embarrassed, flustered, full-face blush, averting eyes, nervous smile, head down, hand on own cheek, pigeon-toed",
    "blush, averting eyes, hand on own cheek, pigeon-toed",
    "blush, averted eyes, bashful smile"],
  ["excitement", "Excitement",
    "excited, sparkling eyes, wide-eyed, raised eyebrows, open mouth, grin, arms up, clenched hands, tiptoes",
    "excited, grin, arms up, clenched hands",
    "wide sparkling eyes, open grin, fists lifted with excitement"],
  ["fear", "Fear",
    "scared, panicking, wide-eyed, raised inner eyebrows, wavy mouth, nervous sweating, leaning back, hands up, open hands",
    "scared, wide-eyed, wavy mouth, leaning back, hands up",
    "wide eyes, tense raised brows, mouth open, hands held close"],
  ["gratitude", "Gratitude",
    "light smile, closed mouth, closed eyes, palms together, bowing, head down, leaning forward",
    "light smile, closed eyes, palms together, head down",
    "warm appreciative smile, hands clasped at chest"],
  ["grief", "Grief",
    "sobbing, crying, streaming tears, open mouth, raised inner eyebrows, head down, slouching, wiping tears, clenched hand",
    "sobbing, tears, head down, wiping tears",
    "tearful eyes, trembling frown, shoulders slumped"],
  ["joy", "Joy",
    "happy, laughing, open mouth, grin, closed eyes, head back, outstretched arms, open hands, legs apart",
    "happy, laughing, closed eyes, outstretched arms",
    "broad genuine smile, lifted cheeks, eyes crinkled with happiness"],
  ["love", "Love",
    "smile, blush, half-closed eyes, head tilt, heart hands, leaning forward, legs together",
    "smile, blush, heart hands",
    "affectionate gaze, gentle smile, warm blush"],
  ["nervousness", "Nervousness",
    "nervous, nervous smile, nervous sweating, raised inner eyebrows, sideways glance, fidgeting, interlocked fingers, legs together",
    "nervous smile, nervous sweating, interlocked fingers",
    "uneasy smile, tense eyebrows, fidgeting hands"],
  ["optimism", "Optimism",
    "confident, grin, open mouth, looking up, head back, fist pump, arm up, clenched hand, hand on own hip",
    "smile, looking up, arm up, clenched hand",
    "hopeful upward gaze, bright smile, relaxed open posture"],
  ["pride", "Pride",
    "confident, smug, smirk, closed mouth, half-closed eyes, head back, hands on own hips, contrapposto",
    "confident, smirk, hands on own hips, contrapposto",
    "confident smile, chin raised slightly, hands on hips"],
  ["ready-to-fight", "Ready to fight",
    "fighting stance, determined, serious, furrowed brow, clenched teeth, clenched hands, hands up, legs apart, twisted torso",
    "fighting stance, determined, clenched hands, legs apart",
    "determined stare, knit brows, raised fists, standing fighting stance"],
  ["realization", "Realization",
    "raised eyebrows, wide-eyed, parted lips, index finger raised, hand up, head tilt, leaning forward",
    "raised eyebrows, parted lips, index finger raised",
    "eyebrows lifting, eyes widening, mouth forming a small ah"],
  ["relief", "Relief",
    "sigh, closed eyes, light smile, head back, leaning back, hand on own chest, contrapposto",
    "closed eyes, light smile, hand on own chest",
    "relaxed shoulders, soft exhale, small relieved smile"],
  ["remorse", "Remorse",
    "guilt, sad, raised inner eyebrows, frown, closed mouth, averting eyes, head down, own hands clasped, slouching",
    "guilt, head down, frown, own hands clasped",
    "downcast eyes, knitted inner brows, clenched hands, regretful frown"],
  ["sadness", "Sadness",
    "sad, tearing up, raised inner eyebrows, frown, closed mouth, looking down, slouching, hand on own arm, legs together",
    "sad, frown, looking down, hand on own arm",
    "downcast eyes, inner brows raised, small frown"],
  ["surprise", "Surprise",
    "surprised, wide-eyed, raised eyebrows, round mouth, open mouth, hands on own cheeks, head back, leaning back",
    "surprised, round mouth, raised eyebrows, hands on own cheeks",
    "wide eyes, both eyebrows raised high, round open mouth"],
];

const originalStylePrompt = "upper body portrait, centered, front-facing, visual novel sprite";

export const assetIdPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const slugPattern = /^[a-z0-9]+(?:_[a-z0-9]+)*$/;
const emotionSlugPattern = /^[a-z0-9]+(?:[_-][a-z0-9]+)*$/;

function cleanText(value: string, max = 8000) {
  if (typeof value !== "string" || value.length > max) throw new Error("A text field exceeds its limit.");
  return value.trim();
}

function cleanName(value: string) {
  const name = cleanText(value, 90);
  if (!name || /[\x00-\x1f\x7f]/.test(name)) throw new Error("Enter a valid name.");
  return name;
}

function editNamed(item: Named, peers: Named[], name: string, slug: string, isEmotion = false) {
  const pattern = isEmotion ? emotionSlugPattern : slugPattern;
  if (typeof slug !== "string" || slug.length > 60 || !pattern.test(slug)) {
    throw new Error(isEmotion
      ? "Use lowercase letters, digits, underscores, and hyphens in expression filenames."
      : "Use lowercase letters, digits, and underscores in filename components.");
  }
  if (peers.some((peer) => peer.id !== item.id && peer.slug === slug)) {
    throw new Error("This filename component is already in use.");
  }
  item.name = cleanName(name);
  item.slug = slug;
}

function addDefaultExpressions(project: Project) {
  const occupied = new Set(Object.entries(project.slots).filter(([, slot]) => slot.candidates.length || slot.override)
    .map(([key]) => key.split("/")[2]));
  const existing = new Map(project.emotions.map((emotion) => [emotion.slug, emotion]));
  project.emotions = emotionPresets.map(([slug, name, prompt]) => {
    const emotion = existing.get(slug);
    existing.delete(slug);
    return emotion ?? { id: randomUUID(), slug, name, prompt };
  });

  for (const emotion of existing.values()) {
    const unusedStarter = !occupied.has(emotion.id) && originalEmotionPresets.some(([name, prompt]) =>
      emotion.name === name && emotion.slug === slugify(name) && emotion.prompt === prompt);
    if (unusedStarter) {
      for (const [key] of slotsForEmotion(project, emotion.id)) delete project.slots[key];
    } else {
      project.emotions.push(emotion);
    }
  }
}

function setExpressionOutfits(emotion: Emotion, outfitIds: string[]) {
  delete emotion.outfitId;
  if (outfitIds.length) emotion.outfitIds = [...new Set(outfitIds)];
  else delete emotion.outfitIds;
}

function resolveScope(project: Project, scope: ExpressionScope) {
  if (scope.kind === "project") return { outfitIds: [] as string[], character: null };
  const outfitIds = [...new Set(scope.outfitIds)];
  if (!outfitIds.length) throw new Error("Choose an outfit for this expression.");
  const character = characterForOutfits(project, outfitIds);
  if (!character) throw new Error("Choose outfits from one character in this project.");
  return { outfitIds, character };
}

function consolidateUnusedExpressionCopies(project: Project) {
  const previousCount = project.emotions.length;
  project.emotions = project.emotions.filter((copy) => {
    const copyOutfits = expressionOutfitIds(copy);
    if (!copyOutfits.length || copy.prompt !== copy.name || copy.negative) return true;

    const base = slugify(copy.name);
    const numberedSuffix = /_(\d+)$/.exec(copy.slug);
    if (!base || !numberedSuffix || Number(numberedSuffix[1]) < 2
      || copy.slug.slice(0, numberedSuffix.index) !== base.slice(0, 53).replace(/_+$/, "")) return true;

    const [original] = expressionsNamed(project.emotions, copy.name);
    if (!original || original.slug !== base || slotsForEmotion(project, copy.id).length) return true;
    const originalOutfits = expressionOutfitIds(original);
    if (!originalOutfits.length) return true;

    setExpressionOutfits(original, [...originalOutfits, ...copyOutfits]);
    return false;
  });
  return project.emotions.length < previousCount;
}

function migrateReferenceField(entity: { references?: Reference[]; reference?: Reference | null }) {
  if (Array.isArray(entity.references) && !("reference" in entity)) return false;
  if (!Array.isArray(entity.references)) {
    entity.references = entity.reference ? [entity.reference] : [];
  }
  delete entity.reference;
  return true;
}

function migrateCharacterAndOutfitReferences(project: Project) {
  let changed = false;
  for (const character of project.characters) {
    if (migrateReferenceField(character)) changed = true;
    for (const outfit of character.outfits) {
      if (migrateReferenceField(outfit)) changed = true;
    }
  }
  return changed;
}

function addNamed(value: string, peers: Named[]): Named {
  const name = cleanName(value);
  const id = randomUUID();
  const base = slugify(name) || "item_" + id.slice(0, 8);
  let slug = base;
  for (let i = 2; peers.some((peer) => peer.slug === slug); i++) slug = base.slice(0, 53).replace(/_+$/, "") + "_" + i;
  return { id, name, slug };
}

function findNamed<T extends Named>(items: T[], id: string) {
  const item = items.find((entry) => entry.id === id);
  if (!item) throw new Error("This item is no longer in the project.");
  return item;
}

function validateSettings(input: Settings): Settings {
  if (!input || !Object.hasOwn(MODELS, input.model) || !Object.hasOwn(SIZES, input.size)
    || !Object.hasOwn(SAMPLERS, input.sampler) || typeof input.transparent !== "boolean"
    || !Number.isInteger(input.steps) || input.steps < 1 || input.steps > 50
    || !Number.isFinite(input.guidance) || input.guidance < 1 || input.guidance > 10
    || (input.seed !== null && (!Number.isSafeInteger(input.seed) || input.seed < 0 || input.seed > 0xffff_ffff))) {
    throw new Error("Check the model, dimensions, step count, guidance, and seed.");
  }
  return { model: input.model, size: input.size, sampler: input.sampler, steps: input.steps,
    guidance: input.guidance, seed: input.seed, transparent: input.transparent };
}

interface ProjectRow { document: string }

export class Library {
  readonly db: DatabaseSync;
  readonly assets: string;

  constructor(readonly directory: string) {
    this.assets = join(directory, "assets");
    mkdirSync(this.assets, { recursive: true });
    this.db = new DatabaseSync(join(directory, "library.sqlite"));
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, document TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS assets (id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('reference','sprite')));
      CREATE TABLE IF NOT EXISTS pending_sprite_deletions (id TEXT PRIMARY KEY);
    `);
    this.migrateDefaults();
  }

  private migrateDefaults() {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const version = this.db.prepare("PRAGMA user_version").get()?.user_version;
      if (typeof version === "number" && version >= 0 && version < 6) {
        const update = this.db.prepare("UPDATE projects SET document = ? WHERE id = ?");
        for (const project of this.list()) {
          let changed = false;
          if (version < 5) {
            if (version === 0 && project.style === originalStylePrompt) project.style = DEFAULT_STYLE_PROMPT;
            if (version < 2) addDefaultExpressions(project);

            changed = version < 2;
            if (version < 4) {
              for (const [slug, name, prompt, version3Prompt, version2Prompt] of emotionPresets) {
                const previousPrompt = version === 3 ? version3Prompt : version2Prompt;
                const emotion = project.emotions.find((item) => item.slug === slug && item.name === name
                  && item.prompt === previousPrompt && !expressionOutfitIds(item).length);
                if (!emotion) continue;
                emotion.prompt = prompt;
                changed = true;
              }
            }
            if (consolidateUnusedExpressionCopies(project)) changed = true;
          }
          if (migrateCharacterAndOutfitReferences(project)) changed = true;
          if (changed) update.run(JSON.stringify(project), project.id);
        }
        this.db.exec("PRAGMA user_version = 6");
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  list() {
    const rows = this.db.prepare("SELECT document FROM projects ORDER BY rowid").all() as unknown as ProjectRow[];
    return rows.map((row) => JSON.parse(row.document) as Project);
  }

  get(id: string): Project {
    const row = this.db.prepare("SELECT document FROM projects WHERE id = ?").get(id) as ProjectRow | undefined;
    if (!row) throw new Error("Project not found.");
    return JSON.parse(row.document);
  }

  create(name: string): Project {
    const project: Project = {
      id: randomUUID(), name: cleanName(name), style: DEFAULT_STYLE_PROMPT,
      negative: "text, watermark, logo, multiple views", styleReference: null, settings: { ...DEFAULT_SETTINGS },
      characters: [], emotions: [], slots: {},
    };
    addDefaultExpressions(project);
    this.db.prepare("INSERT INTO projects VALUES (?, ?)").run(project.id, JSON.stringify(project));
    return project;
  }

  private update(id: string, change: (project: Project) => void) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const project = this.get(id);
      change(project);
      this.db.prepare("UPDATE projects SET document = ? WHERE id = ?").run(JSON.stringify(project), id);
      this.db.exec("COMMIT");
      return project;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  assetPath(id: string, thumbnail = false) {
    if (!assetIdPattern.test(id)) throw new Error("Invalid image identifier.");
    return join(this.assets, id + (thumbnail ? ".thumb.png" : ".png"));
  }

  hasAsset(id: string, kind?: "reference" | "sprite") {
    if (!assetIdPattern.test(id)) return false;
    const row = this.db.prepare("SELECT kind FROM assets WHERE id = ?").get(id);
    return !!row && (!kind || row.kind === kind);
  }

  addReference(id: string) {
    this.db.prepare("INSERT INTO assets VALUES (?, 'reference')").run(id);
  }

  addCandidate(id: string, selection: Selection, candidate: Candidate) {
    return this.update(id, (project) => {
      findSelection(project, selection);
      this.db.prepare("INSERT INTO assets VALUES (?, 'sprite')").run(candidate.id);
      const slot = project.slots[slotKey(selection)] ??= { override: "", candidates: [] };
      slot.candidates.unshift(candidate);
    });
  }

  deleteCandidate(id: string, selection: Selection, candidateId: string) {
    return this.update(id, (project) => {
      const { slot } = findSelection(project, selection);
      const index = slot?.candidates.findIndex((candidate) => candidate.id === candidateId) ?? -1;
      if (!slot || index < 0) throw new Error("This candidate is no longer available.");

      slot.candidates.splice(index, 1);
      if (slot.approvedId === candidateId) delete slot.approvedId;
      if (!slot.candidates.length && !slot.override) delete project.slots[slotKey(selection)];
      this.removeSpriteAsset(candidateId);
    });
  }

  clearCandidates(id: string, characterId: string, outfitIds: string[] = []) {
    return this.update(id, (project) => {
      const character = findNamed(project.characters, characterId);
      requireCharacterOutfits(character, outfitIds);
      for (const [key, slot] of slotsForCharacter(project, characterId, outfitIds)) {
        for (const candidate of slot.candidates) this.removeSpriteAsset(candidate.id);
        if (slot.override) project.slots[key] = { override: slot.override, candidates: [] };
        else delete project.slots[key];
      }
    });
  }

  deleteEmotion(id: string, emotionId: string) {
    return this.update(id, (project) => {
      findNamed(project.emotions, emotionId);
      project.emotions = project.emotions.filter((emotion) => emotion.id !== emotionId);
      for (const [key, slot] of slotsForEmotion(project, emotionId)) {
        for (const candidate of slot.candidates) this.removeSpriteAsset(candidate.id);
        delete project.slots[key];
      }
    });
  }

  private removeSpriteAsset(id: string) {
    this.db.prepare("DELETE FROM assets WHERE id = ? AND kind = 'sprite'").run(id);
    this.db.prepare("INSERT INTO pending_sprite_deletions (id) VALUES (?)").run(id);
  }

  async purgeDeletedSprites(candidateId?: string) {
    const rows = candidateId
      ? this.db.prepare("SELECT id FROM pending_sprite_deletions WHERE id = ?").all(candidateId)
      : this.db.prepare("SELECT id FROM pending_sprite_deletions").all();
    const finish = this.db.prepare("DELETE FROM pending_sprite_deletions WHERE id = ?");
    for (const row of rows) {
      const id = String(row.id);
      try {
        await Promise.all([
          rm(this.assetPath(id), { force: true }),
          rm(this.assetPath(id, true), { force: true }),
        ]);
        finish.run(id);
      } catch {
        // Keep the pending deletion so reopening the library retries the cleanup.
      }
    }
  }

  private reference(input: Reference | null): Reference | null {
    if (input === null) return null;
    if (!input || !this.hasAsset(input.assetId, "reference") || !Number.isFinite(input.strength)
      || input.strength < 0 || input.strength > 5) throw new Error("Choose a valid reference and strength between 0 and 5.");
    return { assetId: input.assetId, name: cleanText(input.name, 255), strength: input.strength,
      preferSameOutfit: input.preferSameOutfit === true };
  }

  private references(input: Reference[]): Reference[] {
    if (!Array.isArray(input)) throw new Error("Choose valid reference images.");
    return input.map((item) => {
      const validated = this.reference(item);
      if (!validated) throw new Error("Choose valid reference images.");
      return validated;
    });
  }

  edit(id: string, action: Edit) {
    return this.update(id, (project) => {
      switch (action.kind) {
        case "pack":
          project.name = cleanName(action.name);
          project.style = cleanText(action.style);
          project.negative = cleanText(action.negative);
          project.styleReference = this.reference(action.styleReference);
          break;
        case "addCharacter": {
          const character = addNamed(action.name, project.characters);
          project.characters.push({ ...character, prompt: "", references: [],
            outfits: [{ ...addNamed("Default", []), prompt: "", references: [] }] });
          break;
        }
        case "character": {
          const character = findNamed(project.characters, action.id);
          editNamed(character, project.characters, action.name, action.slug);
          character.prompt = cleanText(action.prompt);
          if (action.negative !== undefined) character.negative = cleanText(action.negative);
          character.references = this.references(action.references);
          break;
        }
        case "addOutfit": {
          const { outfits } = findNamed(project.characters, action.characterId);
          outfits.push({ ...addNamed(action.name, outfits), prompt: "", references: [] });
          break;
        }
        case "outfit": {
          const { outfits } = findNamed(project.characters, action.characterId);
          const outfit = findNamed(outfits, action.id);
          editNamed(outfit, outfits, action.name, action.slug);
          outfit.prompt = cleanText(action.prompt);
          if (action.negative !== undefined) outfit.negative = cleanText(action.negative);
          outfit.references = this.references(action.references);
          break;
        }
        case "addEmotion": {
          const { outfitIds, character } = resolveScope(project, action.scope);
          const name = cleanName(action.name);
          if (!character) {
            // Project scope is explicit: one expression whose prompt every character shares.
            if (projectWideExpression(project, name)) break;
            if (expressionsNamed(project.emotions, name).length) {
              throw new Error(name + " already exists in this project. Choose that expression to share it with the whole project.");
            }
            const named = addNamed(name, project.emotions);
            project.emotions.push({ ...named, prompt: named.name });
            break;
          }
          const target = expressionForOutfits(project, name, outfitIds);
          if (!target) {
            const named = addNamed(name, project.emotions);
            const emotion: Emotion = { ...named, prompt: named.name };
            setExpressionOutfits(emotion, outfitIds);
            project.emotions.push(emotion);
          } else {
            // A project-wide expression already covers every outfit.
            const assigned = expressionOutfitIds(target);
            if (assigned.length) setExpressionOutfits(target, [...new Set([...assigned, ...outfitIds])]);
          }
          break;
        }
        case "assignEmotion": {
          const { outfitIds, character } = resolveScope(project, action.scope);
          const emotion = findNamed(project.emotions, action.emotionId);
          const assigned = expressionOutfitIds(emotion);
          if (!assigned.length) throw new Error("This expression is already available to every outfit.");
          if (!character) {
            // Sharing keeps the expression and its sprites; every outfit in the project gains it.
            setExpressionOutfits(emotion, []);
          } else if (characterForOutfits(project, assigned)?.id === character.id) {
            setExpressionOutfits(emotion, [...new Set([...assigned, ...outfitIds])]);
          } else {
            // Keep one character's expression out of another character's outfits.
            const copy: Emotion = { ...addNamed(emotion.name, project.emotions), prompt: emotion.prompt };
            if (emotion.negative !== undefined) copy.negative = emotion.negative;
            setExpressionOutfits(copy, outfitIds);
            project.emotions.push(copy);
          }
          break;
        }
        case "emotion": {
          const emotion = findNamed(project.emotions, action.id);
          editNamed(emotion, project.emotions, action.name, action.slug, true);
          emotion.prompt = cleanText(action.prompt);
          if (action.negative !== undefined) emotion.negative = cleanText(action.negative);
          break;
        }
        case "mergeEmotion": {
          const expression = findNamed(project.emotions, action.id);
          const duplicate = expressionsNamed(project.emotions, expression.name)
            .find((item) => item.id === action.duplicateId && item.id !== expression.id);
          if (!duplicate) throw new Error("Choose a separate expression with the same name.");

          const currentOutfits = expressionOutfitIds(expression);
          const duplicateOutfits = expressionOutfitIds(duplicate);
          const merged = currentOutfits.length && duplicateOutfits.length
            ? [...new Set([...currentOutfits, ...duplicateOutfits])] : [];
          if (merged.length && !characterForOutfits(project, merged)) {
            throw new Error("These expressions belong to different characters.");
          }
          setExpressionOutfits(expression, merged);
          if (action.useDuplicatePrompt) {
            expression.prompt = duplicate.prompt;
            if (duplicate.negative === undefined) delete expression.negative;
            else expression.negative = duplicate.negative;
          }
          for (const [key, source] of slotsForEmotion(project, duplicate.id)) {
            const [characterId, outfitId] = key.split("/");
            const targetKey = slotKey({ characterId, outfitId, emotionId: expression.id });
            const target = project.slots[targetKey];
            if (target) {
              target.candidates = [...target.candidates, ...source.candidates]
                .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
              target.override ||= source.override;
              if (!target.approvedId && source.approvedId) target.approvedId = source.approvedId;
            } else project.slots[targetKey] = source;
            delete project.slots[key];
          }
          project.emotions = project.emotions.filter((item) => item.id !== duplicate.id);
          break;
        }
        case "settings":
          project.settings = validateSettings(action.settings);
          break;
        case "override": {
          findSelection(project, action.selection);
          const slot = project.slots[slotKey(action.selection)] ??= { override: "", candidates: [] };
          slot.override = cleanText(action.prompt);
          break;
        }
        case "approve": {
          const { slot } = findSelection(project, action.selection);
          if (!slot) throw new Error("This expression has no candidates.");
          if (action.candidateId === null) delete slot.approvedId;
          else if (slot.candidates.some((candidate) => candidate.id === action.candidateId)) slot.approvedId = action.candidateId;
          else throw new Error("This candidate is no longer available.");
          break;
        }
        case "approveAllCandidates": {
          findNamed(project.characters, action.characterId);
          for (const [, slot] of slotsForCharacter(project, action.characterId)) {
            const newest = slot.candidates[0];
            if (!slot.approvedId && newest) slot.approvedId = newest.id;
          }
          break;
        }
        case "approveCandidates": {
          const owners = new Map<string, Slot>();
          for (const slot of Object.values(project.slots)) {
            for (const candidate of slot.candidates) owners.set(candidate.id, slot);
          }
          for (const candidateId of action.candidateIds) {
            const slot = owners.get(candidateId);
            if (!slot) throw new Error("This candidate is no longer available.");
            slot.approvedId = candidateId;
          }
          break;
        }
        default:
          throw new Error("Unknown edit.");
      }
    });
  }
}
