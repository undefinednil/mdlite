import test from 'node:test'
import assert from 'node:assert/strict'
import { registerShape, shouldBlackhole, shouldPublish } from './vimRegisters'

type Operator = 'yank' | 'delete' | 'change'

/** [deleteToBlackhole, useSystemClipboard] */
const FLAGS: [boolean, boolean][] = [
  [false, false],
  [true, false],
  [false, true],
  [true, true],
]

interface Row {
  operator: Operator
  kind: string
  name: string | undefined
  unnamed: boolean
  blackhole: boolean[]
  publish: boolean[]
}

const OFF = [false, false, false, false]
const ON_WHEN_CLIPBOARD = [false, false, true, true]
const ON_WHEN_BLACKHOLE = [false, true, false, true]

const TABLE: Row[] = [
  {
    operator: 'yank',
    kind: 'no prefix',
    name: undefined,
    unnamed: true,
    blackhole: OFF,
    publish: ON_WHEN_CLIPBOARD,
  },
  {
    operator: 'yank',
    kind: '"',
    name: '"',
    unnamed: true,
    blackhole: OFF,
    publish: ON_WHEN_CLIPBOARD,
  },
  {
    operator: 'yank',
    kind: '"0',
    name: '0',
    unnamed: true,
    blackhole: OFF,
    publish: ON_WHEN_CLIPBOARD,
  },
  {
    operator: 'delete',
    kind: 'no prefix',
    name: undefined,
    unnamed: true,
    blackhole: ON_WHEN_BLACKHOLE,
    publish: ON_WHEN_CLIPBOARD,
  },
  {
    operator: 'delete',
    kind: '"',
    name: '"',
    unnamed: true,
    blackhole: ON_WHEN_BLACKHOLE,
    publish: ON_WHEN_CLIPBOARD,
  },
  {
    operator: 'delete',
    kind: '"0 (named for a delete)',
    name: '0',
    unnamed: false,
    blackhole: OFF,
    publish: OFF,
  },
  {
    operator: 'change',
    kind: 'no prefix',
    name: undefined,
    unnamed: true,
    blackhole: ON_WHEN_BLACKHOLE,
    publish: ON_WHEN_CLIPBOARD,
  },
  {
    operator: 'change',
    kind: '"',
    name: '"',
    unnamed: true,
    blackhole: ON_WHEN_BLACKHOLE,
    publish: ON_WHEN_CLIPBOARD,
  },
  {
    operator: 'change',
    kind: '"0 (named for a change)',
    name: '0',
    unnamed: false,
    blackhole: OFF,
    publish: OFF,
  },
]

function check(row: Row, index: number) {
  const [deleteToBlackhole, useSystemClipboard] = FLAGS[index]
  const label = `${row.operator} / ${row.kind} / blackhole=${deleteToBlackhole} clipboard=${useSystemClipboard}`
  assert.equal(
    shouldBlackhole({ operator: row.operator, unnamed: row.unnamed, deleteToBlackhole }),
    row.blackhole[index],
    `blackhole: ${label}`,
  )
  assert.equal(
    shouldPublish({
      operator: row.operator,
      registerName: row.name,
      unnamed: row.unnamed,
      useSystemClipboard,
    }),
    row.publish[index],
    `publish: ${label}`,
  )
}

test('the predicate truth table covers operator, register kind and both flags', () => {
  for (const row of TABLE) {
    for (let index = 0; index < FLAGS.length; index += 1) check(row, index)
  }
})

test('matrix row 1, both off: an unnamed write stays local and silent', () => {
  const flags = { deleteToBlackhole: false, useSystemClipboard: false }
  assert.equal(shouldBlackhole({ operator: 'yank', unnamed: true, ...flags }), false)
  assert.equal(shouldPublish({ operator: 'yank', registerName: undefined, unnamed: true, ...flags }), false)
  assert.equal(shouldBlackhole({ operator: 'delete', unnamed: true, ...flags }), false)
  assert.equal(shouldPublish({ operator: 'delete', registerName: undefined, unnamed: true, ...flags }), false)
  assert.equal(shouldBlackhole({ operator: 'change', unnamed: true, ...flags }), false)
  assert.equal(shouldPublish({ operator: 'change', registerName: undefined, unnamed: true, ...flags }), false)
})

test('matrix row 2, black hole only: a delete and a change are discarded', () => {
  const flags = { deleteToBlackhole: true, useSystemClipboard: false }
  assert.equal(shouldBlackhole({ operator: 'yank', unnamed: true, ...flags }), false)
  assert.equal(shouldPublish({ operator: 'yank', registerName: undefined, unnamed: true, ...flags }), false)
  assert.equal(shouldBlackhole({ operator: 'delete', unnamed: true, ...flags }), true)
  assert.equal(shouldPublish({ operator: 'delete', registerName: undefined, unnamed: true, ...flags }), false)
  // A visual overwrite reaches the bridge as a change.
  assert.equal(shouldBlackhole({ operator: 'change', unnamed: true, ...flags }), true)
  assert.equal(shouldPublish({ operator: 'change', registerName: undefined, unnamed: true, ...flags }), false)
})

test('matrix row 3, clipboard only: every unnamed write is published', () => {
  const flags = { deleteToBlackhole: false, useSystemClipboard: true }
  assert.equal(shouldBlackhole({ operator: 'yank', unnamed: true, ...flags }), false)
  assert.equal(shouldPublish({ operator: 'yank', registerName: undefined, unnamed: true, ...flags }), true)
  assert.equal(shouldBlackhole({ operator: 'delete', unnamed: true, ...flags }), false)
  assert.equal(shouldPublish({ operator: 'delete', registerName: undefined, unnamed: true, ...flags }), true)
  assert.equal(shouldBlackhole({ operator: 'change', unnamed: true, ...flags }), false)
  assert.equal(shouldPublish({ operator: 'change', registerName: undefined, unnamed: true, ...flags }), true)
})

test('matrix row 4, both on: a delete and a change are discarded by the black hole first', () => {
  const flags = { deleteToBlackhole: true, useSystemClipboard: true }
  assert.equal(shouldBlackhole({ operator: 'yank', unnamed: true, ...flags }), false)
  assert.equal(shouldPublish({ operator: 'yank', registerName: undefined, unnamed: true, ...flags }), true)
  for (const operator of ['delete', 'change'] as const) {
    // The caller returns on the black hole before it asks about publishing.
    assert.equal(shouldBlackhole({ operator, unnamed: true, ...flags }), true, operator)
  }
})

test('a named register never publishes and never blackholes', () => {
  const OPERATORS: Operator[] = ['yank', 'delete', 'change']
  // "0 is the yank register, so it is unnamed only for a yank.
  const NAMED: (string | undefined)[] = ['a', 'A', '1', '_', '0']
  for (const operator of OPERATORS) {
    for (const name of NAMED) {
      if (operator === 'yank' && name === '0') continue
      const unnamed = false
      for (const [deleteToBlackhole, useSystemClipboard] of FLAGS) {
        const label = `${operator} / ${name} / blackhole=${deleteToBlackhole} clipboard=${useSystemClipboard}`
        assert.equal(
          shouldBlackhole({ operator, unnamed, deleteToBlackhole }),
          false,
          `blackhole: ${label}`,
        )
        assert.equal(
          shouldPublish({ operator, registerName: name, unnamed, useSystemClipboard }),
          false,
          `publish: ${label}`,
        )
      }
    }
  }
})

test('an explicit + or * always publishes and never blackholes', () => {
  for (const operator of ['yank', 'delete', 'change'] as Operator[]) {
    for (const name of ['+', '*']) {
      for (const [deleteToBlackhole, useSystemClipboard] of FLAGS) {
        const label = `${operator} / ${name} / blackhole=${deleteToBlackhole} clipboard=${useSystemClipboard}`
        assert.equal(shouldBlackhole({ operator, unnamed: false, deleteToBlackhole }), false, label)
        assert.equal(
          shouldPublish({ operator, registerName: name, unnamed: false, useSystemClipboard }),
          true,
          label,
        )
      }
    }
  }
})

test('a yank never blackholes, whatever the flags say', () => {
  for (const [deleteToBlackhole] of FLAGS) {
    assert.equal(shouldBlackhole({ operator: 'yank', unnamed: true, deleteToBlackhole }), false)
  }
})

test('an operator outside yank, delete and change never publishes', () => {
  for (const operator of ['paste', 'put', 'insert', '']) {
    for (const [deleteToBlackhole, useSystemClipboard] of FLAGS) {
      assert.equal(shouldBlackhole({ operator, unnamed: true, deleteToBlackhole }), false, operator)
      assert.equal(
        shouldPublish({ operator, registerName: '+', unnamed: true, useSystemClipboard }),
        false,
        operator,
      )
      assert.equal(
        shouldPublish({ operator, registerName: undefined, unnamed: true, useSystemClipboard }),
        false,
        operator,
      )
    }
  }
})

test('clipboard text is shaped for the engine', () => {
  assert.deepEqual(registerShape('line\n'), { text: 'line\n', linewise: true })
  assert.deepEqual(registerShape('word'), { text: 'word', linewise: false })
  assert.deepEqual(registerShape(''), { text: '', linewise: false })
})
