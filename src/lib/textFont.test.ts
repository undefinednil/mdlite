import test from 'node:test'
import assert from 'node:assert/strict'
import { clampTextSize, clampUiTextSize, fontFamilyListValue, fontFamilyValue, MAX_TEXT_SIZE, MAX_UI_TEXT_SIZE, MIN_TEXT_SIZE, MIN_UI_TEXT_SIZE, MONO_FONT_STACK, monospaceFontNames, moveFont, TEXT_FONT_STACK, uiTextVars } from './textFont'

test('a font family is quoted and its quotes and slashes escaped', () => {
  assert.equal(fontFamilyValue('  Inter  '), '"Inter"')
  assert.equal(fontFamilyValue('Noto Sans JP'), '"Noto Sans JP"')
  assert.equal(fontFamilyValue('A"B'), '"A\\"B"')
  assert.equal(fontFamilyValue('A\\B'), '"A\\\\B"')
  assert.equal(fontFamilyValue('   '), '')
  assert.equal(fontFamilyValue('<script>'), '')
  assert.equal(fontFamilyValue('Bad\nName'), '')
})

test('a font list keeps its order and places the built-in stack', () => {
  assert.equal(fontFamilyListValue([], TEXT_FONT_STACK), '')
  assert.equal(
    fontFamilyListValue(['Georgia', 'Noto Sans JP'], TEXT_FONT_STACK),
    `"Georgia", "Noto Sans JP", ${TEXT_FONT_STACK}`,
  )
  assert.equal(fontFamilyListValue([''], MONO_FONT_STACK), MONO_FONT_STACK)
  assert.equal(
    fontFamilyListValue(['', 'Georgia'], MONO_FONT_STACK),
    `${MONO_FONT_STACK}, "Georgia"`,
  )
  assert.equal(
    fontFamilyListValue(['Georgia', ''], MONO_FONT_STACK),
    `"Georgia", ${MONO_FONT_STACK}`,
  )
  assert.equal(fontFamilyListValue(['<Bad>'], MONO_FONT_STACK), MONO_FONT_STACK)
  assert.equal(fontFamilyListValue(['<Bad>', 'Menlo'], MONO_FONT_STACK), `${MONO_FONT_STACK}, "Menlo"`)
  assert.equal(fontFamilyListValue(['Menlo', 'Menlo'], MONO_FONT_STACK), `"Menlo", ${MONO_FONT_STACK}`)
})

test('a font moves between priority positions and clamps bad targets', () => {
  assert.deepEqual(moveFont(['a', 'b', 'c'], 0, 2), ['b', 'c', 'a'])
  assert.deepEqual(moveFont(['a', 'b', 'c'], 2, 0), ['c', 'a', 'b'])
  assert.deepEqual(moveFont(['a', 'b'], 1, 1), ['a', 'b'])
  assert.deepEqual(moveFont(['a'], 0, 4), ['a'])
  assert.deepEqual(moveFont(['a'], -1, 0), ['a'])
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
  assert.deepEqual(uiTextVars([], 0), { '--ui-font': '', '--ui-scale': '' })
  assert.deepEqual(uiTextVars(['Georgia'], 16), {
    '--ui-font': `"Georgia", ${TEXT_FONT_STACK}`,
    '--ui-scale': String(16 / 14),
  })
  assert.equal(uiTextVars([], 99)['--ui-scale'], String(MAX_UI_TEXT_SIZE / 14))
  assert.equal(uiTextVars([], 2)['--ui-scale'], String(MIN_UI_TEXT_SIZE / 14))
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
