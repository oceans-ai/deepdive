/**
 * Where the installation's AI models come from (docs/AI.md, "Where the models come from"): for each built-in model, who
 * made it, from where, under what licence, on what data, and where it runs. Shown in Admin › AI, so a customer's security
 * or procurement team can check it without asking.
 *
 * Sovereignty (the user's requirement, 2026-11-18): every model runs inside the installation, offline, and sends nothing
 * out; weights come from the maker's own repository. No model of Chinese origin is used (Grounding DINO and RT-DETR were
 * replaced on 2026-11-18). There is no commercially usable EU-made detector yet; pre-training our own starting weights in
 * the EU is the planned next step.
 *
 * The services' models can be changed by an installation (OWL_MODEL, BASE_MODEL, LLM_MODEL); the API is told the same
 * names (AI_OPEN_VOCAB_MODEL, AI_TRAINER_BASE, LLM_MODEL). A model not on the record here is listed as such.
 */
import { DEFAULT_LLM, LLM_CATALOGUE } from './llm-catalogue';

export interface Provenance {
  id: string, name: string, role: string, maker: string, country: string, licence: string, commercialUse: boolean,
  data: string, url: string, parts?: Provenance[], known: boolean,
}

const RECORD: Record<string, Omit<Provenance, 'id' | 'role' | 'known'>> = {
  'google/owlv2-base-patch16-ensemble': {
    name: 'OWLv2 base', maker: 'Google', country: 'United States', licence: 'Apache-2.0', commercialUse: true,
    data: 'Web images labelled automatically by an earlier Google model (WebLI), on a CLIP backbone; no customer data',
    url: 'https://huggingface.co/google/owlv2-base-patch16-ensemble',
  },
  'facebook/sam-vit-base': {
    name: 'Segment Anything (ViT-base)', maker: 'Meta', country: 'United States', licence: 'Apache-2.0', commercialUse: true,
    data: 'SA-1B: 11 million licensed photographs and their outlines', url: 'https://huggingface.co/facebook/sam-vit-base',
  },
  'Roboflow/rf-detr-medium': {
    name: 'RF-DETR medium', maker: 'Roboflow', country: 'United States', licence: 'Apache-2.0', commercialUse: true,
    data: 'COCO 2017 (everyday photographs, 80 kinds of object), after pre-training on Objects365',
    url: 'https://huggingface.co/Roboflow/rf-detr-medium',
    parts: [{ id: 'facebook/dinov2', name: 'DINOv2 (its backbone)', role: 'Image features', maker: 'Meta', country: 'United States', licence: 'Apache-2.0',
              commercialUse: true, data: 'LVD-142M: curated public web images', url: 'https://github.com/facebookresearch/dinov2', known: true }],
  },
  'facebook/dinov2-small': {
    name: 'DINOv2 small', maker: 'Meta', country: 'United States', licence: 'Apache-2.0', commercialUse: true,
    data: 'LVD-142M: curated public web images (self-supervised, no labels)', url: 'https://huggingface.co/facebook/dinov2-small',
  },
  'swiss-ai/Apertus-8B-Instruct-2509': {
    name: 'Apertus 8B Instruct', maker: 'Swiss AI Initiative (EPFL, ETH Zurich, CSCS)', country: 'Switzerland', licence: 'Apache-2.0', commercialUse: true,
    data: 'Openly published web, code and maths text in over 1,000 languages; website owners\' opt-outs respected, also retroactively; training data and recipe published',
    url: 'https://huggingface.co/swiss-ai/Apertus-8B-Instruct-2509',
  },
};
// the other Apertus sizes share the 8B's record; the language models an installation can choose carry their own
for (const [id, name] of [['swiss-ai/Apertus-70B-Instruct-2509', 'Apertus 70B Instruct'], ['swiss-ai/Apertus-v1.1-4B-Instruct', 'Apertus 4B Instruct'],
                          ['swiss-ai/Apertus-v1.1-1.5B-Instruct', 'Apertus 1.5B Instruct']]) {
  RECORD[id] = { ...RECORD['swiss-ai/Apertus-8B-Instruct-2509'], name, url: `https://huggingface.co/${id}` };
}
for (const m of LLM_CATALOGUE) {
  RECORD[m.id] = { name: m.name, maker: m.maker, country: m.country, licence: m.licence, commercialUse: true, data: m.data, url: m.url };
}

export const OPEN_VOCAB_MODEL = () => process.env.AI_OPEN_VOCAB_MODEL || 'google/owlv2-base-patch16-ensemble';
export const TRAINER_BASE = () => process.env.AI_TRAINER_BASE || 'Roboflow/rf-detr-medium';
export const CHECK_BACKBONE = () => process.env.AI_CHECK_BACKBONE || 'facebook/dinov2-small';
// the language model in use: the one chosen in the Operator page (api/llm.ts tells it here), else LLM_MODEL, else the default
let chosenLlm: string | null = null;
export const setChosenLlm = (id: string | null) => { chosenLlm = id; };
export const LLM_MODEL = () => chosenLlm || process.env.LLM_MODEL || DEFAULT_LLM;

export function provenanceOf(id: string, role: string): Provenance {
  const r = RECORD[id];
  return r ? { id, role, known: true, ...r }
           : { id, role, known: false, name: id, maker: 'Not on the record', country: 'Not on the record', licence: 'Check its licence', commercialUse: false,
               data: 'Not on the record', url: `https://huggingface.co/${id}` };
}

/** The installation's built-in models, by what they do. */
export function builtInProvenance(): Provenance[] {
  return [
    provenanceOf(OPEN_VOCAB_MODEL(), 'First look: finds defects named in words'),
    provenanceOf('facebook/sam-vit-base', 'First look: outlines each defect found'),
    provenanceOf(TRAINER_BASE(), 'Starting point for your own trained models'),
    provenanceOf(CHECK_BACKBONE(), 'Checker: describes each candidate\'s crop, for your reviewers\' decisions to learn from'),
    provenanceOf(LLM_MODEL(), 'Language model: report wording, summaries and questions'),
  ];
}
