/**
 * The words an installation's operator accepts to switch on published standards in the standards assistant (the
 * Operator page, Published standards; api/published-standards.ts; docs/STANDARDS-ASSISTANT.md).
 *
 * DRAFT wording, for legal review (oceans.ai Pte Ltd's counsel): replace the words and raise TERMS_VERSION. A new version
 * switches published standards off on every installation until an operator accepts the new words. The same clause, for
 * the terms of use, is in docs/TERMS-PUBLISHED-STANDARDS.md.
 */
export const MAKER = 'oceans.ai Pte Ltd';
export const TERMS_VERSION = 1;

/** Each line is ticked on its own; `{organisation}` is the name the operator gives for the organisation running the installation. */
export const TERMS: string[] = [
  'I am authorised to make this decision for {organisation}, which runs this installation of deepdive.',
  '{organisation} has reviewed with its own legal advisers whether published standards (ISO, IEC, DNV, API, EN and others) may be '
    + 'uploaded to this installation and read by its AI, and has decided to allow it.',
  'Every organisation on this installation remains responsible for holding, for each published standard it uploads, a licence that '
    + 'allows the standard to be uploaded and read by an AI system. deepdive does not check licences.',
  `${MAKER}, the maker of deepdive, does not decide, review or control what is uploaded to this installation. To the fullest extent the `
    + `law allows, {organisation} releases ${MAKER} from all liability for standards uploaded to this installation, and will indemnify `
    + `${MAKER} against any claim arising from them.`,
];

export const termsFor = (organisation: string) => TERMS.map(t => t.split('{organisation}').join(organisation || 'our organisation'));
