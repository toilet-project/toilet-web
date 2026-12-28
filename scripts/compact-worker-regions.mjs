import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

// Turbopack emits the same boundary JSON in SSR and several route chunks.
// OpenNext then joins those chunks into one module. Only share the literal.
// Each consumer keeps its lazy parse and receives its own mutable objects.
export function compactRegions(source, collections) {
  const declarations = []
  for (const [index, collection] of collections.entries()) {
    // Match a complete call with exactly the repository data and the current
    // bundler's ASCII escaping. Leave unknown formats and other JSON alone.
    const literal = JSON.stringify(collection).replace(/[^\x00-\x7f]/g,
      c => '\\u' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'))
    if (literal.includes("'") || literal.includes('\\\\')) continue
    const call = "JSON.parse('" + literal + "')"
    const first = source.indexOf(call)
    if (first < 0 || source.indexOf(call, first + call.length) < 0) continue
    const name = '__gdBoundaryJson' + index
    if (source.includes(name)) throw new Error('Worker boundary identifier collision')
    declarations.push("const " + name + "='" + literal + "';\n")
    source = source.replaceAll(call, 'JSON.parse(' + name + ')')
  }
  return declarations.join('') + source
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = resolve('.open-next/server-functions/default/handler.mjs')
  const source = await readFile(file, 'utf8')
  const collections = await Promise.all(['sgg-precise', 'sgg', 'sido'].map(async name =>
    JSON.parse(await readFile(new URL('../data/regions/' + name + '.json', import.meta.url), 'utf8'))))
  const output = compactRegions(source, collections)
  if (source !== output) await writeFile(file, output)
  console.log('Duplicate boundary bytes removed:', Buffer.byteLength(source) - Buffer.byteLength(output))
}
