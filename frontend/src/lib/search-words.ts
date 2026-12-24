// What people type for the main lifts in their own language, read as the words the catalogue uses
// (1.4.9). The translated names spell each exercise one way; at the gym it goes by another: "KH" and
// "LH" in German, "supino reto", "rowing barre", "턱걸이". lib/exercises.ts searches for both, what
// was typed and what it stands for, and an exercise called just what was typed stays in front.
//
// One line per meaning: `what is typed | another way = catalogue words`. Case and accents do not
// matter. The English side goes through the English short forms and ranking, so "deadlift" there is
// enough to put the barbell deadlift first. `^` marks a word that only counts as the whole search:
// "terra" alone is the deadlift, inside a longer search it is the floor.
//
// Nobody who speaks them natively has checked these lists except the German one.
const WORDS: Record<string, string> = {
  de: `
    kh = dumbbell
    lh = barbell
    kh rudern = dumbbell row
    lh rudern = barbell row
    sz | sz stange | sz hantel = ez barbell
    kniebeuge | kniebeugen = squat
    frontkniebeuge | frontkniebeugen = front squat
    flachbank | flachbankdrücken = bench press
    schrägbank = incline bench press
    seitheben | seitenheben = lateral raise
    frontheben = front raise
    latziehen | lat ziehen = lat pulldown
    beinbeuger = leg curl
    beinstrecker = leg extension
    beinheben = leg raise
    rückenstrecker = back extension
    rudergerät = rowing machine
    laufband = treadmill
    crosstrainer = elliptical
    ^fahrrad | ergometer = stationary bike
    butterfly = pec deck
    butterfly reverse | reverse butterfly = reverse pec deck
    hüftstoß | hüftstoss | hüftstöße = hip thrust
    überzug | überzüge = pullover
    trizepsdrücken = triceps pushdown
    bizepscurl | bizepscurls | bizeps curls = biceps curl
    hammercurls = hammer curl
    schulterheben | nackenheben = shrug
    bauchpresse = crunch
    po | hintern = glutes`,
  fr: `
    dc = bench press
    sdt = deadlift
    ^rowing | rowing barre | rowing à la barre = barbell row
    rowing haltère | rowing haltères = dumbbell row
    rowing un bras | rowing unilatéral = one arm row
    rowing buste penché = bent over row
    tirage poitrine = lat pulldown
    développé incliné = incline bench press
    ^presse | presse à cuisse | presse à cuisses = leg press
    gainage = plank
    abdos = abs
    écarté couché | écartés couchés | ^écartés = chest fly
    oiseau = reverse fly
    curl marteau | curls marteau = hammer curl
    barre au front = skull crusher
    haussement d'épaules | haussements d'épaules = shrug
    tapis de course = treadmill
    vélo | vélo d'appartement = stationary bike
    rameur = rowing machine
    corde à sauter = jump rope
    mollets = calf raise
    fessiers = glutes`,
  es: `
    sentadilla | sentadillas = squat
    press banca | press pecho | press de pecho | press plano | ^banca = bench press
    press inclinado = incline bench press
    lagartija | lagartijas = push up
    jalón al pecho | jalones al pecho | polea al pecho | jalón dorsal = lat pulldown
    desplante | desplantes | estocada | estocadas = lunge
    vuelos laterales | elevación lateral = lateral raise
    remo a una mano | remo unilateral = one arm row
    ^remo = row
    prensa = leg press
    extensión de cuádriceps | extensiones de cuádriceps = leg extension
    curl predicador = preacher curl
    encogimientos | encogimiento de hombros = shrug
    plancha = plank
    pantorrilla | pantorrillas | gemelo | gemelos = calf raise
    empuje de caderas = hip thrust
    cruce de poleas = cable crossover
    caminadora | trotadora | cinta de correr = treadmill
    ^bicicleta = stationary bike
    saltar la cuerda | saltar cuerda | comba = jump rope`,
  ca: `
    esquat | esquats | sentadilla = squat
    press banca | ^banca = bench press
    premsa = leg press
    estocades = lunge
    planxa = plank
    ^rem = row
    jaló al pit | politja al pit = lat pulldown
    elevació lateral = lateral raise
    bessó | bessons = calf raise
    abdominals = crunch
    encongiments = shrug
    cinta de córrer = treadmill
    ^bicicleta = stationary bike`,
  pt: `
    supino reto | supino plano | ^supino = bench press
    agachamento | agachamentos = squat
    agachamento livre = back squat
    agachamento búlgaro = bulgarian split squat
    levantamento terra | peso morto | ^terra = deadlift
    rosca direta = barbell curl
    rosca martelo = hammer curl
    rosca scott = preacher curl
    puxada alta | puxada frontal | puxada na frente | pulley frente | puxador = lat pulldown
    remada unilateral | remada serrote | serrote = one arm row
    remada baixa = seated row
    ^remada = row
    barra fixa | elevações na barra = pull up
    flexão de braço | flexões de braço = push up
    elevação lateral | elevações laterais = lateral raise
    desenvolvimento = shoulder press
    cadeira extensora = leg extension
    mesa flexora = lying leg curl
    cadeira flexora = seated leg curl
    cadeira abdutora = abduction
    cadeira adutora = adduction
    panturrilha | panturrilhas | gémeos = calf raise
    crucifixo = chest fly
    voador | peck deck = pec deck
    tríceps corda = rope pushdown
    tríceps testa = skull crusher
    prancha = plank
    abdominais = crunch
    passada | passadas | avanço | avanços = lunge
    encolhimento | encolhimentos = shrug
    elevação pélvica = hip thrust
    paralelas = dip
    esteira | passadeira = treadmill
    ^bicicleta = stationary bike
    pular corda | saltar à corda = jump rope`,
  it: `
    ^panca | distensioni su panca = bench press
    ^stacco | ^stacchi = deadlift
    stacco rumeno | stacchi rumeni = romanian deadlift
    flessioni = push up
    trazione | trazioni = pull up
    alzata laterale | alzate laterali = lateral raise
    lento avanti = military press
    ^rematore | rematore bilanciere = barbell row
    rematore manubrio = dumbbell row
    spinte manubri | spinte con manubri = dumbbell bench press
    ^croci | croci manubri | croci con manubri = chest fly
    ^pressa = leg press
    pulley | pulley basso = seated row
    polpacci | polpaccio = calf raise
    addominali = abs
    curl a martello = hammer curl
    parallele = dip
    scrollate = shrug
    cyclette = stationary bike
    tapis roulant = treadmill
    vogatore = rowing machine
    salto con la corda = jump rope`,
  sv: `
    knäböj | benböj = squat
    räckhäv | räckhävar = pull up
    utfall = lunge
    latsdrag = lat pulldown
    stångrodd = barbell row
    hantelrodd = dumbbell row
    ^rodd = row
    planka = plank
    tåhäv | tåhävningar = calf raise
    vader = calf raise
    ^mage | magen = abs
    rumpa = glutes
    ryggresning | ryggresningar = back extension
    sidolyft = lateral raise
    löpband = treadmill
    motionscykel = stationary bike
    roddmaskin = rowing machine
    hopprep = jump rope`,
  da: `
    knæbøjning | knæbøjninger = squat
    ^bænk = bench press
    armstrækning | armstrækninger = push up
    kropshævning | kropshævninger = pull up
    udfald = lunge
    træk til bryst | lat træk = lat pulldown
    ^roning = row
    planke = plank
    tåhævning | tåhævninger | lægge = calf raise
    mavebøjning | mavebøjninger = crunch
    ^mave = abs
    balder | numse = glutes
    sideløft = lateral raise
    løbebånd = treadmill
    motionscykel = stationary bike
    romaskine = rowing machine
    sjippetov = jump rope`,
  fi: `
    kyykky | kyykyt | jalkakyykky | jalkakyykyt = squat
    ^penkki = bench press
    leuanvedot = pull up
    punnerrukset | etunojapunnerrus | etunojapunnerrukset = push up
    vipunosto | vipunostot | sivuvipunosto | sivuvipunostot = lateral raise
    ylätalja = lat pulldown
    alatalja = seated row
    ^soutu = row
    askelkyykky | askelkyykyt = lunge
    pohkeet = calf raise
    vatsat | vatsalihakset = abs
    istumaannousu | istumaannousut = sit up
    pakarat = glutes
    ojentajat = triceps
    hauis = biceps
    dippi | dipit = dip
    juoksumatto = treadmill
    kuntopyörä = stationary bike
    soutulaite = rowing machine
    hyppynaru = jump rope`,
  hu: `
    guggolás | guggolások = squat
    fekve nyomás = bench press
    oldalra emelés | oldalemelés = lateral raise
    vállból nyomás = shoulder press
    mellhez húzás | lehúzás mellhez = lat pulldown
    ^evezés = row
    lábtoló | lábtológép = leg press
    combhajlítás = leg curl
    combfeszítés = leg extension
    vádli = calf raise
    ^bicepsz | bicepszezés = biceps curl
    alkartámasz = plank
    felülés | felülések = sit up
    tárogatás = chest fly
    fenék = glutes
    kézisúlyzó | kézisúlyzós = dumbbell
    futópad = treadmill
    szobabicikli = stationary bike
    evezőgép = rowing machine
    ugrókötél = jump rope`,
  cs: `
    dřep | dřepy = squat
    benč | benčpres = bench press
    mrtvé tahy | ^mrtvola = deadlift
    tlak na ramena | tlaky na ramena = shoulder press
    ^bicák | bicepsové zdvihy = biceps curl
    lýtka = calf raise
    sed leh | sedy lehy = sit up
    břicho | břišáky = abs
    ^zadek | hýždě = glutes
    bradla = dip
    prkno = plank
    legpres | legpress = leg press
    stahování kladky | horní kladka = lat pulldown
    jednoručky | jednoručka = dumbbell
    běžecký pás = treadmill
    rotoped = stationary bike
    švihadlo = jump rope`,
  pl: `
    przysiad | przysiady = squat
    ławka skośna = incline bench press
    ^ławka | klata | wyciskanie na klatkę | wyciskanie na ławce | wyciskanie leżąc = bench press
    ^martwy | martwe ciągi = deadlift
    ^wiosłowanie | wiosło = row
    ^drążek | podciąganie na drążku = pull up
    wznosy bokiem | wznosy boczne | unoszenie bokiem = lateral raise
    ściąganie drążka = lat pulldown
    suwnica = leg press
    uginanie na biceps | ^biceps = biceps curl
    łydki = calf raise
    brzuszki = crunch
    ^brzuch = abs
    pośladki = glutes
    dipy | dipsy | poręcze = dip
    szrugsy = shrug
    deska = plank
    bieżnia = treadmill
    rowerek = stationary bike
    ergometr = rowing machine
    skakanka = jump rope`,
  lt: `
    pritūpimas | pritūpimai = squat
    štangos spaudimas | spaudimas gulint = bench press
    atsispaudimas | atsispaudimai = push up
    prisitraukimas | prisitraukimai = pull up
    mirties trauka = deadlift
    įtūpstas | įtūpstai = lunge
    kojų spaudimas = leg press
    pečių spaudimas = shoulder press
    irklavimas = row
    lenta = plank
    atsilenkimai | pilvo presas = crunch
    hantelis | hanteliai | hanteliais = dumbbell
    štanga = barbell
    bicepsas = biceps
    tricepsas = triceps
    blauzdos = calf raise
    sėdmenys = glutes
    bėgimo takelis = treadmill
    dviratis = stationary bike
    šokdynė = jump rope`,
  tr: `
    ölü kaldırma | ölü kaldırış = deadlift
    göğüs presi = bench press
    çömelme = squat
    sinav = push up
    yana açış | omuz yana açış = lateral raise
    omuz presi = shoulder press
    ^kürek | ^row = row
    lat çekiş = lat pulldown
    bacak presi | bacak pres = leg press
    mekik = crunch
    ^karın = abs
    kalça = glutes
    baldır = calf raise
    hamle = lunge
    dambil = dumbbell
    koşu bandı = treadmill
    ip atlama = jump rope`,
  ru: `
    приседание | приседания | присед = squat
    жим лежа = bench press
    ^становая = deadlift
    румынка = romanian deadlift
    тяга блока к груди | тяга верхнего блока к груди = lat pulldown
    тяга в наклоне = bent over row
    махи в стороны | разводка в стороны = lateral raise
    подъем на бицепс = biceps curl
    молотки = hammer curl
    жим стоя = military press
    ^пресс = abs
    икры = calf raise
    ягодицы = glutes
    ягодичный мост = hip thrust
    брусья = dip
    турник = pull up
    шраги = shrug
    беговая дорожка = treadmill
    велотренажер = stationary bike
    скакалка = jump rope`,
  uk: `
    присід | присідання = squat
    жим лежачи = bench press
    ^станова = deadlift
    тяга до грудей | тяга блока до грудей = lat pulldown
    тяга в нахилі = bent over row
    махи в сторони | махи гантелями = lateral raise
    підйом на біцепс = biceps curl
    жим стоячи = military press
    ^прес = abs
    литки = calf raise
    сідниці = glutes
    сідничний міст | сідничний місток = hip thrust
    бруси = dip
    турнік = pull up
    шраги = shrug
    бігова доріжка = treadmill
    велотренажер = stationary bike
    скакалка = jump rope`,
  ar: `
    سكوات | قرفصاء | القرفصاء | السكوات = squat
    بنش | ضغط صدر | ضغط الصدر = bench press
    رفعة مميتة | الرفعة المميتة | ديدليفت = deadlift
    العقلة = pull up
    تمرين الضغط | بوش اب = push up
    رفرفة جانبي | رفرفة جانبية = lateral raise
    ضغط كتف | ضغط الكتف = shoulder press
    سحب أمامي | سحب امامي | سحب ظهر = lat pulldown
    لانجز | طعن = lunge
    دمبلز | دامبل = dumbbell
    ^باي | ^بايسبس = biceps curl
    ^بلانك = plank
    ^بطن | معدة = abs
    سمانة = calf raise
    أرداف | مؤخرة = glutes
    مشاية | سير = treadmill
    نط الحبل = jump rope`,
  he: `
    סקוואט | סקוואטים | סקווט = squat
    לחיצת חזה = bench press
    דדליפט = deadlift
    מתח = pull up
    שכיבות סמיכה | שכיבות שמיכה | שכיבת סמיכה = push up
    חתירה = row
    הרחקה לצדדים | הרחקת כתפיים = lateral raise
    לחיצת כתפיים = shoulder press
    לחיצת רגליים = leg press
    פולי עליון = lat pulldown
    כפיפת מרפקים | כפיפות מרפקים = biceps curl
    פשיטת ברכיים = leg extension
    כפיפת ברכיים = leg curl
    מכרע | מכרעים | לאנג' = lunge
    פלאנק = plank
    כפיפות בטן = crunch
    בטן = abs
    תאומים = calf raise
    ישבן = glutes
    מקבילים = dip
    משקולת | משקולות | משקולות יד = dumbbell
    מוט = barbell
    הליכון = treadmill
    אופניים = stationary bike`,
  fa: `
    اسکات | اسکوات = squat
    لیفت = deadlift
    شنا سوئدی = push up
    ^زیربغل | ^زیر بغل = row
    لت | لت از جلو | زیربغل سیم کش = lat pulldown
    نشر از جانب | نشر جانب = lateral raise
    سرشانه | پرس سرشانه = shoulder press
    ^جلوبازو = biceps curl
    ^پشت بازو | پشتبازو = triceps extension
    پلانک = plank
    لانژ = lunge
    ساق پا = calf raise
    شکم = abs
    دراز نشست | درازنشست = sit up
    باسن = glutes
    تردمیل = treadmill
    دوچرخه = stationary bike
    طناب زدن = jump rope`,
  hi: `
    स्क्वाट | स्क्वैट | उठक बैठक = squat
    दंड | पुशअप = push up
    पुलअप = pull up
    बेंचप्रेस = bench press
    साइड रेज = lateral raise
    लैट पुलडाउन = lat pulldown
    डंबल | डम्बेल = dumbbell
    प्लांक = plank
    पेट = abs
    ट्रेडमिल = treadmill
    साइकिल = stationary bike
    रस्सी कूदना = jump rope`,
  bn: `
    স্কোয়াট = squat
    বুকডন | বুক ডন | পুশআপ = push up
    পুলআপ = pull up
    ডেডলিফ্ট = deadlift
    সাইড রেইজ = lateral raise
    ল্যাট পুলডাউন = lat pulldown
    ডাম্বল = dumbbell
    প্লাঙ্ক | প্ল্যাংক = plank
    পেট = abs
    ট্রেডমিল = treadmill
    সাইকেল = stationary bike
    দড়ি লাফ = jump rope`,
  id: `
    jongkok = squat
    tekan dada = bench press
    dumbel | dambel | barbel kecil = dumbbell
    barbel = barbell
    dayung = row
    angkat samping = lateral raise
    tekan bahu = shoulder press
    tarik lat = lat pulldown
    bisep = biceps
    trisep = triceps
    betis = calf raise
    bokong | pantat = glutes
    ^perut = abs
    papan = plank
    ^lari = running
    sepeda = stationary bike
    lompat tali = jump rope`,
  vi: `
    gánh tạ | gánh đùi = squat
    đẩy ngực | nằm đẩy ngực = bench press
    hít đất | chống đẩy = push up
    hít xà | kéo xà | xà đơn = pull up
    đẩy vai = shoulder press
    dang tay | nâng tạ ngang | bay vai = lateral raise
    cuốn tay trước | tay trước = biceps curl
    tay sau = triceps extension
    kéo xô | kéo lưng xô = lat pulldown
    chèo tạ = row
    đạp đùi | đạp chân = leg press
    chùng chân = lunge
    gập bụng = crunch
    ^bụng = abs
    ^mông = glutes
    bắp chân | nhón chân | nhón bắp chân = calf raise
    xà kép = dip
    tạ tay = dumbbell
    thanh đòn = barbell
    chạy bộ = running
    máy chạy bộ = treadmill
    nhảy dây = jump rope`,
  th: `
    สควอท | สควอต | สควอช = squat
    เบนเพรส | เบนช์เพลส = bench press
    เดดลิฟท์ | เดดลิฟ = deadlift
    ดึงข้อ | โหนบาร์ = pull up
    ดัมเบลล์ = dumbbell
    ยกข้าง = lateral raise
    แพลงก์ | แพลงค์ | แพลงกิ้ง = plank
    ซิทอัพ | ซิตอัพ = sit up
    ลู่วิ่ง = treadmill
    กระโดดเชือก = jump rope
    ^หน้าท้อง = abs
    ^ก้น = glutes
    ^น่อง = calf raise`,
  ja: `
    ^スクワット = squat
    ^ベンチ = bench press
    懸垂 | チンニング = pull up
    腕立て伏せ | 腕立て = push up
    腹筋 = crunch
    ラットプルダウン = lat pulldown
    アームカール = biceps curl
    ダンベルカール = dumbbell curl
    ワンハンドロウ | ワンハンドローイング = one arm row
    ベントオーバーロウ | ベントオーバーロー = bent over row
    ブルガリアンスクワット = bulgarian split squat
    チェストプレス = lever chest press
    お尻 = glutes
    ふくらはぎ = calf raise
    トレッドミル | ランニングマシン = treadmill
    エアロバイク = stationary bike
    縄跳び = jump rope`,
  ko: `
    ^벤치 | 벤치 프레스 = bench press
    ^스쿼트 | 스쾃 = squat
    ^데드 = deadlift
    턱걸이 = pull up
    푸쉬업 | 팔굽혀펴기 = push up
    윗몸일으키기 = sit up
    사레레 | 사이드 레터럴 레이즈 | 사이드레터럴레이즈 = lateral raise
    오버헤드프레스 | 오버헤드 프레스 = overhead press
    바벨로우 = barbell row
    덤벨로우 = dumbbell row
    덤벨컬 | ^이두 = biceps curl
    랫풀다운 = lat pulldown
    종아리 = calf raise
    복근 = abs
    엉덩이 = glutes
    러닝머신 | 런닝머신 = treadmill
    실내자전거 = stationary bike
    줄넘기 = jump rope`,
  zh: `
    ^深蹲 = squat
    平板卧推 | ^卧推 = bench press
    ^硬拉 = deadlift
    ^引体 = pull up
    ^划船 = row
    高位下拉 = lat pulldown
    肩推 | 推肩 = shoulder press
    侧平举 = lateral raise
    二头弯举 = biceps curl
    腿举 | 倒蹬 = leg press
    弓步蹲 | 箭步蹲 | ^弓步 = lunge
    仰卧起坐 = sit up
    平板支撑 = plank
    夹胸 = chest fly
    面拉 = face pull
    小腿 = calf raise
    保加利亚深蹲 = bulgarian split squat
    跑步机 = treadmill
    动感单车 = stationary bike
    划船机 = rowing machine
    跳绳 = jump rope`,
  'zh-TW': `
    ^深蹲 = squat
    平板臥推 | ^臥推 = bench press
    ^硬舉 = deadlift
    單槓 | ^引體 = pull up
    俯臥撐 = push up
    ^划船 = row
    高位下拉 | 滑輪下拉 = lat pulldown
    側平舉 = lateral raise
    二頭彎舉 = biceps curl
    腿推 = leg press
    弓箭步 | 弓步蹲 = lunge
    仰臥起坐 = sit up
    ^棒式 | 平板支撐 = plank
    夾胸 = chest fly
    面拉 = face pull
    小腿 = calf raise
    保加利亞深蹲 = bulgarian split squat
    跑步機 = treadmill
    飛輪 = stationary bike
    划船機 = rowing machine
    跳繩 = jump rope`,
}

// A plural (or for Italian the other number) as the form a name may have it in. English and Spanish
// drop their s in lib/exercises.ts already. Accents are gone by the time these run, so the German
// "Klimmzüge" is "klimmzuge" and only loses its e. A form counts only as a whole word of a name.
const ENDINGS: Record<string, [RegExp, string][]> = {
  de: [[/n$/, ''], [/en$/, ''], [/e$/, '']],
  fr: [[/aux$/, 'al'], [/x$/, '']],
  pt: [[/oes$/, 'ao'], [/ais$/, 'al'], [/eis$/, 'el']],
  ca: [[/ons$/, 'o'], [/es$/, 'a'], [/a$/, 'es']],
  it: [[/chi$/, 'co'], [/che$/, 'ca'], [/i$/, 'o'], [/i$/, 'e'], [/e$/, 'a'], [/[oe]$/, 'i'], [/a$/, 'e']],
  sv: [[/ar$/, ''], [/or$/, 'a'], [/er$/, '']],
  da: [[/er$/, ''], [/e$/, '']],
  fi: [[/kset$/, 's'], [/dot$/, 'to'], [/t$/, '']],
  hu: [[/[aeo]k$/, ''], [/k$/, '']],
  cs: [[/y$/, ''], [/y$/, 'a']],
  pl: [[/[yi]$/, ''], [/[yi]$/, 'a'], [/a$/, 'e'], [/ki$/, 'ek']],
  tr: [[/l[ae]r$/, '']],
  ru: [[/я$/, 'е'], [/[ыи]$/, ''], [/[ыи]$/, 'а'], [/и$/, 'ь']],
  uk: [[/[иі]$/, ''], [/[иі]$/, 'а'], [/і$/, 'ь']],
}
const family = (lang: string) => (lang === 'pt-BR' ? 'pt' : lang)

/** The other number of a word in this language ("klimmzuge" is "klimmzug"), normalised like the word. */
export function endingsOf(word: string, lang: string): string[] {
  const rules = ENDINGS[family(lang)]
  // Hungarian ends in a k too often for short words ("deck").
  if (!rules || word.length < (lang === 'hu' ? 5 : 4)) return []
  // "ue" for "ü" where the keyboard has none: "bankdruecken".
  const words = lang === 'de' && /[aou]e/.test(word) ? [word, word.replace(/([aou])e/g, '$1')] : [word]
  const out = words.slice(1)
  for (const w of words) for (const [end, to] of rules) if (end.test(w)) out.push(w.replace(end, to))
  return out
}

// Letters that keep their mark when the accents are taken off, and what is typed without them.
const PLAIN: Record<string, string> = { 'đ': '[đd]', 'ł': '[łl]', 'ı': '[ıi]', 'ø': '(?:ø|oe?)', 'æ': '(?:æ|ae)', 'ß': '(?:ß|ss)' }
const NO_SPACES = /[\u0e00-\u0e7f\u3040-\u30ff\u4e00-\u9fff]/
interface Reading { key: string; find: RegExp; to: string }
const built = new Map<string, Reading[]>()

function readingsOf(lang: string, normalize: (s: string) => string): Reading[] {
  const id = family(lang), done = built.get(id)
  if (done) return done
  const list: Reading[] = []
  for (const line of (WORDS[id] || '').split('\n')) {
    const [typed, to] = line.split(' = ')
    if (!to) continue
    for (const raw of typed!.split('|')) {
      const whole = raw.trim().startsWith('^')
      const name = raw.trim().replace(/^\^/, '')
      const key = normalize(name)
      // A German umlaut may be typed as "ue": marked before its dots are taken off.
      const body = normalize(id === 'de' ? name.replace(/[äöü]/g, '$&~') : name).replace(/[\^$.*+?()[\]{}|\\]/g, '\\$&')
        .replace(/~/g, 'e?').replace(/[đłıøæß]/g, c => PLAIN[c]!).replace(/ /g, '[\\s-]+')
      // Japanese, Chinese and Thai run their words together, so there the word counts anywhere.
      const find = whole ? new RegExp('^\\s*' + body + '\\s*$')
        : NO_SPACES.test(key) ? new RegExp(body, 'g') : new RegExp('(^|[\\s-])' + body + '(?=$|[\\s-])', 'g')
      list.push({ key, find, to: to.trim() })
    }
  }
  // The longest first: "rosca direta" before "rosca".
  list.sort((a, b) => b.key.length - a.key.length)
  built.set(id, list)
  return list
}

/** The search with the words of this language read as the catalogue's, or null when it has none. */
export function readLocalWords(query: string, lang: string, normalize: (s: string) => string): string | null {
  let out = query
  for (const { find, to } of readingsOf(lang, normalize)) out = out.replace(find, ' ' + to + ' ')
  return out === query ? null : out.replace(/\s+/g, ' ').trim()
}

/** What a word still being typed is about to say ("seithe" is on its way to "seitheben"), or null. */
export function readUnfinished(query: string, lang: string, normalize: (s: string) => string): string | null {
  const q = query.trim()
  if (q.length < (NO_SPACES.test(q) ? 2 : 4)) return null
  const next = readingsOf(lang, normalize).filter(r => r.key.startsWith(q)).pop()
  return next ? next.to : null
}

/** Every language with a list of its own, and its lines (for the tests). */
export const LOCAL_WORDS = WORDS
