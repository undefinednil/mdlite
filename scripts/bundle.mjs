import { resolveBundle, runTauriBuild } from './build.mjs'

const bundle = resolveBundle(process.argv[2])

console.log(`building desktop bundle: ${bundle} (${process.platform})`)

try {
  await runTauriBuild(bundle)
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
}
