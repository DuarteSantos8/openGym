const path = require('node:path')
const fs = require('node:fs')
const { spawnSync } = require('node:child_process')

const mode = process.argv[2] === 'release' ? 'release' : 'build'
const root = path.resolve(__dirname, '..')
const velaHome = path.join(root, '.vela-home')
fs.mkdirSync(velaHome, { recursive: true })

const aiotBin = path.join(root, 'node_modules', 'aiot-toolkit', 'lib', 'bin.js')
const res = spawnSync(process.execPath, [aiotBin, mode], {
  cwd: root,
  stdio: 'inherit',
  env: {
    ...process.env,
    USERPROFILE: velaHome,
    HOME: velaHome
  }
})

process.exit(res.status === null ? 1 : res.status)
