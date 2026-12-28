#!/usr/bin/env node
// Writes the Garmin watch app's strings (garmin/resources*/strings/strings.xml) in every language
// both the app and Connect IQ speak. Nothing is translated twice: the watch says what the Wear OS
// watch says (android/wear/src/main/res/values*/strings.xml, itself made from the app's packs and
// the Apple Watch's strings by wear-strings.mjs), two more words come from the app's own packs,
// and the phrases only this watch says are below. Run it after changing any of them, and
// commit what it writes:
//
//   node frontend/garmin/garmin-strings.mjs
//
// That is 21 of the app's 24 languages: Connect IQ has no Hindi, Bengali or Persian, and one
// Portuguese (the app's pt, which pt-BR builds on).
// A watch set to one of those, or to any language not here, gets English.
//
// Copy tone (CONTRIBUTING.md): plain, human, a bit witty, never an em dash.
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const frontend = join(here, '..')
const wearRes = join(frontend, 'android', 'wear', 'src', 'main', 'res')

// Connect IQ language → [Wear OS values folder, app pack].
const LANGS = {
  eng: ['values', null], deu: ['values-de', 'de'], fre: ['values-fr', 'fr'], spa: ['values-es', 'es'],
  ita: ['values-it', 'it'], por: ['values-pt', 'pt'], pol: ['values-pl', 'pl'], hun: ['values-hu', 'hu'],
  tur: ['values-tr', 'tr'], rus: ['values-ru', 'ru'], ukr: ['values-uk', 'uk'], ara: ['values-ar', 'ar'],
  tha: ['values-th', 'th'], kor: ['values-ko', 'ko'], swe: ['values-sv', 'sv'], zhs: ['values-zh', 'zh'],
  zht: ['values-zh-rTW', 'zh-TW'], ces: ['values-cs', 'cs'], ind: ['values-id', 'id'], lit: ['values-lt', 'lt'], dan: ['values-da', 'da'], fin: ['values-fi', 'fi'],
  vie: ['values-vi', 'vi'],
}

// The Wear OS strings this watch uses (the 1.4.5 redesign's words: Wear OS took them from the
// Apple Watch's translations, with "phone" for "iPhone").
const FROM_WEAR = [
  'done', 'skip', 'skip_set', 'rest', 'today', 'start_workout', 'quick_start', 'routines',
  'finish_workout', 'finish_workout_q', 'finish_and_save', 'discard_workout', 'continue_workout', 'workout_saved',
  'ended_on_phone', 'set_of', 'sets', 'volume', 'time', 'heart_rate', 'warmup', 'left', 'right',
  'superset', 'weight', 'reps', 'hold', 'not_synced', 'rest_day', 'start_on_phone',
  'workout', 'last_time', 'log_on_phone', 'all_sets_done', 'exercises', 'all_synced', 'waiting_sync', 'go',
  'up_next', 'up_next_set', 'overview', 'how_hard', 'effort', 'save', 'previous_set', 'next_set_btn',
  'hold_to_finish', 'no_set_for', 'start_hold', 'stop', 'cancel', 'phone_out_of_reach', 'edit', 'hr_avg_max', 'sets_of', 'no_workout', 'still_training', 'left_gym', 'keep_going',
]
// resource name → [Wear OS name] or the app's key.
const RENAMED = { discard_q: 'discard_workout_q' }
const FROM_APP = { next_exercise: 'Next exercise', paused: 'Paused' }

// Only this watch says these.
const OWN = {
  // Wear OS says "openGym Beta" while it is one; the Garmin app is plain openGym.
  app_name: Object.fromEntries(Object.keys(LANGS).map(l => [l, 'openGym'])),
  // The menu's way to the page beside the set on watches without touch.
  metrics: {
    eng: 'Metrics', deu: 'Werte', fre: 'Mesures', spa: 'Métricas', ita: 'Metriche', por: 'Métricas', pol: 'Pomiary',
    hun: 'Adatok', tur: 'Ölçümler', rus: 'Показатели', ukr: 'Показники', ara: 'المقاييس', tha: 'ค่าวัด', kor: '측정값',
    swe: 'Mätvärden', zhs: '数据', zht: '數據', ces: 'Metriky', ind: 'Metrik', lit: 'Rodikliai', vie: 'Chỉ số',
  },
  // A Garmin that has never heard from the phone. The other watches say "open openGym on your
  // phone once"; here that is not enough: the Garmin link starts in Settings → Garmin (Android)
  // or with "Choose watches" there (iPhone), so the watch says where to go.
  open_phone_once: {
    eng: 'In openGym on your phone, open Settings, then Garmin.',
    deu: 'Öffne in openGym auf dem Handy die Einstellungen, dann Garmin.',
    fre: 'Dans openGym sur ton téléphone, ouvre Réglages, puis Garmin.',
    spa: 'En openGym en tu móvil, abre Ajustes y luego Garmin.',
    ita: 'In openGym sul telefono, apri Impostazioni, poi Garmin.',
    por: 'No openGym do telemóvel, abre Definições e depois Garmin.',
    pol: 'W openGym na telefonie otwórz Ustawienia, potem Garmin.',
    hun: 'A telefonodon az openGymben nyisd meg a Beállításokat, majd a Garmint.',
    tur: 'Telefonundaki openGym’de Ayarlar’ı, sonra Garmin’i aç.',
    rus: 'В openGym на телефоне откройте Настройки, затем Garmin.',
    ukr: 'В openGym на телефоні відкрий Налаштування, потім Garmin.',
    ara: 'في openGym على هاتفك، افتح الإعدادات ثم Garmin.',
    tha: 'ใน openGym บนโทรศัพท์ เปิดตั้งค่า แล้วเลือก Garmin',
    kor: '휴대폰의 openGym에서 설정, Garmin 순서로 열어 주세요.',
    swe: 'Öppna Inställningar och sedan Garmin i openGym på telefonen.',
    zhs: '在手机上的 openGym 里打开设置，再点 Garmin。', zht: '在手機上的 openGym 裡打開設定，再點 Garmin。',
    ces: 'V openGym na telefonu otevři Nastavení a pak Garmin.',
    ind: 'Di openGym di ponselmu, buka Pengaturan, lalu Garmin.',
    lit: 'Telefone atidaryk openGym, tada Nustatymai ir Garmin.',
    vie: 'Trong openGym trên điện thoại, mở Cài đặt rồi chọn Garmin.',
    dan: 'Åbn Indstillinger og derefter Garmin i openGym på telefonen.',
  },
  next_on_phone: {
    eng: 'Next exercise is on its way from your phone.', deu: 'Die nächste Übung kommt gleich vom Handy.',
    fre: 'Le prochain exercice arrive de ton téléphone.', spa: 'El siguiente ejercicio viene de camino desde tu móvil.',
    ita: 'Il prossimo esercizio sta arrivando dal telefono.', por: 'O próximo exercício vem a caminho do telemóvel.',
    pol: 'Następne ćwiczenie jest już w drodze z telefonu.', hun: 'A következő gyakorlat már úton van a telefonról.',
    tur: 'Sıradaki egzersiz telefonundan yolda.', rus: 'Следующее упражнение уже летит с телефона.',
    ukr: 'Наступна вправа вже летить з телефона.', ara: 'التمرين التالي في الطريق من هاتفك.',
    tha: 'ท่าถัดไปกำลังมาจากโทรศัพท์', kor: '다음 운동이 휴대폰에서 오는 중이에요.',
    swe: 'Nästa övning är på väg från telefonen.', zhs: '下一个动作正从手机赶来。', zht: '下一個動作正從手機趕來。',
    ces: 'Další cvik je na cestě z telefonu.', ind: 'Latihan berikutnya sedang dikirim dari ponselmu.',
    lit: 'Kitas pratimas jau keliauja iš telefono.', vie: 'Bài tập tiếp theo đang đến từ điện thoại.',
  },
  waiting_phone: {
    eng: 'Waiting for your phone. Open openGym there if it takes a while.',
    deu: 'Warte aufs Handy. Öffne dort openGym, falls es dauert.',
    fre: 'On attend ton téléphone. Ouvre openGym dessus si ça traîne.',
    spa: 'Esperando a tu móvil. Abre openGym allí si tarda.',
    ita: 'In attesa del telefono. Apri openGym lì se ci mette tanto.',
    por: 'À espera do telemóvel. Abre lá o openGym se demorar.',
    pol: 'Czekam na telefon. Otwórz tam openGym, jeśli to potrwa.',
    hun: 'Várok a telefonra. Ha sokáig tart, nyisd meg ott az openGymet.',
    tur: 'Telefonun bekleniyor. Uzun sürerse orada openGym’i aç.',
    rus: 'Ждём телефон. Если долго, откройте там openGym.',
    ukr: 'Чекаю на телефон. Якщо довго, відкрий там openGym.',
    ara: 'بانتظار هاتفك. افتح openGym عليه إذا تأخر.',
    tha: 'กำลังรอโทรศัพท์ ถ้านานไป ให้เปิด openGym บนโทรศัพท์',
    kor: '휴대폰을 기다리는 중이에요. 오래 걸리면 거기서 openGym을 열어 주세요.',
    swe: 'Väntar på telefonen. Öppna openGym där om det dröjer.',
    zhs: '正在等手机。太久的话，在手机上打开 openGym。', zht: '正在等手機。太久的話，在手機上打開 openGym。',
    ces: 'Čekám na telefon. Když to trvá, otevři tam openGym.', ind: 'Menunggu ponselmu. Buka openGym di sana kalau lama.',
    lit: 'Laukiu telefono. Jei ilgai, atidaryk ten openGym.', vie: 'Đang chờ điện thoại. Mở openGym trên đó nếu lâu quá.',
  },
  // After WAIT_MS on the wait screen: the phone did not answer. Retry asks it again (a fresh
  // hello), Cancel drops the half-started workout and goes back to the start screen.
  waiting_phone_late: {
    eng: 'No answer from your phone. Open openGym there, then retry.',
    deu: 'Keine Antwort vom Handy. Öffne dort openGym und versuch es dann nochmal.',
    fre: 'Pas de réponse du téléphone. Ouvre openGym dessus, puis réessaie.',
    spa: 'Sin respuesta del móvil. Abre openGym allí y vuelve a intentarlo.',
    ita: 'Nessuna risposta dal telefono. Apri openGym lì e riprova.',
    por: 'Sem resposta do telemóvel. Abre lá o openGym e tenta de novo.',
    pol: 'Brak odpowiedzi z telefonu. Otwórz tam openGym i spróbuj ponownie.',
    hun: 'Nincs válasz a telefontól. Nyisd meg ott az openGymet, majd próbáld újra.',
    tur: 'Telefondan yanıt yok. Orada openGym’i aç, sonra tekrar dene.',
    rus: 'Телефон не отвечает. Откройте там openGym и повторите.',
    ukr: 'Телефон не відповідає. Відкрий там openGym і повтори.',
    ara: 'لا رد من هاتفك. افتح openGym عليه ثم أعد المحاولة.',
    tha: 'ไม่มีการตอบกลับจากโทรศัพท์ เปิด openGym บนโทรศัพท์ แล้วลองอีกครั้ง',
    kor: '휴대폰 응답이 없어요. 거기서 openGym을 연 뒤 다시 시도해 주세요.',
    swe: 'Inget svar från telefonen. Öppna openGym där och försök igen.',
    zhs: '手机没有回应。在手机上打开 openGym，然后重试。', zht: '手機沒有回應。在手機上打開 openGym，然後重試。',
    ces: 'Telefon neodpovídá. Otevři tam openGym a zkus to znovu.', ind: 'Ponsel tidak menjawab. Buka openGym di sana, lalu coba lagi.',
    lit: 'Telefonas neatsako. Atidaryk ten openGym ir bandyk dar kartą.', vie: 'Điện thoại không trả lời. Mở openGym trên đó rồi thử lại.',
  },
  record_gc: {
    eng: 'Also save to Garmin Connect', deu: 'Auch in Garmin Connect speichern', fre: 'Enregistrer aussi dans Garmin Connect',
    spa: 'Guardar también en Garmin Connect', ita: 'Salva anche in Garmin Connect', por: 'Guardar também no Garmin Connect',
    pol: 'Zapisuj też w Garmin Connect', hun: 'Mentés a Garmin Connectbe is', tur: 'Garmin Connect’e de kaydet',
    rus: 'Сохранять и в Garmin Connect', ukr: 'Зберігати й у Garmin Connect', ara: 'احفظ في Garmin Connect أيضًا',
    tha: 'บันทึกลง Garmin Connect ด้วย', kor: 'Garmin Connect에도 저장', swe: 'Spara även i Garmin Connect',
    zhs: '同时保存到 Garmin Connect', zht: '同時儲存到 Garmin Connect',
    ces: 'Ukládat i do Garmin Connect', ind: 'Simpan juga ke Garmin Connect', lit: 'Išsaugoti ir Garmin Connect',
    vie: 'Lưu cả vào Garmin Connect',
  },
  // The button on the wait screen once the phone did not answer: the shared word from the app.
  retry: {
    eng: 'Retry', deu: 'Nochmal versuchen', fre: 'Réessayer', spa: 'Reintentar', ita: 'Riprova', por: 'Tentar de novo',
    pol: 'Ponów', hun: 'Újra', tur: 'Tekrar dene', rus: 'Повторить', ukr: 'Повторити', ara: 'إعادة المحاولة',
    tha: 'ลองอีกครั้ง', kor: '다시 시도', swe: 'Försök igen', zhs: '重试', zht: '重試', ces: 'Zkusit znovu',
    ind: 'Coba lagi', lit: 'Pakartoti', vie: 'Thử lại',
  },
}

// Danish (#1039).
for (const [k, v] of Object.entries({"metrics": "Målinger", "next_on_phone": "Næste øvelse er på vej fra telefonen.", "waiting_phone": "Venter på telefonen. Åbn openGym der, hvis det tager lidt tid.", "waiting_phone_late": "Intet svar fra telefonen. Åbn openGym der, og prøv igen.", "retry": "Prøv igen", "record_gc": "Gem også i Garmin Connect"})) OWN[k].dan = v

// Finnish: the lines only this watch says (translated with Gemini, reviewed by a native speaker).
for (const [k, v] of Object.entries({"app_name":"openGym","metrics":"Mittarit","open_phone_once":"Avaa puhelimen openGymissä Asetukset ja Garmin.","next_on_phone":"Seuraava liike on tulossa puhelimesta.","waiting_phone":"Odotetaan puhelinta. Avaa openGym siellä, jos kestää.","waiting_phone_late":"Puhelin ei vastaa. Avaa openGym siellä ja yritä uudelleen.","retry":"Yritä uudelleen","record_gc":"Tallenna myös Garmin Connectiin"})) OWN[k].fin = v

/* ---------- reading the sources ---------- */

// Android's escaping undone, XML entities kept as they are (they go back into XML).
const unescapeAndroid = s => s.replace(/\\'/g, "'").replace(/\\"/g, '"').replace(/\\@/g, '@').replace(/\\\?/g, '?').replace(/\\\\/g, '\\')
function readWear (folder) {
  const out = {}
  const xml = readFileSync(join(wearRes, folder, 'strings.xml'), 'utf8')
  for (const m of xml.matchAll(/<string name="([a-z0-9_]+)">([\s\S]*?)<\/string>/g)) out[m[1]] = unescapeAndroid(m[2])
  return out
}
const loadPack = async lang => (await import(pathToFileURL(join(frontend, 'src', 'locales', `${lang}.js`)).href)).default
const xmlEscape = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// Android's "%1$s" and "%2$d" → Monkey C's Lang.format "$1$" and "$2$".
const ciqFormat = s => s.replace(/%(\d)\$[sd]/g, '$$$1$$')

function check (lang, name, value) {
  if (value == null || value === '') throw new Error(`${lang} ${name}: missing`)
  if (/—/.test(value)) throw new Error(`${lang} ${name}: no em dashes in app copy`)
  if (/%\d?\$?[sd@]/.test(value)) throw new Error(`${lang} ${name}: a placeholder Monkey C cannot fill: ${value}`)
  return value
}

/* ---------- writing ---------- */

for (const [lang, [folder, pack]] of Object.entries(LANGS)) {
  const wear = readWear(folder)
  const base = lang === 'eng' ? wear : readWear('values')
  const app = pack ? await loadPack(pack) : {}
  const strings = {}
  for (const k of FROM_WEAR) strings[k] = check(lang, k, ciqFormat(wear[k] ?? base[k]))
  for (const [k, from] of Object.entries(RENAMED)) strings[k] = check(lang, k, ciqFormat(wear[from] ?? base[from]))
  for (const [k, key] of Object.entries(FROM_APP)) strings[k] = check(lang, k, xmlEscape(app[key] || key))
  for (const [k, by] of Object.entries(OWN)) strings[k] = check(lang, k, xmlEscape(by[lang]))
  const dir = join(here, lang === 'eng' ? 'resources' : `resources-${lang}`, 'strings')
  mkdirSync(dir, { recursive: true })
  const body = Object.keys(strings).sort().map(k => `    <string id="${k}">${strings[k]}</string>`).join('\n')
  writeFileSync(join(dir, 'strings.xml'), `<!-- openGym on Garmin, ${lang}. Written by frontend/garmin/garmin-strings.mjs: change that, not this. -->
<strings>
${body}
</strings>
`)
}
console.log(`garmin strings: ${Object.keys(LANGS).length} languages`)
