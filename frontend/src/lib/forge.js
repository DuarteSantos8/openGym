export const filmPosition = p => Math.min(1, Math.max(0, p))
export const allowFilm = (active, reduce, save, disabled) => !(active || reduce || save || disabled)
// There is no Coach station: the AI Coach is gone from the app (PR #287), so /coach is not a
// route any more. A station whose action leads to a route that does not exist is a dead end,
// so the station list takes no Coach argument at all: nothing can bring it back.
export function stations(checkin) {
  return [
    { name: 'Overview', frame: 0, links: ['/plan','/history'] },
    { name: 'Strength', frame: .36, links: ['/library','/plan'] },
    { name: 'Rep Buddy', frame: .5, links: ['/tools?repbuddy=1','/tools'] },
    { name: 'Recovery', frame: .66, links: checkin ? ['/muscles','/checkin'] : ['/muscles'] },
    { name: 'Progress', frame: .84, links: ['/stats','/history'] },
    { name: 'Gym floor', frame: 1, links: ['/library','/tools','/stats'] },
  ]
}