import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { compile, root } from './helpers/compile.mjs'

test('MIME backfill preserves restored metadata when a v4 original is missing', async () => {
  const api = await compile(
    './tests/helpers/entries/staging-db.ts',
    'staging-db',
    new Map([['idb', path.join(root, 'tests/helpers/runtime/staging-db.cjs')]])
  )
  api.runtime.sessions = [
    {
      id: 'v4',
      messages: [
        {
          role: 'user',
          files: [
            { id: 'missing', mimeType: 'application/pdf' },
            { id: 'present', mimeType: 'image/png' },
          ],
        },
      ],
    },
  ]
  await api.updateStagingFileTypes(new Map([['present', 'image/webp']]))
  assert.deepEqual(api.runtime.sessions[0].messages[0].files, [
    { id: 'missing', mimeType: 'application/pdf' },
    { id: 'present', mimeType: 'image/webp' },
  ])
  assert.equal(api.runtime.updates, 1)
  await api.updateStagingFileTypes(new Map())
  await api.updateStagingFileTypes(
    new Map([
      ['missing', ''],
      ['present', ''],
    ])
  )
  assert.equal(
    api.runtime.updates,
    1,
    'missing originals cannot trigger destructive metadata updates'
  )
})
