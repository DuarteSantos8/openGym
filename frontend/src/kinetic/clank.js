import * as sound from '../lib/sound.js'
import { readDisplay } from '../lib/display-prefs.js'

// Iron sounds are off until asked for (Settings, Look & Home), so nothing touches the audio before then.
export const clank = size => { if (readDisplay().iron) sound.clank(size) }
