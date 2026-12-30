// Update only after comparing the translation against every changed Korean clause.
export const policyTranslationSourceSha256 = 'b1391705f2ab45057bde5f9e950951f97cb3c6104a2def6b97cd588717ba2794'
export const englishPolicyTitles = {
  terms: 'Terms of Service', privacy: 'Privacy Policy', location: 'Location Information Notice', all: 'Terms and Service Policies',
} as const
export type EnglishPolicyKind = keyof typeof englishPolicyTitles
