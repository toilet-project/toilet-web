import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { accountDate, accountError, policyDisplayPath, policyTitle } from '../src/i18n/accountLabels.ts'
import { policyTranslationSourceSha256 } from '../src/i18n/policyTranslation.ts'
import { message } from '../src/i18n/messages.ts'
import { saveLanguageLoginReturn, consumeLanguageLoginReturn } from '../src/i18n/loginReturn.ts'
import { koreanPolicySourcePath, policyReturnLocale } from '../src/i18n/policyReturn.ts'
import { termsSections, locationSections } from '../src/i18n/asianPolicyData.ts'
import { privacySections } from '../src/i18n/asianPolicyPrivacy.ts'
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n')

test('only current verified policy paths are localized; versions and archives never silently upgrade', () => {
  for (const path of ['/policies/terms', '/policies/terms#age', '/policies/privacy#collection', '/policies/privacy#ranking', '/policies/all', '/policies/location']) {
    assert.equal(policyDisplayPath(path, 'en', '1.0'), '/en' + path)
    for (const version of [undefined, '0.9', '2.0', '__proto__']) assert.equal(policyDisplayPath(path, 'en', version), path)
    assert.equal(policyDisplayPath(path, 'ko', '1.0'), path)
  }
  for (const path of ['/policy-history/2026-09-01.html#terms', '/policies/terms?version=old', '/policies/terms#missing', 'https://evil.example/policies/terms', '//evil.example/policies/terms']) assert.equal(policyDisplayPath(path, 'en', '1.0'), path)
  assert.equal(policyTitle('en', 'AGE_14_PLUS', '원문'), 'Confirmation of Age 14 or Older')
  assert.equal(policyTitle('en', 'unknown', '원문'), '원문')
  assert.equal(policyTitle('ko', 'SERVICE_TERMS', '원문'), '원문')
  for (const key of ['menu.terms', 'menu.privacy', 'menu.location', 'policy.terms', 'policy.privacy']) assert.doesNotMatch(message('en', key), /Korean/)
})

test('account dates remain in Korea time and only fixed errors are translated', () => {
  for (const locale of ['ko', 'en']) {
    assert.equal(accountDate('2026-12-20T00:30:00', locale), accountDate('2026-12-19T15:30:00Z', locale))
    assert.equal(accountDate('invalid', locale), '—')
  }
  assert.equal(accountDate('2026-09-01', 'en', true), '01/09/2026')
  assert.match(accountError(new Error('인증 시간이 만료됐어요. 다시 소셜 로그인한 뒤 계정 상태를 확인해 주세요.'), 'en', 'account.withdrawError'), /expired/)
  for (const text of ['private payload', '__proto__']) assert.doesNotMatch(accountError(new Error(text), 'en', 'account.withdrawError'), new RegExp(text))
  assert.match(message('en', 'account.closedPending'), /still pending/)
  assert.match(message('en', 'account.closedErased'), /service database/)
  assert.match(message('en', 'account.retainDetails'), /not retained for recovery/)
  assert.equal(message('en', 'account.withdraw'), 'Delete account')
  assert.equal(message('en', 'account.withdrawTitle'), 'Delete your account?')
})

test('Asian signup controls display translated current documents and retain Korean originals', () => {
  const keys = [
    'auth.intro', 'auth.consentNote', 'auth.checking', 'account.profile',
    'account.nicknameHelp', 'account.nicknameFailed', 'account.settings',
    'consent.signupTitle', 'consent.description', 'consent.koreanOriginal',
    'consent.all', 'consent.item', 'consent.agreeItem', 'consent.ageNote', 'consent.rankingNote',
    'consent.submit', 'consent.logout', 'consent.loadError', 'consent.saveError',
    'policy.koreanArchive', 'policy.loading', 'policy.error',
  ]
  for (const [locale, prefix] of [['ja', '/ja'], ['zh-CN', '/zh-cn'], ['zh-TW', '/zh-tw'], ['zh-HK', '/zh-hk']]) {
    for (const key of keys) assert.notEqual(message(locale, key), message('ko', key), `${locale}:${key}`)
    assert.equal(policyDisplayPath('/policies/terms', locale, '1.0'), `${prefix}/policies/terms`)
    assert.equal(policyDisplayPath('/policies/terms', locale, '0.9'), '/policies/terms')
    assert.notEqual(policyTitle(locale, 'SERVICE_TERMS', '서비스 이용약관'), '서비스 이용약관')
    assert.doesNotMatch(message(locale, 'consent.item', { title: policyTitle(locale, 'SERVICE_TERMS', '서비스 이용약관') }), /서비스 이용약관/)
  }
  assert.notEqual(message('zh-CN', 'consent.koreanOriginal'), message('zh-TW', 'consent.koreanOriginal'))
})

test('Korean original policy returns to the language of the referring map', () => {
  const origin = 'https://preview.geupddong.com'
  for (const [path, locale] of [['/ja', 'ja'], ['/zh-cn/toilet/123', 'zh-CN'], ['/zh-tw', 'zh-TW'], ['/zh-hk', 'zh-HK'], ['/en/policies/terms', 'en'], ['/', 'ko']]) {
    assert.equal(policyReturnLocale('ko', origin + path, origin), locale)
  }
  assert.equal(policyReturnLocale('ja', origin + '/policies/privacy', origin), 'ja')
  assert.equal(policyReturnLocale('zh-CN', 'https://other.example/ja', origin), 'zh-CN')
  assert.equal(policyReturnLocale('ko', '', origin, 'zh-HK'), 'zh-HK')
  assert.equal(policyReturnLocale('ja', '', origin, 'https://evil.example'), 'ja')
  assert.equal(policyReturnLocale(null, '', origin), 'ko')
  assert.equal(koreanPolicySourcePath('/policies/privacy#analytics', 'ja'), '/policies/privacy?return=ja#analytics')
  assert.equal(koreanPolicySourcePath('/policies/terms', 'zh-CN'), '/policies/terms?return=zh-CN')
  assert.match(read('src/components/PolicyPage.tsx'), /<PolicyReturnLinks \/>/)
})

test('Asian reading translations cover each current policy section and preserve numerical limits', () => {
  assert.equal(termsSections.length, 7)
  assert.equal(locationSections.length, 4)
  assert.equal(privacySections.length, 12)
  for (const sections of [termsSections, privacySections, locationSections]) for (const section of sections) {
    for (const text of [section.title, ...section.blocks.flatMap(block => block.type === 'p' ? [block.text] : block.type === 'ul' ? block.items : block.items.flat())]) {
      assert.equal(text.length, 3)
      for (const copy of text) { assert.ok(copy.trim()); assert.doesNotMatch(copy, /[가-힣]/) }
    }
  }
  const source = JSON.stringify([termsSections, privacySections, locationSections])
  for (const number of ['14', '24', '7', '150', '50', '5', '35', '32', '256']) assert.ok(source.includes(number), number)
})

test('signup explains optional ranking, nickname visibility and how to stop sharing', () => {
  assert.match(message('ko', 'consent.rankingNote'), /랭킹에 참여하면.*비회원.*닉네임·순위·레벨·등급.*실명.*바꿔.*프로필에서 언제든 공개를 끌/)
  assert.match(message('en', 'consent.rankingNote'), /If you join.*anyone.*real name.*change it.*turn off sharing/)
  assert.match(read('src/components/PolicyPage.tsx'), /가입할 때나 로그인한 뒤.*별도로 동의한 회원만.*비회원을 포함한 누구나.*동의를 거절하거나 철회/)
  assert.match(read('src/components/EnglishPolicyPage.tsx'), /separately agree.*when you sign up or after you log in.*visitors without an account.*withdrawing consent/)
})

test('ranking is a separate optional policy with a versioned disclosure in every language', () => {
  const path = '/policies/privacy#ranking'
  const key = 'RANKING_PUBLICATION'
  const title = '경험치 랭킹 집계 및 닉네임 공개 동의'
  assert.equal(policyTitle('ko', key, title), title)
  assert.equal(policyDisplayPath('/policies/terms#ranking', 'en', '1.0'), '/policies/terms#ranking')
  assert.equal(koreanPolicySourcePath(path, 'ja'), '/policies/privacy?return=ja#ranking')
  const ko = read('src/components/PolicyPage.tsx'), en = read('src/components/EnglishPolicyPage.tsx')
  const fragment = (page, id) => page.split('<section id="' + id + '">')[1].split('</section>')[0]
  const korean = fragment(ko, 'ranking'), english = fragment(en, 'ranking')
  assert.ok(korean.includes(title + ' (선택)'))
  assert.ok(english.includes(policyTitle('en', key, title)))
  assert.doesNotMatch(fragment(ko, 'collection'), /랭킹/)
  assert.doesNotMatch(fragment(en, 'collection'), /leaderboard/i)
  assert.match(korean, /현재 버전.*별도로 동의하기 전에는 순위 집계와 공개에서 제외/)
  assert.match(korean, /내 페이지 → 프로필 수정 → 랭킹 집계 공개/)
  assert.match(english, /exclude you from ranking calculations and public display until you separately agree/)
  assert.match(english, /My page → Edit profile → Share my ranking/)
  const ranking = privacySections.filter(section => section.id === 'ranking')
  assert.equal(ranking.length, 1)
  const [{ blocks, title: headings }] = ranking
  const facts = blocks.find(block => block.type === 'dl')
  assert.equal(facts.items.length, 5)
  for (const page of [korean, english]) {
    assert.equal(page.split('<dt>').length - 1, facts.items.length)
    for (const token of ['4-5.', '1.0', 'ON', 'OFF']) assert.ok(page.includes(token))
  }
  for (const [locale, prefix, i] of [['ja', '/ja', 0], ['zh-CN', '/zh-cn', 1], ['zh-TW', '/zh-tw', 2], ['zh-HK', '/zh-hk', 2]]) {
    assert.equal(policyDisplayPath(path, locale, '1.0'), prefix + path)
    assert.equal(policyDisplayPath(path, locale, '2.0'), path)
    assert.equal(headings[i], '4-5. ' + policyTitle(locale, key, title))
    assert.ok(blocks[0].text[i].includes('1.0'))
    assert.ok(facts.items[0][1][i].includes('ON'))
    assert.ok(facts.items[3][1][i].includes('OFF'))
    assert.ok(termsSections[2].blocks.some(block => block.type === 'p' && block.text[i].includes('4-5')))
  }
})

test('recovery callback returns to a bounded English map route without storing account data', () => {
  const values = new Map(), now = Date.now()
  const store = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) }
  saveLanguageLoginReturn(store, '/en/toilet/123', now)
  assert.equal(consumeLanguageLoginReturn(store, 'recovery', now), '/en/toilet/123')
  assert.equal(consumeLanguageLoginReturn(store, 'recovery', now), null)
  saveLanguageLoginReturn(store, 'https://evil.example/en', now)
  assert.equal(consumeLanguageLoginReturn(store, 'recovery', now), null)
})

test('translation tracks reviewed Korean source, clause structure and policy publication markers', () => {
  const ko = read('src/components/PolicyPage.tsx'), en = read('src/components/EnglishPolicyPage.tsx')
  assert.equal(createHash('sha256').update(ko).digest('hex'), policyTranslationSourceSha256, 'Korean source changed: review translation before updating fingerprint')
  const clauseNumbers = source => [...source.matchAll(/<SectionHeading>(\d+(?:-\d+)?)\./g)].map(x => x[1])
  assert.deepEqual(clauseNumbers(en), clauseNumbers(ko))
  for (const tag of ['<li>', '<dt>', '<dd>']) assert.equal(en.split(tag).length, ko.split(tag).length, tag)
  for (const id of ['age', 'collection', 'analytics', 'profile-photo-overseas', 'erasure-records', 'toilet-engagement', 'ranking', 'terms', 'privacy', 'location']) assert.ok(en.includes(`id="${id}"`))
  for (const marker of ['policyPublicationAttributes(accountPolicyPublication)', 'reviewPolicyPublicationAttributes(reviewPolicyPublication)', 'profilePhotoPolicyPublicationAttributes(profilePhotoPolicyPublication)']) assert.ok(en.includes(marker))
  for (const invariant of ['150 m', '50 m', '5 minutes', '24 hours', '7 days', '3 calendar months', '35 days', '32 days', '256×256', '14 days', 'privacy@geupddong.com', 'legal@cloudflare.com', 'Anonymous']) assert.ok(en.includes(invariant), invariant)
  assert.match(en, /not a statutory retention period or automatic deletion date/)
  assert.match(en, /does not mean all existing copies were erased simultaneously/)
  assert.match(en, /does not change the agreement conditions/)
  assert.doesNotMatch(ko, /선택 분석|분석 사용을 허용한 경우/)
  assert.doesNotMatch(en, /Optional analytics|if analytics is allowed/)
  assert.match(ko, /서비스 이용 통계: 페이지 유형/)
  assert.match(en, /Service usage statistics: page types/)
  for (const storage of ['sessionStorage', 'localStorage']) {
    assert.ok(ko.includes(storage))
    assert.ok(en.includes(storage))
    assert.ok(read('src/lib/analytics.ts').includes(storage))
  }
  assert.match(ko, /통계 수집 자체를 중지하는 기능은 아닙니다/)
  assert.match(en, /does not stop statistics collection/)
  assert.match(ko, /Google Analytics 쿠키는 사용하지 않습니다/)
  assert.match(en, /Google Analytics cookies are not used/)
})

test('English policies require the localized UI and public SEO gate; disclosure fails closed on missing fragments', () => {
  const route = read('src/app/en/policies/[kind]/page.tsx'), disclosure = read('src/components/PolicyDisclosure.tsx')
  assert.match(route, /!ENGLISH_UI_ENABLED \|\| !isKind\(kind\)/)
  assert.match(route, /publicPageSignals\(`\/policies\/\$\{kind\}`, 'en'\)/)
  assert.match(disclosure, /credentials: 'omit', mode: 'same-origin'/)
  assert.match(disclosure, /url.hash \? \(fragment && article\?\.contains\(fragment\) \? fragment : null\)/)
  assert.match(disclosure, /loaded\?\.path === displayPath/)
  assert.doesNotMatch(disclosure, /dangerouslySetInnerHTML/)
  const auth = read('src/api/auth.ts')
  assert.match(auth, /body: JSON.stringify\(\{ policyKeys \}\)/)
  assert.match(auth, /body: JSON.stringify\(\{ retainForRecovery, consentVersion \}\)/)
  assert.match(auth, /body: JSON.stringify\(\{ action \}\)/)
})
