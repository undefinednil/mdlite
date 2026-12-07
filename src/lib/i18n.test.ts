import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { hasTranslation, setLocale, t, translationTables } from './i18n'

test('the Chinese and Japanese tables cover the same strings with text', () => {
  const zh = Object.keys(translationTables.zh).sort()
  const ja = Object.keys(translationTables.ja).sort()
  assert.deepEqual(ja, zh)
  for (const [key, value] of [
    ...Object.entries(translationTables.zh),
    ...Object.entries(translationTables.ja),
  ]) {
    assert.ok(value.trim().length > 0, key)
  }
})

test('every literal t() key in src has a Chinese and Japanese entry', () => {
  const keys = new Set<string>()
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full)
        continue
      }
      if (!/\.(ts|tsx)$/.test(entry.name) || /\.test\.ts$/.test(entry.name)) continue
      const text = fs.readFileSync(full, 'utf8')
      const re = /\bt\(\s*'((?:[^'\\]|\\.)*)'/g
      let match: RegExpExecArray | null
      while ((match = re.exec(text))) keys.add(match[1].replace(/\\'/g, "'"))
    }
  }
  walk(path.join(process.cwd(), 'src'))
  const missing = [...keys].filter(
    (key) => !(key in translationTables.zh) || !(key in translationTables.ja),
  )
  assert.deepEqual(missing, [])
})

test('the locale switches the text and keeps placeholders', () => {
  setLocale('zh')
  assert.equal(t('Save'), '保存')
  assert.equal(t('Save changes to {name}?', { name: 'note.md' }), '保存对 note.md 的更改？')
  setLocale('ja')
  assert.equal(t('Save'), '保存')
  assert.equal(t('Save changes to {name}?', { name: 'note.md' }), 'note.md の変更を保存しますか？')
  setLocale('en')
  assert.equal(t('Save'), 'Save')
  assert.equal(t('A string with no translation'), 'A string with no translation')
  assert.equal(hasTranslation('zh', 'Save'), true)
})
