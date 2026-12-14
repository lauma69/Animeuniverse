package com.example.ui.screens

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Verified
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.PointerIcon
import androidx.compose.ui.input.pointer.pointerHoverIcon
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.model.BuiltInAvatar
import com.example.ui.theme.AuthCanvasBlack
import com.example.ui.theme.AuthGoldAccent
import com.example.ui.theme.AuthGoldEnd
import com.example.ui.theme.AuthGoldStart
import com.example.ui.theme.AuthHairline
import com.example.ui.theme.AuthTextGrey
import com.example.ui.theme.AuthTextWhite
import com.example.ui.theme.InterUiFamily
import com.example.ui.theme.MicroUpperLabel
import com.example.ui.theme.SoraDisplayFamily
import com.example.ui.widgets.RoundAvatarCarousel
import com.example.ui.widgets.drawableRes
import com.example.ui.widgets.rememberReducedMotion

@Composable
internal fun OnboardingUsernameStage(
    username: String,
    onUsernameChange: (String) -> Unit,
    isLoading: Boolean,
    error: String?,
    onContinue: () -> Unit,
    onSignOut: () -> Unit
) {
    Column(
        modifier = Modifier
            .widthIn(max = 430.dp)
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 32.dp, vertical = 48.dp)
            .testTag("onboarding_username_screen"),
        verticalArrangement = Arrangement.spacedBy(22.dp)
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                Icon(
                    imageVector = Icons.Filled.Verified,
                    contentDescription = null,
                    tint = AuthGoldAccent,
                    modifier = Modifier.size(16.dp)
                )
                Text(
                    text = "Step 1 of 2 • Account Verified",
                    fontFamily = InterUiFamily,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = AuthGoldAccent
                )
            }

            Text(
                text = buildAnnotatedString {
                    withStyle(SpanStyle(color = AuthTextWhite)) { append("Claim Your\n") }
                    withStyle(SpanStyle(color = AuthGoldAccent)) { append("Identity") }
                },
                fontFamily = SoraDisplayFamily,
                fontSize = 28.sp,
                lineHeight = 36.sp,
                fontWeight = FontWeight.Medium,
                letterSpacing = (-0.3).sp
            )

            Text(
                text = "Pick a unique handle so friends can find your reviews and collections.",
                fontFamily = InterUiFamily,
                fontSize = 14.sp,
                lineHeight = 21.sp,
                color = AuthTextGrey
            )
        }

        SeamlessUnderlineField(
            label = "Unique Username",
            value = username,
            onValueChange = onUsernameChange,
            placeholder = "2–32 characters",
            leadingIcon = Icons.Filled.Person,
            imeAction = ImeAction.Done,
            onImeAction = onContinue,
            modifier = Modifier.testTag("onboarding_username_input")
        )

        AuthFeedbackBanner(error = error, info = null)

        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
            AuthGoldPillButton(
                text = "Continue",
                isLoading = isLoading,
                enabled = !isLoading,
                onClick = onContinue,
                modifier = Modifier.testTag("onboarding_username_next_button")
            )

            OutlinedButton(
                onClick = onSignOut,
                enabled = !isLoading,
                shape = CircleShape,
                border = BorderStroke(1.dp, AuthHairline),
                modifier = Modifier
                    .fillMaxWidth()
                    .height(50.dp)
                    .pointerHoverIcon(PointerIcon.Hand)
                    .testTag("onboarding_signout_button")
            ) {
                Text(
                    text = "Sign Out",
                    fontFamily = InterUiFamily,
                    fontSize = 14.sp,
                    color = AuthTextGrey
                )
            }
        }
    }
}

@Composable
internal fun RoyalAvatarSelectionStage(
    username: String,
    selectedAvatarKey: String,
    onSelectAvatar: (BuiltInAvatar) -> Unit,
    isLoading: Boolean,
    error: String?,
    onBack: () -> Unit,
    onComplete: () -> Unit
) {
    val selectedPreset = remember(selectedAvatarKey) { BuiltInAvatar.fromKey(selectedAvatarKey) }
    val reducedMotion = rememberReducedMotion()

    val shimmerAlpha = if (reducedMotion) {
        0.72f
    } else {
        val transition = rememberInfiniteTransition(label = "royal_halo")
        val anim by transition.animateFloat(
            initialValue = 0.48f,
            targetValue = 0.92f,
            animationSpec = infiniteRepeatable(
                animation = tween(1800),
                repeatMode = RepeatMode.Reverse
            ),
            label = "halo_pulse"
        )
        anim
    }

    Column(
        modifier = Modifier
            .widthIn(max = 460.dp)
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 28.dp, vertical = 40.dp)
            .testTag("royal_pfp_screen"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(18.dp)
    ) {
        Column(
            modifier = Modifier.fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            Text(
                text = "Step 2 of 2",
                fontFamily = InterUiFamily,
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                color = AuthGoldAccent
            )
            Text(
                text = buildAnnotatedString {
                    withStyle(SpanStyle(color = AuthTextWhite)) { append("Royal ") }
                    withStyle(SpanStyle(color = AuthGoldAccent)) { append("Portrait") }
                },
                fontFamily = SoraDisplayFamily,
                fontSize = 28.sp,
                lineHeight = 36.sp,
                fontWeight = FontWeight.Medium
            )
        }

        Surface(
            shape = CircleShape,
            color = AuthGoldAccent.copy(alpha = 0.14f),
            border = BorderStroke(1.dp, AuthGoldAccent.copy(alpha = 0.40f))
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                Icon(
                    imageVector = Icons.Filled.AutoAwesome,
                    contentDescription = null,
                    tint = AuthGoldAccent,
                    modifier = Modifier.size(14.dp)
                )
                Text(
                    text = "RESERVED FOR @$username",
                    style = MicroUpperLabel.copy(fontSize = 9.sp, letterSpacing = 1.8.sp),
                    color = AuthGoldStart
                )
            }
        }

        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier.padding(vertical = 4.dp)
        ) {
            Box(
                modifier = Modifier
                    .size(146.dp)
                    .background(
                        Brush.radialGradient(
                            colors = listOf(
                                AuthGoldAccent.copy(alpha = shimmerAlpha * 0.40f),
                                selectedPreset.primaryColor.copy(alpha = 0.18f),
                                Color.Transparent
                            )
                        ),
                        CircleShape
                    )
            )
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier
                    .size(124.dp)
                    .clip(CircleShape)
                    .border(
                        width = 2.5.dp,
                        brush = Brush.linearGradient(
                            listOf(AuthGoldEnd, AuthGoldStart, AuthGoldAccent)
                        ),
                        shape = CircleShape
                    )
                    .padding(5.dp)
                    .border(
                        width = 1.dp,
                        color = AuthGoldAccent.copy(alpha = 0.45f),
                        shape = CircleShape
                    )
                    .padding(4.dp)
            ) {
                AnimatedContent(
                    targetState = selectedPreset,
                    transitionSpec = {
                        (fadeIn(tween(240)) + scaleIn(initialScale = 0.90f)) togetherWith
                            (fadeOut(tween(180)) + scaleOut(targetScale = 1.06f))
                    },
                    label = "royal_spotlight_portrait"
                ) { preset ->
                    Image(
                        painter = painterResource(id = preset.drawableRes()),
                        contentDescription = "${preset.displayName} Royal Portrait",
                        contentScale = ContentScale.Crop,
                        modifier = Modifier
                            .fillMaxSize()
                            .clip(CircleShape)
                    )
                }
            }

            Surface(
                shape = CircleShape,
                color = AuthCanvasBlack,
                border = BorderStroke(1.2.dp, AuthGoldAccent),
                shadowElevation = 6.dp,
                modifier = Modifier.align(Alignment.BottomCenter)
            ) {
                Text(
                    text = selectedPreset.displayName,
                    style = MaterialTheme.typography.labelMedium,
                    fontWeight = FontWeight.Bold,
                    color = AuthGoldStart,
                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 4.dp)
                )
            }
        }

        Text(
            text = "Select your official portrait from the Royal Collection below.",
            fontFamily = InterUiFamily,
            fontSize = 13.sp,
            color = AuthTextGrey,
            textAlign = TextAlign.Center
        )

        RoundAvatarCarousel(
            selectedKey = selectedAvatarKey,
            onSelectAvatar = onSelectAvatar,
            avatarDiameter = 74.dp,
            showLabels = true,
            darkSurface = true
        )

        AuthFeedbackBanner(error = error, info = null)

        Spacer(modifier = Modifier.height(4.dp))

        Row(
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.fillMaxWidth()
        ) {
            OutlinedButton(
                onClick = onBack,
                enabled = !isLoading,
                shape = CircleShape,
                border = BorderStroke(1.dp, AuthHairline),
                modifier = Modifier
                    .weight(0.42f)
                    .height(58.dp)
                    .pointerHoverIcon(PointerIcon.Hand)
                    .testTag("onboarding_back_button")
            ) {
                Icon(
                    imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                    contentDescription = "Back",
                    tint = AuthTextWhite,
                    modifier = Modifier.size(18.dp)
                )
            }
            AuthGoldPillButton(
                text = "Enter Realm",
                isLoading = isLoading,
                enabled = !isLoading,
                onClick = onComplete,
                modifier = Modifier
                    .weight(1f)
                    .testTag("onboarding_complete_button")
            )
        }
    }
}
