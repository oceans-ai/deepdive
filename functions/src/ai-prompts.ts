/**
 * What the open-vocabulary detector looks for, by pack and catalogue class (the AI plan, F4a; services/ai-detector): the
 * phrases the open-vocabulary model (OWLv2) reads, the captures each class is seen in (a thermal image's hot spot, a
 * visual image's soiling), and the confidence below which its boxes are dropped. A first look, to be confirmed or
 * corrected by reviewers, whose corrections then train the organisation's own models (F4a's training).
 *
 * By pack: one key means different things in different industries (a solar module's delamination is bubbles under its
 * glass, a blade's is its laminate peeling). Classes a pack has no phrases for are looked for by their own name, at a
 * floor high enough that a bare name ("Deformation") does not box every shadow.
 *
 * Background: phrases for what is around an asset (shadows, grass, sky). OWLv2 scores every box against every phrase
 * and a box takes the phrase it matches best; a box that matches "shadow" better than "dented metal" is a shadow, and
 * is dropped (the DTU Nordtank 2018 flight, 2026-11-19: shadows were proposed as deformation, grass as surface damage).
 */
/** maxArea: the largest share of the image one of its boxes may cover (open-vocabulary models readily box a whole roof). */
export interface Prompt { prompts: string[], modalities: ('visual' | 'thermal')[], minConfidence?: number, maxArea?: number }

const SOLAR: Record<string, Prompt> = {
  // thermal (a radiometric image shown as a heat map: warm is bright)
  'hot-spot': { prompts: ['bright hot spot on a solar panel', 'small bright spot'], modalities: ['thermal'], minConfidence: 0.3, maxArea: 0.01 },
  'bypass-diode': { prompts: ['bright stripe across a solar panel', 'bright band of cells'], modalities: ['thermal'], minConfidence: 0.3, maxArea: 0.03 },
  'module-offline': { prompts: ['uniformly bright solar panel', 'whole bright panel'], modalities: ['thermal'], minConfidence: 0.35, maxArea: 0.04 },
  'junction-box': { prompts: ['bright spot at the edge of a solar panel'], modalities: ['thermal'], minConfidence: 0.35, maxArea: 0.01 },
  'connector-overheating': { prompts: ['bright cable connector'], modalities: ['thermal'], minConfidence: 0.35, maxArea: 0.01 },
  'pid': { prompts: ['bright cells along the edge of a solar panel'], modalities: ['thermal'], minConfidence: 0.35, maxArea: 0.04 },
  // visual
  // Visual phrases name the defect, not the panel: "broken solar panel" or "bubbles under the glass of a solar panel"
  // is matched best by any clean module (Vinod's Solar block, July 2023, 2026-11-19: 336 whole clean modules proposed as
  // glass breakage), and clean panels are background (VISUAL_BACKGROUND).
  'soiling': { prompts: ['dirt patch on blue cells', 'bird droppings on glass'], modalities: ['visual'], minConfidence: 0.3, maxArea: 0.15 },
  'shading': { prompts: ['shadow falling across a solar panel'], modalities: ['visual'], minConfidence: 0.35, maxArea: 0.25 },
  'glass-breakage': { prompts: ['shattered glass on a solar panel', 'spider web cracks in the glass of a solar panel'], modalities: ['visual'], minConfidence: 0.35, maxArea: 0.04 },
  'delamination': { prompts: ['milky white patch on blue cells', 'brown discoloured patch on blue cells', 'bubbles under glass'], modalities: ['visual'], minConfidence: 0.35, maxArea: 0.04 },
  'structure-corrosion': { prompts: ['rust on a metal frame', 'corroded steel'], modalities: ['visual'], minConfidence: 0.3, maxArea: 0.1 },
  'vegetation': { prompts: ['plants growing over solar panels', 'weeds over a solar panel'], modalities: ['visual'], minConfidence: 0.3, maxArea: 0.25 },
  // seen only in electroluminescence images, neither in a photo nor a thermal image: not looked for (no capture of
  // the platform's shows them; in the July 2023 visual set, cracks in the concrete between rows were proposed as these)
  'microcracks': { prompts: [], modalities: [] },
};

// Wind: blades, tower, nacelle (visual; a blade's thermal defects are left to trained models). Deformation and lightning
// damage are the hardest to tell from a shadow or a dark mark from a photo: the highest floors.
const WIND: Record<string, Prompt> = {
  'leading-edge-erosion': { prompts: ['eroded leading edge of a wind turbine blade', 'worn rough paint along the edge of a blade'], modalities: ['visual'], minConfidence: 0.3, maxArea: 0.08 },
  'crack': { prompts: ['crack in a wind turbine blade', 'thin dark crack line on a white surface'], modalities: ['visual'], minConfidence: 0.3, maxArea: 0.04 },
  'delamination': { prompts: ['peeling laminate on a wind turbine blade', 'flaking layer on a blade surface'], modalities: ['visual'], minConfidence: 0.3, maxArea: 0.06 },
  'lightning-damage': { prompts: ['burn mark on a wind turbine blade', 'blackened hole near a blade tip'], modalities: ['visual'], minConfidence: 0.35, maxArea: 0.04 },
  'lightning-receptor-defect': { prompts: ['small round metal disc on a wind turbine blade covered by paint', 'lightning receptor on a blade surface'], modalities: ['visual'], minConfidence: 0.35, maxArea: 0.02 },
  'trailing-edge-damage': { prompts: ['split trailing edge of a wind turbine blade', 'damaged thin rear edge of a blade'], modalities: ['visual'], minConfidence: 0.3, maxArea: 0.06 },
  'surface-damage': { prompts: ['chipped paint on a wind turbine blade', 'scratch on a white blade surface'], modalities: ['visual'], minConfidence: 0.3, maxArea: 0.04 },
  'coating-breakdown': { prompts: ['peeling paint on a steel tower', 'flaking coating on metal'], modalities: ['visual'], minConfidence: 0.3, maxArea: 0.08 },
  'coating-discolouration': { prompts: ['faded discoloured paint on steel', 'light orange flash rust staining on painted steel'], modalities: ['visual'], minConfidence: 0.35, maxArea: 0.1 },
  'corrosion': { prompts: ['rust on a steel tower', 'orange rust stain on metal'], modalities: ['visual'], minConfidence: 0.3, maxArea: 0.08 },
  'bolt-defect': { prompts: ['rusty bolt on a flange', 'missing bolt in a row of bolts'], modalities: ['visual'], minConfidence: 0.35, maxArea: 0.01 },
  'oil-leak': { prompts: ['oil streak running down a nacelle or tower', 'dark oil stain on a white surface'], modalities: ['visual'], minConfidence: 0.3, maxArea: 0.08 },
  'deformation': { prompts: ['dented metal panel', 'bent wind turbine blade'], modalities: ['visual'], minConfidence: 0.4, maxArea: 0.08 },
  'marine-growth': { prompts: ['marine growth on a steel structure', 'barnacles and mussels on steel'], modalities: ['visual'], minConfidence: 0.35, maxArea: 0.2 },
  'scour': { prompts: ['scour hole in the seabed around a pile'], modalities: ['visual'], minConfidence: 0.35, maxArea: 0.3 },
};

const BY_PACK: Record<string, Record<string, Prompt>> = { solar: SOLAR, wind: WIND };

/** When each pack's phrases (above, and its background below) last changed: what reviewers decided about proposals made
 *  before then says nothing about the phrases in use, so learning between training runs (ai-calibration.ts) counts
 *  only runs started since. Change it with the phrases. */
export const PROMPTS_SINCE: Record<string, string> = { wind: '2026-11-23T15:19:00Z', offshore: '2026-11-23T19:20:00Z', generic: '2026-11-23T19:20:00Z', solar: '2026-11-19T12:30:00Z' };

/** What is around an asset, by pack: boxes matching these better than any class are dropped. Not solar's "shadow"
 *  (shading is a solar class). */
const BACKGROUND: Record<string, string[]> = {
  solar: ['sky', 'cloud', 'road', 'gravel', 'tree'],
  wind: ['shadow', 'dark shadow on a white surface', 'grass', 'field', 'bare ground', 'gravel', 'road', 'sky', 'cloud', 'tree',
         'clean white wind turbine blade', 'smooth white tower'],
  offshore: ['sea surface', 'waves', 'sky', 'cloud', 'shadow'],
  generic: ['shadow', 'grass', 'ground', 'sky', 'cloud', 'tree'],
};

/** More background for visual images only, by pack: what a photo shows that a class's phrase would otherwise take.
 *  Solar's clean panels (a thermal image's hot spot is on a panel too: not there). */
const VISUAL_BACKGROUND: Record<string, string[]> = {
  solar: ['solar panel', 'clean blue solar panel', 'row of solar panels', 'white frame of a solar panel', 'concrete', 'crack in concrete',
          'cracked pavement', 'dirt path', 'shadow on the ground', 'shadow on grass', 'grass', 'metal pipe'],
};

/** A class looked for by its own name: a floor that keeps a bare name from boxing every shadow. */
const UNTUNED: Pick<Prompt, 'minConfidence' | 'maxArea'> = { minConfidence: 0.25, maxArea: 0.15 };

/** A catalogue class's prompt in a pack, or its name's. No modalities: a class no capture shows (not looked for). */
export function promptOf(key: string, name: string, pack = 'generic'): Prompt {
  return BY_PACK[pack]?.[key] || { prompts: [name || key], modalities: ['visual', 'thermal'], ...UNTUNED };
}

/** Every phrase a pack's classes are looked for by (so a background phrase learnt doesn't take one of them). */
export function promptsOfPack(pack = 'generic'): string[] {
  return Object.values(BY_PACK[pack] || {}).flatMap(p => p.prompts);
}

/** The background phrases of a pack (generic's for a pack with none of its own). */
export function backgroundOf(pack = 'generic'): string[] {
  return BACKGROUND[pack] || BACKGROUND.generic;
}

/** The extra background phrases of a pack for visual images. */
export function visualBackgroundOf(pack = 'generic'): string[] {
  return VISUAL_BACKGROUND[pack] || [];
}
