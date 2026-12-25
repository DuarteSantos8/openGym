package ch.duartesantos.opengym.wear

import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** The phone's notifications are not bridged to a watch with this app (the rest alarm took the screen over the open app). */
class ManifestTest {
    @Test fun phoneNotificationsAreNotBridged() {
        val xml = File("src/main/AndroidManifest.xml").readText()
        assertTrue(Regex("""android:name="com\.google\.android\.wearable\.notificationBridgeMode"\s+android:value="NO_BRIDGING"""").containsMatchIn(xml))
    }

    /** WearListener only gets what its filters name: each path the phone sends has to be there. */
    @Test fun theListenerHearsEveryPathThePhoneSends() {
        val xml = File("src/main/AndroidManifest.xml").readText()
        val filters = Regex("""<intent-filter>.*?</intent-filter>""", RegexOption.DOT_MATCHES_ALL).findAll(xml).map { it.value }.toList()
        fun hears(action: String, path: String, prefix: Boolean = false) = filters.any {
            "com.google.android.gms.wearable.$action" in it && (if (prefix) "android:pathPrefix=\"$path\"" else "android:path=\"$path\"") in it
        }
        for (p in listOf(Paths.SNAPSHOT, Paths.ROUTINES)) assertTrue(p, hears("DATA_CHANGED", p))
        for (p in listOf(Paths.STILL_PREFIX, Paths.EVENT_PREFIX)) assertTrue(p, hears("DATA_CHANGED", p, prefix = true))
        for (p in listOf(Paths.SNAPSHOT, Paths.OPEN)) assertTrue(p, hears("MESSAGE_RECEIVED", p))
        assertTrue(hears("REQUEST_RECEIVED", Paths.PING))
    }
}
