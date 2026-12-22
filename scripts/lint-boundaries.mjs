#!/usr/bin/env node
// Boundary checks:
// 1. Banned APIs anywhere in src/ (except the single allowed catalog loader).
// 2. src/domain must be pure TypeScript: no DOM, storage, network or framework imports.
// Exit code non-zero on any violation.
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = process.cwd()
const findings = []

const BANNED_APIS = [
  'eval(',
  'new Function',
  'innerHTML',
  'document.write',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'sendBeacon',
]
// The single module allowed to fetch (same-origin GET catalog loader only).
const FETCH_ALLOWED_FILES = new Set(['src/storage/catalog-loader.ts'])

const BANNED_DOMAIN_IMPORTS = [
  /from ['"]react/,
  /from ['"]preact/,
  /from ['"].*\.(css|svg|png)['"]/,
  /\bdocument\./,
  /\bwindow\./,
  /localStorage/,
  /sessionStorage/,
  /indexedDB/i,
  /\bnavigator\./,
  /from ['"]node:/,
  /from ['"]fs['"]/,
]

function walk(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name)
    return statSync(p).isDirectory() ? walk(p) : [p]
  })
}

for (const f of walk(join(ROOT, 'src'))) {
  if (!/\.(ts|tsx)$/.test(f)) continue
  const text = readFileSync(f, 'utf8')
  const lines = text.split('\n')
  lines.forEach((line, i) => {
    const rel = f.slice(ROOT.length + 1)
    for (const api of BANNED_APIS) {
      if (line.includes(api)) findings.push(`${rel}:${i + 1} banned API: ${api}`)
    }
    if (line.includes('fetch(') && !FETCH_ALLOWED_FILES.has(rel)) {
      findings.push(`${rel}:${i + 1} fetch() outside the catalog loader`)
    }
    if (rel.startsWith('src/domain/')) {
      for (const re of BANNED_DOMAIN_IMPORTS) {
        if (re.test(line)) findings.push(`${rel}:${i + 1} domain purity violation: ${re}`)
      }
    }
  })
}

if (findings.length > 0) {
  console.error('BOUNDARY CHECK FAILED:')
  for (const f of findings) console.error('  - ' + f)
  process.exit(1)
}
console.log('Boundary check passed: no banned APIs, domain layer is pure.')