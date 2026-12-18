import assert from 'node:assert/strict'
import test from 'node:test'
import { fuzzyMatch, rankFuzzy } from '../../shared/fuzzy'

function ranks(query: string, targets: string[], limit = 60): string[] {
  return rankFuzzy(query, targets, (target) => target, limit).map((result) => result.item)
}

test('treats an empty query as a match with no indices', () => {
  assert.deepEqual(fuzzyMatch('', 'notes/readme.md'), { score: 0, indices: [] })
  assert.deepEqual(fuzzyMatch('   ', 'notes/readme.md'), { score: 0, indices: [] })
})

test('returns null when a character is missing', () => {
  assert.equal(fuzzyMatch('zz', 'abc'), null)
  assert.equal(fuzzyMatch('note', 'nope.md'), null)
})

test('ignores spaces in the query', () => {
  assert.deepEqual(fuzzyMatch('note pad', 'notepad.md')?.indices, [0, 1, 2, 3, 4, 5, 6])
})

test('matches a contiguous file name run instead of scattered letters earlier in the path', () => {
  assert.deepEqual(
    fuzzyMatch('one', 'docs/reception/one-invitation-per-event/tasks.md')?.indices,
    [15, 16, 17],
  )
  assert.deepEqual(
    ranks('one', [
      'docs/reception/other.md',
      'docs/reception/one-invitation-per-event/tasks.md',
      'docs/tooling/ck-new-chat/temp/old_short.md',
    ]).slice(0, 1),
    ['docs/reception/one-invitation-per-event/tasks.md'],
  )
})

test('takes the tight run in the file name instead of the first usable characters', () => {
  assert.deepEqual(fuzzyMatch('todo', 'projects/2026/q4/work/todo.md')?.indices, [22, 23, 24, 25])
  assert.deepEqual(fuzzyMatch('setup', 'guides/install/setup.md')?.indices, [15, 16, 17, 18, 19])
})

test('prefers a hit after a boundary', () => {
  assert.deepEqual(fuzzyMatch('x', 'ax/x.md')?.indices, [3])
  assert.deepEqual(fuzzyMatch('i', 'src/main/index.ts')?.indices, [9])
})

test('ranks a file name hit above the same hit in a folder name', () => {
  assert.deepEqual(ranks('readme', ['readme/notes.md', 'notes/readme.md']), [
    'notes/readme.md',
    'readme/notes.md',
  ])
  assert.deepEqual(ranks('util', ['src/utils/readme.md', 'docs/util.md']), [
    'docs/util.md',
    'src/utils/readme.md',
  ])
  assert.deepEqual(ranks('note', ['notes/alpha.md', 'other/note.md']), [
    'other/note.md',
    'notes/alpha.md',
  ])
})

test('highlights the file name for a file name hit', () => {
  const [top] = rankFuzzy('readme', ['readme/notes.md', 'notes/readme.md'], (target) => target)
  assert.deepEqual(top?.item, 'notes/readme.md')
  assert.deepEqual(top?.indices, [6, 7, 8, 9, 10, 11])
})

test('matches the root name as well as the path', () => {
  const items = [
    { rootId: 'r1', path: 'alpha.md' },
    { rootId: 'r2', path: 'beta.md' },
  ]
  const ranked = rankFuzzy('work', items, (item) =>
    item.rootId === 'r1' ? `work/${item.path}` : `notes/${item.path}`,
  )
  assert.equal(ranked.length, 1)
  assert.equal(ranked[0]?.item.rootId, 'r1')
})

test('keeps items distinct when two roots produce the same label', () => {
  const items = [
    { rootId: 'r1', path: 'readme.md' },
    { rootId: 'r2', path: 'readme.md' },
  ]
  const ranked = rankFuzzy('readme', items, (item) => `notes/${item.path}`)
  assert.equal(ranked.length, 2)
  assert.deepEqual(ranked.map((result) => result.item.rootId).sort(), ['r1', 'r2'])
})

test('breaks a score tie by the shorter label', () => {
  assert.deepEqual(ranks('a', ['x/a.md', 'a.md']), ['a.md', 'x/a.md'])
})

test('honours the limit and keeps every item for a blank query', () => {
  assert.equal(rankFuzzy('a', ['a1.md', 'a2.md', 'a3.md'], (target) => target, 2).length, 2)
  assert.deepEqual(ranks('  ', ['b.md', 'a.md']), ['b.md', 'a.md'])
})
