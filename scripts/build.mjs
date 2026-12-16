import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const stampPath = path.join(root, 'node_modules', '.mdlite-deps')
const targets = new Set(['app', 'dmg', 'nsis', 'msi', 'deb', 'rpm', 'appimage'])

export function resolveBundle(requested) {
  if (requested && targets.has(requested)) return requested
  if (process.platform === 'win32') return 'nsis'
  if (process.platform === 'darwin') return 'app'
  return 'deb'
}

function dependenciesHash() {
  const hash = createHash('sha256')
  for (const file of ['package.json', 'package-lock.json']) {
    hash.update(fs.readFileSync(path.join(root, file)))
  }
  return hash.digest('hex')
}

function dependenciesInstalled() {
  const viteBin = process.platform === 'win32' ? 'vite.cmd' : 'vite'
  return [
    path.join(root, 'node_modules', '@tauri-apps', 'cli', 'tauri.js'),
    path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'),
    path.join(root, 'node_modules', '.bin', viteBin),
  ].every((file) => fs.existsSync(file))
}

export function stampDependencies() {
  if (!fs.existsSync(path.join(root, 'node_modules'))) return
  fs.writeFileSync(stampPath, dependenciesHash())
}

function dependenciesReady() {
  if (!dependenciesInstalled()) return false
  try {
    return fs.readFileSync(stampPath, 'utf8').trim() === dependenciesHash()
  } catch {
    return false
  }
}

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'inherit', ...options })
    child.on('error', reject)
    child.on('exit', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`${command} exited ${code ?? 1}`))
    })
  })
}

function runNpm(args) {
  const execPath = process.env.npm_execpath
  if (execPath && fs.existsSync(execPath)) {
    return run(process.execPath, [execPath, ...args], { cwd: root })
  }
  if (process.platform === 'win32') {
    return run(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', ['npm', ...args].join(' ')], {
      cwd: root,
    })
  }
  return run('npm', args, { cwd: root })
}

export async function ensureDependencies() {
  if (dependenciesReady()) return
  console.log('syncing npm dependencies with npm ci')
  await runNpm(['ci', '--no-audit', '--no-fund'])
  stampDependencies()
}

export async function runTauriBuild(bundle, env = {}) {
  await ensureDependencies()
  const cli = path.join(root, 'node_modules', '@tauri-apps', 'cli', 'tauri.js')
  await run(process.execPath, [cli, 'build', '--bundles', bundle], {
    cwd: root,
    env: { ...process.env, ...env },
  })
}

async function main() {
  if (process.argv.includes('--stamp-deps')) {
    stampDependencies()
    return
  }
  const bundle = resolveBundle(process.argv[2])
  console.log(`building desktop bundle: ${bundle} (${process.platform})`)
  await runTauriBuild(bundle)
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  })
}
