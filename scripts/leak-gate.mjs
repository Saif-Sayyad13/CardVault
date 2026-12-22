#!/usr/bin/env node
// Leak gate: fail the build if vault/db/pdf artifacts or Luhn-valid 13-19 digit
// numbers appear in catalog/, public/ or any non-JavaScript file in dist/.
// Source and minified bundles are NOT scanned (deliberate test values would
// cause false alarms). Exit code is non-zero on any finding.
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs'
import { join, extname } from 'node:path'

const ROOT = process.cwd()
const findings = []

function luhnValid(num) {
  if (!/^[0-9]{13,19}$/.test(num)) return false
  let sum = 0
  let dbl = false
  for (let i = num.length - 1; i >= 0; i--) {
    let d = num.charCodeAt(i) - 48
    if (dbl) {
      d *= 2
      if (d > 9) d -= 9
    }
    sum += d
    dbl = !dbl
  }
  return sum % 10 === 0
}

function walk(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name)
    const st = statSync(p)
    if (st.isDirectory()) return walk(p)
    return [p]
  })
}

const BANNED_EXT = new Set(['.ccvault', '.sqlite', '.db', '.pdf', '.sqlite-wal', '.sqlite-shm'])
const SCAN_EXT = new Set(['.json', '.md', '.csv', '.txt', '.ics', '.yaml', '.yml', '.html'])

function scanFile(path, isDist) {
  const ext = extname(path).toLowerCase()
  if (BANNED_EXT.has(ext) || path.endsWith('.ccvault')) {
    findings.push(`banned artifact: ${path}`)
    return
  }
  if (isDist && !['.js', '.mjs', '.cjs', '.map'].includes(ext)) {
    // Non-JS files in dist are scanned.
  } else if (!isDist && !SCAN_EXT.has(ext)) {
    return
  }
  let text
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    return
  }
  const candidates = text.match(/\b[0-9]{13,19}\b/g) ?? []
  for (const c of candidates) {
    if (luhnValid(c)) {
      findings.push(`Luhn-valid number ${c} in ${path}`)
      return // one report per file is enough
    }
  }
}

for (const dir of ['catalog', 'public']) {
  for (const f of walk(join(ROOT, dir))) scanFile(f, false)
}
if (existsSync(join(ROOT, 'dist'))) {
  for (const f of walk(join(ROOT, 'dist'))) scanFile(f, true)
}

if (findings.length > 0) {
  console.error('LEAK GATE FAILED:')
  for (const f of findings) console.error('  - ' + f)
  process.exit(1)
}
console.log('Leak gate passed: no vault artifacts or Luhn-valid numbers found.')