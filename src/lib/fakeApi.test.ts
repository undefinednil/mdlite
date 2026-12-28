import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError } from '../api'
import { createFakeApi } from './fakeApi'
import { defaultAppSettings } from './settings'
import { contentHash, absPath, relPath, rootedPath } from './paths'

test('reads seeded files and builds a sorted tree', async () => {
  const api = createFakeApi({
    root: '/vault',
    files: {
      'notes/b.md': 'bravo',
      'notes/a.md': 'alpha',
      'readme.md': '# hi',
    },
    dirs: ['empty'],
  })

  assert.deepEqual(await api.info(), {
    roots: [{ id: 'root-1', name: 'vault', path: '/vault', search: true }],
    active: ['root-1'],
    unavailable: [],
    recent: [],
  })

  const doc = await api.read(relPath('notes/a.md'))
  assert.deepEqual(doc, { path: 'notes/a.md', content: 'alpha', mtime: doc.mtime, size: 5 })
  assert.ok(doc.mtime > 0)

  const tree = await api.tree()
  assert.deepEqual(
    tree.nodes.map((node) => [node.name, node.type]),
    [
      ['empty', 'dir'],
      ['notes', 'dir'],
      ['readme.md', 'file'],
    ],
  )
  const notes = tree.nodes.find((node) => node.name === 'notes')
  assert.deepEqual(notes?.children?.map((node) => node.name), ['a.md', 'b.md'])

  await assert.rejects(api.read(relPath('missing.md')), (error: unknown) => {
    assert.ok(error instanceof ApiError)
    assert.equal(error.kind, 'not_found')
    return true
  })
})

test('saves through the fake and reports a stale write as a conflict', async () => {
  const api = createFakeApi({ files: { 'notes/a.md': 'one' } })
  const doc = await api.read(relPath('notes/a.md'))

  const saved = await api.save(relPath('notes/a.md'), 'two', doc.mtime, doc.size, contentHash(doc.content))
  assert.equal(saved.size, 3)
  assert.deepEqual(await api.read(relPath('notes/a.md')), {
    path: 'notes/a.md',
    content: 'two',
    mtime: saved.mtime,
    size: 3,
  })

  await assert.rejects(
    api.save(relPath('notes/a.md'), 'three', doc.mtime, doc.size, contentHash(doc.content)),
    (error: unknown) => {
      assert.ok(error instanceof ApiError)
      assert.equal(error.kind, 'conflict')
      assert.equal(error.mtime, saved.mtime)
      assert.equal(error.content, 'two')
      return true
    },
  )

  const created = await api.save(relPath('notes/new.md'), 'new', 0, 0, 'stale')
  assert.deepEqual(await api.read(relPath('notes/new.md')), {
    path: 'notes/new.md',
    content: 'new',
    mtime: created.mtime,
    size: 3,
  })

  api.writeFile(relPath('notes/a.md'), 'outside')
  const forced = await api.save(relPath('notes/a.md'), 'forced', 0, 0, 'stale', true)
  assert.deepEqual(await api.read(relPath('notes/a.md')), {
    path: 'notes/a.md',
    content: 'forced',
    mtime: forced.mtime,
    size: 6,
  })
})

test('runs create, rename, move, copy, trash, restore and purge through the fake', async () => {
  const api = createFakeApi({ files: { 'notes/a.md': 'alpha' }, dirs: ['archive'] })

  assert.deepEqual(await api.create(relPath('notes/new.md'), 'file'), { path: 'notes/new.md' })
  assert.equal((await api.read(relPath('notes/new.md'))).content, '')

  assert.deepEqual(await api.rename(relPath('notes/new.md'), 'next.md'), { path: 'notes/next.md' })
  await assert.rejects(api.read(relPath('notes/new.md')), (error: unknown) => {
    assert.ok(error instanceof ApiError)
    assert.equal(error.kind, 'not_found')
    return true
  })

  assert.deepEqual(await api.transfer(relPath('notes/next.md'), relPath('archive/next.md'), false), {
    path: 'archive/next.md',
  })
  await assert.rejects(api.read(relPath('notes/next.md')), (error: unknown) => {
    assert.ok(error instanceof ApiError)
    assert.equal(error.kind, 'not_found')
    return true
  })

  assert.deepEqual(await api.transfer(relPath('archive/next.md'), relPath('notes/next.md'), true), {
    path: 'notes/next.md',
  })
  assert.equal((await api.read(relPath('archive/next.md'))).content, '')
  assert.equal((await api.read(relPath('notes/next.md'))).content, '')

  const trashed = await api.trash(relPath('notes/next.md'))
  assert.equal(trashed.path.startsWith('.mdlite-trash/'), true)
  const list = await api.trashList()
  assert.equal(list.length, 1)
  assert.equal(list[0]?.original, 'notes/next.md')
  assert.equal(list[0]?.originalKnown, true)
  assert.equal(list[0]?.kind, 'file')
  assert.equal(list[0]?.size, 0)

  assert.deepEqual(await api.restore(trashed.path, relPath('notes/restored.md')), {
    path: 'notes/restored.md',
  })
  assert.equal((await api.read(relPath('notes/restored.md'))).content, '')
  assert.deepEqual(await api.trashList(), [])

  const again = await api.trash(relPath('notes/a.md'))
  await api.purgeTrash(again.path)
  assert.deepEqual(await api.trashList(), [])
  await assert.rejects(api.read(relPath('notes/a.md')), (error: unknown) => {
    assert.ok(error instanceof ApiError)
    assert.equal(error.kind, 'not_found')
    return true
  })
})

test('rejects a rename onto an existing name and a move onto an existing path', async () => {
  const api = createFakeApi({ files: { 'notes/a.md': 'a', 'notes/b.md': 'b' } })

  await assert.rejects(api.rename(relPath('notes/a.md'), 'b.md'), (error: unknown) => {
    assert.ok(error instanceof ApiError)
    assert.equal(error.kind, 'exists')
    return true
  })

  await assert.rejects(api.transfer(relPath('notes/a.md'), relPath('notes/b.md'), false), (error: unknown) => {
    assert.ok(error instanceof ApiError)
    assert.equal(error.kind, 'exists')
    return true
  })
})

test('keeps vaults apart by root id', async () => {
  const api = createFakeApi({
    roots: [
      { id: 'a', name: 'A', path: '/a' },
      { id: 'b', name: 'B', path: '/b' },
    ],
    activeRootIds: ['a', 'b'],
    files: { 'note.md': 'in a' },
  })
  const a = api.forRoot('a')
  const b = api.forRoot('b')

  assert.equal(a.absolutePath(relPath('note.md')), '/a/note.md')
  assert.equal(b.absolutePath(relPath('note.md')), '/b/note.md')
  await assert.rejects(b.read(relPath('note.md')), (error: unknown) => {
    assert.ok(error instanceof ApiError)
    assert.equal(error.kind, 'not_found')
    return true
  })

  await b.save(relPath('note.md'), 'in b', 0, 0, '')
  assert.equal((await a.read(relPath('note.md'))).content, 'in a')

  await api.removeRoot('a')
  assert.deepEqual(await api.info(), {
    roots: [{ id: 'b', name: 'B', path: '/b', search: true }],
    active: ['b'],
    unavailable: [],
    recent: [],
  })

  await api.removeRoot('b')
  assert.deepEqual(await api.info(), { roots: [], active: [], unavailable: [], recent: [] })
})

test('publishes changed paths until the subscription is removed', async () => {
  const api = createFakeApi({ files: { 'notes/a.md': 'one' } })
  const seen: { rootId: string; paths: string[] }[] = []
  const off = api.subscribeChanges((change) => seen.push(change))

  api.writeFile(relPath('notes/a.md'), 'two')
  assert.deepEqual(seen, [{ rootId: 'root-1', paths: ['notes/a.md'] }])

  off()
  api.writeFile(relPath('notes/b.md'), 'b')
  assert.deepEqual(seen, [{ rootId: 'root-1', paths: ['notes/a.md'] }])
})

test('returns the canonical relative path from every file operation', async () => {
  const api = createFakeApi({ files: { 'notes/a.md': 'alpha' }, dirs: ['archive'] })

  assert.equal((await api.read(relPath('/notes//a.md'))).path, 'notes/a.md')

  const saved = await api.save(relPath('/notes/./a.md'), 'beta', 0, 0, 'stale', true)
  assert.equal(saved.path, 'notes/a.md')

  const created = await api.create(relPath('/notes/./new.md'), 'file')
  assert.equal(created.path, 'notes/new.md')

  const renamed = await api.rename(relPath('/notes//new.md'), 'next.md')
  assert.equal(renamed.path, 'notes/next.md')

  const moved = await api.transfer(relPath('/notes/next.md'), relPath('/archive//next.md'), false)
  assert.equal(moved.path, 'archive/next.md')

  const trashed = await api.trash(relPath('/archive///next.md'))
  assert.equal(trashed.path, '.mdlite-trash/next.md')

  const restored = await api.restore(trashed.path, relPath('/notes/../notes/restored.md'))
  assert.equal(restored.path, 'notes/restored.md')
})

test('toggles a root search flag', async () => {
  const api = createFakeApi({ files: { 'a.md': '' } })

  assert.equal((await api.info()).roots[0]?.search, true)
  await api.setRootSearch('root-1', false)
  assert.equal((await api.info()).roots[0]?.search, false)
})

test('keeps recent files that belong to a known root, once each', async () => {
  const api = createFakeApi({ files: { 'a.md': 'a', 'b.md': 'b' } })

  const saved = await api.saveRecents([
    rootedPath('root-1', relPath('a.md')),
    rootedPath('root-1', relPath('a.md')),
    rootedPath('missing', relPath('b.md')),
    rootedPath('root-1', relPath('/b.md')),
  ])

  assert.deepEqual(saved, [
    { rootId: 'root-1', path: 'a.md' },
    { rootId: 'root-1', path: 'b.md' },
  ])
  assert.deepEqual((await api.info()).recent, saved)
})

test('lists dot files for a bundle and imports one as a folder', async () => {
  const api = createFakeApi({
    files: {
      'docs/.env': 'A=1',
      'docs/.DS_Store': 'x',
      'docs/a.md': 'alpha',
      'docs/node_modules/x.js': 'x',
    },
  })

  const files = await api.bundleFiles(relPath('docs'))
  assert.deepEqual(
    files.map((file) => file.rel),
    ['.env', 'a.md'],
  )

  const data = { overlays: {} }
  await api.exportBundle(relPath('docs'), absPath('/tmp/archive.mdlite'), [relPath('docs/a.md')], data)
  assert.deepEqual(api.exportedBundles[0]?.entries, ['docs/a.md'])
  assert.deepEqual(api.exportedBundles[0]?.data, data)

  const imported = await api.importBundle(absPath('/tmp/archive.mdlite'), relPath(''))
  assert.equal(imported.path, 'archive')
  assert.equal(imported.kind, 'dir')
  assert.equal((await api.tree()).nodes.some((node) => node.name === 'archive'), true)
  await assert.rejects(api.importBundle(absPath('/tmp/archive.mdlite'), relPath('')), (error: unknown) => {
    assert.ok(error instanceof ApiError)
    assert.equal(error.kind, 'exists')
    return true
  })
})

test('hides .DS_Store by default and shows it when the setting is off', async () => {
  const api = createFakeApi({ files: { '.DS_Store': 'x', 'a.md': 'a' } })

  const hidden = await api.tree()
  assert.deepEqual(
    hidden.nodes.map((node) => node.name),
    ['a.md'],
  )

  await api.saveSettings({ ...defaultAppSettings, hideDsStore: false })
  const shown = await api.tree()
  assert.deepEqual(
    shown.nodes.map((node) => node.name),
    ['.DS_Store', 'a.md'],
  )
})
