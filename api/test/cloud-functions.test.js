// The Cloud edition's Edge Functions (supabase/functions, ADR 0010 and 0011) are plain modules
// with their own tests under supabase/tests. Importing those here runs them with the API's
// suite, so CI covers them without a second job: `cd api && npm test`. The migration folder's
// own checks ride along for the same reason — without this import nothing in CI looked at
// supabase/migrations/ at all (review finding 4).
import '../../supabase/tests/shared.test.mjs'
import '../../supabase/tests/handlers.test.mjs'
import '../../supabase/tests/live-env.test.mjs'
import '../../supabase/tests/migrations.test.mjs'
