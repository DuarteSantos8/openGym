// Worker entry: the runtime treats every named export as a handler,
// so all logic lives in router.js and this file exports only default.
import { handle } from './router.js'

export default {
  fetch(request, env) {
    return handle(request, env)
  },
}
