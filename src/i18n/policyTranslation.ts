// Update only after comparing the translation against every changed Korean clause.
export const policyTranslationSourceSha256 = 'a4d1dde7f3064ef951046f77a1b03673afe589fd44f6780414202cacd2cdfec4'
export const englishPolicyTitles = {
  terms: 'Terms of Service', privacy: 'Privacy Policy', location: 'Location Information Notice', all: 'Terms and Service Policies',
} as const
export type EnglishPolicyKind = keyof typeof englishPolicyTitles
