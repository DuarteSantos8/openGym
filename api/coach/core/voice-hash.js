/** Deterministic hash of a routine's exercises, voice style and UI language. */
export function routineVoiceHash(routine, voiceStyle = 'plain', lang = 'en') {
  const sig = JSON.stringify({
    id: routine?.id || '',
    name: routine?.name || '',
    style: voiceStyle || 'plain',
    lang: lang || 'en',
    ex: (routine?.ex || []).map(e => [e?.id, e?.sets, e?.reps, e?.repsMin, e?.repsMax, e?.sec, e?.prog])
  });
  let h = 2166136261;
  for (let i = 0; i < sig.length; i++) {
    h ^= sig.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}
