package ch.duartesantos.opengym.wear

import ch.duartesantos.opengym.wear.ui.RoundFit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.sqrt

/** The lists' round-screen fit (ui/OgList.kt), Google Play's "Watch shapes" review 2026-12-11. In dp. */
class RoundFitTest {
    private val corner = 12f
    private val margin = 4f

    /** Whether a row scaled by [s] about its centre has all four (rounded) corners inside the circle. */
    private fun inside(size: Float, top: Float, bottom: Float, width: Float, s: Float): Boolean {
        val r = size / 2 - margin + 0.01f
        val hw = width / 2 * s; val hh = (bottom - top) / 2 * s; val rc = minOf(corner, width / 2, (bottom - top) / 2) * s
        val dy = kotlin.math.abs((top + bottom) / 2 - size / 2)
        val x = hw - rc; val y = dy + hh - rc
        return sqrt(x * x + y * y) + rc <= r
    }

    @Test fun midScreenRowKeepsItsSize() {
        assertEquals(1f, RoundFit.scale(227f, 227f, 90f, 138f, 203f, corner, margin), 0f)
    }

    @Test fun fullWidthButtonAtTheBottomShrinksIntoTheCircle() {
        // "Discard workout" as Google saw it: full width (227 - 2 x 12), resting 40 dp above the bottom.
        val s = RoundFit.scale(227f, 227f, 139f, 187f, 203f, corner, margin)
        assertTrue("shrinks", s < 1f)
        assertTrue("fits", inside(227f, 139f, 187f, 203f, s))
        assertTrue("not by much more than needed", !inside(227f, 139f, 187f, 203f, s + 0.01f))
    }

    @Test fun lastRowAtTheNewBottomPaddingBarelyShrinks() {
        for (size in listOf(192f, 227f)) {
            val bottom = size - RoundFit.bottomPad(size, round = true, square = 40f)
            val s = RoundFit.scale(size, size, bottom - 48f, bottom, size - 24f, corner, margin)
            assertTrue("$size: $s", s >= 0.9f)
            assertTrue(inside(size, bottom - 48f, bottom, size - 24f, s))
        }
    }

    @Test fun rowHalfOffTheScreenStopsAtTheFloor() {
        assertEquals(RoundFit.MIN_SCALE, RoundFit.scale(192f, 192f, 170f, 230f, 168f, corner, margin), 0f)
    }

    @Test fun rowFadesBeforeTheClock() {
        assertEquals(1f, RoundFit.alpha(40f, 32f, 14f), 0f)
        assertEquals(1f, RoundFit.alpha(32f, 32f, 14f), 0f)
        assertEquals(0f, RoundFit.alpha(18f, 32f, 14f), 0f)
        assertEquals(0f, RoundFit.alpha(-30f, 32f, 14f), 0f)
    }

    @Test fun rowFadesInAboveThePageDots() {
        assertEquals(1f, RoundFit.alphaBottom(170f, 227f, 20f, 28f), 0f)
        assertEquals(1f, RoundFit.alphaBottom(207f, 227f, 20f, 28f), 0f)
        assertEquals(0.5f, RoundFit.alphaBottom(221f, 227f, 20f, 28f), 0.001f)
        assertEquals(0f, RoundFit.alphaBottom(240f, 227f, 20f, 28f), 0f)
    }

    @Test fun offCentreBoxFitsAroundItsOwnCentre() {
        // A 32 dp arrow low on the left of a 192 dp watch: shrunk until its outer corner is inside.
        val s = RoundFit.scale(192f, 192f, 30f, 120f, 62f, 168f, 10f, 4f)
        assertTrue(s < 1f)
        val cx = 46f; val cy = 144f; val hw = 16f * s; val hh = 24f * s; val rc = 10f * s
        val x = kotlin.math.abs(cx - 96f) + hw - rc; val y = kotlin.math.abs(cy - 96f) + hh - rc
        assertTrue(sqrt(x * x + y * y) + rc <= 92.01f)
    }
}
