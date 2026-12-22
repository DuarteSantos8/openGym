// N23 step 7: a read-only SQLite reader written from the public file format
// (sqlite.org/fileformat2.html), for the Health Connect and Gadgetbridge exports (decision D14).
// Every database here is written by real SQLite (node:sqlite), so the reader is checked against
// the engine, not against my reading of the spec.
import { describe, it, expect, afterAll } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openSqlite, isSqlite } from './sqlite-read.js'

const dir = mkdtempSync(join(tmpdir(), 'og-sqlite-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
let n = 0
// Build a database with real SQLite and hand back its bytes. `pre` runs before any table exists
// (page size, text encoding); `fill` gets the open database. A fill with many inserts puts them in one
// transaction: outside one, SQLite commits and syncs to disk for every row, and on a slow or busy
// disk that wait alone outgrew the test timeout.
const makeDb = (fill, pre = '') => {
  const path = join(dir, `t${n++}.db`)
  const db = new DatabaseSync(path)
  if (pre) db.exec(pre)
  fill(db)
  db.close()
  return new Uint8Array(readFileSync(path))
}
const all = (db, name, cols) => [...db.rows(name, cols)]
const errCode = fn => { try { fn() } catch (e) { return e.code } return null }

describe('isSqlite / openSqlite', () => {
  it('knows a database by its header and refuses anything else', () => {
    const bytes = makeDb(db => db.exec('create table t(a)'))
    expect(isSqlite(bytes)).toBe(true)
    expect(isSqlite(new TextEncoder().encode('id,name\n1,x\n'))).toBe(false)
    expect(errCode(() => openSqlite(new TextEncoder().encode('not a database at all, sorry')))).toBe('notSqlite')
  })

  it('lists tables with their columns, and leaves out indexes and views', () => {
    const db = openSqlite(makeDb(d => d.exec(`
      create table steps (id integer primary key, start_time integer not null, "count" integer default 0);
      create index steps_t on steps(start_time);
      create view v as select * from steps;
      create table "My Table" ("first col" text, [b] integer, \`c\` real, constraint pk primary key ("first col"), unique (b));`)))
    expect(db.tableNames().sort()).toEqual(['My Table', 'steps'])
    expect(db.columns('steps')).toEqual(['id', 'start_time', 'count'])
    expect(db.columns('My Table')).toEqual(['first col', 'b', 'c'])
    expect(db.has('nope')).toBe(false)
  })
})

describe('rows', () => {
  it('reads every kind of stored value as SQLite stored it', () => {
    // SQL literals, not bound JS numbers: node:sqlite binds a number as a REAL, which would leave
    // the integer encodings untested. typeof() proves each is stored as SQLite was meant to.
    const vals = [['null', 'null'], ['zero', '0'], ['one', '1'], ['i8', '-100'], ['i16', '30000'], ['i24', '-8000000'],
      ['i32', '2000000000'], ['i48', '1731232800123'], ['neg48', '-1731232800123'], ['neg16', '-30000'], ['neg32', '-2000000000'], ['i64', String(2 ** 52 + 7)], ['neg64', String(-(2 ** 50) - 3)],
      ['real', '72.125'], ['negreal', '-0.5'], ['text', "'Läufe 🏃 ok'"], ['empty', "''"], ['blob', "x'0001feff'"]]
    const bytes = makeDb(d => {
      d.exec('create table v (k text, x)')
      for (const [k, v] of vals) d.exec(`insert into v values ('${k}', ${v})`)
      const kinds = Object.fromEntries(d.prepare('select k, typeof(x) t from v').all().map(r => [r.k, r.t]))
      expect(kinds).toMatchObject({ zero: 'integer', i24: 'integer', i64: 'integer', real: 'real', blob: 'blob' })
    })
    const got = Object.fromEntries(all(openSqlite(bytes), 'v').map(r => [r.k, r.x]))
    expect(got).toEqual({
      null: null, zero: 0, one: 1, i8: -100, i16: 30000, i24: -8000000, i32: 2000000000,
      i48: 1731232800123, neg48: -1731232800123, neg16: -30000, neg32: -2000000000, i64: 2 ** 52 + 7, neg64: -(2 ** 50) - 3, real: 72.125, negreal: -0.5,
      text: 'Läufe 🏃 ok', empty: '', blob: new Uint8Array([0, 1, 254, 255]),
    })
  })

  it('gives an INTEGER PRIMARY KEY column its row id', () => {
    const db = openSqlite(makeDb(d => d.exec(`
      create table a (_id integer primary key autoincrement, name text);
      insert into a (name) values ('x'), ('y');
      create table b (id integer, name text, primary key (id));
      insert into b values (40, 'p');`)))
    expect(all(db, 'a')).toEqual([{ _id: 1, name: 'x' }, { _id: 2, name: 'y' }])
    expect(all(db, 'b')).toEqual([{ id: 40, name: 'p' }])
  })

  it('walks a deep tree of small pages and returns every row once, in row id order', () => {
    const N = 6000
    const db = openSqlite(makeDb(d => {
      d.exec('create table s (t integer, steps integer, hr integer)')
      d.exec('begin')
      const ins = d.prepare('insert into s values (?, ?, ?)')
      for (let i = 0; i < N; i++) ins.run(1731000000 + i * 60, i % 97, i % 2 ? null : 60 + (i % 40))
      d.exec('commit')
      d.exec('delete from s where t % 7 = 0') // leaves gaps and freelist pages behind
    }, 'pragma page_size = 512'))
    const rows = all(db, 's')
    const want = []
    for (let i = 0; i < N; i++) if ((1731000000 + i * 60) % 7) want.push(1731000000 + i * 60)
    expect(rows.map(r => r.t)).toEqual(want)
    expect(rows.reduce((s, r) => s + r.steps, 0)).toBe(want.reduce((s, t) => s + ((t - 1731000000) / 60) % 97, 0))
  })

  it('follows overflow pages for values bigger than a page', () => {
    const long = Array.from({ length: 3000 }, (_, i) => String.fromCharCode(65 + (i % 26))).join('') + ' é'
    const blob = Uint8Array.from({ length: 9000 }, (_, i) => (i * 7) & 255)
    const db = openSqlite(makeDb(d => {
      d.exec('create table o (a text, b blob, c integer)')
      d.prepare('insert into o values (?, ?, ?)').run(long, blob, 5)
      d.prepare('insert into o values (?, ?, ?)').run('short', null, 6)
    }, 'pragma page_size = 512'))
    const [r1, r2] = all(db, 'o')
    expect(r1.a).toBe(long)
    expect(r1.b).toEqual(blob)
    expect(r1.c).toBe(5)
    expect(r2).toEqual({ a: 'short', b: null, c: 6 })
  })

  it('splits every payload size between page and overflow as SQLite does', () => {
    // On 512-byte pages the part kept on the page changes rule for some sizes; 600 sizes in a row
    // cover every case of it.
    const sizes = Array.from({ length: 600 }, (_, i) => 440 + i)
    const db = openSqlite(makeDb(d => {
      d.exec('create table b (n integer, x blob)')
      d.exec('begin')
      for (const len of sizes) d.exec(`insert into b values (${len}, randomblob(${len}))`)
      d.exec(`create table h (n integer, hex text)`)
      d.exec('insert into h select n, hex(x) from b')
      d.exec('commit')
    }, 'pragma page_size = 512'))
    const hex = new Map([...db.rows('h')].map(r => [r.n, r.hex]))
    const toHex = u => Array.from(u, b => b.toString(16).padStart(2, '0')).join('').toUpperCase()
    for (const r of db.rows('b')) {
      expect(r.x.length).toBe(r.n)
      expect(toHex(r.x)).toBe(hex.get(r.n))
    }
  })

  it('reads a column added later as empty in the rows written before it', () => {
    const db = openSqlite(makeDb(d => d.exec(`
      create table w (d text);
      insert into w values ('2026-11-01');
      alter table w add column kg real;
      insert into w values ('2026-11-02', 80.5);`)))
    expect(all(db, 'w')).toEqual([{ d: '2026-11-01', kg: null }, { d: '2026-11-02', kg: 80.5 }])
  })

  it('reads a database stored as UTF-16', () => {
    for (const enc of ['UTF-16le', 'UTF-16be']) {
      const db = openSqlite(makeDb(d => d.exec(`create table t (name text); insert into t values ('Ruhepuls ♥');`), `pragma encoding = '${enc}'`))
      expect(db.columns('t')).toEqual(['name'])
      expect(all(db, 't')).toEqual([{ name: 'Ruhepuls ♥' }])
    }
  })

  it('reads only the columns asked for', () => {
    const db = openSqlite(makeDb(d => d.exec(`create table t (a, b, c); insert into t values (1, 'x', 2.5);`)))
    expect(all(db, 't', ['c', 'a'])).toEqual([{ c: 2.5, a: 1 }])
    expect(all(db, 't', ['a', 'missing'])).toEqual([{ a: 1, missing: undefined }])
  })

  it('says so for a table that is not there', () => {
    const db = openSqlite(makeDb(d => d.exec('create table k (a)')))
    expect(errCode(() => all(db, 'nope'))).toBe('noTable')
  })

  // Gadgetbridge (greenDAO) keys its sample tables on (TIMESTAMP, DEVICE_ID), and greenDAO makes
  // every table with a two-column key WITHOUT ROWID: stored as an index b-tree, whose inner pages
  // hold rows too, with the key columns first in the record.
  it('reads a WITHOUT ROWID table, every row once, as SQLite returns it', () => {
    const N = 5000
    let want
    const bytes = makeDb(d => {
      d.exec(`CREATE TABLE "MI_BAND_ACTIVITY_SAMPLE" ("TIMESTAMP" INTEGER NOT NULL ,"DEVICE_ID" INTEGER NOT NULL ,"USER_ID" INTEGER NOT NULL ,"RAW_INTENSITY" INTEGER NOT NULL ,"STEPS" INTEGER NOT NULL ,"RAW_KIND" INTEGER NOT NULL ,"HEART_RATE" INTEGER NOT NULL ,PRIMARY KEY ("TIMESTAMP" ,"DEVICE_ID" ) ON CONFLICT REPLACE) WITHOUT ROWID;`)
      d.exec('begin')
      for (let i = 0; i < N; i++) d.exec(`insert into MI_BAND_ACTIVITY_SAMPLE values (${1731000000 + (i >> 1) * 60}, ${1 + (i & 1)}, 1, ${i % 255}, ${i % 120}, ${i % 7}, ${i % 3 ? 60 + (i % 50) : -1})`)
      d.exec('commit')
      want = d.prepare('select * from MI_BAND_ACTIVITY_SAMPLE').all().map(r => ({ ...r }))
    }, 'pragma page_size = 512')
    const got = all(openSqlite(bytes), 'MI_BAND_ACTIVITY_SAMPLE')
    expect(got.length).toBe(N)
    expect(got).toEqual(want)
  })

  it('puts the columns of a WITHOUT ROWID table back in their declared order', () => {
    // Text from 90 to 1286 bytes: on 512-byte pages that crosses every rule for how much of an
    // index entry stays on the page.
    let want
    const bytes = makeDb(d => {
      d.exec('create table k (a integer, b text, c integer, primary key (c, a)) without rowid')
      d.exec('begin')
      for (let i = 0; i < 300; i++) d.exec(`insert into k values (${i}, '${String(i).padEnd(90 + i * 4, '.')}', ${i % 10})`)
      d.exec('commit')
      want = d.prepare('select * from k').all().map(r => ({ ...r }))
    }, 'pragma page_size = 512')
    const db = openSqlite(bytes)
    expect(db.columns('k')).toEqual(['a', 'b', 'c'])
    expect(all(db, 'k')).toEqual(want)
    expect(all(db, 'k', ['b', 'c']).map(r => r.b)).toEqual(want.map(r => r.b))
  })

  it('stops with an error on a cut-off or damaged file instead of looping', () => {
    const bytes = makeDb(d => {
      d.exec('create table s (t integer, x text)')
      const ins = d.prepare('insert into s values (?, ?)')
      d.exec('begin')
      for (let i = 0; i < 400; i++) ins.run(i, 'row ' + i)
      d.exec('commit')
    }, 'pragma page_size = 512')
    expect(errCode(() => all(openSqlite(bytes.slice(0, 1800)), 's'))).toBe('corrupt')
    // Point the table's root page at itself through its right-most child: a cycle.
    const db = openSqlite(bytes)
    const root = db.rootPage('s')
    const cyc = bytes.slice()
    const at = (root - 1) * 512
    expect(cyc[at]).toBe(5) // an interior table page
    new DataView(cyc.buffer).setUint32(at + 8, root)
    expect(errCode(() => all(openSqlite(cyc), 's'))).toBe('corrupt')
  })
})
