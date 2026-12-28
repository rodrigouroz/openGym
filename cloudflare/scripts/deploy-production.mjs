#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

export function verifyStagedMedia(repoRoot = ROOT, distDir = path.join(repoRoot, 'frontend/dist')) {
  const mediaDir = path.join(repoRoot, 'catalogue/media')
  const stagedDir = path.join(distDir, 'exercise-media')
  const errors = []
  const counts = { still: 0, clip: 0 }

  for (const [kind, ext] of [['still', '.webp'], ['clip', '.mp4']]) {
    const src = path.join(mediaDir, kind)
    const dst = path.join(stagedDir, kind)
    if (!fs.existsSync(src)) {
      errors.push(`missing source directory catalogue/media/${kind}`)
      continue
    }
    const expected = fs.readdirSync(src).filter((f) => f.endsWith(ext))
    if (expected.length === 0) {
      errors.push(`catalogue/media/${kind} has no ${ext} files`)
      continue
    }
    if (!fs.existsSync(dst)) {
      errors.push(`missing staged directory exercise-media/${kind}`)
      continue
    }
    const actual = new Set(fs.readdirSync(dst).filter((f) => f.endsWith(ext)))
    const missing = expected.filter((f) => !actual.has(f))
    if (missing.length > 0) {
      const sample = missing.slice(0, 5).join(', ')
      errors.push(`exercise-media/${kind} is missing ${missing.length} ${ext} file(s) (e.g. ${sample})`)
    }
    if (actual.size !== expected.length) {
      errors.push(`exercise-media/${kind} count mismatch: expected ${expected.length}, found ${actual.size}`)
    }
    counts[kind] = actual.size
  }

  if (!fs.existsSync(path.join(stagedDir, 'NOTICE.md'))) {
    errors.push('missing exercise-media/NOTICE.md')
  }

  return { ok: errors.length === 0, errors, counts }
}

function run(cmd, args, cwd) {
  const res = spawnSync(cmd, args, { cwd, stdio: 'inherit' })
  if (res.error) throw res.error
  return res.status ?? 1
}

function main() {
  let status = run('npm', ['run', 'build', '--prefix', 'frontend'], ROOT)
  if (status !== 0) {
    console.error('Frontend build failed; deploy was NOT run.')
    process.exit(status)
  }

  status = run('node', ['scripts/catalogue/stage-media.mjs', 'frontend/dist'], ROOT)
  if (status !== 0) {
    console.error('Staging media failed; deploy was NOT run.')
    process.exit(status)
  }

  const result = verifyStagedMedia(ROOT, path.join(ROOT, 'frontend/dist'))
  if (!result.ok) {
    console.error(`Media verification failed; deploy was NOT run:\n- ${result.errors.join('\n- ')}`)
    process.exit(1)
  }
  console.log(`media verified: ${result.counts.still} stills, ${result.counts.clip} clips, NOTICE.md`)

  const extraArgs = process.argv.slice(2)
  status = run(
    'npx',
    ['wrangler', 'deploy', '--config', 'wrangler.production.jsonc', ...extraArgs],
    path.join(ROOT, 'cloudflare'),
  )
  process.exit(status)
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) main()
