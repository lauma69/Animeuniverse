package com.example.ui.widgets

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Email
import androidx.compose.material.icons.filled.ErrorOutline
import androidx.compose.material.icons.filled.Key
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.LockReset
import androidx.compose.material.icons.filled.MarkEmailRead
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.PointerIcon
import androidx.compose.ui.input.pointer.pointerHoverIcon
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.example.ui.theme.AppRadius
import com.example.ui.theme.AppTheme
import com.example.ui.theme.CormorantSerifFamily
import com.example.ui.theme.MicroUpperLabel
import kotlinx.coroutines.delay

private val VaultEmerald = Color(0xFF4ADE80)
private val VaultAmber = Color(0xFFFBBF24)
private val VaultCoral = Color(0xFFFF6B6B)
private val VaultVioletGlow = Color(0xFF8B7BFF)

private data class PasswordStrengthSummary(
    val score: Int, // 0..4
    val label: String,
    val color: Color,
    val hasMinLength: Boolean,
    val hasLetter: Boolean,
    val hasDigit: Boolean,
    val hasSymbol: Boolean
)

private fun evaluatePasswordStrength(password: String, accentGold: Color): PasswordStrengthSummary {
    val hasMinLength = password.length >= 8
    val hasLetter = password.any { it.isLetter() }
    val hasDigit = password.any { it.isDigit() }
    val hasSymbol = password.any { !it.isLetterOrDigit() }
    val hasUpperAndLower = password.any { it.isUpperCase() } && password.any { it.isLowerCase() }

    if (password.isEmpty()) {
        return PasswordStrengthSummary(0, "", Color.Transparent, false, false, false, false)
    }

    var points = 0
    if (hasMinLength) points++
    if (hasLetter && hasDigit) points++
    if (hasSymbol || hasUpperAndLower) points++
    if (password.length >= 12 && hasLetter && hasDigit && (hasSymbol || hasUpperAndLower)) points++

    val clamped = points.coerceIn(1, 4)
    return when (clamped) {
        1 -> PasswordStrengthSummary(1, "Weak", VaultCoral, hasMinLength, hasLetter, hasDigit, hasSymbol)
        2 -> PasswordStrengthSummary(2, "Fair", VaultAmber, hasMinLength, hasLetter, hasDigit, hasSymbol)
        3 -> PasswordStrengthSummary(3, "Strong", accentGold, hasMinLength, hasLetter, hasDigit, hasSymbol)
        else -> PasswordStrengthSummary(4, "Vault-Grade", VaultEmerald, hasMinLength, hasLetter, hasDigit, hasSymbol)
    }
}

/**
 * Bespoke 8-Digit Segmented OTP Input split cleanly into two 4-digit clusters (4 — 4).
 * Uses a single native BasicTextField overlay for effortless paste, keyboard autofill,
 * backspace, and automated testing compatibility.
 */
@Composable
fun EightDigitOtpInput(
    value: String,
    onValueChange: (String) -> Unit,
    isError: Boolean = false,
    enabled: Boolean = true,
    fieldTestTag: String,
    modifier: Modifier = Modifier
) {
    val colors = AppTheme.colors
    val cleanValue = remember(value) { value.filter { it.isDigit() }.take(8) }
    val focusRequester = remember { FocusRequester() }
    var isFocused by remember { mutableStateOf(false) }

    val infiniteTransition = rememberInfiniteTransition(label = "otp_caret")
    val caretAlpha by infiniteTransition.animateFloat(
        initialValue = 1f,
        targetValue = 0.15f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 650, easing = FastOutSlowInEasing),
            repeatMode = RepeatMode.Reverse
        ),
        label = "caret_alpha"
    )

    val isComplete = cleanValue.length == 8
    val statusColor by animateColorAsState(
        targetValue = when {
            isError -> VaultCoral
            isComplete -> VaultEmerald
            else -> colors.accentPrimary
        },
        label = "otp_status_color"
    )

    Column(
        modifier = modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = "8-DIGIT VERIFICATION CODE",
                style = MicroUpperLabel.copy(fontSize = 10.sp, letterSpacing = 1.6.sp),
                color = colors.textSecondary
            )
            Surface(
                shape = CircleShape,
                color = statusColor.copy(alpha = 0.13f),
                border = BorderStroke(1.dp, statusColor.copy(alpha = 0.38f))
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 9.dp, vertical = 3.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    if (isComplete && !isError) {
                        Icon(
                            imageVector = Icons.Filled.Check,
                            contentDescription = null,
                            tint = VaultEmerald,
                            modifier = Modifier.size(11.dp)
                        )
                    }
                    Text(
                        text = if (isComplete) "8 / 8 Ready" else "${cleanValue.length} / 8 digits",
                        fontSize = 10.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = statusColor
                    )
                }
            }
        }

        Box(
            modifier = Modifier
                .fillMaxWidth()
                .clickable(
                    enabled = enabled,
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null
                ) {
                    focusRequester.requestFocus()
                }
        ) {
            BasicTextField(
                value = TextFieldValue(
                    text = cleanValue,
                    selection = TextRange(cleanValue.length)
                ),
                onValueChange = { tfv ->
                    val filtered = tfv.text.filter { it.isDigit() }.take(8)
                    if (filtered != cleanValue) {
                        onValueChange(filtered)
                    }
                },
                enabled = enabled,
                singleLine = true,
                keyboardOptions = KeyboardOptions(
                    keyboardType = KeyboardType.NumberPassword,
                    autoCorrectEnabled = false
                ),
                cursorBrush = SolidColor(Color.Transparent),
                textStyle = TextStyle(color = Color.Transparent, fontSize = 1.sp),
                modifier = Modifier
                    .fillMaxWidth()
                    .height(54.dp)
                    .focusRequester(focusRequester)
                    .onFocusChanged { isFocused = it.isFocused }
                    .testTag(fieldTestTag),
                decorationBox = {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(5.dp)
                    ) {
                        for (index in 0 until 8) {
                            if (index == 4) {
                                Box(
                                    modifier = Modifier
                                        .width(8.dp)
                                        .height(2.dp)
                                        .clip(CircleShape)
                                        .background(colors.accentPrimary.copy(alpha = 0.55f))
                                )
                            }
                            val ch = cleanValue.getOrNull(index)
                            val isActive = isFocused && (index == cleanValue.length || (cleanValue.length == 8 && index == 7))
                            val borderColor by animateColorAsState(
                                targetValue = when {
                                    isError -> VaultCoral.copy(alpha = 0.85f)
                                    isActive -> colors.accentPrimary
                                    isComplete -> VaultEmerald.copy(alpha = 0.72f)
                                    ch != null -> colors.accentPrimary.copy(alpha = 0.52f)
                                    else -> colors.borderSubtle.copy(alpha = 0.7f)
                                },
                                label = "otp_cell_border_$index"
                            )
                            val cellBg by animateColorAsState(
                                targetValue = when {
                                    isActive -> colors.accentPrimary.copy(alpha = 0.14f)
                                    isComplete -> VaultEmerald.copy(alpha = 0.08f)
                                    ch != null -> colors.elevatedSurface
                                    else -> colors.backgroundMain.copy(alpha = 0.75f)
                                },
                                label = "otp_cell_bg_$index"
                            )

                            Box(
                                modifier = Modifier
                                    .weight(1f)
                                    .height(50.dp)
                                    .clip(RoundedCornerShape(13.dp))
                                    .background(cellBg)
                                    .border(
                                        width = if (isActive) 1.6.dp else 1.dp,
                                        color = borderColor,
                                        shape = RoundedCornerShape(13.dp)
                                    ),
                                contentAlignment = Alignment.Center
                            ) {
                                if (ch != null) {
                                    Text(
                                        text = ch.toString(),
                                        fontFamily = FontFamily.Monospace,
                                        fontSize = 19.sp,
                                        fontWeight = FontWeight.Bold,
                                        color = colors.textPrimary
                                    )
                                } else if (isActive) {
                                    Box(
                                        modifier = Modifier
                                            .width(2.dp)
                                            .height(20.dp)
                                            .alpha(caretAlpha)
                                            .clip(CircleShape)
                                            .background(colors.accentPrimary)
                                    )
                                } else {
                                    Box(
                                        modifier = Modifier
                                            .size(4.5.dp)
                                            .clip(CircleShape)
                                            .background(colors.textMuted.copy(alpha = 0.35f))
                                    )
                                }
                            }
                        }
                    }
                }
            )
        }
    }
}

@Composable
private fun LuxuryPasswordField(
    value: String,
    onValueChange: (String) -> Unit,
    label: String,
    placeholder: String,
    visible: Boolean,
    onToggleVisibility: () -> Unit,
    leadingIcon: ImageVector,
    isError: Boolean = false,
    enabled: Boolean = true,
    toggleDescription: String,
    testTag: String,
    modifier: Modifier = Modifier
) {
    val colors = AppTheme.colors
    OutlinedTextField(
        value = value,
        onValueChange = onValueChange,
        enabled = enabled,
        label = { Text(label, fontSize = 13.sp) },
        placeholder = { Text(placeholder, color = colors.textMuted.copy(alpha = 0.65f), fontSize = 13.5.sp) },
        singleLine = true,
        isError = isError,
        keyboardOptions = KeyboardOptions(
            keyboardType = KeyboardType.Password,
            autoCorrectEnabled = false
        ),
        visualTransformation = if (visible) VisualTransformation.None else PasswordVisualTransformation(),
        leadingIcon = {
            Icon(
                imageVector = leadingIcon,
                contentDescription = null,
                tint = if (isError) VaultCoral else colors.accentPrimary.copy(alpha = 0.88f),
                modifier = Modifier.size(19.dp)
            )
        },
        trailingIcon = {
            IconButton(
                onClick = onToggleVisibility,
                modifier = Modifier.size(48.dp)
            ) {
                Icon(
                    imageVector = if (visible) Icons.Filled.VisibilityOff else Icons.Filled.Visibility,
                    contentDescription = toggleDescription,
                    tint = colors.textSecondary,
                    modifier = Modifier.size(20.dp)
                )
            }
        },
        colors = OutlinedTextFieldDefaults.colors(
            focusedBorderColor = colors.accentPrimary,
            unfocusedBorderColor = colors.borderSubtle.copy(alpha = 0.78f),
            errorBorderColor = VaultCoral,
            focusedContainerColor = colors.backgroundMain.copy(alpha = 0.72f),
            unfocusedContainerColor = colors.backgroundMain.copy(alpha = 0.56f),
            focusedLabelColor = colors.accentPrimary,
            unfocusedLabelColor = colors.textSecondary,
            cursorColor = colors.accentPrimary,
            focusedTextColor = colors.textPrimary,
            unfocusedTextColor = colors.textPrimary
        ),
        shape = RoundedCornerShape(16.dp),
        modifier = modifier
            .fillMaxWidth()
            .testTag(testTag)
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PasswordStrengthMeterCard(
    password: String,
    confirmPassword: String? = null
) {
    val colors = AppTheme.colors
    val summary = remember(password, colors.accentPrimary) {
        evaluatePasswordStrength(password, colors.accentPrimary)
    }

    AnimatedVisibility(
        visible = password.isNotEmpty(),
        enter = fadeIn(tween(220)) + slideInVertically(tween(220)) { -it / 3 },
        exit = fadeOut(tween(180)) + slideOutVertically(tween(180)) { -it / 3 }
    ) {
        Surface(
            shape = RoundedCornerShape(14.dp),
            color = colors.backgroundMain.copy(alpha = 0.58f),
            border = BorderStroke(1.dp, colors.borderSubtle.copy(alpha = 0.55f)),
            modifier = Modifier.fillMaxWidth()
        ) {
            Column(
                modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = "PASSWORD STRENGTH",
                        style = MicroUpperLabel.copy(fontSize = 9.5.sp, letterSpacing = 1.4.sp),
                        color = colors.textMuted
                    )
                    Text(
                        text = summary.label,
                        fontSize = 11.5.sp,
                        fontWeight = FontWeight.Bold,
                        color = summary.color
                    )
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    for (seg in 1..4) {
                        val filled = seg <= summary.score
                        val segColor by animateColorAsState(
                            targetValue = if (filled) summary.color else colors.borderSubtle.copy(alpha = 0.35f),
                            label = "strength_seg_$seg"
                        )
                        Box(
                            modifier = Modifier
                                .weight(1f)
                                .height(4.5.dp)
                                .clip(CircleShape)
                                .background(segColor)
                        )
                    }
                }

                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    RequirementPill("8+ chars", summary.hasMinLength)
                    RequirementPill("Letter", summary.hasLetter)
                    RequirementPill("Number", summary.hasDigit)
                    RequirementPill("Symbol", summary.hasSymbol)
                    if (confirmPassword != null && confirmPassword.isNotEmpty()) {
                        val matches = password == confirmPassword
                        RequirementPill(
                            text = if (matches) "Passwords match" else "Mismatch",
                            met = matches,
                            isErrorState = !matches
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun RequirementPill(
    text: String,
    met: Boolean,
    isErrorState: Boolean = false
) {
    val colors = AppTheme.colors
    val tint = when {
        isErrorState -> VaultCoral
        met -> VaultEmerald
        else -> colors.textMuted
    }
    Surface(
        shape = CircleShape,
        color = tint.copy(alpha = if (met || isErrorState) 0.13f else 0.06f),
        border = BorderStroke(0.8.dp, tint.copy(alpha = if (met || isErrorState) 0.42f else 0.2f))
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            Icon(
                imageVector = if (isErrorState) Icons.Filled.Close else Icons.Filled.Check,
                contentDescription = null,
                tint = tint,
                modifier = Modifier.size(11.dp)
            )
            Text(
                text = text,
                fontSize = 10.5.sp,
                fontWeight = FontWeight.Medium,
                color = tint
            )
        }
    }
}

@Composable
private fun SecurityVaultHeader(
    eyebrow: String,
    title: String,
    subtitle: String,
    icon: ImageVector,
    canDismiss: Boolean,
    onDismiss: () -> Unit
) {
    val colors = AppTheme.colors
    val accent = colors.accentPrimary
    val infiniteTransition = rememberInfiniteTransition(label = "vault_crest_pulse")
    val pulse by infiniteTransition.animateFloat(
        initialValue = 0.22f,
        targetValue = 0.48f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 2400, easing = FastOutSlowInEasing),
            repeatMode = RepeatMode.Reverse
        ),
        label = "vault_pulse"
    )

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .drawBehind {
                drawCircle(
                    brush = Brush.radialGradient(
                        colors = listOf(
                            accent.copy(alpha = pulse * 0.55f),
                            VaultVioletGlow.copy(alpha = 0.10f),
                            Color.Transparent
                        ),
                        center = Offset(size.width * 0.18f, size.height * 0.35f),
                        radius = size.width * 0.65f
                    ),
                    radius = size.width * 0.65f,
                    center = Offset(size.width * 0.18f, size.height * 0.35f)
                )
            }
            .padding(start = 22.dp, end = 14.dp, top = 20.dp, bottom = 14.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.Top,
            horizontalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            Box(
                modifier = Modifier
                    .size(50.dp)
                    .clip(RoundedCornerShape(16.dp))
                    .background(
                        Brush.linearGradient(
                            colors = listOf(
                                accent.copy(alpha = 0.24f),
                                VaultVioletGlow.copy(alpha = 0.14f)
                            )
                        )
                    )
                    .border(
                        width = 1.dp,
                        brush = Brush.linearGradient(
                            colors = listOf(
                                accent.copy(alpha = 0.65f),
                                accent.copy(alpha = 0.18f)
                            )
                        ),
                        shape = RoundedCornerShape(16.dp)
                    ),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    imageVector = icon,
                    contentDescription = null,
                    tint = accent,
                    modifier = Modifier.size(24.dp)
                )
            }

            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(3.dp)
            ) {
                Text(
                    text = eyebrow.uppercase(),
                    style = MicroUpperLabel.copy(fontSize = 9.5.sp, letterSpacing = 1.9.sp),
                    color = accent
                )
                Text(
                    text = title,
                    fontFamily = CormorantSerifFamily,
                    fontSize = 27.sp,
                    lineHeight = 29.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = colors.textPrimary
                )
                Text(
                    text = subtitle,
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.textSecondary,
                    lineHeight = 17.sp
                )
            }

            IconButton(
                enabled = canDismiss,
                onClick = onDismiss,
                modifier = Modifier.size(48.dp)
            ) {
                Surface(
                    shape = CircleShape,
                    color = colors.backgroundMain.copy(alpha = 0.65f),
                    border = BorderStroke(1.dp, colors.borderSubtle.copy(alpha = 0.65f)),
                    modifier = Modifier.size(32.dp)
                ) {
                    Box(contentAlignment = Alignment.Center) {
                        Icon(
                            imageVector = Icons.Filled.Close,
                            contentDescription = "Close",
                            tint = colors.textSecondary,
                            modifier = Modifier.size(16.dp)
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun SecurityStatusBanner(
    message: String,
    isError: Boolean,
    testTag: String? = null
) {
    val tint = if (isError) VaultCoral else VaultEmerald
    Surface(
        shape = RoundedCornerShape(14.dp),
        color = tint.copy(alpha = 0.12f),
        border = BorderStroke(1.dp, tint.copy(alpha = 0.36f)),
        modifier = Modifier
            .fillMaxWidth()
            .then(if (testTag != null) Modifier.testTag(testTag) else Modifier)
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(9.dp)
        ) {
            Icon(
                imageVector = if (isError) Icons.Filled.ErrorOutline else Icons.Filled.CheckCircle,
                contentDescription = null,
                tint = tint,
                modifier = Modifier.size(17.dp)
            )
            Text(
                text = message,
                style = MaterialTheme.typography.bodySmall,
                color = tint,
                fontWeight = FontWeight.Medium,
                lineHeight = 17.sp,
                modifier = Modifier.weight(1f)
            )
        }
    }
}

/**
 * Visually rich Change Password + Forgot Password (8-Digit OTP) dialog for Settings → Account.
 */
@Composable
fun RichChangePasswordDialog(
    maskedEmail: String,
    isOtpMode: Boolean,
    onSwitchMode: (Boolean) -> Unit,
    currentPassword: String,
    onCurrentPasswordChange: (String) -> Unit,
    otpCode: String,
    onOtpCodeChange: (String) -> Unit,
    newPassword: String,
    onNewPasswordChange: (String) -> Unit,
    confirmPassword: String,
    onConfirmPasswordChange: (String) -> Unit,
    isChangingPassword: Boolean,
    isSendingOtp: Boolean,
    otpInfo: String?,
    errorMessage: String?,
    onSendOtp: () -> Unit,
    onSubmitPasswordChange: () -> Unit,
    onSubmitOtpReset: () -> Unit,
    onDismiss: () -> Unit
) {
    val colors = AppTheme.colors
    var currentVisible by remember { mutableStateOf(false) }
    var newVisible by remember { mutableStateOf(false) }
    var confirmVisible by remember { mutableStateOf(false) }
    var resendCooldown by remember { mutableIntStateOf(0) }

    LaunchedEffect(otpInfo) {
        if (!otpInfo.isNullOrBlank()) {
            resendCooldown = 30
        }
    }
    LaunchedEffect(resendCooldown) {
        if (resendCooldown > 0) {
            delay(1000L)
            resendCooldown -= 1
        }
    }

    val isBusy = isChangingPassword || isSendingOtp
    val canSubmit = if (isOtpMode) {
        otpCode.length == 8 && newPassword.length >= 8 && newPassword == confirmPassword
    } else {
        currentPassword.isNotBlank() && newPassword.length >= 8 && newPassword == confirmPassword
    }

    Dialog(
        onDismissRequest = { if (!isBusy) onDismiss() },
        properties = DialogProperties(
            usePlatformDefaultWidth = false,
            decorFitsSystemWindows = false
        )
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .imePadding()
                .padding(horizontal = 16.dp, vertical = 20.dp),
            contentAlignment = Alignment.Center
        ) {
            Surface(
                shape = RoundedCornerShape(28.dp),
                color = colors.backgroundSecondary,
                border = BorderStroke(
                    width = 1.dp,
                    brush = Brush.verticalGradient(
                        colors = listOf(
                            colors.accentPrimary.copy(alpha = 0.42f),
                            colors.borderSubtle.copy(alpha = 0.55f)
                        )
                    )
                ),
                shadowElevation = 24.dp,
                modifier = Modifier
                    .widthIn(max = 460.dp)
                    .fillMaxWidth()
                    .testTag("change_password_dialog")
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .verticalScroll(rememberScrollState())
                ) {
                    SecurityVaultHeader(
                        eyebrow = if (isOtpMode) "8-Digit OTP Recovery" else "Account Security",
                        title = if (isOtpMode) "Reset via Email Code" else "Update Password",
                        subtitle = if (isOtpMode) {
                            "Verify with your 8-digit inbox code and lock in a new password."
                        } else {
                            "Protect your Anime Universe vault with a strong password."
                        },
                        icon = if (isOtpMode) Icons.Filled.MarkEmailRead else Icons.Filled.Shield,
                        canDismiss = !isBusy,
                        onDismiss = onDismiss
                    )

                    // Luxury Segmented Mode Switcher
                    Surface(
                        shape = RoundedCornerShape(16.dp),
                        color = colors.backgroundMain.copy(alpha = 0.78f),
                        border = BorderStroke(1.dp, colors.borderSubtle.copy(alpha = 0.6f)),
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 20.dp)
                    ) {
                        Row(
                            modifier = Modifier.padding(4.dp),
                            horizontalArrangement = Arrangement.spacedBy(4.dp)
                        ) {
                            ModeSegmentTab(
                                label = "Current Password",
                                icon = Icons.Filled.Lock,
                                selected = !isOtpMode,
                                enabled = !isBusy,
                                onClick = { if (isOtpMode) onSwitchMode(false) },
                                modifier = Modifier.weight(1f)
                            )
                            ModeSegmentTab(
                                label = if (isSendingOtp && !isOtpMode) "Sending..." else "Forgot Password?",
                                icon = Icons.Filled.Key,
                                selected = isOtpMode,
                                enabled = !isBusy,
                                onClick = { if (!isOtpMode) onSendOtp() },
                                modifier = Modifier
                                    .weight(1f)
                                    .testTag("settings_forgot_password_button")
                            )
                        }
                    }

                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 20.dp, vertical = 16.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        AnimatedContent(
                            targetState = isOtpMode,
                            transitionSpec = {
                                (fadeIn(tween(240)) + slideInVertically(tween(240)) { it / 12 }) togetherWith
                                    (fadeOut(tween(180)) + slideOutVertically(tween(180)) { -it / 12 })
                            },
                            label = "change_password_mode"
                        ) { otpActive ->
                            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                                if (otpActive) {
                                    // Masked Email Verification Pill
                                    Surface(
                                        shape = RoundedCornerShape(14.dp),
                                        color = colors.accentPrimary.copy(alpha = 0.10f),
                                        border = BorderStroke(1.dp, colors.accentPrimary.copy(alpha = 0.30f)),
                                        modifier = Modifier.fillMaxWidth()
                                    ) {
                                        Row(
                                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                                        ) {
                                            Icon(
                                                imageVector = Icons.Filled.Email,
                                                contentDescription = null,
                                                tint = colors.accentPrimary,
                                                modifier = Modifier.size(18.dp)
                                            )
                                            Column(modifier = Modifier.weight(1f)) {
                                                Text(
                                                    text = "8-DIGIT CODE SENT TO",
                                                    style = MicroUpperLabel.copy(fontSize = 9.sp, letterSpacing = 1.4.sp),
                                                    color = colors.accentPrimary
                                                )
                                                Text(
                                                    text = maskedEmail.ifBlank { "your account email" },
                                                    style = MaterialTheme.typography.bodySmall,
                                                    fontWeight = FontWeight.SemiBold,
                                                    color = colors.textPrimary,
                                                    maxLines = 1,
                                                    overflow = TextOverflow.Ellipsis
                                                )
                                            }
                                            TextButton(
                                                enabled = !isBusy && resendCooldown == 0,
                                                onClick = onSendOtp,
                                                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                                                modifier = Modifier
                                                    .defaultMinSize(minHeight = 40.dp)
                                                    .testTag("resend_password_otp_button")
                                            ) {
                                                Icon(
                                                    imageVector = Icons.Filled.Refresh,
                                                    contentDescription = null,
                                                    tint = if (resendCooldown == 0) colors.accentPrimary else colors.textMuted,
                                                    modifier = Modifier.size(14.dp)
                                                )
                                                Spacer(modifier = Modifier.width(4.dp))
                                                Text(
                                                    text = when {
                                                        isSendingOtp -> "Sending"
                                                        resendCooldown > 0 -> "${resendCooldown}s"
                                                        else -> "Resend"
                                                    },
                                                    fontSize = 12.sp,
                                                    fontWeight = FontWeight.SemiBold,
                                                    color = if (resendCooldown == 0) colors.accentPrimary else colors.textMuted
                                                )
                                            }
                                        }
                                    }

                                    if (!otpInfo.isNullOrBlank()) {
                                        SecurityStatusBanner(message = otpInfo, isError = false)
                                    }

                                    EightDigitOtpInput(
                                        value = otpCode,
                                        onValueChange = onOtpCodeChange,
                                        isError = !errorMessage.isNullOrBlank(),
                                        enabled = !isBusy,
                                        fieldTestTag = "change_password_otp_input"
                                    )
                                } else {
                                    LuxuryPasswordField(
                                        value = currentPassword,
                                        onValueChange = onCurrentPasswordChange,
                                        label = "Current Password",
                                        placeholder = "Enter your current password",
                                        visible = currentVisible,
                                        onToggleVisibility = { currentVisible = !currentVisible },
                                        leadingIcon = Icons.Filled.Lock,
                                        isError = !errorMessage.isNullOrBlank(),
                                        enabled = !isBusy,
                                        toggleDescription = if (currentVisible) "Hide current password" else "Show current password",
                                        testTag = "change_current_password_input"
                                    )
                                }
                            }
                        }

                        LuxuryPasswordField(
                            value = newPassword,
                            onValueChange = onNewPasswordChange,
                            label = "New Password (8+ characters)",
                            placeholder = "Create a strong new password",
                            visible = newVisible,
                            onToggleVisibility = { newVisible = !newVisible },
                            leadingIcon = Icons.Filled.Key,
                            isError = !errorMessage.isNullOrBlank(),
                            enabled = !isBusy,
                            toggleDescription = if (newVisible) "Hide new password" else "Show new password",
                            testTag = "change_new_password_input"
                        )

                        PasswordStrengthMeterCard(
                            password = newPassword,
                            confirmPassword = confirmPassword
                        )

                        LuxuryPasswordField(
                            value = confirmPassword,
                            onValueChange = onConfirmPasswordChange,
                            label = "Confirm New Password",
                            placeholder = "Re-enter your new password",
                            visible = confirmVisible,
                            onToggleVisibility = { confirmVisible = !confirmVisible },
                            leadingIcon = Icons.Filled.Shield,
                            isError = !errorMessage.isNullOrBlank() || (confirmPassword.isNotEmpty() && newPassword != confirmPassword),
                            enabled = !isBusy,
                            toggleDescription = if (confirmVisible) "Hide confirm password" else "Show confirm password",
                            testTag = "change_confirm_password_input"
                        )

                        if (!errorMessage.isNullOrBlank()) {
                            SecurityStatusBanner(
                                message = errorMessage,
                                isError = true,
                                testTag = "change_password_error"
                            )
                        }

                        Spacer(modifier = Modifier.height(2.dp))

                        Button(
                            enabled = !isBusy && canSubmit,
                            onClick = {
                                if (isOtpMode) onSubmitOtpReset() else onSubmitPasswordChange()
                            },
                            shape = RoundedCornerShape(16.dp),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = colors.accentPrimary,
                                contentColor = colors.onAccentPrimary,
                                disabledContainerColor = colors.accentPrimary.copy(alpha = 0.28f),
                                disabledContentColor = colors.onAccentPrimary.copy(alpha = 0.65f)
                            ),
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(52.dp)
                                .pointerHoverIcon(PointerIcon.Hand)
                                .testTag("confirm_change_password_button")
                        ) {
                            if (isChangingPassword) {
                                CircularProgressIndicator(
                                    modifier = Modifier.size(18.dp),
                                    strokeWidth = 2.dp,
                                    color = colors.onAccentPrimary
                                )
                                Spacer(modifier = Modifier.width(10.dp))
                                Text(
                                    text = if (isOtpMode) "Verifying 8-Digit Code..." else "Updating Password...",
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 14.sp
                                )
                            } else {
                                Icon(
                                    imageVector = if (isOtpMode) Icons.Filled.LockReset else Icons.Filled.CheckCircle,
                                    contentDescription = null,
                                    modifier = Modifier.size(18.dp)
                                )
                                Spacer(modifier = Modifier.width(8.dp))
                                Text(
                                    text = if (isOtpMode) "Verify 8-Digit OTP & Save" else "Update Password",
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 14.5.sp
                                )
                            }
                        }

                        OutlinedButton(
                            enabled = !isBusy,
                            onClick = onDismiss,
                            shape = RoundedCornerShape(16.dp),
                            border = BorderStroke(1.dp, colors.borderSubtle.copy(alpha = 0.7f)),
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(48.dp)
                        ) {
                            Text(
                                text = "Cancel",
                                color = colors.textSecondary,
                                fontWeight = FontWeight.Medium
                            )
                        }
                    }
                }
            }
        }
    }
}

/**
 * Visually rich Forgot Password (2-step 8-Digit OTP) dialog for AuthScreen.
 */
@Composable
fun RichForgotPasswordDialog(
    identifier: String,
    onIdentifierChange: (String) -> Unit,
    resetCodeSent: Boolean,
    onSetResetCodeSent: (Boolean) -> Unit,
    otpCode: String,
    onOtpCodeChange: (String) -> Unit,
    newPassword: String,
    onNewPasswordChange: (String) -> Unit,
    confirmPassword: String,
    onConfirmPasswordChange: (String) -> Unit,
    isLoading: Boolean,
    errorMessage: String?,
    infoMessage: String?,
    onSendCode: () -> Unit,
    onConfirmReset: () -> Unit,
    onDismiss: () -> Unit
) {
    val colors = AppTheme.colors
    var newVisible by remember { mutableStateOf(false) }
    var confirmVisible by remember { mutableStateOf(false) }
    var resendCooldown by remember { mutableIntStateOf(0) }

    LaunchedEffect(resetCodeSent, infoMessage) {
        if (resetCodeSent && !infoMessage.isNullOrBlank()) {
            resendCooldown = 30
        }
    }
    LaunchedEffect(resendCooldown) {
        if (resendCooldown > 0) {
            delay(1000L)
            resendCooldown -= 1
        }
    }

    val canSubmit = if (!resetCodeSent) {
        identifier.isNotBlank()
    } else {
        identifier.isNotBlank() &&
            otpCode.length == 8 &&
            newPassword.length >= 8 &&
            newPassword == confirmPassword
    }

    Dialog(
        onDismissRequest = { if (!isLoading) onDismiss() },
        properties = DialogProperties(
            usePlatformDefaultWidth = false,
            decorFitsSystemWindows = false
        )
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .imePadding()
                .padding(horizontal = 16.dp, vertical = 20.dp),
            contentAlignment = Alignment.Center
        ) {
            Surface(
                shape = RoundedCornerShape(28.dp),
                color = colors.backgroundSecondary,
                border = BorderStroke(
                    width = 1.dp,
                    brush = Brush.verticalGradient(
                        colors = listOf(
                            colors.accentPrimary.copy(alpha = 0.45f),
                            colors.borderSubtle.copy(alpha = 0.55f)
                        )
                    )
                ),
                shadowElevation = 24.dp,
                modifier = Modifier
                    .widthIn(max = 460.dp)
                    .fillMaxWidth()
                    .testTag("forgot_password_dialog")
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .verticalScroll(rememberScrollState())
                ) {
                    SecurityVaultHeader(
                        eyebrow = if (resetCodeSent) "Step 2 of 2 • 8-Digit Code" else "Step 1 of 2 • Account Recovery",
                        title = if (resetCodeSent) "Verify & Reset" else "Forgot Password?",
                        subtitle = if (resetCodeSent) {
                            "Enter the 8-digit recovery code from your inbox and create a fresh password."
                        } else {
                            "Enter your email or username and we'll dispatch an 8-digit security code."
                        },
                        icon = if (resetCodeSent) Icons.Filled.MarkEmailRead else Icons.Filled.LockReset,
                        canDismiss = !isLoading,
                        onDismiss = onDismiss
                    )

                    // 2-Step Visual Progress Stepper
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 22.dp, vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        RecoveryStepChip(
                            number = "1",
                            label = "Account",
                            active = !resetCodeSent,
                            completed = resetCodeSent
                        )
                        val connectorColor by animateColorAsState(
                            targetValue = if (resetCodeSent) colors.accentPrimary else colors.borderSubtle.copy(alpha = 0.5f),
                            label = "stepper_connector"
                        )
                        Box(
                            modifier = Modifier
                                .weight(1f)
                                .height(2.dp)
                                .clip(CircleShape)
                                .background(connectorColor)
                        )
                        RecoveryStepChip(
                            number = "2",
                            label = "8-Digit OTP",
                            active = resetCodeSent,
                            completed = false
                        )
                    }

                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 20.dp, vertical = 14.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        OutlinedTextField(
                            value = identifier,
                            onValueChange = onIdentifierChange,
                            enabled = !isLoading,
                            label = { Text("Email or Username", fontSize = 13.sp) },
                            placeholder = { Text("name@example.com or @username", color = colors.textMuted.copy(alpha = 0.65f), fontSize = 13.5.sp) },
                            singleLine = true,
                            leadingIcon = {
                                Icon(
                                    imageVector = Icons.Filled.Email,
                                    contentDescription = null,
                                    tint = colors.accentPrimary.copy(alpha = 0.88f),
                                    modifier = Modifier.size(19.dp)
                                )
                            },
                            keyboardOptions = KeyboardOptions(
                                keyboardType = KeyboardType.Email,
                                autoCorrectEnabled = false
                            ),
                            colors = OutlinedTextFieldDefaults.colors(
                                focusedBorderColor = colors.accentPrimary,
                                unfocusedBorderColor = colors.borderSubtle.copy(alpha = 0.78f),
                                focusedContainerColor = colors.backgroundMain.copy(alpha = 0.72f),
                                unfocusedContainerColor = colors.backgroundMain.copy(alpha = 0.56f),
                                focusedLabelColor = colors.accentPrimary,
                                unfocusedLabelColor = colors.textSecondary,
                                cursorColor = colors.accentPrimary,
                                focusedTextColor = colors.textPrimary,
                                unfocusedTextColor = colors.textPrimary
                            ),
                            shape = RoundedCornerShape(16.dp),
                            modifier = Modifier
                                .fillMaxWidth()
                                .testTag("forgot_password_identifier_input")
                        )

                        AnimatedContent(
                            targetState = resetCodeSent,
                            transitionSpec = {
                                (fadeIn(tween(240)) + slideInVertically(tween(240)) { it / 10 }) togetherWith
                                    (fadeOut(tween(180)) + slideOutVertically(tween(180)) { -it / 10 })
                            },
                            label = "forgot_password_step"
                        ) { stepTwo ->
                            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                                if (!stepTwo) {
                                    Surface(
                                        shape = RoundedCornerShape(14.dp),
                                        color = colors.accentPrimary.copy(alpha = 0.08f),
                                        border = BorderStroke(1.dp, colors.accentPrimary.copy(alpha = 0.24f)),
                                        modifier = Modifier.fillMaxWidth()
                                    ) {
                                        Row(
                                            modifier = Modifier.padding(12.dp),
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                                        ) {
                                            Icon(
                                                imageVector = Icons.Filled.Shield,
                                                contentDescription = null,
                                                tint = colors.accentPrimary,
                                                modifier = Modifier.size(18.dp)
                                            )
                                            Text(
                                                text = "We'll send an 8-digit one-time verification code to the email linked to your account.",
                                                style = MaterialTheme.typography.bodySmall,
                                                color = colors.textSecondary,
                                                lineHeight = 17.sp
                                            )
                                        }
                                    }

                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.End
                                    ) {
                                        TextButton(
                                            enabled = !isLoading,
                                            onClick = { onSetResetCodeSent(true) },
                                            modifier = Modifier.defaultMinSize(minHeight = 44.dp)
                                        ) {
                                            Text(
                                                text = "Already have an 8-digit code?",
                                                color = colors.accentPrimary,
                                                fontSize = 12.5.sp,
                                                fontWeight = FontWeight.SemiBold
                                            )
                                        }
                                    }
                                } else {
                                    if (!infoMessage.isNullOrBlank()) {
                                        SecurityStatusBanner(message = infoMessage, isError = false)
                                    }

                                    EightDigitOtpInput(
                                        value = otpCode,
                                        onValueChange = onOtpCodeChange,
                                        isError = !errorMessage.isNullOrBlank(),
                                        enabled = !isLoading,
                                        fieldTestTag = "forgot_password_code_input"
                                    )

                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        TextButton(
                                            enabled = !isLoading,
                                            onClick = { onSetResetCodeSent(false) },
                                            contentPadding = PaddingValues(horizontal = 4.dp, vertical = 2.dp),
                                            modifier = Modifier.defaultMinSize(minHeight = 42.dp)
                                        ) {
                                            Text("Change account", fontSize = 12.sp, color = colors.textSecondary)
                                        }
                                        TextButton(
                                            enabled = !isLoading && resendCooldown == 0 && identifier.isNotBlank(),
                                            onClick = onSendCode,
                                            contentPadding = PaddingValues(horizontal = 6.dp, vertical = 2.dp),
                                            modifier = Modifier.defaultMinSize(minHeight = 42.dp)
                                        ) {
                                            Icon(
                                                imageVector = Icons.Filled.Refresh,
                                                contentDescription = null,
                                                tint = if (resendCooldown == 0) colors.accentPrimary else colors.textMuted,
                                                modifier = Modifier.size(14.dp)
                                            )
                                            Spacer(modifier = Modifier.width(4.dp))
                                            Text(
                                                text = if (resendCooldown > 0) "Resend in ${resendCooldown}s" else "Resend 8-Digit Code",
                                                fontSize = 12.sp,
                                                fontWeight = FontWeight.SemiBold,
                                                color = if (resendCooldown == 0) colors.accentPrimary else colors.textMuted
                                            )
                                        }
                                    }

                                    LuxuryPasswordField(
                                        value = newPassword,
                                        onValueChange = onNewPasswordChange,
                                        label = "New Password (8+ characters)",
                                        placeholder = "Create a strong new password",
                                        visible = newVisible,
                                        onToggleVisibility = { newVisible = !newVisible },
                                        leadingIcon = Icons.Filled.Key,
                                        isError = !errorMessage.isNullOrBlank(),
                                        enabled = !isLoading,
                                        toggleDescription = if (newVisible) "Hide password" else "Show password",
                                        testTag = "forgot_password_new_password_input"
                                    )

                                    PasswordStrengthMeterCard(
                                        password = newPassword,
                                        confirmPassword = confirmPassword
                                    )

                                    LuxuryPasswordField(
                                        value = confirmPassword,
                                        onValueChange = onConfirmPasswordChange,
                                        label = "Confirm New Password",
                                        placeholder = "Re-enter your new password",
                                        visible = confirmVisible,
                                        onToggleVisibility = { confirmVisible = !confirmVisible },
                                        leadingIcon = Icons.Filled.Shield,
                                        isError = !errorMessage.isNullOrBlank() || (confirmPassword.isNotEmpty() && newPassword != confirmPassword),
                                        enabled = !isLoading,
                                        toggleDescription = if (confirmVisible) "Hide confirm password" else "Show confirm password",
                                        testTag = "forgot_password_confirm_password_input"
                                    )
                                }
                            }
                        }

                        if (!errorMessage.isNullOrBlank()) {
                            SecurityStatusBanner(message = errorMessage, isError = true)
                        }

                        Button(
                            enabled = !isLoading && canSubmit,
                            onClick = { if (!resetCodeSent) onSendCode() else onConfirmReset() },
                            shape = RoundedCornerShape(16.dp),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = colors.accentPrimary,
                                contentColor = colors.onAccentPrimary,
                                disabledContainerColor = colors.accentPrimary.copy(alpha = 0.28f),
                                disabledContentColor = colors.onAccentPrimary.copy(alpha = 0.65f)
                            ),
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(52.dp)
                                .pointerHoverIcon(PointerIcon.Hand)
                                .testTag("forgot_password_submit_button")
                        ) {
                            if (isLoading) {
                                CircularProgressIndicator(
                                    modifier = Modifier.size(18.dp),
                                    strokeWidth = 2.dp,
                                    color = colors.onAccentPrimary
                                )
                                Spacer(modifier = Modifier.width(10.dp))
                                Text(
                                    text = if (!resetCodeSent) "Sending 8-Digit Code..." else "Updating Password...",
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 14.sp
                                )
                            } else {
                                Icon(
                                    imageVector = if (!resetCodeSent) Icons.Filled.MarkEmailRead else Icons.Filled.LockReset,
                                    contentDescription = null,
                                    modifier = Modifier.size(18.dp)
                                )
                                Spacer(modifier = Modifier.width(8.dp))
                                Text(
                                    text = if (!resetCodeSent) "Send 8-Digit Code" else "Verify & Set New Password",
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 14.5.sp
                                )
                            }
                        }

                        OutlinedButton(
                            enabled = !isLoading,
                            onClick = onDismiss,
                            shape = RoundedCornerShape(16.dp),
                            border = BorderStroke(1.dp, colors.borderSubtle.copy(alpha = 0.7f)),
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(48.dp)
                        ) {
                            Text(
                                text = "Back to Sign In",
                                color = colors.textSecondary,
                                fontWeight = FontWeight.Medium
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ModeSegmentTab(
    label: String,
    icon: ImageVector,
    selected: Boolean,
    enabled: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    val colors = AppTheme.colors
    val bg by animateColorAsState(
        targetValue = if (selected) colors.accentPrimary.copy(alpha = 0.18f) else Color.Transparent,
        label = "mode_tab_bg"
    )
    val border by animateColorAsState(
        targetValue = if (selected) colors.accentPrimary.copy(alpha = 0.48f) else Color.Transparent,
        label = "mode_tab_border"
    )
    val fg by animateColorAsState(
        targetValue = if (selected) colors.accentPrimary else colors.textSecondary,
        label = "mode_tab_fg"
    )

    Surface(
        shape = RoundedCornerShape(12.dp),
        color = bg,
        border = BorderStroke(1.dp, border),
        modifier = modifier
            .defaultMinSize(minHeight = 44.dp)
            .clip(RoundedCornerShape(12.dp))
            .pointerHoverIcon(PointerIcon.Hand)
            .clickable(enabled = enabled, onClick = onClick)
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.Center
        ) {
            Icon(
                imageVector = icon,
                contentDescription = null,
                tint = fg,
                modifier = Modifier.size(15.dp)
            )
            Spacer(modifier = Modifier.width(5.dp))
            Text(
                text = label,
                fontSize = 12.sp,
                fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                color = fg,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                textAlign = TextAlign.Center
            )
        }
    }
}

@Composable
private fun RecoveryStepChip(
    number: String,
    label: String,
    active: Boolean,
    completed: Boolean
) {
    val colors = AppTheme.colors
    val accent = when {
        completed -> VaultEmerald
        active -> colors.accentPrimary
        else -> colors.textMuted
    }
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Box(
            modifier = Modifier
                .size(22.dp)
                .clip(CircleShape)
                .background(accent.copy(alpha = if (active || completed) 0.18f else 0.08f))
                .border(1.dp, accent.copy(alpha = if (active || completed) 0.7f else 0.3f), CircleShape),
            contentAlignment = Alignment.Center
        ) {
            if (completed) {
                Icon(
                    imageVector = Icons.Filled.Check,
                    contentDescription = null,
                    tint = VaultEmerald,
                    modifier = Modifier.size(13.dp)
                )
            } else {
                Text(
                    text = number,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    color = accent
                )
            }
        }
        Text(
            text = label,
            fontSize = 11.5.sp,
            fontWeight = if (active || completed) FontWeight.SemiBold else FontWeight.Medium,
            color = if (active || completed) colors.textPrimary else colors.textMuted
        )
    }
}
