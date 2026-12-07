import test from 'node:test'
import assert from 'node:assert/strict'
import { clampTextSize, fontFamilyValue, MAX_TEXT_SIZE, MIN_TEXT_SIZE } from './textFont'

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
