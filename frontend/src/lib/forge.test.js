import {expect,it} from 'vitest'
import {stations, filmPosition, allowFilm} from './forge.js'
it('honors optional modules',()=>{
  expect(stations(false,false).flatMap(s=>s.links)).not.toContain('/coach')
  expect(stations(true,true).flatMap(s=>s.links)).toEqual(expect.arrayContaining(['/coach','/checkin']))
  expect(stations(false,false).flatMap(s=>s.links)).not.toContain('/checkin')
})
it('keeps the overhead frame and clamps overscroll',()=>{
  expect(filmPosition(-1)).toBe(0)
  expect(filmPosition(1.2)).toBe(1)
  expect(filmPosition(.35)).toBe(.35)
})
it('avoids media during training or constrained playback',()=>{
  expect(allowFilm(false,false,false,false)).toBe(true)
  for(let i=0;i<4;i++)expect(allowFilm(...[0,1,2,3].map(x=>x===i))).toBe(false)
})