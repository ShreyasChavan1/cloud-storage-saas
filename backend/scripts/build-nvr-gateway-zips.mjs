// Regenerates public/nvr-gateway/dvt-nvr-gateway-{windows,linux}.zip from
// the nvr-gateway/ source folder. Runs automatically before every build (see
// the "prebuild" script in package.json) so the zips served by the
// Settings > CCTV download buttons can never drift out of sync with the
// actual installer source again — that drift (a fixed install.ps1 in
// nvr-gateway/ while the shipped zip still had the old broken one) is
// exactly what caused gateway installs to silently fail before this script
// existed.
import { createWriteStream, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import archiver from 'archiver'

const __dirname = dirname(fileURLToPath(import.meta.url))
// This file lives in backend/scripts/, so the project root is TWO levels up.
// (It used to resolve to backend/, where nvr-gateway/ does not exist, so the
// script silently skipped the build and the download buttons kept serving
// whatever stale zip was last committed to public/.)
const repoRoot = join(__dirname, '..', '..')
const gatewaySrc = join(repoRoot, 'nvr-gateway')
const outDir = join(repoRoot, 'public', 'nvr-gateway')

// Files common to both platform packages. Deliberately excludes
// Dockerfile/docker-compose.yml (that path is for self-hosters comfortable
// with Docker, not the one-click customer installer) and package-lock.json
// (kept out of the original zips too — npm install resolves fresh).
const SHARED_FILES = ['README.md', '.gitignore', 'package.json', '.env.example', 'tsconfig.json']

const TARGETS = [
  { platform: 'windows', name: 'dvt-nvr-gateway-windows.zip', extra: ['install.ps1', 'uninstall.ps1', 'install.bat', 'discover-wizard.cjs', 'service-install.cjs', 'service-runner.cjs', 'start-gateway.bat', 'stop-gateway.bat'] },
  { platform: 'linux', name: 'dvt-nvr-gateway-linux.zip', extra: ['install.sh', 'uninstall.sh'] },
]

function buildZip({ platform, name, extra }) {
  return new Promise((resolve, reject) => {
    const outPath = join(outDir, name)
    const output = createWriteStream(outPath)
    const archive = archiver('zip', { zlib: { level: 9 } })

    output.on('close', () => resolve(outPath))
    archive.on('warning', (err) => { if (err.code !== 'ENOENT') reject(err) })
    archive.on('error', reject)
    archive.pipe(output)

    const base = 'dvt-nvr-gateway/'
    for (const file of [...SHARED_FILES, ...extra]) {
      const filePath = join(gatewaySrc, file)
      // install.bat only exists for the Windows target — skip quietly for
      // any file a given platform doesn't ship, rather than failing the
      // whole build over an optional file.
      if (!existsSync(filePath)) continue

      if (platform === 'windows' && /\.(bat|cmd|ps1)$/i.test(file)) {
        // Windows scripts are shipped with CRLF line endings (cmd.exe is
        // unreliable with LF-only .bat files) and .ps1 gets a UTF-8 BOM so
        // Windows PowerShell 5.1 reads any non-ASCII character correctly.
        // A BOM at the top of a .bat would break its first line, so not there.
        let text = readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '').replace(/\r?\n/g, '\r\n')
        if (/\.ps1$/i.test(file)) text = '\uFEFF' + text
        archive.append(text, { name: base + file })
      } else if (file.endsWith('.sh')) {
        // So `sudo ./install.sh` works straight after extracting.
        archive.file(filePath, { name: base + file, mode: 0o755 })
      } else {
        archive.file(filePath, { name: base + file })
      }
    }
    archive.directory(join(gatewaySrc, 'src'), base + 'src')
    archive.finalize()
  })
}

if (!existsSync(gatewaySrc)) {
  console.error(`nvr-gateway source folder not found at ${gatewaySrc} — skipping gateway zip build.`)
  process.exit(0)
}

mkdirSync(outDir, { recursive: true })

for (const target of TARGETS) {
  const outPath = await buildZip(target)
  console.log(`Built ${outPath}`)
}
