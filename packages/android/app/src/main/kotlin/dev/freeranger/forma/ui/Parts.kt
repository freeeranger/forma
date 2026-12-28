package dev.freeranger.forma.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp

/** The editor's colors (packages/editor/src/styles/index.css). */
@Immutable
class Colors(
    val background: Color,
    val border: Color,
    val text: Color,
    val muted: Color,
    val fill: Color,
    val pressed: Color,
    val dangerText: Color,
) {
    val accent = Color(0xFF0969DA)
    val accentPressed = Color(0xFF0757B8)
    val danger = Color(0xFFD92D20)
    val dangerPressed = Color(0xFFB42318)
    val ok = Color(0xFF14A361)
    val brand = Color(0xFF3391F5)
}

private val Light = Colors(
    background = Color.White,
    border = Color(0xFFE3E3E3),
    text = Color(0xFF1E1E1E),
    muted = Color(0xFF696969),
    fill = Color(0xFFF2F2F2),
    pressed = Color(0xFFE6E6E6),
    dangerText = Color(0xFFD92D20),
)
private val Dark = Colors(
    background = Color(0xFF1F1F22),
    border = Color(0xFF303035),
    text = Color(0xFFECECF0),
    muted = Color(0xFF9A9AA3),
    fill = Color(0xFF2A2A2F),
    pressed = Color(0xFF36363C),
    dangerText = Color(0xFFF97066),
)

val LocalColors = staticCompositionLocalOf { Light }

@Composable
fun FormaTheme(content: @Composable () -> Unit) {
    CompositionLocalProvider(LocalColors provides if (isSystemInDarkTheme()) Dark else Light, content = content)
}

/** The editor's type on a phone: 13px and 12px text, a quarter larger. */
object Type {
    private val even = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.None)
    val title = TextStyle(fontSize = 24.sp, lineHeight = 32.sp, fontWeight = FontWeight.SemiBold, letterSpacing = (-0.02).em, lineHeightStyle = even)
    val heading = TextStyle(fontSize = 18.sp, lineHeight = 26.sp, fontWeight = FontWeight.SemiBold, lineHeightStyle = even)
    val body = TextStyle(fontSize = 16.sp, lineHeight = 24.sp, lineHeightStyle = even)
    val small = TextStyle(fontSize = 14.sp, lineHeight = 20.sp, lineHeightStyle = even)
}

@Composable
fun Text(
    text: String,
    modifier: Modifier = Modifier,
    style: TextStyle = Type.body,
    color: Color = LocalColors.current.text,
    align: TextAlign = TextAlign.Unspecified,
    maxLines: Int = Int.MAX_VALUE,
) = BasicText(text, modifier, style.copy(color = color, textAlign = align), overflow = TextOverflow.Ellipsis, maxLines = maxLines)

@Composable
fun Title(text: String, modifier: Modifier = Modifier) = Text(text, modifier.semantics { heading() }, Type.title)

@Composable
fun Icon(icon: ImageVector, label: String?, modifier: Modifier = Modifier, size: Dp = 22.dp, tint: Color = LocalColors.current.text) {
    val painter = rememberVectorPainter(icon)
    Canvas(modifier.size(size).then(if (label == null) Modifier else Modifier.semantics { contentDescription = label })) {
        with(painter) { draw(this@Canvas.size, colorFilter = ColorFilter.tint(tint)) }
    }
}

private val F = PathParser().parsePathString(
    "M14 0H154A14 14 0 0 1 168 14V48A14 14 0 0 1 154 62H75A7 7 0 0 0 68 69V170A14 14 0 0 1 54 184H14A14 14 0 0 1 0 170V14A14 14 0 0 1 14 0Z",
).toPath()
private val DOT = PathParser().parsePathString("M76 109A39 39 0 1 1 154 109A39 39 0 1 1 76 109Z").toPath()

/** Forma's mark (packages/editor/src/ui/brand.tsx): the F in the text's color, the dot in the brand's blue. */
@Composable
fun Mark(height: Dp, modifier: Modifier = Modifier) {
    val colors = LocalColors.current
    Canvas(modifier.size(width = height * (168f / 184f), height = height)) {
        scale(size.height / 184f, pivot = Offset.Zero) { mark(colors.text, colors.brand) }
    }
}

/** The mark, 168 by 184. */
fun DrawScope.mark(f: Color, dot: Color) {
    drawPath(F, f)
    drawPath(DOT, dot)
}

enum class Look {
    Primary,
    Secondary,
    Outline,
    Danger,

    /** Over the camera's picture. */
    Glass,
}

val Corners = RoundedCornerShape(11.dp)

@Composable
fun Button(
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    look: Look = Look.Primary,
    icon: ImageVector? = null,
    enabled: Boolean = true,
    height: Dp = 48.dp,
) {
    val colors = LocalColors.current
    val presses = remember { MutableInteractionSource() }
    val pressed by presses.collectIsPressedAsState()
    val focused by presses.collectIsFocusedAsState()
    val fill = when (look) {
        Look.Primary -> if (pressed) colors.accentPressed else colors.accent
        Look.Danger -> if (pressed) colors.dangerPressed else colors.danger
        Look.Secondary -> if (pressed) colors.pressed else colors.fill
        Look.Outline -> if (pressed) colors.fill else colors.background
        Look.Glass -> Color(if (pressed) 0x59FFFFFF else 0x33FFFFFF)
    }
    val ink = if (look == Look.Secondary || look == Look.Outline) colors.text else Color.White
    Row(
        modifier
            .height(height)
            .alpha(if (enabled) 1f else 0.5f)
            .clip(Corners)
            .background(fill)
            .border(if (focused) 2.dp else 1.dp, if (focused) colors.brand else if (look == Look.Outline) colors.border else Color.Transparent, Corners)
            .clickable(presses, indication = null, enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = 16.dp),
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (icon != null) {
            Icon(icon, null, size = 20.dp, tint = ink)
            Spacer(Modifier.width(8.dp))
        }
        Text(label, style = Type.body.copy(fontWeight = FontWeight.Medium), color = ink, maxLines = 1)
    }
}

/** A round target of 48dp around an icon. */
@Composable
fun IconButton(icon: ImageVector, label: String, onClick: () -> Unit, modifier: Modifier = Modifier, tint: Color = LocalColors.current.text, press: Color = LocalColors.current.fill) {
    val presses = remember { MutableInteractionSource() }
    val pressed by presses.collectIsPressedAsState()
    val focused by presses.collectIsFocusedAsState()
    Box(
        modifier
            .size(48.dp)
            .clip(Corners)
            .background(if (pressed || focused) press else Color.Transparent)
            .clickable(presses, indication = null, role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) { Icon(icon, null, tint = tint) }
}

/** A field with its label above it. */
@Composable
fun Field(
    label: String,
    value: TextFieldValue,
    onChange: (TextFieldValue) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
    keyboard: KeyboardOptions = KeyboardOptions.Default,
    actions: KeyboardActions = KeyboardActions.Default,
    mono: Boolean = false,
) {
    val colors = LocalColors.current
    val touches = remember { MutableInteractionSource() }
    val focused by touches.collectIsFocusedAsState()
    val style = if (mono) Type.body.copy(fontFamily = FontFamily.Monospace, letterSpacing = 0.06.em) else Type.body
    Column(modifier) {
        Text(label, style = Type.small.copy(fontWeight = FontWeight.Medium))
        Spacer(Modifier.height(6.dp))
        BasicTextField(
            value,
            // Pasted lines would be there, but not to be seen.
            { onChange(it.copy(text = it.text.replace('\n', ' '))) },
            Modifier.fillMaxWidth().semantics { contentDescription = label },
            textStyle = style.copy(color = colors.text),
            singleLine = true,
            keyboardOptions = keyboard,
            keyboardActions = actions,
            interactionSource = touches,
            cursorBrush = SolidColor(colors.brand),
        ) { field ->
            Box(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 48.dp)
                    .clip(Corners)
                    .background(if (focused) colors.background else colors.fill)
                    .border(1.dp, if (focused) colors.accent else Color.Transparent, Corners)
                    .padding(horizontal = 14.dp, vertical = 11.dp),
                contentAlignment = Alignment.CenterStart,
            ) {
                if (value.text.isEmpty()) Text(placeholder, style = style, color = colors.muted, maxLines = 1)
                field()
            }
        }
    }
}
