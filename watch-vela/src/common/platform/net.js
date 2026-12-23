// HTTP adapter over Xiaomi Vela @system.fetch.
import fetch from '@system.fetch'

export function fetchJson (opts) {
  var o = opts || {}
  return new Promise(function (resolve, reject) {
    var done = false
    var timer = null
    var timeout = typeof o.timeout === 'number' ? o.timeout : 15000

    function finishOk (res) {
      if (done) return
      done = true
      if (timer) clearTimeout(timer)
      resolve({
        status: res && typeof res.code === 'number' ? res.code : 0,
        data: res ? res.data : null
      })
    }

    function finishErr (err) {
      if (done) return
      done = true
      if (timer) clearTimeout(timer)
      reject(err || new Error('fetch_failed'))
    }

    timer = setTimeout(function () {
      finishErr(new Error('timeout'))
    }, timeout + 1000)

    try {
      fetch.fetch({
        url: o.url,
        method: o.method || 'GET',
        header: o.headers || {},
        data: o.body || '',
        responseType: 'text',
        success: finishOk,
        fail: function (data, code) {
          finishErr({ data: data, code: code })
        }
      })
    } catch (e) {
      finishErr(e)
    }
  })
}
