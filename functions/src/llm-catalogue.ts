/**
 * The language models an installation can choose (its Operator page, Language model; docs/AI.md, "The language model").
 * Only the chosen one is downloaded, by the installation's own llm service (services/llm/launcher.py), from the maker's
 * own repository, into that machine's model store: nothing is bundled with deepdive.
 *
 * Every entry is Apache-2.0 open weights (checked on the makers' model cards, 2026-11-26). Sizes are the download (one
 * copy of the weights: Mistral publishes each model in two formats, only its own is fetched) and the GPU memory it needs
 * in all (across the machine's GPUs), with room for a 16k-token context.
 *
 *   runtime  which llm service serves it: 'vllm' (the standard vLLM image) or 'apertus-1.5' (Swiss AI's own vLLM build,
 *            until standard vLLM supports Apertus 1.5: the llm-apertus15 service, an optional part of its own)
 *   gated    the maker asks downloaders to accept its terms: the server needs HF_TOKEN, of an account that accepted them
 *   tested   whether this model has been run through the platform's own checks (standards assistant): only those that
 *            fit the test machine's GPU have been
 */
export type LlmRuntime = 'vllm' | 'apertus-1.5';

export interface LlmModel {
  id: string, name: string, family: 'Apertus' | 'Mistral', size: string, maker: string, country: string, licence: 'Apache-2.0',
  url: string, images: boolean, downloadGB: number, minGpuGB: number, runtime: LlmRuntime, gated: boolean, tested: boolean,
  args: string[], ignore: string[], note?: string, isDefault?: boolean, data: string,
}

const APERTUS = { family: 'Apertus' as const, maker: 'Swiss AI Initiative (EPFL, ETH Zurich, CSCS)', country: 'Switzerland', licence: 'Apache-2.0' as const };
const MISTRAL = { family: 'Mistral' as const, maker: 'Mistral AI', country: 'France', licence: 'Apache-2.0' as const };
const APERTUS_DATA = 'Openly published web, code and maths text in over 1,000 languages; website owners\' opt-outs respected, also retroactively; training data and recipe published';
const APERTUS15_DATA = `${APERTUS_DATA}; with images and sound (Apertus 1.5)`;
const MISTRAL_DATA = 'Not published by Mistral AI (open weights, not open data)';
// Mistral's own format (consolidated.safetensors, params.json, tekken.json): the Hugging Face copy is left out
const MISTRAL_FORMAT = ['--tokenizer-mode', 'mistral', '--config-format', 'mistral', '--load-format', 'mistral'];
const HF_COPY = ['model*.safetensors', 'model.safetensors.index.json', 'images/*'];
const APERTUS_EXTRAS = ['assets/*', '*.pdf', '.eval_results/*'];

export const LLM_CATALOGUE: LlmModel[] = [
  { ...APERTUS, id: 'swiss-ai/Apertus-8B-Instruct-2509', name: 'Apertus 8B Instruct', size: '8B', images: false, downloadGB: 16.1, minGpuGB: 16,
    runtime: 'vllm', gated: false, tested: false, isDefault: true, args: ['--quantization', 'fp8_per_tensor'], ignore: APERTUS_EXTRAS,
    url: 'https://huggingface.co/swiss-ai/Apertus-8B-Instruct-2509', data: APERTUS_DATA,
    note: 'The default. Text only. Weights shrunk to 8 bits as they load, to fit a 16 GB GPU.' },
  { ...APERTUS, id: 'swiss-ai/Apertus-70B-Instruct-2509', name: 'Apertus 70B Instruct', size: '70B', images: false, downloadGB: 141.2, minGpuGB: 80,
    runtime: 'vllm', gated: false, tested: false, args: ['--quantization', 'fp8_per_tensor'], ignore: APERTUS_EXTRAS,
    url: 'https://huggingface.co/swiss-ai/Apertus-70B-Instruct-2509', data: APERTUS_DATA, note: 'Text only. A server\'s GPUs (80 GB in all).' },
  { ...APERTUS, id: 'swiss-ai/Apertus-v1.1-1.5B-Instruct', name: 'Apertus 1.5B Instruct', size: '1.5B', images: false, downloadGB: 2.8, minGpuGB: 6,
    runtime: 'vllm', gated: false, tested: true, args: ['--quantization', 'fp8_per_tensor'], ignore: APERTUS_EXTRAS,
    url: 'https://huggingface.co/swiss-ai/Apertus-v1.1-1.5B-Instruct', data: APERTUS_DATA,
    note: 'Small, for trying the platform on a small GPU: its answers are rough.' },
  { ...APERTUS, id: 'swiss-ai/Apertus-v1.5-8B', name: 'Apertus 1.5 8B', size: '8B', images: true, downloadGB: 18.4, minGpuGB: 24,
    runtime: 'apertus-1.5', gated: true, tested: false, args: ['--chat-template-content-format', 'string'], ignore: APERTUS_EXTRAS,
    url: 'https://huggingface.co/swiss-ai/Apertus-v1.5-8B', data: APERTUS15_DATA,
    note: 'Reads images. Needs Swiss AI\'s own vLLM build (the llm-apertus15 part: ./deepdive parts) and a Hugging Face account that accepted its terms.' },
  { ...APERTUS, id: 'swiss-ai/Apertus-v1.5-70B', name: 'Apertus 1.5 70B', size: '70B', images: true, downloadGB: 144.6, minGpuGB: 160,
    runtime: 'apertus-1.5', gated: true, tested: false, args: ['--chat-template-content-format', 'string'], ignore: APERTUS_EXTRAS,
    url: 'https://huggingface.co/swiss-ai/Apertus-v1.5-70B', data: APERTUS15_DATA,
    note: 'Reads images. Four server GPUs. Needs Swiss AI\'s own vLLM build and a Hugging Face account that accepted its terms.' },
  { ...MISTRAL, id: 'mistralai/Ministral-3-3B-Instruct-2512', name: 'Ministral 3 3B Instruct', size: '3B', images: true, downloadGB: 4.7, minGpuGB: 8,
    runtime: 'vllm', gated: false, tested: true, args: [...MISTRAL_FORMAT, '--limit-mm-per-prompt', '{"image":4}'], ignore: HF_COPY,
    url: 'https://huggingface.co/mistralai/Ministral-3-3B-Instruct-2512', data: MISTRAL_DATA, note: 'Reads images. Small: an 8 GB GPU.' },
  { ...MISTRAL, id: 'mistralai/Ministral-3-8B-Instruct-2512', name: 'Ministral 3 8B Instruct', size: '8B', images: true, downloadGB: 10.4, minGpuGB: 16,
    runtime: 'vllm', gated: false, tested: false, args: [...MISTRAL_FORMAT, '--limit-mm-per-prompt', '{"image":4}'], ignore: HF_COPY,
    url: 'https://huggingface.co/mistralai/Ministral-3-8B-Instruct-2512', data: MISTRAL_DATA, note: 'Reads images. A 16 GB GPU.' },
  { ...MISTRAL, id: 'mistralai/Ministral-3-14B-Instruct-2512', name: 'Ministral 3 14B Instruct', size: '14B', images: true, downloadGB: 15.7, minGpuGB: 24,
    runtime: 'vllm', gated: false, tested: false, args: [...MISTRAL_FORMAT, '--limit-mm-per-prompt', '{"image":4}'], ignore: HF_COPY,
    url: 'https://huggingface.co/mistralai/Ministral-3-14B-Instruct-2512', data: MISTRAL_DATA, note: 'Reads images. A 24 GB GPU.' },
  { ...MISTRAL, id: 'mistralai/Mistral-Small-3.2-24B-Instruct-2506', name: 'Mistral Small 3.2 24B Instruct', size: '24B', images: true, downloadGB: 48.0, minGpuGB: 64,
    runtime: 'vllm', gated: false, tested: false, args: [...MISTRAL_FORMAT, '--limit-mm-per-prompt', '{"image":4}'], ignore: HF_COPY,
    url: 'https://huggingface.co/mistralai/Mistral-Small-3.2-24B-Instruct-2506', data: MISTRAL_DATA, note: 'Reads images. About 55 GB of GPU memory (two GPUs, or one 80 GB).' },
  { ...MISTRAL, id: 'mistralai/Mistral-Small-4-119B-2603', name: 'Mistral Small 4 (119B, 6.5B active)', size: '119B MoE', images: true, downloadGB: 120.9, minGpuGB: 160,
    runtime: 'vllm', gated: false, tested: false, args: ['--attention-backend', 'FLASH_ATTN_MLA', '--reasoning-parser', 'mistral'],
    ignore: ['consolidated*.safetensors', 'consolidated.safetensors.index.json', 'images/*'],
    url: 'https://huggingface.co/mistralai/Mistral-Small-4-119B-2603', data: MISTRAL_DATA, note: 'Reads images. Two 80 GB server GPUs.' },
];

export const DEFAULT_LLM = 'swiss-ai/Apertus-8B-Instruct-2509';
export const llmEntry = (id: string): LlmModel | undefined => LLM_CATALOGUE.find(m => m.id === id);

export interface GpuInfo { name: string, count: number, memoryMB: number[] }

/**
 * What else uses the GPU in each edition while the language model runs (so nothing has to take turns): the first-look
 * detector (about 5 GB) and photogrammetry (about 3 GB) in every edition; the trainer (about 8 GB) from Professional.
 * A model's recommended GPU size is its own need plus these (the infrastructure assessment of 2026-12-02).
 */
export type LlmTier = 'community' | 'professional' | 'enterprise';
export const COMPANIONS_GB: Record<LlmTier, number> = { community: 8, professional: 16, enterprise: 16 };
export const recommendedGb = (m: { minGpuGB: number }, tier: LlmTier) => m.minGpuGB + COMPANIONS_GB[tier];

export interface Fit {
  /** false: the model doesn't fit at all; true: it does (alone, or with everything); null: the GPU isn't known */
  fits: boolean | null;
  /** all: with the detector, photogrammetry (and the trainer) beside it; alone: only on its own (they use the processor) */
  level: 'all' | 'alone' | 'no' | null;
  gpus: number; why: string; recommendedGB: number;
  /** the share of each GPU the model takes (vLLM's --gpu-memory-utilization): small enough to leave room when 'all' */
  share: number;
}

/** Whether a model fits the machine's GPUs, alone or with what else runs on them in this edition, how many GPUs it is
 *  spread over (a power of two) and its share of them. */
export function fitOf(m: LlmModel, gpu: GpuInfo | null, tier: LlmTier = 'community'): Fit {
  const recommendedGB = recommendedGb(m, tier);
  if (!gpu || !gpu.count) {
    return { fits: null, level: null, gpus: 1, recommendedGB, share: 0.85, why: 'This machine\'s GPU isn\'t known (none was found when deepdive was installed, and the language model service hasn\'t reported one)' };
  }
  const each = Math.min(...gpu.memoryMB) / 1024, total = each * gpu.count;
  let gpus = 0;
  for (let n = 1; n <= gpu.count; n *= 2) { if (each * n >= m.minGpuGB * 0.95) { gpus = n; break; } }
  if (!gpus) {
    return { fits: false, level: 'no', gpus: 1, recommendedGB, share: 0.85,
             why: `Needs about ${m.minGpuGB} GB of GPU memory on its own; this machine has ${Math.round(total)} GB` };
  }
  const spread = gpus > 1 ? `, spread over ${gpus} GPUs` : '';
  if (total >= recommendedGB * 0.95) {
    // its own share, leaving the rest of the card(s) to the others (at most vLLM's usual 0.85)
    const share = Math.min(0.85, Math.max(0.3, Math.ceil(((m.minGpuGB + 1) / (each * gpus)) * 100) / 100));
    return { fits: true, level: 'all', gpus, recommendedGB, share, why: `Fits with everything else running (${recommendedGB} GB recommended${spread})` };
  }
  return { fits: true, level: 'alone', gpus, recommendedGB, share: 0.85,
           why: `Fits only on its own: the first-look detector, photogrammetry${tier === 'community' ? '' : ' and training'} then use the processor (slower). ${recommendedGB} GB is recommended${spread}` };
}
