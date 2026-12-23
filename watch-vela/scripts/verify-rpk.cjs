const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const assert = require('node:assert/strict')

const root = path.resolve(__dirname, '..')
const rpkPath = path.join(root, 'dist', 'com.opengym.vela.debug.1.0.2.rpk')
const buildDir = path.join(root, 'build')
const pages = ['index', 'workout', 'rest', 'overview', 'summary', 'pair']

function assertNoBrokenCjs (label, code) {
  assert.ok(!/\bexports\./.test(code), label + ' contains leaked exports.*')
  assert.ok(!/Object\.defineProperty\(exports\b/.test(code), label + ' contains Object.defineProperty(exports, ...)')
  assert.ok(!/\brequire\(["']\./.test(code), label + ' contains leaked relative require("./...")')
}

function loadBundleModule (filePath, ctx) {
  const raw = fs.readFileSync(filePath, 'utf8')
  const transformed = raw.replace(/^\s*export\s+default\s+function\b/, '(function')
  assert.notEqual(transformed, raw, 'Expected export default function wrapper in ' + filePath)
  return vm.runInContext(transformed + ')', ctx, { filename: filePath })
}

async function runSmokeTest () {
  const storageData = Object.create(null)
  const timers = new Set()
  const intervals = new Set()

  const mockModules = {
    '@app-module/system.storage': {
      default: {
        get (opts) {
          const val = Object.prototype.hasOwnProperty.call(storageData, opts.key)
            ? storageData[opts.key]
            : (opts.default !== undefined ? opts.default : '')
          Promise.resolve().then(() => {
            if (typeof opts.success === 'function') opts.success(val)
          })
        },
        set (opts) {
          storageData[opts.key] = String(opts.value)
          Promise.resolve().then(() => {
            if (typeof opts.success === 'function') opts.success()
          })
        },
        delete (opts) {
          delete storageData[opts.key]
          Promise.resolve().then(() => {
            if (typeof opts.success === 'function') opts.success()
          })
        },
        clear (opts) {
          for (const k of Object.keys(storageData)) delete storageData[k]
          Promise.resolve().then(() => {
            if (opts && typeof opts.success === 'function') opts.success()
          })
        }
      }
    },
    '@app-module/system.fetch': {
      default: {
        fetch (opts) {
          Promise.resolve().then(() => {
            if (opts && typeof opts.fail === 'function') opts.fail('offline', 0)
          })
        }
      }
    },
    '@app-module/system.vibrator': {
      default: {
        vibrate () {}
      }
    },
    '@app-module/system.brightness': {
      default: {
        setKeepScreenOn () {}
      }
    },
    '@app-module/system.router': {
      default: {
        push () {},
        replace () {},
        back () {}
      }
    }
  }

  const mockAppRequire = (name) => {
    if (Object.prototype.hasOwnProperty.call(mockModules, name)) return mockModules[name]
    throw new Error('Unexpected @app-module require: ' + name)
  }

  const mockAiot = {
    __ce__ (tag, opts, children) {
      return { tag, opts, children }
    },
    __ci__ (opts, fn) {
      return opts && opts.__opts__ && opts.__opts__.shown && opts.__opts__.shown() ? fn() : []
    },
    __cf__ (opts, fn) {
      const list = (opts && opts.__opts__ && opts.__opts__.exp && opts.__opts__.exp()) || []
      return list.map((item, idx) => fn(idx, item))
    }
  }

  const sandbox = {
    console,
    Math,
    Date,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    Promise,
    WeakMap,
    Symbol,
    isFinite,
    isNaN,
    parseInt,
    parseFloat,
    aiot: mockAiot,
    $app_require$: mockAppRequire,
    setTimeout (fn, ms) {
      const id = setTimeout(fn, ms)
      timers.add(id)
      return id
    },
    clearTimeout (id) {
      timers.delete(id)
      clearTimeout(id)
    },
    setInterval (fn, ms) {
      const id = setInterval(fn, ms)
      intervals.add(id)
      return id
    },
    clearInterval (id) {
      intervals.delete(id)
      clearInterval(id)
    }
  }
  sandbox.global = sandbox
  sandbox.globalThis = sandbox
  sandbox.window = sandbox

  const ctx = vm.createContext(sandbox)

  try {
    const appExports = {}
    const appFactory = loadBundleModule(path.join(buildDir, 'app.js'), ctx)
    appFactory(sandbox, sandbox, sandbox, appExports, () => {})

    assert.ok(appExports.default, 'appExports.default missing')
    assert.equal(typeof appExports.default.onCreate, 'function', 'app.onCreate missing')
    assert.equal(typeof appExports.default.getRuntime, 'function', 'app.getRuntime missing')

    appExports.default.onCreate()
    const rt = appExports.default.getRuntime()
    assert.ok(rt, 'runtimeApi missing')
    await rt.initRuntime()

    const store = rt.getStore()
    assert.ok(store, 'store should be initialized after initRuntime()')
    assert.equal(store.isPaired, false, 'fresh store should be unpaired')
    assert.equal(rt.getLastError(), '', 'app boot should record no runtime error')

    for (const p of pages) {
      const pageExports = {}
      const pageDefExports = {}
      const pageFactory = loadBundleModule(path.join(buildDir, 'pages', p, 'index.js'), ctx)
      pageFactory(sandbox, sandbox, sandbox, pageExports, () => {})
      assert.equal(typeof pageExports.entry, 'function', 'page entry missing: ' + p)
      pageExports.entry(pageDefExports)

      const def = pageDefExports.default
      assert.ok(def && typeof def.template === 'function', 'page template missing: ' + p)

      const vmInst = Object.assign({}, def.data || {})
      for (const k of Object.keys(def)) {
        if (typeof def[k] === 'function') vmInst[k] = def[k]
      }
      vmInst.$app = { $def: appExports.default }

      const vdom = def.template(vmInst)
      assert.ok(vdom, 'page template returned empty VDOM: ' + p)

      if (p === 'index' || p === 'pair') {
        if (typeof vmInst.onInit === 'function') vmInst.onInit()
        if (typeof vmInst.onShow === 'function') vmInst.onShow()
        await new Promise((resolve) => setImmediate(resolve))
        assert.ok(!vmInst.errorText, 'page ' + p + ' reported errorText: ' + vmInst.errorText)
      }

      if (typeof vmInst.onHide === 'function') vmInst.onHide()
      if (typeof vmInst.onDestroy === 'function') vmInst.onDestroy()
    }

    console.log('VM SMOKE TEST PASSED')
  } finally {
    for (const id of timers) clearTimeout(id)
    for (const id of intervals) clearInterval(id)
  }
}

async function main () {
  assert.ok(fs.existsSync(rpkPath), 'Expected RPK not found: ' + rpkPath)
  const rpkSize = fs.statSync(rpkPath).size
  console.log('RPK:', path.basename(rpkPath), rpkSize, 'bytes')
  assert.ok(rpkSize < 80000, 'RPK size exceeds 80,000 bytes: ' + rpkSize)

  assert.ok(!fs.existsSync(path.join(root, 'src', 'common', 'core', 'package.json')), 'src/common/core/package.json must not exist')
  assert.ok(!fs.existsSync(path.join(buildDir, 'common', 'core', 'package.json')), 'build/common/core/package.json must not exist')

  const iconBuf = fs.readFileSync(path.join(root, 'src', 'common', 'logo.png'))
  assert.ok(iconBuf.length > 24 && iconBuf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'logo.png is not a valid PNG')
  const iconW = iconBuf.readUInt32BE(16)
  const iconH = iconBuf.readUInt32BE(20)
  console.log('logo.png:', iconW + 'x' + iconH, iconBuf.length, 'bytes')
  assert.equal(iconW, 96, 'logo.png width must be 96')
  assert.equal(iconH, 96, 'logo.png height must be 96')

  const manifestPath = path.join(buildDir, 'manifest-watch.json')
  assert.ok(fs.existsSync(manifestPath), 'manifest-watch.json missing')
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  assert.equal(manifest.package, 'com.opengym.vela')
  assert.equal(manifest.versionCode, 2)
  assert.ok(Array.isArray(manifest.deviceTypeList) && manifest.deviceTypeList.includes('watch'))
  assert.equal(manifest.config.designWidth, 466)
  assert.ok(!JSON.stringify(manifest.features).includes('system.sensor'), 'system.sensor must be removed')

  const appJsPath = path.join(buildDir, 'app.js')
  const appSize = fs.statSync(appJsPath).size
  const appCode = fs.readFileSync(appJsPath, 'utf8')
  console.log('app.js:', appSize, 'bytes')
  assert.ok(appSize < 45000, 'app.js exceeds 45 KB: ' + appSize)
  assert.ok(!appCode.includes('system.sensor'), 'app.js must not reference system.sensor')
  assertNoBrokenCjs('app.js', appCode)

  for (const p of pages) {
    const file = path.join(buildDir, 'pages', p, 'index.js')
    assert.ok(fs.existsSync(file), 'Missing page bundle: ' + p)
    const size = fs.statSync(file).size
    const code = fs.readFileSync(file, 'utf8')
    console.log('pages/' + p + '/index.js:', size, 'bytes')
    assert.ok(size < 35000, 'page bundle exceeds 35 KB: ' + p + ' (' + size + ')')
    assert.ok(!code.includes('system.sensor'), 'page must not reference system.sensor: ' + p)
    assert.ok(!code.includes('parseSnapshot'), 'page must not bundle core session.js: ' + p)
    assertNoBrokenCjs('pages/' + p + '/index.js', code)
  }

  await runSmokeTest()

  assert.ok(!fs.existsSync(path.join(root, '..', '.temp_' + path.basename(root))), 'Temp directory left behind')
  console.log('ALL CHECKS PASSED')
}

main().catch((err) => {
  console.error('VERIFY FAILED:', err)
  process.exit(1)
})
