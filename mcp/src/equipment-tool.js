import { z } from 'zod'
import { apiConfig, apiFetch } from './api-client.js'
import { invalidate } from './state.js'
import { ALL_EQUIPMENT } from '../../frontend/src/lib/equipment.js'
import { KIND_IDS } from '../../frontend/src/lib/machine-kinds.js'

const weights = z.array(z.number().positive().lt(10000)).max(200).optional()

export const equipmentTool = {
  name: 'upsert_equipment',
  description: 'Create a named openGym equipment profile or add equipment, machines and actual dumbbell weights to an existing gym. Adding the smith machine category also adds the smith machine ID when the profile uses machine IDs. A preview is the default. To save, repeat the same inputs with dry_run: false and expected_revision set to the preview rev.',
  schema: {
    name: z.string().trim().min(1).max(100).describe('Exact name of the gym, matched without case'),
    equipment: z.array(z.enum(ALL_EQUIPMENT)).optional().describe('Equipment categories and accessories to add'),
    machines: z.array(z.enum(KIND_IDS)).optional().describe('Machine IDs to add'),
    dumbbells: z.object({ kg: weights, lb: weights }).strict().optional().describe('Weights printed on the dumbbells, grouped by unit'),
    dry_run: z.boolean().default(true),
    expected_revision: z.number().int().nonnegative().optional(),
  },
  handler: async ({ name, equipment, machines, dumbbells, dry_run = true, expected_revision }) => {
    const { status, body } = await apiFetch(apiConfig(), '/api/token/equipment', {
      method: 'POST',
      body: { name, equipment, machines, dumbbells, dryRun: dry_run, baseRev: expected_revision },
    })
    if (status === 409) throw Object.assign(new Error(body?.error || 'Equipment conflict'), { code: body?.code || 'ECONFLICT' })
    if (!dry_run && body.changed) invalidate()
    return body
  },
}
