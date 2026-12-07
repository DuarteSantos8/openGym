package ch.duartesantos.opengym.wear.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.wear.compose.foundation.lazy.TransformingLazyColumn
import androidx.wear.compose.foundation.lazy.TransformingLazyColumnItemScope
import androidx.wear.compose.foundation.lazy.TransformingLazyColumnScope
import androidx.wear.compose.foundation.lazy.TransformingLazyColumnState
import androidx.wear.compose.foundation.rotary.RotaryScrollableDefaults
import androidx.wear.compose.material3.ScreenScaffold
import androidx.wear.compose.material3.lazy.TransformationSpec
import androidx.wear.compose.material3.lazy.rememberTransformationSpec
import androidx.wear.compose.material3.lazy.transformedHeight

/**
 * Every scrolling list on the watch (Google Play's Wear App Quality review, 2026-12-05):
 * - a scroll indicator at the edge while it scrolls (ScreenScaffold draws the Material one), and
 * - rows that narrow and shrink as they reach the round screen's top and bottom, so nothing runs into
 *   the bezel or under the clock ("2 To 1 Jump Box" did on the Overview).
 * Under the clock a black fade while the list is scrolled, so no row runs into it.
 */
@Composable
fun OgList(
    state: TransformingLazyColumnState,
    modifier: Modifier = Modifier,
    contentPadding: PaddingValues,
    horizontalAlignment: Alignment.Horizontal = Alignment.CenterHorizontally,
    verticalArrangement: Arrangement.Vertical,
    // The check-in's crown picks an answer: the list does not take it.
    crownScrolls: Boolean = true,
    content: OgListScope.() -> Unit,
) {
    val spec = rememberTransformationSpec()
    ScreenScaffold(scrollState = state) { _ ->
        TransformingLazyColumn(
            state = state, modifier = modifier,
            contentPadding = contentPadding,
            rotaryScrollableBehavior = if (crownScrolls) RotaryScrollableDefaults.behavior(state) else null,
            horizontalAlignment = horizontalAlignment, verticalArrangement = verticalArrangement,
        ) { OgListScope(this, spec).content() }
        // Scrolled: the rows fade out under the clock instead of running into it (the summary does the same).
        val scrolled by remember { derivedStateOf { state.canScrollBackward } }
        if (scrolled) Box(
            Modifier.fillMaxWidth().height(ClockScrim)
                .background(Brush.verticalGradient(0.55f to Color.Black, 1f to Color.Transparent)),
        )
    }
}

/** How far the fade under the clock reaches. */
private val ClockScrim = 44.dp

/** item and items as TransformingLazyColumn has them, each row fitted to the round edge. */
class OgListScope(private val scope: TransformingLazyColumnScope, private val spec: TransformationSpec) {
    fun item(key: Any? = null, content: @Composable TransformingLazyColumnItemScope.() -> Unit) =
        scope.item(key) { Fit(spec) { content() } }

    fun <T> items(list: List<T>, key: ((T) -> Any)? = null, content: @Composable TransformingLazyColumnItemScope.(T) -> Unit) =
        scope.items(list.size, if (key == null) null else { i -> key(list[i]) }) { i -> Fit(spec) { content(list[i]) } }
}

@Composable
private fun TransformingLazyColumnItemScope.Fit(spec: TransformationSpec, content: @Composable () -> Unit) {
    Box(
        Modifier.transformedHeight(this, spec).graphicsLayer { with(spec) { applyContainerTransformation(scrollProgress) } },
        contentAlignment = Alignment.Center,
    ) { content() }
}
