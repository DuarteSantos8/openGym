package ch.duartesantos.opengym.voice;

import java.util.Collections;
import java.util.HashMap;
import java.util.Map;

/**
 * Curated gym & fitness IPA pronunciations for Kokoro English (US & GB).
 * Uses Misaki/Kokoro phoneme symbols (A=/eI/, I=/aI/, O=US /oU/, Q=GB /@U/).
 */
public final class GymLexicon {
    public static final Map<String, String> US;
    public static final Map<String, String> GB;

    static {
        Map<String, String> shared = new HashMap<>();
        shared.put("amrap", "ˈæmɹæp");
        shared.put("deadlift", "dˈɛdlɪft");
        shared.put("deadlifts", "dˈɛdlɪfts");
        shared.put("delts", "dˈɛlts");
        shared.put("dumbbell", "dˈʌmbɛl");
        shared.put("dumbbells", "dˈʌmbɛlz");
        shared.put("glute", "ɡlˈut");
        shared.put("glutes", "ɡlˈuts");
        shared.put("hiit", "hˈɪt");
        shared.put("kettlebell", "kˈɛɾᵊlbɛl");
        shared.put("kettlebells", "kˈɛɾᵊlbɛlz");
        shared.put("pecs", "pˈɛks");
        shared.put("prehab", "pɹˈihæb");
        shared.put("recomp", "ɹˈikɑmp");
        shared.put("reps", "ɹˈɛps");
        shared.put("rep", "ɹˈɛp");
        shared.put("superset", "sˈupəɹsˌɛt");
        shared.put("supersets", "sˈupəɹsˌɛts");
        shared.put("traps", "tɹˈæps");

        Map<String, String> us = new HashMap<>(shared);
        us.put("barbell", "bˈɑɹbˌɛl");
        us.put("barbells", "bˈɑɹbˌɛlz");
        us.put("bulgarian", "bˌʌlɡˈɛɹiən");
        us.put("deload", "dˈilOd");
        us.put("deloads", "dˈilOdz");
        us.put("doms", "dˈɑmz");
        us.put("dropset", "dɹˈɑpsɛt");
        us.put("dropsets", "dɹˈɑpsɛts");
        us.put("emom", "ˈimɑm");
        us.put("kilo", "kˈilO");
        us.put("kilos", "kˈilOz");
        us.put("lats", "lˈæts");
        us.put("pb", "pˌibˈi");
        us.put("pbs", "pˌibˈiz");
        us.put("pr", "pˌiˈɑɹ");
        us.put("prs", "pˌiˈɑɹz");
        us.put("quads", "kwˈɑdz");
        us.put("rdl", "ˌɑɹdiˈɛl");
        us.put("rdls", "ˌɑɹdiˈɛlz");
        us.put("rir", "ˌɑɹIˈɑɹ");
        us.put("romanian", "ɹOmˈAniən");
        us.put("rpe", "ˌɑɹpiˈi");
        US = Collections.unmodifiableMap(us);

        Map<String, String> gb = new HashMap<>(shared);
        gb.put("barbell", "bˈɑːbɛl");
        gb.put("barbells", "bˈɑːbɛlz");
        gb.put("bulgarian", "bʌlɡˈɛːɹɪən");
        gb.put("deload", "dˈiːlQd");
        gb.put("deloads", "dˈiːlQdz");
        gb.put("doms", "dˈɒmz");
        gb.put("dropset", "dɹˈɒpsɛt");
        gb.put("dropsets", "dɹˈɒpsɛts");
        gb.put("emom", "ˈiːmɒm");
        gb.put("glute", "ɡlˈuːt");
        gb.put("glutes", "ɡlˈuːts");
        gb.put("kettlebell", "kˈɛtlbɛl");
        gb.put("kettlebells", "kˈɛtlbɛlz");
        gb.put("kilo", "kˈiːlQ");
        gb.put("kilos", "kˈiːlQz");
        gb.put("lats", "lˈats");
        gb.put("pb", "pˌiːbˈiː");
        gb.put("pbs", "pˌiːbˈiːz");
        gb.put("pr", "pˌiːˈɑː");
        gb.put("prs", "pˌiːˈɑːz");
        gb.put("prehab", "pɹˈiːhæb");
        gb.put("quads", "kwˈɒdz");
        gb.put("rdl", "ˌɑːdiːˈɛl");
        gb.put("rdls", "ˌɑːdiːˈɛlz");
        gb.put("rir", "ˌɑːɹIˈɑː");
        gb.put("romanian", "ɹuːmˈAnɪən");
        gb.put("rpe", "ˌɑːpiːˈiː");
        gb.put("superset", "sˈuːpəsɛt");
        gb.put("supersets", "sˈuːpəsɛts");
        GB = Collections.unmodifiableMap(gb);
    }

    private GymLexicon() { }
}
