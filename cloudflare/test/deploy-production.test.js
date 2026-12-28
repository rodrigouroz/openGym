import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { main, parseArgs, verifyStagedMedia } from '../scripts/deploy-production.mjs'

function makeFixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opengym-stage-media-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const dist = path.join(dir, 'frontend/dist')
  return { dir, dist }
}

function write(filePath, content = 'x') {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, content)
}

test('verifyStagedMedia fails when source media directories are missing', (t) => {
  const { dir, dist } = makeFixture(t)
  const result = verifyStagedMedia(dir, dist)
  assert.equal(result.ok, false)
  assert.ok(result.errors.some((e) => e.includes('catalogue/media/still')))
  assert.ok(result.errors.some((e) => e.includes('catalogue/media/clip')))
  assert.ok(result.errors.some((e) => e.includes('exercise-media/NOTICE.md')))
})

test('verifyStagedMedia fails when catalogue is populated and staged exercise-media tree is absent', (t) => {
  const { dir, dist } = makeFixture(t)
  write(path.join(dir, 'catalogue/media/still/0001.webp'))
  write(path.join(dir, 'catalogue/media/clip/0001.mp4'))
  fs.mkdirSync(dist, { recursive: true })

  const result = verifyStagedMedia(dir, dist)
  assert.equal(result.ok, false)
  assert.ok(result.errors.some((e) => e.includes('missing staged directory exercise-media/still')))
  assert.ok(result.errors.some((e) => e.includes('missing staged directory exercise-media/clip')))
  assert.ok(result.errors.some((e) => e.includes('missing exercise-media/NOTICE.md')))
})

test('verifyStagedMedia fails when staged files or NOTICE.md are missing', (t) => {
  const { dir, dist } = makeFixture(t)
  write(path.join(dir, 'catalogue/media/still/0001.webp'))
  write(path.join(dir, 'catalogue/media/still/0002.webp'))
  write(path.join(dir, 'catalogue/media/clip/0001.mp4'))
  write(path.join(dist, 'exercise-media/still/0001.webp'))
  write(path.join(dist, 'exercise-media/clip/0001.mp4'))

  const result = verifyStagedMedia(dir, dist)
  assert.equal(result.ok, false)
  assert.ok(result.errors.some((e) => e.includes('exercise-media/still') && e.includes('0002.webp')))
  assert.ok(result.errors.some((e) => e.includes('count mismatch')))
  assert.ok(result.errors.some((e) => e.includes('exercise-media/NOTICE.md')))
})

test('verifyStagedMedia succeeds when all stills, clips, and NOTICE.md match', (t) => {
  const { dir, dist } = makeFixture(t)
  write(path.join(dir, 'catalogue/media/still/0001.webp'))
  write(path.join(dir, 'catalogue/media/still/0002.webp'))
  write(path.join(dir, 'catalogue/media/clip/0001.mp4'))
  write(path.join(dir, 'catalogue/media/clip/0002.mp4'))
  write(path.join(dist, 'exercise-media/still/0001.webp'))
  write(path.join(dist, 'exercise-media/still/0002.webp'))
  write(path.join(dist, 'exercise-media/clip/0001.mp4'))
  write(path.join(dist, 'exercise-media/clip/0002.mp4'))
  write(path.join(dist, 'exercise-media/NOTICE.md'))

  const result = verifyStagedMedia(dir, dist)
  assert.equal(result.ok, true)
  assert.deepEqual(result.errors, [])
  assert.deepEqual(result.counts, { still: 2, clip: 2 })
})

test('parseArgs only allows --dry-run and --stage-only separately', () => {
  assert.deepEqual(parseArgs([]), { ok: true, stageOnly: false, dryRun: false })
  assert.deepEqual(parseArgs(['--dry-run']), { ok: true, stageOnly: false, dryRun: true })
  assert.deepEqual(parseArgs(['--stage-only']), { ok: true, stageOnly: true, dryRun: false })

  const assets = parseArgs(['--assets', '/tmp/other'])
  assert.equal(assets.ok, false)
  assert.match(assets.error, /--assets/)

  const combo = parseArgs(['--stage-only', '--dry-run'])
  assert.equal(combo.ok, false)
})

test('main --stage-only builds, stages, verifies, and never invokes wrangler', () => {
  const calls = []
  const code = main(['--stage-only'], {
    repoRoot: '/repo',
    run: (cmd, args) => {
      calls.push([cmd, args])
      return 0
    },
    verify: () => ({ ok: true, errors: [], counts: { still: 1, clip: 1 } }),
  })
  assert.equal(code, 0)
  assert.deepEqual(calls, [
    ['npm', ['run', 'build', '--prefix', 'frontend']],
    ['node', ['scripts/catalogue/stage-media.mjs', 'frontend/dist']],
  ])
  assert.equal(calls.some(([cmd, args]) => cmd === 'npx' || args.includes('wrangler')), false)
})

test('main rejects unsupported args before running build or wrangler', () => {
  const calls = []
  const code = main(['--assets', '/tmp/override'], {
    repoRoot: '/repo',
    run: (cmd, args) => {
      calls.push([cmd, args])
      return 0
    },
    verify: () => ({ ok: true, errors: [], counts: { still: 1, clip: 1 } }),
  })
  assert.equal(code, 1)
  assert.deepEqual(calls, [])
})

test('main --stage-only exits non-zero when verification fails', () => {
  const calls = []
  const code = main(['--stage-only'], {
    repoRoot: '/repo',
    run: (cmd, args) => {
      calls.push([cmd, args])
      return 0
    },
    verify: () => ({ ok: false, errors: ['missing staged directory exercise-media/still'], counts: { still: 0, clip: 0 } }),
  })
  assert.equal(code, 1)
  assert.equal(calls.length, 2)
})
