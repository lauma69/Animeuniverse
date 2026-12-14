package com.example.ui.screens

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ColorMatrix
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.input.pointer.PointerIcon
import androidx.compose.ui.input.pointer.pointerHoverIcon
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import coil.request.ImageRequest
import com.example.ui.theme.AppTheme
import com.example.ui.theme.AuthBackdropTop
import com.example.ui.theme.AuthCanvasBlack
import com.example.ui.theme.AuthDiscordBlurple
import com.example.ui.theme.AuthGoldAccent
import com.example.ui.theme.AuthGoldEnd
import com.example.ui.theme.AuthGoldStart
import com.example.ui.theme.AuthGoogleBlue
import com.example.ui.theme.AuthGoogleGreen
import com.example.ui.theme.AuthGoogleRed
import com.example.ui.theme.AuthGoogleYellow
import com.example.ui.theme.AuthHairline
import com.example.ui.theme.AuthPanelDark
import com.example.ui.theme.AuthTextGrey
import com.example.ui.theme.AuthTextMuted
import com.example.ui.theme.AuthTextWhite
import com.example.ui.theme.InterUiFamily
import com.example.ui.theme.SoraDisplayFamily

private const val AUTH_HERO_ARTWORK_URL =
    "https://lh3.googleusercontent.com/d/15zE0LUEZJxIr1gYwghwwETxyHLscviBK"

@Composable
internal fun AuthTopArtworkLayer(modifier: Modifier = Modifier) {
    val context = LocalContext.current
    var imageFailed by remember { mutableStateOf(false) }

    val cinematicColorFilter = remember {
        val sat = ColorMatrix().apply { setToSaturation(1.1f) }
        val brightness = 0.42f
        val contrast = 1.22f
        val scale = brightness * contrast
        val translate = brightness * ((1f - contrast) * 0.5f) * 255f
        val tone = ColorMatrix(
            floatArrayOf(
                scale, 0f, 0f, 0f, translate,
                0f, scale, 0f, 0f, translate,
                0f, 0f, scale, 0f, translate,
                0f, 0f, 0f, 1f, 0f
            )
        )
        sat.timesAssign(tone)
        ColorFilter.colorMatrix(sat)
    }

    Box(
        modifier = modifier
            .fillMaxWidth()
            .fillMaxHeight(0.62f)
            .background(
                Brush.verticalGradient(
                    colors = listOf(AuthBackdropTop, AuthCanvasBlack)
                )
            )
            .drawBehind {
                drawCircle(
                    brush = Brush.radialGradient(
                        colors = listOf(AuthGoldAccent.copy(alpha = 0.12f), Color.Transparent),
                        center = Offset(size.width * 0.5f, -size.height * 0.10f),
                        radius = size.maxDimension * 0.72f
                    ),
                    center = Offset(size.width * 0.5f, -size.height * 0.10f),
                    radius = size.maxDimension * 0.72f
                )
            }
    ) {
        if (!imageFailed) {
            AsyncImage(
                model = ImageRequest.Builder(context)
                    .data(AUTH_HERO_ARTWORK_URL)
                    .crossfade(true)
                    .build(),
                contentDescription = null,
                contentScale = ContentScale.Crop,
                alignment = Alignment.TopCenter,
                colorFilter = cinematicColorFilter,
                onError = { imageFailed = true },
                modifier = Modifier.fillMaxSize()
            )
        }

        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(
                    Brush.verticalGradient(
                        0.00f to AuthCanvasBlack.copy(alpha = 0.15f),
                        0.42f to AuthCanvasBlack.copy(alpha = 0.55f),
                        0.86f to AuthCanvasBlack,
                        1.00f to AuthCanvasBlack
                    )
                )
        )
    }
}

@Composable
internal fun SeamlessUnderlineField(
    label: String,
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    leadingIcon: ImageVector,
    modifier: Modifier = Modifier,
    keyboardType: KeyboardType = KeyboardType.Text,
    imeAction: ImeAction = ImeAction.Next,
    onImeAction: (() -> Unit)? = null,
    isPassword: Boolean = false,
    passwordVisible: Boolean = false,
    onTogglePassword: (() -> Unit)? = null,
    isOtp: Boolean = false,
    trailingHeaderContent: (@Composable () -> Unit)? = null
) {
    var isFocused by remember { mutableStateOf(false) }
    val lineColor = if (isFocused) AuthGoldAccent else AuthHairline
    val iconTint = if (isFocused) AuthGoldAccent else AuthTextMuted

    Column(modifier = Modifier.fillMaxWidth()) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(bottom = 8.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = label,
                fontFamily = InterUiFamily,
                fontSize = 13.sp,
                fontWeight = FontWeight.Medium,
                color = AuthTextGrey
            )
            if (trailingHeaderContent != null) {
                trailingHeaderContent()
            }
        }

        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(52.dp)
                .drawBehind {
                    drawLine(
                        color = lineColor,
                        start = Offset(0f, size.height),
                        end = Offset(size.width, size.height),
                        strokeWidth = 1.dp.toPx()
                    )
                },
            contentAlignment = Alignment.CenterStart
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.fillMaxSize()
            ) {
                Icon(
                    imageVector = leadingIcon,
                    contentDescription = null,
                    tint = iconTint,
                    modifier = Modifier.size(20.dp)
                )

                Spacer(modifier = Modifier.width(18.dp))

                Box(
                    modifier = Modifier.weight(1f),
                    contentAlignment = Alignment.CenterStart
                ) {
                    if (value.isEmpty()) {
                        Text(
                            text = placeholder,
                            fontFamily = if (isOtp) SoraDisplayFamily else InterUiFamily,
                            fontSize = if (isOtp) 20.sp else 16.sp,
                            fontWeight = FontWeight.Normal,
                            letterSpacing = if (isOtp) 6.sp else 0.sp,
                            color = AuthTextMuted,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    BasicTextField(
                        value = value,
                        onValueChange = onValueChange,
                        singleLine = true,
                        textStyle = TextStyle(
                            fontFamily = if (isOtp) SoraDisplayFamily else InterUiFamily,
                            fontSize = if (isOtp) 20.sp else 16.sp,
                            fontWeight = if (isOtp) FontWeight.Medium else FontWeight.Normal,
                            letterSpacing = if (isOtp) 6.sp else 0.3.sp,
                            color = AuthTextWhite
                        ),
                        cursorBrush = SolidColor(AuthGoldAccent),
                        keyboardOptions = KeyboardOptions(
                            keyboardType = keyboardType,
                            imeAction = imeAction,
                            autoCorrectEnabled = !isPassword && !isOtp
                        ),
                        keyboardActions = KeyboardActions(
                            onDone = { onImeAction?.invoke() },
                            onGo = { onImeAction?.invoke() },
                            onSend = { onImeAction?.invoke() }
                        ),
                        visualTransformation = if (isPassword && !passwordVisible) {
                            PasswordVisualTransformation()
                        } else {
                            VisualTransformation.None
                        },
                        modifier = modifier
                            .fillMaxWidth()
                            .onFocusChanged { isFocused = it.isFocused }
                    )
                }

                if (isPassword && onTogglePassword != null) {
                    IconButton(
                        onClick = onTogglePassword,
                        modifier = Modifier
                            .size(48.dp)
                            .pointerHoverIcon(PointerIcon.Hand)
                    ) {
                        Icon(
                            imageVector = if (passwordVisible) Icons.Filled.VisibilityOff else Icons.Filled.Visibility,
                            contentDescription = if (passwordVisible) "Hide password" else "Show password",
                            tint = AuthTextMuted,
                            modifier = Modifier.size(20.dp)
                        )
                    }
                }
            }
        }
    }
}

@Composable
internal fun AuthGoldPillButton(
    text: String,
    isLoading: Boolean,
    enabled: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    val gradient = Brush.linearGradient(
        colors = listOf(AuthGoldStart, AuthGoldEnd),
        start = Offset.Zero,
        end = Offset(900f, 300f)
    )
    Button(
        onClick = onClick,
        enabled = enabled,
        shape = CircleShape,
        colors = ButtonDefaults.buttonColors(
            containerColor = Color.Transparent,
            disabledContainerColor = AuthPanelDark
        ),
        contentPadding = PaddingValues(0.dp),
        modifier = modifier
            .fillMaxWidth()
            .height(58.dp)
            .pointerHoverIcon(PointerIcon.Hand)
            .shadow(
                elevation = if (enabled) 18.dp else 0.dp,
                shape = CircleShape,
                ambientColor = AuthGoldEnd.copy(alpha = 0.35f),
                spotColor = AuthGoldEnd.copy(alpha = 0.35f)
            )
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .clip(CircleShape)
                .then(
                    if (enabled) Modifier.background(gradient)
                    else Modifier.background(AuthPanelDark)
                ),
            contentAlignment = Alignment.Center
        ) {
            if (isLoading) {
                CircularProgressIndicator(
                    modifier = Modifier.size(22.dp),
                    strokeWidth = 2.2.dp,
                    color = if (enabled) Color.Black else AuthGoldAccent
                )
            } else {
                Text(
                    text = text,
                    fontFamily = SoraDisplayFamily,
                    fontSize = 16.sp,
                    fontWeight = FontWeight.SemiBold,
                    letterSpacing = 0.3.sp,
                    color = if (enabled) Color.Black else AuthTextMuted
                )
            }
        }
    }
}

@Composable
internal fun AuthContinueWithDivider(modifier: Modifier = Modifier) {
    Row(
        modifier = modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        HorizontalDivider(
            modifier = Modifier.weight(1f),
            thickness = 1.dp,
            color = AuthHairline
        )
        Text(
            text = "or continue with",
            fontFamily = InterUiFamily,
            fontSize = 12.sp,
            color = AuthTextMuted
        )
        HorizontalDivider(
            modifier = Modifier.weight(1f),
            thickness = 1.dp,
            color = AuthHairline
        )
    }
}

@Composable
internal fun SocialOAuthCircleButton(
    contentDescription: String,
    enabled: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    icon: @Composable () -> Unit
) {
    val interactionSource = remember { MutableInteractionSource() }
    Box(
        contentAlignment = Alignment.Center,
        modifier = modifier
            .size(52.dp)
            .clip(CircleShape)
            .background(AuthPanelDark)
            .border(1.dp, AuthHairline, CircleShape)
            .pointerHoverIcon(PointerIcon.Hand)
            .semantics {
                this.contentDescription = contentDescription
            }
            .clickable(
                enabled = enabled,
                role = Role.Button,
                interactionSource = interactionSource,
                indication = androidx.compose.material3.ripple(bounded = true),
                onClick = onClick
            )
    ) {
        icon()
    }
}

@Composable
internal fun GoogleLogoVector(modifier: Modifier = Modifier.size(22.dp)) {
    val redPath = remember {
        PathParser().parsePathString(
            "M12 10.2v3.9h5.5c-.24 1.25-.96 2.3-2.04 3.02l3.3 2.56c1.92-1.77 3.02-4.38 3.02-7.48 0-.72-.06-1.42-.19-2.1H12z"
        ).toPath()
    }
    val greenPath = remember {
        PathParser().parsePathString(
            "M12 21.9c2.74 0 5.04-.9 6.72-2.44l-3.3-2.56c-.9.61-2.06.98-3.42.98-2.64 0-4.87-1.78-5.67-4.17H2.92v2.64C4.6 19.9 8.05 21.9 12 21.9z"
        ).toPath()
    }
    val bluePath = remember {
        PathParser().parsePathString(
            "M6.33 13.71A5.98 5.98 0 0 1 6 12c0-.59.11-1.17.32-1.71V7.65H2.92A9.96 9.96 0 0 0 2 12c0 1.61.39 3.13 1.08 4.46l3.25-2.75z"
        ).toPath()
    }
    val yellowPath = remember {
        PathParser().parsePathString(
            "M12 6.02c1.49 0 2.83.51 3.88 1.52l2.9-2.9C17.03 2.99 14.73 2.1 12 2.1 8.05 2.1 4.6 4.1 2.92 7.65l3.4 2.64c.8-2.39 3.03-4.27 5.68-4.27z"
        ).toPath()
    }

    Canvas(modifier = modifier) {
        val sx = size.width / 24f
        val sy = size.height / 24f
        withTransform({ scale(sx, sy, Offset.Zero) }) {
            drawPath(redPath, color = AuthGoogleRed)
            drawPath(greenPath, color = AuthGoogleGreen)
            drawPath(bluePath, color = AuthGoogleBlue)
            drawPath(yellowPath, color = AuthGoogleYellow)
        }
    }
}

@Composable
internal fun DiscordLogoVector(modifier: Modifier = Modifier.size(22.dp)) {
    val clydePath = remember {
        PathParser().parsePathString(
            "M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189z"
        ).toPath()
    }

    Canvas(modifier = modifier) {
        val sx = size.width / 24f
        val sy = size.height / 24f
        withTransform({ scale(sx, sy, Offset.Zero) }) {
            drawPath(clydePath, color = AuthDiscordBlurple)
        }
    }
}

@Composable
internal fun AuthFeedbackBanner(
    error: String?,
    info: String?
) {
    val colors = AppTheme.colors
    AnimatedVisibility(visible = !error.isNullOrBlank()) {
        if (!error.isNullOrBlank()) {
            Surface(
                shape = RoundedCornerShape(12.dp),
                color = colors.error.copy(alpha = 0.14f),
                border = BorderStroke(1.dp, colors.error.copy(alpha = 0.45f)),
                modifier = Modifier.fillMaxWidth()
            ) {
                Text(
                    text = error,
                    color = colors.error,
                    style = MaterialTheme.typography.bodySmall,
                    fontFamily = InterUiFamily,
                    modifier = Modifier.padding(12.dp)
                )
            }
        }
    }
    AnimatedVisibility(visible = !info.isNullOrBlank()) {
        if (!info.isNullOrBlank()) {
            Surface(
                shape = RoundedCornerShape(12.dp),
                color = AuthGoldAccent.copy(alpha = 0.12f),
                border = BorderStroke(1.dp, AuthGoldAccent.copy(alpha = 0.35f)),
                modifier = Modifier.fillMaxWidth()
            ) {
                Text(
                    text = info,
                    color = AuthGoldStart,
                    style = MaterialTheme.typography.bodySmall,
                    fontFamily = InterUiFamily,
                    modifier = Modifier.padding(12.dp)
                )
            }
        }
    }
}
