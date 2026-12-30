import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import { SUPPORTED_LOCALES } from '../src/i18n/locale.ts'
import { message } from '../src/i18n/messages.ts'
import { facilitySafetyItems } from '../src/lib/facilitySafety.ts'
import { renderDetailFragment } from '../src/server/detailFragmentTemplate.ts'

// Load the same React body used after hydration, without starting a Next server.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'next/link') return next('next/link.js', context)
    try { return next(specifier, context) } catch (error) {
      if (error.code === 'ERR_MODULE_NOT_FOUND' && specifier.startsWith('.')) {
        for (const extension of ['.ts', '.tsx']) try { return next(specifier + extension, context) } catch {}
      }
      throw error
    }
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context)
    const source = ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    }).outputText
    return { format: 'module', source, shortCircuit: true }
  },
})
const { detailPresentation } = await import('../src/lib/detailPresentation.ts')
const { LocaleContext } = await import('../src/i18n/context.ts')
const { ToiletDetailBody } = await import('../src/components/ToiletDetailBody.tsx')
hooks.deregister()

test('only explicit Y and N establish availability in full and grouped cards', () => {
  const items = facilitySafetyItems({
    hasEmergencyBell: 'Y', emergencyBellLocation: '입구', hasCctv: 'N',
    hasDiaperTable: '', diaperTableLocation: '잘못된 위치',
  }, 'ko')
  assert.deepEqual(items.map(item => [item.available, item.status, item.location]), [
    [true, '설치됨', '입구'], [false, '미설치', null], [null, '정보 없음', null],
  ])
})

test('unknown safety flags never imply absence or expose a stale location in SSR or the interactive card', () => {
  const labels = html => [...html.matchAll(/<span class="facility-status is-unknown">([^<]+)<\/span>/gu)].map(match => match[1])
  for (const locale of SUPPORTED_LOCALES) {
    const unknown = message(locale, 'metric.unknown')
    assert.notEqual(unknown, message(locale, 'detail.unavailable'))
    for (const flag of [null, undefined, '', ' ', '?', 'n']) {
      const toilet = {
        name: 'Test', hasEmergencyBell: flag, hasCctv: flag, hasDiaperTable: flag,
        emergencyBellLocation: 'stale', diaperTableLocation: 'stale',
      }
      const ssr = renderDetailFragment(detailPresentation(toilet, locale))
      const live = renderToStaticMarkup(React.createElement(LocaleContext.Provider, { value: locale },
        React.createElement(ToiletDetailBody, { toilet })))
      for (const html of [ssr, live]) {
        assert.deepEqual(labels(html), [unknown, unknown, unknown], locale)
        assert.doesNotMatch(html, /stale|<details\b|is-unavailable/)
      }
    }
  }
})
