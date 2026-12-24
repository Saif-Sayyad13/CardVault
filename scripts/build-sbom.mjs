#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const lock = JSON.parse(readFileSync(join(process.cwd(), 'package-lock.json'), 'utf8'))
const packages = lock.packages || {}
const components = Object.entries(packages)
  .filter(([pkgPath]) => pkgPath.startsWith('node_modules/'))
  .map(([pkgPath, meta]) => ({
    type: 'library',
    name: pkgPath.replace(/^node_modules\//, ''),
    version: meta.version || 'unknown',
    integrity: meta.integrity || null,
    dev: Boolean(meta.dev),
  }))
  .sort((a, b) => a.name.localeCompare(b.name))

const sbom = {
  bomFormat: 'CycloneDX',
  specVersion: '1.5',
  components,
}

writeFileSync(join(process.cwd(), 'SBOM.json'), JSON.stringify(sbom, null, 2) + '\n', 'utf8')
console.log('Wrote SBOM.json with', components.length, 'pinned packages')
