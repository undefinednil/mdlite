import {
  LanguageDescription,
  LanguageSupport,
  StreamLanguage,
  type Language,
} from '@codemirror/language'
import type { Extension } from '@codemirror/state'
import { fileType } from './fileType'

const cache = new Map<string, Promise<Extension>>()

const FENCE_LANGUAGES: ReadonlyArray<{ key: string; name: string; alias: string[] }> = [
  { key: 'ts', name: 'TypeScript', alias: ['ts', 'typescript'] },
  { key: 'tsx', name: 'TSX', alias: ['tsx'] },
  { key: 'js', name: 'JavaScript', alias: ['js', 'javascript'] },
  { key: 'jsx', name: 'JSX', alias: ['jsx'] },
  { key: 'json', name: 'JSON', alias: ['json', 'jsonc'] },
  { key: 'sql', name: 'SQL', alias: ['sql'] },
  { key: 'php', name: 'PHP', alias: ['php'] },
  { key: 'python', name: 'Python', alias: ['python', 'py'] },
  { key: 'html', name: 'HTML', alias: ['html', 'htm'] },
  { key: 'css', name: 'CSS', alias: ['css', 'scss'] },
  { key: 'xml', name: 'XML', alias: ['xml', 'svg'] },
  { key: 'yaml', name: 'YAML', alias: ['yaml', 'yml'] },
  { key: 'go', name: 'Go', alias: ['go', 'golang'] },
  { key: 'bash', name: 'Shell', alias: ['bash', 'sh', 'shell', 'zsh'] },
  { key: 'diff', name: 'Diff', alias: ['diff', 'patch'] },
  { key: 'toml', name: 'TOML', alias: ['toml'] },
  { key: 'ini', name: 'INI', alias: ['ini', 'properties'] },
  { key: 'ruby', name: 'Ruby', alias: ['ruby', 'rb'] },
  { key: 'swift', name: 'Swift', alias: ['swift'] },
  { key: 'kotlin', name: 'Kotlin', alias: ['kotlin', 'kt'] },
  { key: 'java', name: 'Java', alias: ['java'] },
  { key: 'protobuf', name: 'Protobuf', alias: ['protobuf', 'proto'] },
  { key: 'hcl', name: 'HCL', alias: ['hcl', 'terraform', 'tf'] },
]

function languageSupport(extension: Extension): LanguageSupport {
  return extension instanceof LanguageSupport ? extension : new LanguageSupport(extension as Language)
}

let fenceLanguages: LanguageDescription[] | null = null

/** Fenced code block languages inside Markdown, loaded on first use. */
export function markdownFenceLanguages(): LanguageDescription[] {
  if (!fenceLanguages) {
    fenceLanguages = FENCE_LANGUAGES.map(({ key, name, alias }) =>
      LanguageDescription.of({
        name,
        alias,
        load: async () => {
          const extension = await build(key)
          if (!extension) throw new Error(`Language not available: ${key}`)
          return languageSupport(extension)
        },
      }),
    )
  }
  return fenceLanguages
}

function legacy(load: () => Promise<Record<string, unknown>>, name: string) {
  return load().then((mod) => StreamLanguage.define(mod[name] as never))
}

function build(lang: string): Promise<Extension> | null {
  switch (lang) {
    case 'markdown':
      return import('@codemirror/lang-markdown').then((m) =>
        m.markdown({ codeLanguages: markdownFenceLanguages() }),
      )
    case 'ts':
      return import('@codemirror/lang-javascript').then((m) => m.javascript({ typescript: true }))
    case 'tsx':
      return import('@codemirror/lang-javascript').then((m) => m.javascript({ typescript: true, jsx: true }))
    case 'js':
      return import('@codemirror/lang-javascript').then((m) => m.javascript())
    case 'jsx':
      return import('@codemirror/lang-javascript').then((m) => m.javascript({ jsx: true }))
    case 'json':
    case 'jsonc':
      return import('@codemirror/lang-json').then((m) => m.json())
    case 'sql':
      return import('@codemirror/lang-sql').then((m) => m.sql())
    case 'php':
      return import('@codemirror/lang-php').then((m) => m.php())
    case 'python':
      return import('@codemirror/lang-python').then((m) => m.python())
    case 'html':
      return import('@codemirror/lang-html').then((m) => m.html())
    case 'css':
    case 'scss':
      return import('@codemirror/lang-css').then((m) => m.css())
    case 'xml':
    case 'svg':
      return import('@codemirror/lang-xml').then((m) => m.xml())
    case 'yaml':
      return import('@codemirror/lang-yaml').then((m) => m.yaml())
    case 'go':
      return legacy(() => import('@codemirror/legacy-modes/mode/go'), 'go')
    case 'bash':
      return legacy(() => import('@codemirror/legacy-modes/mode/shell'), 'shell')
    case 'diff':
      return legacy(() => import('@codemirror/legacy-modes/mode/diff'), 'diff')
    case 'toml':
      return legacy(() => import('@codemirror/legacy-modes/mode/toml'), 'toml')
    case 'ini':
      return legacy(() => import('@codemirror/legacy-modes/mode/properties'), 'properties')
    case 'ruby':
      return legacy(() => import('@codemirror/legacy-modes/mode/ruby'), 'ruby')
    case 'swift':
      return legacy(() => import('@codemirror/legacy-modes/mode/swift'), 'swift')
    case 'kotlin':
      return legacy(() => import('@codemirror/legacy-modes/mode/clike'), 'kotlin')
    case 'java':
      return legacy(() => import('@codemirror/legacy-modes/mode/clike'), 'java')
    case 'protobuf':
      return legacy(() => import('@codemirror/legacy-modes/mode/protobuf'), 'protobuf')
    case 'hcl':
      return legacy(() => import('@codemirror/legacy-modes/mode/ruby'), 'ruby')
    default:
      return null
  }
}

export function loadLanguageExtension(path: string): Promise<Extension> {
  const lang = fileType(path).language
  const existing = cache.get(lang)
  if (existing) return existing

  const promise = build(lang) ?? Promise.resolve([])
  cache.set(lang, promise)
  return promise
}
