import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { mapDocumentPath } from '../worker-cache-policy.mjs'

async function mapShell(root, version) {
  assert.match(version, /^[A-Za-z0-9_-]{1,160}$/)
  const directory = join(root, '.open-next')
  const cached = JSON.parse(await readFile(join(directory, 'cache', version, 'map.cache'), 'utf8'))
  // Only the build's static map index can take this path. No request data,
  // dynamic HTML, response headers or RSC payloads are copied from runtime.
  assert.equal(cached.type, 'app')
  assert.equal(cached.meta?.headers?.['x-nextjs-prerender'], '1')
  assert.ok(cached.html.startsWith('<!DOCTYPE html>') && cached.html.includes('data-dpl-id="' + version + '"')
    && cached.html.includes('class="map-startup-status"') && cached.html.includes('name="robots" content="noindex, nofollow"'),
    'Map document must match the release and remain a public, non-indexable shell')
  const headers = await readFile(join(directory, 'assets', '_headers'), 'utf8')
  const rule = headers.replaceAll('\r\n', '\n').split(/\n(?=\S)/).find(value => value.startsWith(mapDocumentPath + '\n'))
  assert.ok(rule?.includes('X-Map-Document: v1') && rule.includes('X-Robots-Tag: noindex, nofollow')
    && rule.includes('Cache-Control: no-store'), 'Missing map document headers')
  return { path: join(directory, 'assets', mapDocumentPath), html: cached.html }
}

export async function writeMapDocument(root, version) {
  const { path, html } = await mapShell(root, version)
  await writeFile(path, html)
}

export async function verifyMapDocument(root, version) {
  const { path, html } = await mapShell(root, version)
  assert.ok(await readFile(path, 'utf8') === html, 'Map document differs from the current build')
}
