import assert from 'node:assert/strict'
import test from 'node:test'
import type { AbsPath, RelPath } from '../../shared/types'
import {
  absPath,
  absolutePathFrom,
  contentHash,
  fileName,
  isSameOrInside,
  nativePath,
  pasteDirectory,
  relPath,
  relativeInside,
  remapPath,
} from './paths'

test('brands and normalises relative paths', () => {
  assert.equal(relPath('/notes//a.md'), 'notes/a.md')
  assert.equal(relPath('notes/./a.md'), 'notes/a.md')
  assert.equal(relPath('notes/../a.md'), 'a.md')
  assert.equal(relPath(''), '')
})

test('brands absolute paths and keeps them unchanged', () => {
  assert.equal(absPath('/vault/notes/a.md'), '/vault/notes/a.md')
})

test('reads the file name from POSIX and Windows paths', () => {
  assert.equal(fileName('/vault/notes/a.md'), 'a.md')
  assert.equal(fileName('C:\\vault\\notes\\a.md'), 'a.md')
  assert.equal(fileName('a.md'), 'a.md')
})

test('builds an absolute path from the active root', () => {
  assert.equal(absolutePathFrom('/vault', relPath('notes/a.md')), '/vault/notes/a.md')
  assert.equal(absolutePathFrom('/vault/', relPath('/notes/a.md')), '/vault/notes/a.md')
  assert.equal(absolutePathFrom('', relPath('notes/a.md')), 'notes/a.md')
})

test('a plain string does not cross the path types without the conversion module', () => {
  // @ts-expect-error a plain string is not a relative path
  const plainRel: RelPath = 'notes/a.md'
  // @ts-expect-error a plain string is not an absolute path
  const plainAbs: AbsPath = '/vault/notes/a.md'
  // @ts-expect-error an absolute path is not a relative path
  const swappedRel: RelPath = absPath('/vault/notes/a.md')
  // @ts-expect-error a relative path is not an absolute path
  const swappedAbs: AbsPath = relPath('notes/a.md')
  assert.equal(typeof plainRel, 'string')
  assert.equal(typeof plainAbs, 'string')
  assert.equal(typeof swappedRel, 'string')
  assert.equal(typeof swappedAbs, 'string')
})

test('matches a path or its descendants', () => {
  assert.equal(isSameOrInside(relPath('docs/a.md'), relPath('docs')), true)
  assert.equal(isSameOrInside(relPath('docs/a.md'), relPath('doc')), false)
  assert.equal(isSameOrInside(relPath('docs2/a.md'), relPath('docs')), false)
  assert.equal(isSameOrInside(relPath('anything'), relPath('')), true)
})

test('remaps a path and its descendants', () => {
  assert.equal(remapPath(relPath('docs/a.md'), relPath('docs'), relPath('notes')), 'notes/a.md')
  assert.equal(remapPath(relPath('docs'), relPath('docs'), relPath('notes')), 'notes')
  assert.equal(remapPath(relPath('other/a.md'), relPath('docs'), relPath('notes')), 'other/a.md')
})

test('leaves a POSIX or relative path alone for the native shell', () => {
  assert.equal(nativePath('/vault/notes/a.md'), '/vault/notes/a.md')
  assert.equal(nativePath('/vault/'), '/vault/')
  assert.equal(nativePath('//Users/me/notes'), '//Users/me/notes')
  assert.equal(nativePath('notes/a.md'), 'notes/a.md')
  assert.equal(nativePath('notes'), 'notes')
})

test('spells a Windows path with backslashes and no trailing separator', () => {
  assert.equal(nativePath('C:\\vault\\notes/a.md'), 'C:\\vault\\notes\\a.md')
  assert.equal(nativePath('C:/vault/notes/a.md'), 'C:\\vault\\notes\\a.md')
  assert.equal(nativePath('C:\\vault\\notes\\'), 'C:\\vault\\notes')
  assert.equal(nativePath('C:/vault/notes/'), 'C:\\vault\\notes')
})

test('keeps a Windows drive root absolute', () => {
  assert.equal(nativePath('C:\\'), 'C:\\')
  assert.equal(nativePath('C:/'), 'C:\\')
  assert.equal(nativePath('D:\\/'), 'D:\\')
})

test('keeps the leading \\\\ of a UNC path', () => {
  assert.equal(nativePath('\\\\server\\share/notes/a.md'), '\\\\server\\share\\notes\\a.md')
  assert.equal(nativePath('\\\\server\\share\\notes\\'), '\\\\server\\share\\notes')
})

test('content hashes are stable and distinct', () => {
  assert.equal(contentHash('hello'), contentHash('hello'))
  assert.notEqual(contentHash('hello'), contentHash('hello!'))
})

test('an OS file is root-relative only when it is inside the root', () => {
  assert.equal(relativeInside('/vault', '/vault/notes/a.md'), 'notes/a.md')
  assert.equal(relativeInside('/vault/', '/vault/notes/a.md'), 'notes/a.md')
  assert.equal(relativeInside('/vault', '/vault'), '')
  assert.equal(relativeInside('/vault', '/vaulted/a.md'), null)
  assert.equal(relativeInside('/vault', '/other/a.md'), null)
  assert.equal(relativeInside('C:\\vault', 'C:/vault/notes/a.md'), 'notes/a.md')
  assert.equal(relativeInside('C:\\vault', 'c:\\VAULT\\Notes\\A.md'), 'Notes/A.md')
  assert.equal(relativeInside('\\\\server\\share', '\\\\server\\share\\a.md'), 'a.md')
})

test('pastes into folders and next to files', () => {
  assert.equal(pasteDirectory(relPath('notes'), 'dir', relPath('')), 'notes')
  assert.equal(pasteDirectory(relPath('notes/a.md'), 'file', relPath('notes')), 'notes')
  assert.equal(pasteDirectory(null, null, relPath('inbox')), 'inbox')
})
