package com.example.ui.screens

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.content.MutableContextWrapper
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.browser.customtabs.CustomTabColorSchemeParams
import androidx.browser.customtabs.CustomTabsClient
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Email
import androidx.compose.material.icons.filled.Key
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Verified
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.input.pointer.PointerIcon
import androidx.compose.ui.input.pointer.pointerHoverIcon
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.NoCredentialException
import com.example.auth.SupabaseAuthService
import com.example.config.AppConfig
import com.example.model.BuiltInAvatar
import com.example.ui.theme.AuthCanvasBlack
import com.example.ui.theme.AuthGoldAccent
import com.example.ui.theme.AuthTextGrey
import com.example.ui.theme.AuthTextMuted
import com.example.ui.theme.AuthTextWhite
import com.example.ui.theme.InterUiFamily
import com.example.ui.theme.SoraDisplayFamily
import com.example.util.ErrorSanitizer
import com.example.viewmodel.AnimeViewModel
import com.example.viewmodel.OnboardingStage
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private enum class AuthSubView {
    LOGIN,
    SIGNUP,
    SIGNUP_VERIFY,
    FORGOT_EMAIL,
    FORGOT_RESET
}

@Composable
fun AuthScreen(
    viewModel: AnimeViewModel,
    onboardingStage: OnboardingStage = OnboardingStage.NONE,
    needsInviteOnlyGate: Boolean = false
) {
    val context = LocalContext.current
    val isLoading by viewModel.isAuthLoading.collectAsState()
    val authError by viewModel.authError.collectAsState()
    val pendingVerification by viewModel.pendingEmailVerification.collectAsState()
    val session by viewModel.authSession.collectAsState()
    val pendingOnboardingUsername by viewModel.pendingOnboardingUsername.collectAsState()
    val isCheckingUsername by viewModel.isCheckingUsername.collectAsState()
    val usernameAvailabilityError by viewModel.usernameAvailabilityError.collectAsState()

    var activeView by rememberSaveable { mutableStateOf(AuthSubView.LOGIN) }
    var identifier by rememberSaveable { mutableStateOf("") }
    var signUpEmail by rememberSaveable { mutableStateOf("") }
    var password by rememberSaveable { mutableStateOf("") }
    var confirmPassword by rememberSaveable { mutableStateOf("") }
    var signUpOtpCode by rememberSaveable { mutableStateOf("") }

    var forgotEmail by rememberSaveable { mutableStateOf("") }
    var resetOtpCode by rememberSaveable { mutableStateOf("") }
    var resetNewPassword by rememberSaveable { mutableStateOf("") }
    var resetConfirmPassword by rememberSaveable { mutableStateOf("") }

    var onboardingUsername by rememberSaveable(pendingOnboardingUsername) {
        mutableStateOf(pendingOnboardingUsername)
    }
    var selectedAvatarKey by rememberSaveable { mutableStateOf(BuiltInAvatar.AVATAR_1.key) }

    var loginPasswordVisible by rememberSaveable { mutableStateOf(false) }
    var signUpPasswordVisible by rememberSaveable { mutableStateOf(false) }
    var signUpConfirmVisible by rememberSaveable { mutableStateOf(false) }
    var resetPasswordVisible by rememberSaveable { mutableStateOf(false) }
    var resetConfirmVisible by rememberSaveable { mutableStateOf(false) }

    var localValidationError by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(pendingVerification, activeView) {
        if (activeView == AuthSubView.SIGNUP && !pendingVerification.isNullOrBlank()) {
            activeView = AuthSubView.SIGNUP_VERIFY
        }
    }

    val activeOnboardingStage = when {
        session != null && onboardingStage != OnboardingStage.NONE -> onboardingStage
        session != null && needsInviteOnlyGate -> OnboardingStage.USERNAME
        else -> OnboardingStage.NONE
    }

    if (activeOnboardingStage == OnboardingStage.NONE && activeView != AuthSubView.LOGIN) {
        BackHandler {
            localValidationError = null
            viewModel.clearAuthMessages()
            activeView = if (activeView == AuthSubView.FORGOT_RESET) {
                AuthSubView.FORGOT_EMAIL
            } else {
                AuthSubView.LOGIN
            }
        }
    }

    val coroutineScope = rememberCoroutineScope()
    val googleWebClientId = remember(context) { AppConfig.resolveGoogleWebClientId(context) }

    fun launchOAuthProvider(provider: String) {
        localValidationError = null
        viewModel.beginOAuthSignIn(provider).onSuccess { authUrl ->
            if (!launchOAuthCustomTab(context, authUrl)) {
                viewModel.reportOAuthLaunchFailure("No browser app found to complete sign-in.")
            }
        }
    }

    fun launchGoogleSignIn() {
        localValidationError = null
        val activity = context.findActivity()
        if (googleWebClientId.isBlank() || activity == null) {
            launchOAuthProvider("google")
            return
        }
        viewModel.beginNativeGoogleSignIn()
        coroutineScope.launch {
            val rawNonce = SupabaseAuthService.generatePkceVerifier()
            val hashedNonce = SupabaseAuthService.sha256HexExact(rawNonce)
            val credentialManager = CredentialManager.create(context)
            val activityContext = MutableContextWrapper(activity)

            val response = runCatching {
                val authorizedOption = GetGoogleIdOption.Builder()
                    .setFilterByAuthorizedAccounts(true)
                    .setServerClientId(googleWebClientId)
                    .setAutoSelectEnabled(false)
                    .setNonce(hashedNonce)
                    .build()
                credentialManager.getCredential(
                    request = GetCredentialRequest.Builder()
                        .addCredentialOption(authorizedOption)
                        .build(),
                    context = activityContext
                )
            }.recoverCatching { firstErr ->
                if (firstErr is NoCredentialException) {
                    val signInOption = GetSignInWithGoogleOption.Builder(googleWebClientId)
                        .setNonce(hashedNonce)
                        .build()
                    credentialManager.getCredential(
                        request = GetCredentialRequest.Builder()
                            .addCredentialOption(signInOption)
                            .build(),
                        context = activityContext
                    )
                } else {
                    throw firstErr
                }
            }

            response.onSuccess { credResponse ->
                val cred = credResponse.credential
                val idToken = if (cred is CustomCredential &&
                    cred.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL
                ) {
                    runCatching { GoogleIdTokenCredential.createFrom(cred.data).idToken }.getOrNull()
                } else null

                if (!idToken.isNullOrBlank()) {
                    viewModel.completeGoogleIdTokenSignIn(
                        idToken = idToken,
                        rawNonce = rawNonce,
                        onFallbackToBrowser = { launchOAuthProvider("google") }
                    )
                } else {
                    launchOAuthProvider("google")
                }
            }.onFailure { err ->
                if (err is GetCredentialCancellationException) {
                    viewModel.cancelExternalOAuth()
                } else {
                    launchOAuthProvider("google")
                }
            }
        }
    }

    fun switchToView(target: AuthSubView) {
        localValidationError = null
        viewModel.clearAuthMessages()
        activeView = target
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(AuthCanvasBlack)
    ) {
        AuthTopArtworkLayer(modifier = Modifier.align(Alignment.TopCenter))

        Box(
            modifier = Modifier
                .fillMaxSize()
                .systemBarsPadding()
                .imePadding(),
            contentAlignment = Alignment.TopCenter
        ) {
            AnimatedContent(
                targetState = activeOnboardingStage,
                transitionSpec = { fadeIn(tween(260)) togetherWith fadeOut(tween(200)) },
                label = "onboarding_stage_transition"
            ) { stage ->
                when (stage) {
                    OnboardingStage.USERNAME -> {
                        OnboardingUsernameStage(
                            username = onboardingUsername,
                            onUsernameChange = {
                                onboardingUsername = it
                                localValidationError = null
                                viewModel.clearUsernameError()
                            },
                            isLoading = isCheckingUsername || isLoading,
                            error = localValidationError ?: usernameAvailabilityError ?: authError,
                            onContinue = {
                                val clean = onboardingUsername.trim()
                                if (clean.length !in 2..32) {
                                    localValidationError = "Username must be between 2 and 32 characters."
                                } else {
                                    localValidationError = null
                                    viewModel.verifyAndAdvanceUsername(clean)
                                }
                            },
                            onSignOut = { viewModel.signOut() }
                        )
                    }

                    OnboardingStage.AVATAR -> {
                        RoyalAvatarSelectionStage(
                            username = pendingOnboardingUsername.ifBlank {
                                onboardingUsername.trim().ifBlank { "Member" }
                            },
                            selectedAvatarKey = selectedAvatarKey,
                            onSelectAvatar = { selectedAvatarKey = it.key },
                            isLoading = isLoading,
                            error = authError,
                            onBack = {
                                localValidationError = null
                                viewModel.backToUsernameStep()
                            },
                            onComplete = {
                                viewModel.completeRoyalAvatarOnboarding(selectedAvatarKey)
                            }
                        )
                    }

                    OnboardingStage.NONE -> {
                        BoxWithConstraints(
                            modifier = Modifier
                                .widthIn(max = 430.dp)
                                .fillMaxSize()
                        ) {
                            val viewportHeight = maxHeight
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .verticalScroll(rememberScrollState())
                                    .heightIn(min = viewportHeight)
                                    .padding(
                                        start = 32.dp,
                                        end = 32.dp,
                                        top = 24.dp,
                                        bottom = 24.dp
                                    ),
                                verticalArrangement = Arrangement.Center
                            ) {
                                Column(modifier = Modifier.fillMaxWidth()) {
                                    AuthDynamicHeader(activeView = activeView)

                                    Spacer(modifier = Modifier.height(24.dp))

                                    AnimatedContent(
                                        targetState = activeView,
                                        transitionSpec = { fadeIn(tween(220)) togetherWith fadeOut(tween(180)) },
                                        label = "auth_subview_transition"
                                    ) { currentView ->
                                        when (currentView) {
                                            AuthSubView.LOGIN -> {
                                                LoginSubViewContent(
                                                    identifier = identifier,
                                                    onIdentifierChange = {
                                                        identifier = it
                                                        localValidationError = null
                                                        viewModel.clearAuthMessages()
                                                    },
                                                    password = password,
                                                    onPasswordChange = {
                                                        password = it
                                                        localValidationError = null
                                                    },
                                                    passwordVisible = loginPasswordVisible,
                                                    onTogglePassword = { loginPasswordVisible = !loginPasswordVisible },
                                                    isLoading = isLoading,
                                                    error = localValidationError ?: authError,
                                                    info = pendingVerification,
                                                    onForgotPassword = {
                                                        forgotEmail = identifier
                                                        switchToView(AuthSubView.FORGOT_EMAIL)
                                                    },
                                                    onSubmit = {
                                                        val cleanId = identifier.trim()
                                                        when {
                                                            cleanId.isBlank() -> {
                                                                localValidationError = "Enter your email or username."
                                                            }
                                                            password.isBlank() -> {
                                                                localValidationError = "Enter your password."
                                                            }
                                                            else -> {
                                                                localValidationError = null
                                                                viewModel.signInWithIdentifier(cleanId, password)
                                                            }
                                                        }
                                                    },
                                                    onGoogleSignIn = { launchGoogleSignIn() },
                                                    onDiscordSignIn = { launchOAuthProvider("discord") }
                                                )
                                            }

                                            AuthSubView.SIGNUP -> {
                                                SignUpSubViewContent(
                                                    email = signUpEmail,
                                                    onEmailChange = {
                                                        signUpEmail = it
                                                        localValidationError = null
                                                    },
                                                    password = password,
                                                    onPasswordChange = {
                                                        password = it
                                                        localValidationError = null
                                                    },
                                                    confirmPassword = confirmPassword,
                                                    onConfirmPasswordChange = {
                                                        confirmPassword = it
                                                        localValidationError = null
                                                    },
                                                    passwordVisible = signUpPasswordVisible,
                                                    onTogglePassword = { signUpPasswordVisible = !signUpPasswordVisible },
                                                    confirmVisible = signUpConfirmVisible,
                                                    onToggleConfirm = { signUpConfirmVisible = !signUpConfirmVisible },
                                                    isLoading = isLoading,
                                                    error = localValidationError ?: authError,
                                                    onSubmit = {
                                                        val cleanEmail = signUpEmail.trim()
                                                        when {
                                                            !cleanEmail.contains("@") || !cleanEmail.contains(".") -> {
                                                                localValidationError = "Enter a valid email address."
                                                            }
                                                            password.length < 6 -> {
                                                                localValidationError = "Password must be at least 6 characters."
                                                            }
                                                            password != confirmPassword -> {
                                                                localValidationError = "Passwords do not match."
                                                            }
                                                            else -> {
                                                                localValidationError = null
                                                                viewModel.clearAuthMessages()
                                                                viewModel.signUpEmailOnly(cleanEmail, password)
                                                            }
                                                        }
                                                    }
                                                )
                                            }

                                            AuthSubView.SIGNUP_VERIFY -> {
                                                LaunchedEffect(signUpEmail, password, pendingVerification) {
                                                    if (signUpEmail.isNotBlank() && password.length >= 6) {
                                                        while (true) {
                                                            delay(3500L)
                                                            if (viewModel.checkEmailVerifiedSilently(signUpEmail, password)) {
                                                                break
                                                            }
                                                        }
                                                    }
                                                }
                                                SignUpVerifyOtpContent(
                                                    email = signUpEmail,
                                                    otpCode = signUpOtpCode,
                                                    onOtpChange = { input ->
                                                        signUpOtpCode = input.filter { it.isDigit() }.take(8)
                                                        localValidationError = null
                                                    },
                                                    isLoading = isLoading,
                                                    error = localValidationError ?: authError,
                                                    info = pendingVerification,
                                                    onResend = { viewModel.resendVerificationEmail(signUpEmail) },
                                                    onVerify = { viewModel.verifySignUpOtp(signUpEmail, signUpOtpCode) },
                                                    onChangeEmail = { switchToView(AuthSubView.SIGNUP) }
                                                )
                                            }

                                            AuthSubView.FORGOT_EMAIL -> {
                                                ForgotEmailSubViewContent(
                                                    email = forgotEmail,
                                                    onEmailChange = {
                                                        forgotEmail = it
                                                        localValidationError = null
                                                    },
                                                    isLoading = isLoading,
                                                    error = localValidationError ?: authError,
                                                    onSendOtp = {
                                                        val clean = forgotEmail.trim()
                                                        if (clean.isBlank()) {
                                                            localValidationError = "Enter your email address or username."
                                                        } else {
                                                            localValidationError = null
                                                            viewModel.sendPasswordReset(clean) {
                                                                activeView = AuthSubView.FORGOT_RESET
                                                            }
                                                        }
                                                    }
                                                )
                                            }

                                            AuthSubView.FORGOT_RESET -> {
                                                ForgotResetSubViewContent(
                                                    displayEmail = forgotEmail.trim().ifBlank { "your email" },
                                                    otpCode = resetOtpCode,
                                                    onOtpChange = { input ->
                                                        resetOtpCode = input.filter { it.isDigit() }.take(8)
                                                        localValidationError = null
                                                    },
                                                    newPassword = resetNewPassword,
                                                    onNewPasswordChange = {
                                                        resetNewPassword = it
                                                        localValidationError = null
                                                    },
                                                    confirmPassword = resetConfirmPassword,
                                                    onConfirmPasswordChange = {
                                                        resetConfirmPassword = it
                                                        localValidationError = null
                                                    },
                                                    passwordVisible = resetPasswordVisible,
                                                    onTogglePassword = { resetPasswordVisible = !resetPasswordVisible },
                                                    confirmVisible = resetConfirmVisible,
                                                    onToggleConfirm = { resetConfirmVisible = !resetConfirmVisible },
                                                    isLoading = isLoading,
                                                    error = localValidationError ?: authError,
                                                    info = pendingVerification,
                                                    onResend = {
                                                        if (forgotEmail.isNotBlank()) {
                                                            viewModel.sendPasswordReset(forgotEmail)
                                                        }
                                                    },
                                                    onSubmit = {
                                                        when {
                                                            resetOtpCode.length != 8 -> {
                                                                localValidationError = "Enter the 8-digit verification code."
                                                            }
                                                            resetNewPassword.length < 8 -> {
                                                                localValidationError = "New password must be at least 8 characters."
                                                            }
                                                            resetNewPassword != resetConfirmPassword -> {
                                                                localValidationError = "Passwords do not match."
                                                            }
                                                            else -> {
                                                                localValidationError = null
                                                                viewModel.verifyRecoveryCodeAndSetPassword(
                                                                    identifier = forgotEmail,
                                                                    otpOrLink = resetOtpCode,
                                                                    newPassword = resetNewPassword
                                                                ) {
                                                                    resetOtpCode = ""
                                                                    resetNewPassword = ""
                                                                    resetConfirmPassword = ""
                                                                    switchToView(AuthSubView.LOGIN)
                                                                }
                                                            }
                                                        }
                                                    }
                                                )
                                            }
                                        }
                                    }
                                }

                                AuthFooterSection(
                                    activeView = activeView,
                                    onSwitchToSignUp = { switchToView(AuthSubView.SIGNUP) },
                                    onSwitchToLogin = { switchToView(AuthSubView.LOGIN) },
                                    onContinueAsGuest = { viewModel.enterLocalPreviewMode() }
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun AuthDynamicHeader(activeView: AuthSubView) {
    val title: AnnotatedString = when (activeView) {
        AuthSubView.LOGIN -> buildAnnotatedString {
            withStyle(SpanStyle(color = AuthTextWhite)) { append("Welcome to\nAnime") }
            withStyle(SpanStyle(color = AuthGoldAccent)) { append("Universe") }
        }
        AuthSubView.SIGNUP -> buildAnnotatedString {
            withStyle(SpanStyle(color = AuthTextWhite)) { append("Join the\nAnime") }
            withStyle(SpanStyle(color = AuthGoldAccent)) { append("Universe") }
        }
        AuthSubView.SIGNUP_VERIFY -> buildAnnotatedString {
            withStyle(SpanStyle(color = AuthTextWhite)) { append("Verify ") }
            withStyle(SpanStyle(color = AuthGoldAccent)) { append("Email") }
        }
        AuthSubView.FORGOT_EMAIL -> buildAnnotatedString {
            withStyle(SpanStyle(color = AuthTextWhite)) { append("Reset ") }
            withStyle(SpanStyle(color = AuthGoldAccent)) { append("Password") }
        }
        AuthSubView.FORGOT_RESET -> buildAnnotatedString {
            withStyle(SpanStyle(color = AuthTextWhite)) { append("Verify ") }
            withStyle(SpanStyle(color = AuthGoldAccent)) { append("Code") }
        }
    }

    val subtitle = when (activeView) {
        AuthSubView.LOGIN -> "Access your anime vault, track progress, and discover new worlds."
        AuthSubView.SIGNUP -> "Create an account to start tracking your ultimate watchlist."
        AuthSubView.SIGNUP_VERIFY -> "Enter the 8-digit verification code sent to your email to continue."
        AuthSubView.FORGOT_EMAIL -> "Enter your email to receive a secure verification code."
        AuthSubView.FORGOT_RESET -> "Enter the OTP sent to your email and create a new password."
    }

    Column(modifier = Modifier.fillMaxWidth()) {
        Text(
            text = title,
            fontFamily = SoraDisplayFamily,
            fontSize = 28.sp,
            lineHeight = 36.sp,
            fontWeight = FontWeight.Medium,
            letterSpacing = (-0.3).sp
        )
        Spacer(modifier = Modifier.height(8.dp))
        Text(
            text = subtitle,
            fontFamily = InterUiFamily,
            fontSize = 14.sp,
            lineHeight = 21.sp,
            color = AuthTextGrey
        )
    }
}

@Composable
private fun LoginSubViewContent(
    identifier: String,
    onIdentifierChange: (String) -> Unit,
    password: String,
    onPasswordChange: (String) -> Unit,
    passwordVisible: Boolean,
    onTogglePassword: () -> Unit,
    isLoading: Boolean,
    error: String?,
    info: String?,
    onForgotPassword: () -> Unit,
    onSubmit: () -> Unit,
    onGoogleSignIn: () -> Unit,
    onDiscordSignIn: () -> Unit
) {
    Column(modifier = Modifier.fillMaxWidth()) {
        SeamlessUnderlineField(
            label = "Email or Username",
            value = identifier,
            onValueChange = onIdentifierChange,
            placeholder = "you@example.com or username",
            leadingIcon = Icons.Filled.Person,
            keyboardType = KeyboardType.Email,
            imeAction = ImeAction.Next,
            modifier = Modifier.testTag("auth_email_input")
        )

        Spacer(modifier = Modifier.height(22.dp))

        SeamlessUnderlineField(
            label = "Password",
            value = password,
            onValueChange = onPasswordChange,
            placeholder = "Enter your password",
            leadingIcon = Icons.Filled.Key,
            keyboardType = KeyboardType.Password,
            imeAction = ImeAction.Done,
            onImeAction = onSubmit,
            isPassword = true,
            passwordVisible = passwordVisible,
            onTogglePassword = onTogglePassword,
            trailingHeaderContent = {
                Text(
                    text = "Forgot Password?",
                    fontFamily = InterUiFamily,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Medium,
                    color = AuthGoldAccent,
                    modifier = Modifier
                        .pointerHoverIcon(PointerIcon.Hand)
                        .clip(RoundedCornerShape(6.dp))
                        .clickable(onClick = onForgotPassword)
                        .padding(horizontal = 4.dp, vertical = 2.dp)
                        .testTag("forgot_password_button")
                )
            },
            modifier = Modifier.testTag("auth_password_input")
        )

        if (!error.isNullOrBlank() || !info.isNullOrBlank()) {
            Spacer(modifier = Modifier.height(14.dp))
            AuthFeedbackBanner(error = error, info = info)
        }

        Spacer(modifier = Modifier.height(28.dp))

        AuthGoldPillButton(
            text = "Sign In",
            isLoading = isLoading,
            enabled = !isLoading,
            onClick = onSubmit,
            modifier = Modifier.testTag("auth_submit_button")
        )

        AuthContinueWithDivider(
            modifier = Modifier.padding(vertical = 26.dp)
        )

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(20.dp, Alignment.CenterHorizontally),
            verticalAlignment = Alignment.CenterVertically
        ) {
            SocialOAuthCircleButton(
                contentDescription = "Continue with Google",
                enabled = !isLoading,
                onClick = onGoogleSignIn,
                modifier = Modifier.testTag("auth_google_button")
            ) {
                GoogleLogoVector()
            }

            SocialOAuthCircleButton(
                contentDescription = "Continue with Discord",
                enabled = !isLoading,
                onClick = onDiscordSignIn,
                modifier = Modifier.testTag("auth_discord_button")
            ) {
                DiscordLogoVector()
            }
        }
    }
}

@Composable
private fun SignUpSubViewContent(
    email: String,
    onEmailChange: (String) -> Unit,
    password: String,
    onPasswordChange: (String) -> Unit,
    confirmPassword: String,
    onConfirmPasswordChange: (String) -> Unit,
    passwordVisible: Boolean,
    onTogglePassword: () -> Unit,
    confirmVisible: Boolean,
    onToggleConfirm: () -> Unit,
    isLoading: Boolean,
    error: String?,
    onSubmit: () -> Unit
) {
    Column(modifier = Modifier.fillMaxWidth()) {
        SeamlessUnderlineField(
            label = "Email Address",
            value = email,
            onValueChange = onEmailChange,
            placeholder = "you@example.com",
            leadingIcon = Icons.Filled.Person,
            keyboardType = KeyboardType.Email,
            imeAction = ImeAction.Next,
            modifier = Modifier.testTag("auth_email_input")
        )

        Spacer(modifier = Modifier.height(22.dp))

        SeamlessUnderlineField(
            label = "Password (8+ characters)",
            value = password,
            onValueChange = onPasswordChange,
            placeholder = "Create a strong password",
            leadingIcon = Icons.Filled.Key,
            keyboardType = KeyboardType.Password,
            imeAction = ImeAction.Next,
            isPassword = true,
            passwordVisible = passwordVisible,
            onTogglePassword = onTogglePassword,
            modifier = Modifier.testTag("auth_password_input")
        )

        Spacer(modifier = Modifier.height(22.dp))

        SeamlessUnderlineField(
            label = "Confirm Password",
            value = confirmPassword,
            onValueChange = onConfirmPasswordChange,
            placeholder = "Re-enter your password",
            leadingIcon = Icons.Filled.Key,
            keyboardType = KeyboardType.Password,
            imeAction = ImeAction.Done,
            onImeAction = onSubmit,
            isPassword = true,
            passwordVisible = confirmVisible,
            onTogglePassword = onToggleConfirm,
            modifier = Modifier.testTag("auth_confirm_password_input")
        )

        if (!error.isNullOrBlank()) {
            Spacer(modifier = Modifier.height(14.dp))
            AuthFeedbackBanner(error = error, info = null)
        }

        Spacer(modifier = Modifier.height(28.dp))

        AuthGoldPillButton(
            text = "Create Account",
            isLoading = isLoading,
            enabled = !isLoading,
            onClick = onSubmit,
            modifier = Modifier.testTag("auth_submit_button")
        )
    }
}

@Composable
private fun SignUpVerifyOtpContent(
    email: String,
    otpCode: String,
    onOtpChange: (String) -> Unit,
    isLoading: Boolean,
    error: String?,
    info: String?,
    onResend: () -> Unit,
    onVerify: () -> Unit,
    onChangeEmail: () -> Unit
) {
    Column(modifier = Modifier.fillMaxWidth()) {
        Text(
            text = buildAnnotatedString {
                withStyle(SpanStyle(color = AuthTextGrey)) {
                    append("A verification code has been sent to\n")
                }
                withStyle(SpanStyle(color = AuthGoldAccent, fontWeight = FontWeight.Medium)) {
                    append(ErrorSanitizer.maskEmail(email).ifBlank { "your email" })
                }
            },
            fontFamily = InterUiFamily,
            fontSize = 13.sp,
            lineHeight = 20.sp
        )

        Spacer(modifier = Modifier.height(22.dp))

        SeamlessUnderlineField(
            label = "8-Digit Code",
            value = otpCode,
            onValueChange = onOtpChange,
            placeholder = "00000000",
            leadingIcon = Icons.Filled.Verified,
            keyboardType = KeyboardType.Number,
            imeAction = ImeAction.Done,
            onImeAction = onVerify,
            isOtp = true,
            trailingHeaderContent = {
                Text(
                    text = "Resend",
                    fontFamily = InterUiFamily,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Medium,
                    color = AuthGoldAccent,
                    modifier = Modifier
                        .pointerHoverIcon(PointerIcon.Hand)
                        .clickable(enabled = !isLoading, onClick = onResend)
                        .padding(horizontal = 4.dp, vertical = 2.dp)
                        .testTag("auth_resend_email_button")
                )
            },
            modifier = Modifier.testTag("signup_verification_code_input")
        )

        if (!error.isNullOrBlank() || !info.isNullOrBlank()) {
            Spacer(modifier = Modifier.height(14.dp))
            AuthFeedbackBanner(error = error, info = info)
        }

        Spacer(modifier = Modifier.height(28.dp))

        AuthGoldPillButton(
            text = "Verify & Continue",
            isLoading = isLoading,
            enabled = !isLoading && otpCode.length == 8,
            onClick = onVerify,
            modifier = Modifier.testTag("auth_confirmed_signin_button")
        )

        Spacer(modifier = Modifier.height(18.dp))

        Text(
            text = "Change Email Address",
            fontFamily = InterUiFamily,
            fontSize = 13.sp,
            color = AuthTextGrey,
            textAlign = TextAlign.Center,
            modifier = Modifier
                .fillMaxWidth()
                .pointerHoverIcon(PointerIcon.Hand)
                .clickable(enabled = !isLoading, onClick = onChangeEmail)
                .padding(vertical = 6.dp)
                .testTag("auth_edit_signup_email_button")
        )
    }
}

@Composable
private fun ForgotEmailSubViewContent(
    email: String,
    onEmailChange: (String) -> Unit,
    isLoading: Boolean,
    error: String?,
    onSendOtp: () -> Unit
) {
    Column(modifier = Modifier.fillMaxWidth()) {
        SeamlessUnderlineField(
            label = "Email Address",
            value = email,
            onValueChange = onEmailChange,
            placeholder = "you@example.com",
            leadingIcon = Icons.Filled.Email,
            keyboardType = KeyboardType.Email,
            imeAction = ImeAction.Send,
            onImeAction = onSendOtp,
            modifier = Modifier.testTag("forgot_email_input")
        )

        if (!error.isNullOrBlank()) {
            Spacer(modifier = Modifier.height(14.dp))
            AuthFeedbackBanner(error = error, info = null)
        }

        Spacer(modifier = Modifier.height(28.dp))

        AuthGoldPillButton(
            text = "Send OTP",
            isLoading = isLoading,
            enabled = !isLoading,
            onClick = onSendOtp,
            modifier = Modifier.testTag("forgot_send_otp_button")
        )
    }
}

@Composable
private fun ForgotResetSubViewContent(
    displayEmail: String,
    otpCode: String,
    onOtpChange: (String) -> Unit,
    newPassword: String,
    onNewPasswordChange: (String) -> Unit,
    confirmPassword: String,
    onConfirmPasswordChange: (String) -> Unit,
    passwordVisible: Boolean,
    onTogglePassword: () -> Unit,
    confirmVisible: Boolean,
    onToggleConfirm: () -> Unit,
    isLoading: Boolean,
    error: String?,
    info: String?,
    onResend: () -> Unit,
    onSubmit: () -> Unit
) {
    Column(modifier = Modifier.fillMaxWidth()) {
        Text(
            text = buildAnnotatedString {
                withStyle(SpanStyle(color = AuthTextGrey)) {
                    append("A verification code has been sent to\n")
                }
                withStyle(SpanStyle(color = AuthGoldAccent, fontWeight = FontWeight.Medium)) {
                    append(displayEmail)
                }
            },
            fontFamily = InterUiFamily,
            fontSize = 13.sp,
            lineHeight = 20.sp
        )

        Spacer(modifier = Modifier.height(22.dp))

        SeamlessUnderlineField(
            label = "8-Digit Code",
            value = otpCode,
            onValueChange = onOtpChange,
            placeholder = "00000000",
            leadingIcon = Icons.Filled.Verified,
            keyboardType = KeyboardType.Number,
            imeAction = ImeAction.Next,
            isOtp = true,
            trailingHeaderContent = {
                Text(
                    text = "Resend",
                    fontFamily = InterUiFamily,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Medium,
                    color = AuthGoldAccent,
                    modifier = Modifier
                        .pointerHoverIcon(PointerIcon.Hand)
                        .clickable(enabled = !isLoading, onClick = onResend)
                        .padding(horizontal = 4.dp, vertical = 2.dp)
                        .testTag("forgot_resend_otp_button")
                )
            },
            modifier = Modifier.testTag("forgot_otp_input")
        )

        Spacer(modifier = Modifier.height(22.dp))

        SeamlessUnderlineField(
            label = "New Password",
            value = newPassword,
            onValueChange = onNewPasswordChange,
            placeholder = "Create a strong password",
            leadingIcon = Icons.Filled.Key,
            keyboardType = KeyboardType.Password,
            imeAction = ImeAction.Next,
            isPassword = true,
            passwordVisible = passwordVisible,
            onTogglePassword = onTogglePassword,
            modifier = Modifier.testTag("forgot_new_password_input")
        )

        Spacer(modifier = Modifier.height(22.dp))

        SeamlessUnderlineField(
            label = "Confirm Password",
            value = confirmPassword,
            onValueChange = onConfirmPasswordChange,
            placeholder = "Re-enter your password",
            leadingIcon = Icons.Filled.Key,
            keyboardType = KeyboardType.Password,
            imeAction = ImeAction.Done,
            onImeAction = onSubmit,
            isPassword = true,
            passwordVisible = confirmVisible,
            onTogglePassword = onToggleConfirm,
            modifier = Modifier.testTag("forgot_confirm_password_input")
        )

        if (!error.isNullOrBlank() || !info.isNullOrBlank()) {
            Spacer(modifier = Modifier.height(14.dp))
            AuthFeedbackBanner(error = error, info = info)
        }

        Spacer(modifier = Modifier.height(28.dp))

        AuthGoldPillButton(
            text = "Update Password",
            isLoading = isLoading,
            enabled = !isLoading,
            onClick = onSubmit,
            modifier = Modifier.testTag("forgot_update_password_button")
        )
    }
}

@Composable
private fun AuthFooterSection(
    activeView: AuthSubView,
    onSwitchToSignUp: () -> Unit,
    onSwitchToLogin: () -> Unit,
    onContinueAsGuest: () -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = 24.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        when (activeView) {
            AuthSubView.LOGIN -> {
                Row(
                    horizontalArrangement = Arrangement.Center,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = "Don't have an account? ",
                        fontFamily = InterUiFamily,
                        fontSize = 14.sp,
                        color = AuthTextGrey
                    )
                    Text(
                        text = "Sign Up",
                        fontFamily = InterUiFamily,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = AuthGoldAccent,
                        modifier = Modifier
                            .pointerHoverIcon(PointerIcon.Hand)
                            .clip(RoundedCornerShape(6.dp))
                            .clickable(onClick = onSwitchToSignUp)
                            .padding(horizontal = 4.dp, vertical = 4.dp)
                            .testTag("auth_tab_signup")
                    )
                }

                Spacer(modifier = Modifier.height(12.dp))

                Text(
                    text = "Continue without an account",
                    fontFamily = InterUiFamily,
                    fontSize = 14.sp,
                    color = AuthTextMuted,
                    modifier = Modifier
                        .pointerHoverIcon(PointerIcon.Hand)
                        .clip(RoundedCornerShape(6.dp))
                        .clickable(onClick = onContinueAsGuest)
                        .padding(horizontal = 8.dp, vertical = 6.dp)
                        .testTag("local_preview_button")
                )
            }

            AuthSubView.SIGNUP, AuthSubView.SIGNUP_VERIFY -> {
                Row(
                    horizontalArrangement = Arrangement.Center,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = "Already have an account? ",
                        fontFamily = InterUiFamily,
                        fontSize = 14.sp,
                        color = AuthTextGrey
                    )
                    Text(
                        text = "Sign In",
                        fontFamily = InterUiFamily,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = AuthGoldAccent,
                        modifier = Modifier
                            .pointerHoverIcon(PointerIcon.Hand)
                            .clip(RoundedCornerShape(6.dp))
                            .clickable(onClick = onSwitchToLogin)
                            .padding(horizontal = 4.dp, vertical = 4.dp)
                            .testTag("auth_tab_signin")
                    )
                }
            }

            AuthSubView.FORGOT_EMAIL, AuthSubView.FORGOT_RESET -> {
                Text(
                    text = "← Back to Sign In",
                    fontFamily = InterUiFamily,
                    fontSize = 14.sp,
                    color = AuthTextGrey,
                    modifier = Modifier
                        .pointerHoverIcon(PointerIcon.Hand)
                        .clip(RoundedCornerShape(6.dp))
                        .clickable(onClick = onSwitchToLogin)
                        .padding(horizontal = 8.dp, vertical = 6.dp)
                        .testTag("auth_back_to_signin_button")
                )
            }
        }
    }
}

private tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}

private fun launchOAuthCustomTab(context: Context, authUrl: String): Boolean {
    val uri = Uri.parse(authUrl)
    val preferredPkg = runCatching {
        CustomTabsClient.getPackageName(
            context,
            listOf("com.android.chrome", "com.chrome.beta", "com.chrome.dev", "com.sec.android.app.sbrowser"),
            true
        ) ?: CustomTabsClient.getPackageName(context, null, false)
    }.getOrNull()

    return runCatching {
        val darkScheme = CustomTabColorSchemeParams.Builder()
            .setToolbarColor(AuthCanvasBlack.toArgb())
            .setNavigationBarColor(AuthCanvasBlack.toArgb())
            .build()
        val customTabsIntent = CustomTabsIntent.Builder()
            .setColorScheme(CustomTabsIntent.COLOR_SCHEME_DARK)
            .setDefaultColorSchemeParams(darkScheme)
            .setShowTitle(true)
            .setShareState(CustomTabsIntent.SHARE_STATE_OFF)
            .build()
        if (!preferredPkg.isNullOrBlank()) {
            customTabsIntent.intent.`package` = preferredPkg
        }
        if (context !is Activity) {
            customTabsIntent.intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        customTabsIntent.launchUrl(context, uri)
        true
    }.getOrElse {
        runCatching {
            val fallbackIntent = Intent(Intent.ACTION_VIEW, uri).apply {
                if (context !is Activity) addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(fallbackIntent)
            true
        }.getOrDefault(false)
    }
}
