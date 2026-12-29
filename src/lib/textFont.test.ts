import test from 'node:test'
import assert from 'node:assert/strict'
import { clampTextSize, clampUiTextSize, fontFamilyValue, MAX_TEXT_SIZE, MAX_UI_TEXT_SIZE, MIN_TEXT_SIZE, MIN_UI_TEXT_SIZE, monospaceFontNames, uiTextVars } from './textFont'

test('a font family is quoted and its quotes and slashes escaped', () => {
  assert.equal(fontFamilyValue('  Inter  '), '"Inter"')
  assert.equal(fontFamilyValue('Noto Sans JP'), '"Noto Sans JP"')
  assert.equal(fontFamilyValue('A"B'), '"A\\"B"')
  assert.equal(fontFamilyValue('A\\B'), '"A\\\\B"')
  assert.equal(fontFamilyValue('   '), '')
})

test('a text size is rounded and clamped, and zero keeps the view default', () => {
  assert.equal(clampTextSize(0), 0)
  assert.equal(clampTextSize(-3), 0)
  assert.equal(clampTextSize(Number.NaN), 0)
  assert.equal(clampTextSize(MIN_TEXT_SIZE - 1), MIN_TEXT_SIZE)
  assert.equal(clampTextSize(MAX_TEXT_SIZE + 1), MAX_TEXT_SIZE)
  assert.equal(clampTextSize(15.6), 16)
})

test('the interface text size is rounded and clamped, and zero keeps 14px', () => {
  assert.equal(clampUiTextSize(0), 0)
  assert.equal(clampUiTextSize(-3), 0)
  assert.equal(clampUiTextSize(Number.NaN), 0)
  assert.equal(clampUiTextSize(MIN_UI_TEXT_SIZE - 1), MIN_UI_TEXT_SIZE)
  assert.equal(clampUiTextSize(MAX_UI_TEXT_SIZE + 1), MAX_UI_TEXT_SIZE)
  assert.equal(clampUiTextSize(15.4), 15)
})

test('the interface variables scale from 14px and keep the default unset', () => {
  assert.deepEqual(uiTextVars('  ', 0), { '--ui-font': '', '--ui-scale': '' })
  assert.deepEqual(uiTextVars('Georgia', 16), {
    '--ui-font': '"Georgia"',
    '--ui-scale': String(16 / 14),
  })
  assert.equal(uiTextVars('', 99)['--ui-scale'], String(MAX_UI_TEXT_SIZE / 14))
  assert.equal(uiTextVars('', 2)['--ui-scale'], String(MIN_UI_TEXT_SIZE / 14))
})

test('the monospace list keeps order and drops proportional families', () => {
  const fonts = [
    { family: 'Georgia', monospaced: false },
    { family: 'Menlo', monospaced: true },
    { family: 'Inter', monospaced: false },
    { family: 'JetBrains Mono', monospaced: true },
  ]
  assert.deepEqual(monospaceFontNames(fonts), ['Menlo', 'JetBrains Mono'])
  assert.deepEqual(monospaceFontNames([]), [])
})
