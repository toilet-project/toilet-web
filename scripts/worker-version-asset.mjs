import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const versionRule = [
  '/version.json',
  '  Cache-Control: no-store, max-age=0',
  '  CDN-Cache-Control: no-store',
  '  Cloudflare-CDN-Cache-Control: no-store',
].join('\n')
const previewRule = versionRule + '\n  X-Robots-Tag: noindex, nofollow'

function versionBody(manifest) {
  assert.ok(typeof manifest.appVersion === 'string' && /^[a-zA-Z0-9_-]{1,160}$/.test(manifest.appVersion)
    && manifest.appVersion !== 'development', 'Release app version required')
  return JSON.stringify({ version: manifest.appVersion, detailCache: 'shared-content-v1' })
}

function assetsDirectory(root, config) {
  assert.equal(config.assets?.directory, '.open-next/assets', 'Unexpected Workers assets directory')
  assert.ok(!config.assets.run_worker_first, 'Version checks must be served by Workers Assets first')
  return join(root, config.assets.directory)
}

function verifyHeaders(headers, target) {
  const rules = headers.split(/\n(?=\S)/).map(rule => rule.trim()).filter(rule => rule.startsWith('/version.json'))
  assert.deepEqual(rules, [target === 'preview' ? previewRule : versionRule], 'Invalid static version headers')
}

// Add the file only after OpenNext builds. The Next route still handles local
// development, Node deployments and builds without a Workers release manifest.
export async function writeVersionAsset(root, config, manifest, compiledVersion) {
  const directory = assetsDirectory(root, config)
  const body = versionBody(manifest)
  assert.equal(manifest.appVersion, compiledVersion, 'Static version differs from the compiled app')
  const path = join(directory, '_headers')
  let headers = (await readFile(path, 'utf8')).replaceAll('\r\n', '\n')
  if (manifest.target === 'preview' && !headers.includes(previewRule)) {
    headers = headers.replace(versionRule, previewRule)
    verifyHeaders(headers, manifest.target)
    await writeFile(path, headers)
  } else verifyHeaders(headers, manifest.target)
  await writeFile(join(directory, 'version.json'), body)
}

export async function verifyVersionAsset(root, config, manifest) {
  const directory = assetsDirectory(root, config)
  const body = await readFile(join(directory, 'version.json'), 'utf8')
  assert.equal(body, versionBody(manifest), 'Static version asset differs from release manifest')
  verifyHeaders((await readFile(join(directory, '_headers'), 'utf8')).replaceAll('\r\n', '\n'), manifest.target)
}
