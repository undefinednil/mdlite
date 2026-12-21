import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { PDF_ASSET_PATH } from './pdf'

function viteConfig(): string {
  return readFileSync(new URL('../../vite.config.ts', import.meta.url), 'utf8')
}

test('the build copies every pdf.js asset directory the viewer points at', () => {
  // pdf.js ships no default for wasmUrl or iccUrl, and the app serves its own
  // build. A missing wasm/ leaves a JBIG2 or JPEG 2000 scan blank while the
  // page frame still sits there, which looks like "the text never appeared".
  const config = viteConfig()
  for (const name of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
    assert.ok(
      config.includes(`node_modules/pdfjs-dist/${name}/*`),
      `vite copies pdfjs-dist/${name}`,
    )
    assert.ok(
      config.includes(`dest: '${PDF_ASSET_PATH}/${name}'`),
      `vite copies pdfjs-dist/${name} to ${PDF_ASSET_PATH}/${name}`,
    )
  }
})
