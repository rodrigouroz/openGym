import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { verifyStagedMedia } from '../scripts/deploy-production.mjs'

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
