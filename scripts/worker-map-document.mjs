import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { mapDocumentPath } from '../worker-cache-policy.mjs'

// The map is imported on demand so the home and facility pages can render
// independently. For direct /map visits, let the browser fetch that same
// group while React starts. No JS is executed and no CSS is applied here.
async function preloadMapApp(directory, html, version) {
  const [head] = html.split('</head>', 1)
  const entries = head.matchAll(/<script src="\/_next\/(static\/chunks\/[\w-]+\.js)\?dpl=([\w-]+)"/g)

  const chunks = new Map()
  function readChunk(file) {
    if (!chunks.has(file)) chunks.set(file, readFile(join(directory, 'assets', '_next', file), 'utf8'))
    return chunks.get(file)
  }
  // Turbopack's native import() lists are not in Next's react-loadable
  // manifest. Read only literal local asset paths, never evaluate a bundle.
  // A different bundler format or ambiguous match leaves normal loading intact.
  const groups = []
  for (const [, entry, token] of entries) {
    if (token !== version) continue
    const script = await readChunk(entry)
    for (const [, paths] of script.matchAll(/Promise\.all\(\[([^\]\n]+)\]\.map\(/g)) {
      const literals = paths.split(',')
      if (!literals.every(value => /^"static\/chunks\/[\w-]+\.(?:js|css)"$/.test(value))) continue
      const files = literals.map(value => value.slice(1, -1))
      const sources = await Promise.all(files.filter(file => file.endsWith('.js')).map(readChunk))
      if (sources.some(source => source.includes('"app-mounted"') && source.includes('"map-create"'))) groups.push(files)
    }
  }
  if (groups.length !== 1) return html
  const hints = []
  for (const file of new Set(groups[0])) {
    const href = `/_next/${file}?dpl=${version}`
    if (head.includes(`"${href}"`)) continue
    await readChunk(file)
    const as = file.endsWith('.css') ? 'style' : 'script'
    hints.push(`<link rel="preload" as="${as}" href="${href}" fetchpriority="low" data-map-app/>`)
  }
  return html.replace('</head>', hints.join('') + '</head>')
}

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
  const html = await preloadMapApp(directory, cached.html, version)
  return { path: join(directory, 'assets', mapDocumentPath), html }
}

export async function writeMapDocument(root, version) {
  const { path, html } = await mapShell(root, version)
  await writeFile(path, html)
}

export async function verifyMapDocument(root, version) {
  const { path, html } = await mapShell(root, version)
  assert.ok(await readFile(path, 'utf8') === html, 'Map document differs from the current build')
}
