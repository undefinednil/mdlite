import assert from 'node:assert/strict'
import test from 'node:test'
import { LanguageDescription, LanguageSupport } from '@codemirror/language'
import { markdownFenceLanguages } from './languages'

test('markdown fences match the supported languages and aliases', () => {
  const langs = markdownFenceLanguages()
  const name = (info: string) => LanguageDescription.matchLanguageName(langs, info, true)?.name
  assert.equal(name('js'), 'JavaScript')
  assert.equal(name('ts'), 'TypeScript')
  assert.equal(name('python'), 'Python')
  assert.equal(name('bash'), 'Shell')
  assert.equal(name('json'), 'JSON')
  assert.equal(name('unknown'), undefined)
})

test('a markdown fence language loads as a language support', async () => {
  const found = LanguageDescription.matchLanguageName(markdownFenceLanguages(), 'js', true)
  assert.ok(found)
  const support = await found.load()
  assert.ok(support instanceof LanguageSupport)
  assert.ok(support.language)
})
