import assert from 'node:assert/strict'
import test from 'node:test'
import { htmlBaseUrl, htmlDocument, htmlLinkTarget, keyEventInit, shouldForwardKey } from './htmlDocument'
import { relPath } from './paths'

test('the base keeps the directory of the asset URL', () => {
  assert.equal(
    htmlBaseUrl('asset://localhost//Users/fred/My%20Notes/page.html'),
    'asset://localhost//Users/fred/My%20Notes/',
  )
  assert.equal(
    htmlBaseUrl('http://asset.localhost/C%3A/Users/fred/page.html'),
    'http://asset.localhost/C%3A/Users/fred/',
  )
})

test('the base follows the doctype and the scroll script sits before the body end', () => {
  const doc = htmlDocument('<!doctype html><html><body><p>hi</p></body></html>', 'asset://localhost//root/')
  assert.match(doc, /^<!doctype html><base href="asset:\/\/localhost\/\/root\/">/)
  assert.ok(doc.indexOf('data-mdlite-scroll') > doc.indexOf('<body>'))
  assert.ok(doc.indexOf('data-mdlite-scroll') < doc.indexOf('</body>'))
})

test('a fragment without a doctype or body still gets the base and the script', () => {
  const doc = htmlDocument('<p>hi</p>', 'asset://localhost//root/')
  assert.ok(doc.startsWith('<base href="asset://localhost//root/">'))
  assert.ok(doc.includes('data-mdlite-scroll'))
  assert.ok(doc.includes("type: 'key'"))
  assert.ok(doc.includes('mdlite-zoom'))
  assert.ok(doc.includes('applyZoom'))
})

test('the reading font is a default before the page styles', () => {
  const doc = htmlDocument(
    '<!doctype html><html><head><style>body{font-family:Georgia}</style></head><body>x</body></html>',
    'asset://localhost//root/',
    { family: '"Inter", sans-serif', size: '15.5px' },
  )
  assert.ok(
    doc.includes(
      '<style data-mdlite-font>html,body{font-family:"Inter", sans-serif;font-size:15.5px;}</style>',
    ),
  )
  assert.ok(doc.indexOf('data-mdlite-font') < doc.indexOf('body{font-family:Georgia}'))
})

test('an unsafe font family is dropped from the style', () => {
  const doc = htmlDocument('<p>hi</p>', 'asset://localhost//root/', {
    family: '</style><script>x</script>',
    size: '12px',
  })
  assert.ok(!doc.includes('<script>x'))
  assert.ok(!doc.includes('font-family'))
  assert.ok(doc.includes('font-size:12px'))
})

test('a missing or empty font adds no style', () => {
  assert.ok(!htmlDocument('<p>hi</p>', 'asset://localhost//root/').includes('data-mdlite-font'))
  assert.ok(
    !htmlDocument('<p>hi</p>', 'asset://localhost//root/', { family: '', size: '' }).includes(
      'data-mdlite-font',
    ),
  )
})

test('the preview script carries the find bridge', () => {
  const doc = htmlDocument('<p>hi</p>', 'asset://localhost//root/')
  assert.ok(doc.includes('find-result'))
  assert.ok(doc.includes('mdlite-find'))
  assert.ok(doc.includes("data.type === 'find'"))
})

test('the preview script forwards clicked links to the app', () => {
  const doc = htmlDocument('<p>hi</p>', 'asset://localhost//root/')
  assert.ok(doc.includes("type: 'link'"))
  assert.ok(doc.includes('closest(\'a[href]\')'))
})

test('HTML links resolve files in the root and send http links outside', () => {
  assert.deepEqual(htmlLinkTarget(relPath('notes/page.html'), 'other.md'), {
    kind: 'internal',
    path: relPath('notes/other.md'),
  })
  assert.deepEqual(htmlLinkTarget(relPath('notes/page.html'), '../README.md#top'), {
    kind: 'internal',
    path: relPath('README.md'),
  })
  assert.deepEqual(htmlLinkTarget(relPath('page.html'), '/sub/next.html?x=1'), {
    kind: 'internal',
    path: relPath('sub/next.html'),
  })
  assert.deepEqual(htmlLinkTarget(relPath('page.html'), 'https://example.com/a'), {
    kind: 'external',
    url: 'https://example.com/a',
  })
  assert.equal(htmlLinkTarget(relPath('page.html'), '#section'), null)
  assert.equal(htmlLinkTarget(relPath('page.html'), 'mailto:a@example.com'), null)
  assert.equal(htmlLinkTarget(relPath('page.html'), 'javascript:alert(1)'), null)
  assert.deepEqual(htmlLinkTarget(relPath('page.html'), 'other.md?x=1#top'), {
    kind: 'internal',
    path: relPath('other.md'),
  })
})

test('the base is escaped for the attribute', () => {
  const doc = htmlDocument('<p>hi</p>', 'asset://localhost//a&b/')
  assert.ok(doc.includes('href="asset://localhost//a&amp;b/"'))
})

test('plain keys stay with a focused field in the page', () => {
  assert.equal(shouldForwardKey({ key: 'j', typing: false }), true)
  assert.equal(shouldForwardKey({ key: 'j', typing: true }), false)
  assert.equal(shouldForwardKey({ key: 's', typing: true, ctrlKey: true }), true)
  assert.equal(shouldForwardKey({ key: 'ArrowLeft', typing: false }), true)
})

test('a key message becomes a keyboard event', () => {
  assert.deepEqual(keyEventInit({ key: 'ArrowLeft', shiftKey: true, repeat: true }), {
    key: 'ArrowLeft',
    ctrlKey: false,
    shiftKey: true,
    altKey: false,
    metaKey: false,
    repeat: true,
    isComposing: false,
    bubbles: true,
    cancelable: true,
  })
})
