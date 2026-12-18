// Only the three pre-existing, individually matched 30 fps encodes from the Your Move
// rows in catalogue/demos/NOTICE.md. No name matching or propagation to similar lifts.
const pilot = new Map([
  ['0025', 'Barbell_bench_press'],
  ['0043', 'Barbell_back_squat'],
  ['1873', 'Leg_extension'],
])
export const hasPilot = id => pilot.has(id)

export function pilotClip(id, clip) {
  return pilot.has(id) && clip?.f === 'files/video-' + id + '.mp4' &&
    clip.poster === 'files/video-' + id + '.webp' && clip.w === 720 && clip.h === 1280 &&
    clip.license === 'CC-BY-SA-4.0' && clip.author === 'Your Move' &&
    clip.source === 'https://commons.wikimedia.org/wiki/File:' + pilot.get(id) + '_exercise_demonstration.webm'
}
