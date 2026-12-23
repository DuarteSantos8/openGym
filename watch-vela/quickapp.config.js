const path = require('node:path')
let rspack = null
try {
  const p = require.resolve('@rspack/core', {
    paths: [__dirname, path.join(__dirname, 'node_modules', '@aiot-toolkit', 'aiotpack')]
  })
  rspack = require(p).rspack
} catch (e) {
  rspack = null
}

module.exports = {
  postHook (config) {
    if (rspack && rspack.SwcJsMinimizerRspackPlugin) {
      config.optimization = {
        minimize: true,
        minimizer: [
          new rspack.SwcJsMinimizerRspackPlugin({
            minimizerOptions: {
              module: true,
              minify: true,
              mangle: true,
              compress: {}
            }
          })
        ]
      }
    }
  }
}
