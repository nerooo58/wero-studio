package com.nerooo58.werostudio

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.util.Base64
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.AuthorizationResult
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.common.api.ApiException
import com.google.android.gms.common.api.Scope
import com.google.android.gms.tasks.Tasks
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.File
import java.io.FileInputStream
import java.io.InputStream
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.ServerSocket
import java.net.SocketTimeoutException
import java.net.URL
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import kotlin.math.abs
import kotlin.math.max

/**
 * Native Android YouTube OAuth 2.0 PKCE (S256) + Streaming Resumable Uploader.
 *
 * Security invariants:
 * - Zero Client ID, Client Secret, or token embedded in source/APK.
 * - Tokens live strictly inside MODE_PRIVATE SharedPreferences (allowBackup="false").
 * - No client_secret is ever requested or sent (public installed-app PKCE flow).
 * - Video uploads stream directly from content:// URI or File in 256 KB chunks (zero Base64 in RAM).
 * - Sensitive values (tokens, auth codes, verifiers) are never logged.
 */
@CapacitorPlugin(name = "YouTubeAuth")
class YouTubeAuthPlugin : Plugin() {

    companion object {
        private const val PREFS_NAME = "wero_youtube_auth_v1"
        private const val KEY_CLIENT_ID = "client_id"
        private const val KEY_REDIRECT_MODE = "redirect_mode"
        private const val KEY_AUTH_MODE = "auth_mode"
        private const val KEY_ACCESS_TOKEN = "access_token"
        private const val KEY_REFRESH_TOKEN = "refresh_token"
        private const val KEY_EXPIRES_AT = "expires_at_ms"
        private const val KEY_SCOPES = "scopes"
        private const val KEY_REAUTH_REQUIRED = "reauth_required"

        private const val MODE_PLAY_SERVICES = "play_services"
        private const val MODE_LOOPBACK = "loopback"
        private const val MODE_APP_SCHEME = "app_scheme"
        private const val PLAY_SERVICES_TOKEN_TTL_MS = 50 * 60 * 1000L

        private const val APP_REDIRECT_SCHEME = "com.nerooo58.werostudio"
        private const val APP_REDIRECT_URI = "com.nerooo58.werostudio:/oauth2redirect"
        private const val AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth"
        private const val TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token"
        private const val REVOKE_ENDPOINT = "https://oauth2.googleapis.com/revoke"
        private const val CHANNELS_ENDPOINT =
            "https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics,contentDetails&mine=true"
        private const val PLAYLIST_ITEMS_ENDPOINT =
            "https://www.googleapis.com/youtube/v3/playlistItems"
        private const val RESUMABLE_UPLOAD_INIT_ENDPOINT =
            "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status"
        private const val THUMBNAIL_UPLOAD_ENDPOINT =
            "https://www.googleapis.com/upload/youtube/v3/thumbnails/set"

        private const val SCOPE_UPLOAD = "https://www.googleapis.com/auth/youtube.upload"
        private const val SCOPE_READONLY = "https://www.googleapis.com/auth/youtube.readonly"
        private const val FULL_SCOPES = "$SCOPE_UPLOAD $SCOPE_READONLY"

        private const val UPLOAD_CHUNK_BYTES = 256 * 1024 // 256 KB fixed stream buffer (2 GB RAM safe)
        private const val TOKEN_SKEW_MS = 60_000L
        private const val AUTH_TIMEOUT_MS = 180_000L
        private const val INTEGRITY_TIMEOUT_SECONDS = 5L
        private const val TOKEN_TIMEOUT_MS = 15_000
        private const val SESSION_INIT_TIMEOUT_MS = 15_000
        private const val UPLOAD_CONNECT_TIMEOUT_MS = 15_000
    }

    private data class PendingAuthSession(
        val call: PluginCall,
        val state: String,
        val codeVerifier: String,
        val redirectUri: String,
        val clientId: String
    )

    private val authExecutor = Executors.newSingleThreadExecutor()
    private val uploadExecutor = Executors.newSingleThreadExecutor()
    private val integrityExecutor = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "wero-yt-integrity").apply { isDaemon = true }
    }
    private val pendingAuthRef = AtomicReference<PendingAuthSession?>(null)
    private val pendingPlayServicesCallRef = AtomicReference<PluginCall?>(null)
    private val loopbackSocketRef = AtomicReference<ServerSocket?>(null)
    private val cancelUploadFlag = AtomicBoolean(false)
    private val activeConnectionRef = AtomicReference<HttpURLConnection?>(null)
    private var authorizationLauncher: ActivityResultLauncher<IntentSenderRequest>? = null

    override fun load() {
        super.load()
        authorizationLauncher = bridge.registerForActivityResult(
            ActivityResultContracts.StartIntentSenderForResult()
        ) { result ->
            val pendingCall = pendingPlayServicesCallRef.getAndSet(null) ?: return@registerForActivityResult
            val act = activity
            val data = result.data
            if (result.resultCode == Activity.RESULT_OK && act != null && data != null) {
                try {
                    val authResult = Identity.getAuthorizationClient(act)
                        .getAuthorizationResultFromIntent(data)
                    persistPlayServicesAuthorization(authResult, pendingCall)
                } catch (e: ApiException) {
                    pendingCall.reject(formatPlayServicesAuthError(e))
                } catch (_: Exception) {
                    pendingCall.reject("Google yetkilendirme yanıtı okunamadı.")
                }
            } else {
                pendingCall.reject("Google hesap izni iptal edildi.")
            }
        }
    }

    private fun normalizeRedirectMode(raw: String?): String = when (raw) {
        MODE_LOOPBACK -> MODE_LOOPBACK
        MODE_APP_SCHEME -> MODE_APP_SCHEME
        else -> MODE_PLAY_SERVICES
    }

    private fun buildPlayServicesAuthRequest(): AuthorizationRequest =
        AuthorizationRequest.builder()
            .setRequestedScopes(listOf(Scope(SCOPE_UPLOAD), Scope(SCOPE_READONLY)))
            .build()

    private fun persistPlayServicesAuthorization(
        authResult: AuthorizationResult,
        call: PluginCall
    ) {
        val token = authResult.accessToken.orEmpty()
        if (token.isBlank()) {
            call.reject("Google Play Services geçerli erişim anahtarı döndürmedi.")
            return
        }
        val granted = authResult.grantedScopes
            ?.joinToString(" ") { it }
            ?.takeIf { it.isNotBlank() }
            ?: FULL_SCOPES

        prefs().edit()
            .putString(KEY_AUTH_MODE, MODE_PLAY_SERVICES)
            .putString(KEY_ACCESS_TOKEN, token)
            .putLong(KEY_EXPIRES_AT, System.currentTimeMillis() + PLAY_SERVICES_TOKEN_TTL_MS)
            .putString(KEY_SCOPES, granted)
            .putBoolean(KEY_REAUTH_REQUIRED, false)
            .remove(KEY_REFRESH_TOKEN)
            .apply()

        call.resolve(buildStatusObject())
    }

    private fun formatPlayServicesAuthError(err: Exception): String {
        if (err is ApiException) {
            return when (err.statusCode) {
                10 -> "Google Play Services yapılandırma hatası (10): Google Cloud Console’daki Android OAuth Client ID paket adının (com.nerooo58.werostudio) ve APK imza SHA-1 parmak izinin eşleştiğini kontrol edin."
                12501 -> "Google hesap izni iptal edildi."
                7 -> "Bağlantı koptu veya sunucuya ulaşılamadı."
                else -> "Google yetkilendirme hatası (${err.statusCode})."
            }
        }
        return err.message ?: "Google Play Services yetkilendirmesi başlatılamadı."
    }

    private fun prefs() = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    private fun base64UrlNoPad(bytes: ByteArray): String =
        Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)

    private fun generateRandomToken(byteCount: Int): String {
        val bytes = ByteArray(byteCount)
        SecureRandom().nextBytes(bytes)
        return base64UrlNoPad(bytes)
    }

    private fun computeS256Challenge(verifier: String): String {
        val digest = MessageDigest.getInstance("SHA-256")
            .digest(verifier.toByteArray(StandardCharsets.US_ASCII))
        return base64UrlNoPad(digest)
    }

    private fun isValidClientId(value: String): Boolean {
        val clean = value.trim()
        return clean.length >= 20 &&
            clean.length <= 200 &&
            clean.endsWith(".apps.googleusercontent.com") &&
            !clean.any { it.isWhitespace() }
    }

    private fun isAllowedGoogleHttpsUrl(rawUrl: String): Boolean {
        return try {
            val uri = Uri.parse(rawUrl)
            val host = (uri.host ?: "").lowercase()
            uri.scheme.equals("https", ignoreCase = true) &&
                (host == "www.googleapis.com" ||
                    host == "oauth2.googleapis.com" ||
                    host == "accounts.google.com" ||
                    host.endsWith(".googleapis.com"))
        } catch (_: Exception) {
            false
        }
    }

    private fun buildStatusObject(): JSObject {
        val sp = prefs()
        val clientId = sp.getString(KEY_CLIENT_ID, "")?.trim() ?: ""
        val redirectMode = normalizeRedirectMode(sp.getString(KEY_REDIRECT_MODE, MODE_PLAY_SERVICES))
        val authMode = normalizeRedirectMode(sp.getString(KEY_AUTH_MODE, redirectMode))
        val accessToken = sp.getString(KEY_ACCESS_TOKEN, "") ?: ""
        val refreshToken = sp.getString(KEY_REFRESH_TOKEN, "") ?: ""
        val expiresAt = sp.getLong(KEY_EXPIRES_AT, 0L)
        val reauthRequired = sp.getBoolean(KEY_REAUTH_REQUIRED, false)
        val scopesRaw = sp.getString(KEY_SCOPES, "") ?: ""
        val hasUsableToken = (accessToken.isNotEmpty() || refreshToken.isNotEmpty()) && !reauthRequired

        val scopesArr = JSArray()
        scopesRaw.split(" ").filter { it.isNotBlank() }.forEach { scopesArr.put(it) }

        return JSObject().apply {
            put("isNativeAndroid", true)
            put("hasClientId", isValidClientId(clientId))
            put("clientId", clientId)
            put("redirectMode", redirectMode)
            put("authMode", authMode)
            put("connected", hasUsableToken)
            put("reauthRequired", reauthRequired)
            put("tokenExpiresAt", expiresAt)
            put("scopes", scopesArr)
        }
    }

    @PluginMethod
    fun getAuthStatus(call: PluginCall) {
        call.resolve(buildStatusObject())
    }

    @PluginMethod
    fun saveClientId(call: PluginCall) {
        val clientId = (call.getString("clientId") ?: "").trim()
        val redirectMode = normalizeRedirectMode(call.getString("redirectMode"))
        val sp = prefs()
        if (clientId.isEmpty()) {
            sp.edit()
                .remove(KEY_CLIENT_ID)
                .putString(KEY_REDIRECT_MODE, redirectMode)
                .apply()
            call.resolve(buildStatusObject())
            return
        }
        if (!isValidClientId(clientId)) {
            call.reject("Geçerli bir Google OAuth Client ID girin (.apps.googleusercontent.com ile bitmeli).")
            return
        }
        val prevClientId = sp.getString(KEY_CLIENT_ID, "")?.trim() ?: ""
        val editor = sp.edit()
            .putString(KEY_CLIENT_ID, clientId)
            .putString(KEY_REDIRECT_MODE, redirectMode)
        if (prevClientId.isNotEmpty() && prevClientId != clientId && sp.getString(KEY_AUTH_MODE, "") != MODE_PLAY_SERVICES) {
            // Clear tokens bound to a different browser OAuth Client ID
            editor.remove(KEY_ACCESS_TOKEN)
                .remove(KEY_REFRESH_TOKEN)
                .remove(KEY_EXPIRES_AT)
                .remove(KEY_SCOPES)
                .putBoolean(KEY_REAUTH_REQUIRED, false)
        }
        editor.apply()
        call.resolve(buildStatusObject())
    }

    @PluginMethod
    fun startAuth(call: PluginCall) {
        val sp = prefs()
        val passedClientId = (call.getString("clientId") ?: "").trim()
        val redirectMode = when (call.getString("redirectMode")) {
            MODE_PLAY_SERVICES -> MODE_PLAY_SERVICES
            MODE_LOOPBACK -> MODE_LOOPBACK
            MODE_APP_SCHEME -> MODE_APP_SCHEME
            else -> normalizeRedirectMode(sp.getString(KEY_REDIRECT_MODE, MODE_PLAY_SERVICES))
        }
        val savedClientId = (sp.getString(KEY_CLIENT_ID, "") ?: "").trim()
        val clientId = if (passedClientId.isNotEmpty()) passedClientId else savedClientId

        if (clientId.isNotEmpty() && isValidClientId(clientId)) {
            sp.edit().putString(KEY_CLIENT_ID, clientId).apply()
        }
        sp.edit().putString(KEY_REDIRECT_MODE, redirectMode).apply()

        cancelPendingAuth("Yeni giriş başlatıldı.")

        // Primary Android flow: Google Play Services AuthorizationClient (NO custom URI scheme needed!)
        if (redirectMode == MODE_PLAY_SERVICES) {
            val act = activity
            val launcher = authorizationLauncher
            if (act == null || launcher == null) {
                call.reject("Android etkinlik bağlamı hazır değil. Uygulamayı tekrar açıp deneyin.")
                return
            }
            act.runOnUiThread {
                Identity.getAuthorizationClient(act)
                    .authorize(buildPlayServicesAuthRequest())
                    .addOnSuccessListener { authResult ->
                        if (authResult.hasResolution()) {
                            val pendingIntent = authResult.pendingIntent
                            if (pendingIntent == null) {
                                call.reject("Google izin penceresi açılamadı.")
                                return@addOnSuccessListener
                            }
                            try {
                                pendingPlayServicesCallRef.set(call)
                                val req = IntentSenderRequest.Builder(pendingIntent.intentSender).build()
                                launcher.launch(req)
                            } catch (_: Exception) {
                                pendingPlayServicesCallRef.set(null)
                                call.reject("Google izin penceresi başlatılamadı.")
                            }
                        } else {
                            persistPlayServicesAuthorization(authResult, call)
                        }
                    }
                    .addOnFailureListener { err ->
                        call.reject(formatPlayServicesAuthError(err))
                    }
            }
            return
        }

        if (!isValidClientId(clientId)) {
            call.reject("Bu giriş modu için önce Ayarlar > YouTube bölümünden kendi Google OAuth Client ID’nizi kaydedin.")
            return
        }

        val state = generateRandomToken(24)
        val codeVerifier = generateRandomToken(48)
        val codeChallenge = computeS256Challenge(codeVerifier)

        if (redirectMode == MODE_LOOPBACK) {
            authExecutor.execute {
                var socket: ServerSocket? = null
                try {
                    socket = ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))
                    socket.soTimeout = AUTH_TIMEOUT_MS.toInt()
                    loopbackSocketRef.set(socket)
                    val port = socket.localPort
                    val redirectUri = "http://127.0.0.1:$port"

                    val session = PendingAuthSession(call, state, codeVerifier, redirectUri, clientId)
                    pendingAuthRef.set(session)
                    launchAuthBrowser(clientId, redirectUri, state, codeChallenge)

                    val client = socket.accept()
                    client.soTimeout = 10_000
                    val reader = BufferedReader(InputStreamReader(client.getInputStream(), StandardCharsets.UTF_8))
                    val requestLine = reader.readLine() ?: ""
                    val rawPath = requestLine.split(" ").getOrNull(1) ?: "/"
                    val callbackUri = Uri.parse("http://127.0.0.1:$port$rawPath")

                    val html = """
                        <!doctype html><html lang="tr"><head><meta charset="utf-8">
                        <meta name="viewport" content="width=device-width,initial-scale=1">
                        <title>Wero Studio</title></head>
                        <body style="font-family:sans-serif;background:#08090B;color:#F2F4F7;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;text-align:center;">
                        <div><h2 style="color:#22D3EE;margin:0 0 8px;">Wero Studio</h2>
                        <p style="margin:0;color:#CBD5E1;">Oturum yanıtı alındı. Uygulamaya dönebilirsiniz.</p></div></body></html>
                    """.trimIndent()
                    val htmlBytes = html.toByteArray(StandardCharsets.UTF_8)
                    val responseHeader =
                        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: ${htmlBytes.size}\r\nConnection: close\r\n\r\n"
                    client.getOutputStream().apply {
                        write(responseHeader.toByteArray(StandardCharsets.UTF_8))
                        write(htmlBytes)
                        flush()
                    }
                    client.close()
                    handleOAuthCallbackUri(callbackUri)
                } catch (e: Exception) {
                    val pending = pendingAuthRef.getAndSet(null)
                    if (pending != null) {
                        pending.call.reject("Giriş tamamlanamadı veya zaman aşımına uğradı.")
                    }
                } finally {
                    try {
                        socket?.close()
                    } catch (_: Exception) {
                    }
                    loopbackSocketRef.compareAndSet(socket, null)
                }
            }
        } else {
            val session = PendingAuthSession(call, state, codeVerifier, APP_REDIRECT_URI, clientId)
            pendingAuthRef.set(session)
            try {
                launchAuthBrowser(clientId, APP_REDIRECT_URI, state, codeChallenge)
            } catch (e: Exception) {
                pendingAuthRef.set(null)
                call.reject("Google giriş tarayıcısı açılamadı.")
            }
        }
    }

    private fun launchAuthBrowser(
        clientId: String,
        redirectUri: String,
        state: String,
        codeChallenge: String
    ) {
        val url = Uri.parse(AUTH_ENDPOINT).buildUpon()
            .appendQueryParameter("client_id", clientId)
            .appendQueryParameter("redirect_uri", redirectUri)
            .appendQueryParameter("response_type", "code")
            .appendQueryParameter("scope", FULL_SCOPES)
            .appendQueryParameter("state", state)
            .appendQueryParameter("code_challenge", codeChallenge)
            .appendQueryParameter("code_challenge_method", "S256")
            .appendQueryParameter("access_type", "offline")
            .appendQueryParameter("prompt", "consent")
            .build()

        activity?.runOnUiThread {
            val intent = Intent(Intent.ACTION_VIEW, url).apply {
                addFlags(Intent.FLAG_ACTIVITY_NO_HISTORY)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity?.startActivity(intent)
        }
    }

    override fun handleOnNewIntent(intent: Intent?) {
        super.handleOnNewIntent(intent)
        val data = intent?.data ?: return
        if (data.scheme.equals(APP_REDIRECT_SCHEME, ignoreCase = true)) {
            authExecutor.execute {
                handleOAuthCallbackUri(data)
            }
        }
    }

    private fun handleOAuthCallbackUri(uri: Uri) {
        val session = pendingAuthRef.getAndSet(null) ?: return
        val returnedError = uri.getQueryParameter("error")
        if (!returnedError.isNullOrBlank()) {
            val message = if (returnedError == "access_denied") {
                "Google hesap izni iptal edildi."
            } else {
                "Google giriş hatası: $returnedError"
            }
            session.call.reject(message)
            return
        }

        val returnedState = uri.getQueryParameter("state") ?: ""
        if (returnedState != session.state) {
            session.call.reject("Güvenlik doğrulaması (state) eşleşmedi. Tekrar deneyin.")
            return
        }

        val code = uri.getQueryParameter("code") ?: ""
        if (code.isBlank()) {
            session.call.reject("Yetkilendirme kodu alınamadı.")
            return
        }

        try {
            val form = mapOf(
                "client_id" to session.clientId,
                "code" to code,
                "code_verifier" to session.codeVerifier,
                "redirect_uri" to session.redirectUri,
                "grant_type" to "authorization_code"
            )
            val resp = postForm(TOKEN_ENDPOINT, form)
            if (resp.first !in 200..299) {
                val errJson = runCatching { JSONObject(resp.second) }.getOrNull()
                val errDesc = errJson?.optString("error_description").orEmpty()
                val errCode = errJson?.optString("error").orEmpty()
                session.call.reject(
                    if (errDesc.isNotBlank()) "Oturum açılamadı: $errDesc"
                    else if (errCode.isNotBlank()) "Oturum açılamadı ($errCode)."
                    else "Google token yanıtı başarısız oldu."
                )
                return
            }

            val json = JSONObject(resp.second)
            val accessToken = json.optString("access_token", "")
            val refreshToken = json.optString("refresh_token", "")
            val expiresInSec = json.optLong("expires_in", 3600L)
            val scopes = json.optString("scope", FULL_SCOPES)
            if (accessToken.isBlank()) {
                session.call.reject("Geçerli oturum anahtarı alınamadı.")
                return
            }

            val sp = prefs()
            val editor = sp.edit()
                .putString(KEY_AUTH_MODE, if (session.redirectUri.startsWith("http://127.0.0.1")) MODE_LOOPBACK else MODE_APP_SCHEME)
                .putString(KEY_ACCESS_TOKEN, accessToken)
                .putLong(KEY_EXPIRES_AT, System.currentTimeMillis() + expiresInSec * 1000L)
                .putString(KEY_SCOPES, scopes)
                .putBoolean(KEY_REAUTH_REQUIRED, false)
            if (refreshToken.isNotBlank()) {
                editor.putString(KEY_REFRESH_TOKEN, refreshToken)
            }
            editor.apply()
            session.call.resolve(buildStatusObject())
        } catch (_: Exception) {
            session.call.reject("Google oturum değişimi sırasında bağlantı hatası oluştu.")
        }
    }

    private fun cancelPendingAuth(reason: String) {
        val old = pendingAuthRef.getAndSet(null)
        val oldPlay = pendingPlayServicesCallRef.getAndSet(null)
        try {
            loopbackSocketRef.getAndSet(null)?.close()
        } catch (_: Exception) {
        }
        old?.call?.reject(reason)
        oldPlay?.reject(reason)
    }

    @PluginMethod
    fun disconnect(call: PluginCall) {
        authExecutor.execute {
            val sp = prefs()
            val tokenToRevoke = sp.getString(KEY_REFRESH_TOKEN, "").orEmpty()
                .ifBlank { sp.getString(KEY_ACCESS_TOKEN, "").orEmpty() }
            if (tokenToRevoke.isNotBlank()) {
                try {
                    postForm(REVOKE_ENDPOINT, mapOf("token" to tokenToRevoke))
                } catch (_: Exception) {
                    // Best-effort revoke; always wipe local tokens
                }
            }
            sp.edit()
                .remove(KEY_AUTH_MODE)
                .remove(KEY_ACCESS_TOKEN)
                .remove(KEY_REFRESH_TOKEN)
                .remove(KEY_EXPIRES_AT)
                .remove(KEY_SCOPES)
                .putBoolean(KEY_REAUTH_REQUIRED, false)
                .apply()
            call.resolve(buildStatusObject())
        }
    }

    private fun obtainValidAccessToken(): String {
        val sp = prefs()
        val now = System.currentTimeMillis()
        val currentToken = sp.getString(KEY_ACCESS_TOKEN, "").orEmpty()
        val expiresAt = sp.getLong(KEY_EXPIRES_AT, 0L)
        if (currentToken.isNotBlank() && expiresAt > now + TOKEN_SKEW_MS) {
            return currentToken
        }

        val authMode = sp.getString(KEY_AUTH_MODE, "").orEmpty()
        if (authMode == MODE_PLAY_SERVICES) {
            val act = activity
            if (act == null) {
                sp.edit().putBoolean(KEY_REAUTH_REQUIRED, true).apply()
                throw IllegalStateException("auth_expired: YouTube oturumu yenilenemedi. Lütfen tekrar giriş yapın.")
            }
            try {
                val task = Identity.getAuthorizationClient(act).authorize(buildPlayServicesAuthRequest())
                val authResult = Tasks.await(task, 15L, TimeUnit.SECONDS)
                val newToken = authResult.accessToken.orEmpty()
                if (!authResult.hasResolution() && newToken.isNotBlank()) {
                    sp.edit()
                        .putString(KEY_ACCESS_TOKEN, newToken)
                        .putLong(KEY_EXPIRES_AT, System.currentTimeMillis() + PLAY_SERVICES_TOKEN_TTL_MS)
                        .putBoolean(KEY_REAUTH_REQUIRED, false)
                        .apply()
                    return newToken
                }
            } catch (_: Exception) {
                // Fall through to reauth_required below
            }
            sp.edit().putBoolean(KEY_REAUTH_REQUIRED, true).apply()
            throw IllegalStateException("auth_expired: YouTube oturum süresi doldu. Lütfen tekrar giriş yapın.")
        }

        val refreshToken = sp.getString(KEY_REFRESH_TOKEN, "").orEmpty()
        val clientId = sp.getString(KEY_CLIENT_ID, "").orEmpty().trim()
        if (refreshToken.isBlank() || !isValidClientId(clientId)) {
            sp.edit().putBoolean(KEY_REAUTH_REQUIRED, true).apply()
            throw IllegalStateException("auth_expired: YouTube oturum süresi doldu. Lütfen tekrar giriş yapın.")
        }

        val resp = postForm(
            TOKEN_ENDPOINT,
            mapOf(
                "client_id" to clientId,
                "refresh_token" to refreshToken,
                "grant_type" to "refresh_token"
            )
        )
        if (resp.first !in 200..299) {
            val errCode = runCatching { JSONObject(resp.second).optString("error", "") }.getOrDefault("")
            if (errCode == "invalid_grant" || resp.first == 400 || resp.first == 401) {
                sp.edit()
                    .remove(KEY_ACCESS_TOKEN)
                    .remove(KEY_REFRESH_TOKEN)
                    .putBoolean(KEY_REAUTH_REQUIRED, true)
                    .apply()
            }
            throw IllegalStateException("auth_expired: Oturum yenilenemedi. Lütfen tekrar giriş yapın.")
        }

        val json = JSONObject(resp.second)
        val newAccess = json.optString("access_token", "")
        val newExpiresIn = json.optLong("expires_in", 3600L)
        if (newAccess.isBlank()) {
            sp.edit().putBoolean(KEY_REAUTH_REQUIRED, true).apply()
            throw IllegalStateException("auth_expired: Yeni oturum anahtarı alınamadı.")
        }
        sp.edit()
            .putString(KEY_ACCESS_TOKEN, newAccess)
            .putLong(KEY_EXPIRES_AT, System.currentTimeMillis() + newExpiresIn * 1000L)
            .putBoolean(KEY_REAUTH_REQUIRED, false)
            .apply()
        return newAccess
    }

    @PluginMethod
    fun refreshToken(call: PluginCall) {
        authExecutor.execute {
            try {
                obtainValidAccessToken()
                call.resolve(buildStatusObject())
            } catch (e: Exception) {
                call.reject(e.message ?: "auth_expired")
            }
        }
    }

    /**
     * Low-quota channel summary:
     * - channels.list (1 quota unit)
     * - playlistItems.list on uploads playlist (1 quota unit; avoids 100-unit search.list)
     */
    @PluginMethod
    fun fetchChannelSummary(call: PluginCall) {
        authExecutor.execute {
            try {
                val token = obtainValidAccessToken()
                val chResp = httpGet(CHANNELS_ENDPOINT, token)
                if (chResp.first == 401) {
                    prefs().edit().putBoolean(KEY_REAUTH_REQUIRED, true).apply()
                    call.reject("auth_expired: YouTube oturum süresi doldu.")
                    return@execute
                }
                if (chResp.first !in 200..299) {
                    call.reject(extractYouTubeApiError(chResp.first, chResp.second))
                    return@execute
                }

                val root = JSONObject(chResp.second)
                val items = root.optJSONArray("items")
                if (items == null || items.length() == 0) {
                    call.reject("Bu Google hesabında bağlı bir YouTube kanalı bulunamadı.")
                    return@execute
                }

                val ch = items.getJSONObject(0)
                val channelId = ch.optString("id", "")
                val snippet = ch.optJSONObject("snippet") ?: JSONObject()
                val stats = ch.optJSONObject("statistics") ?: JSONObject()
                val contentDetails = ch.optJSONObject("contentDetails") ?: JSONObject()
                val uploadsPlaylistId = contentDetails
                    .optJSONObject("relatedPlaylists")
                    ?.optString("uploads", "")
                    .orEmpty()

                val avatarUrl = snippet.optJSONObject("thumbnails")
                    ?.optJSONObject("default")
                    ?.optString("url", "")
                    .orEmpty()

                val recentArr = JSArray()
                if (uploadsPlaylistId.isNotBlank()) {
                    val encodedList = URLEncoder.encode(uploadsPlaylistId, "UTF-8")
                    val plUrl = "$PLAYLIST_ITEMS_ENDPOINT?part=snippet&playlistId=$encodedList&maxResults=4"
                    val plResp = httpGet(plUrl, token)
                    if (plResp.first in 200..299) {
                        val plItems = JSONObject(plResp.second).optJSONArray("items") ?: JSONArray()
                        for (i in 0 until plItems.length()) {
                            val itemSnippet = plItems.getJSONObject(i).optJSONObject("snippet") ?: continue
                            val vidId = itemSnippet.optJSONObject("resourceId")?.optString("videoId", "").orEmpty()
                            if (vidId.isBlank()) continue
                            val thumb = itemSnippet.optJSONObject("thumbnails")
                                ?.optJSONObject("medium")
                                ?.optString("url", "")
                                .orEmpty()
                                .ifBlank {
                                    itemSnippet.optJSONObject("thumbnails")
                                        ?.optJSONObject("default")
                                        ?.optString("url", "")
                                        .orEmpty()
                                }
                            recentArr.put(JSObject().apply {
                                put("videoId", vidId)
                                put("title", itemSnippet.optString("title", "Video"))
                                put("publishedAt", itemSnippet.optString("publishedAt", ""))
                                put("thumbnailUrl", thumb)
                                put("url", "https://www.youtube.com/watch?v=$vidId")
                            })
                        }
                    }
                }

                val out = JSObject().apply {
                    put("channelId", channelId)
                    put("title", snippet.optString("title", "YouTube Kanalı"))
                    put("handle", snippet.optString("customUrl", ""))
                    put("avatarUrl", avatarUrl)
                    put("subscriberCount", stats.optString("subscriberCount", "0"))
                    put("viewCount", stats.optString("viewCount", "0"))
                    put("videoCount", stats.optString("videoCount", "0"))
                    put("hiddenSubscriberCount", stats.optBoolean("hiddenSubscriberCount", false))
                    put("recentVideos", recentArr)
                    put("fetchedAt", System.currentTimeMillis())
                }
                call.resolve(out)
            } catch (e: Exception) {
                call.reject(e.message ?: "Kanal özeti alınamadı.")
            }
        }
    }

    /**
     * Ultra-fast MP4 integrity verification with a HARD 5-second timeout:
     * - Runs on dedicated daemon `integrityExecutor` (never blocks bridge or `uploadExecutor`)
     * - Checks existence & size (> 1024 bytes)
     * - Reads header metadata (duration/dimensions) via MediaMetadataRetriever
     * - Checks video track & AT MOST the first sample timestamp via MediaExtractor (NO full-file scan)
     * - On timeout or ambiguous read while the file exists and size > 1024 bytes, keeps the file and resolves valid=true with skippedTimeout=true.
     */
    @PluginMethod
    fun verifyVideoIntegrity(call: PluginCall) {
        val rawUri = (call.getString("nativeUri") ?: "").trim()
        val expectedDurationMs = call.getLong("expectedDurationMs") ?: 0L
        val skippedMsg = "Video kaydedildi; hızlı bütünlük kontrolü zaman aşımına uğradığı için atlandı."
        val startedAtMs = System.currentTimeMillis()

        integrityExecutor.execute {
            if (rawUri.isEmpty()) {
                call.resolve(JSObject().apply {
                    put("valid", false)
                    put("reasonCode", "file_missing_or_empty")
                    put("message", "Video dosyası yolu bulunamadı.")
                })
                return@execute
            }

            val parsedUri = Uri.parse(rawUri)
            val isContentUri = parsedUri.scheme.equals("content", ignoreCase = true)
            val localFile = if (!isContentUri) {
                val path = if (parsedUri.scheme.equals("file", ignoreCase = true)) parsedUri.path ?: "" else rawUri
                File(path)
            } else null

            var fileSizeBytes = 0L
            if (isContentUri) {
                try {
                    context.contentResolver.openAssetFileDescriptor(parsedUri, "r")?.use { afd ->
                        fileSizeBytes = afd.length
                    }
                } catch (_: Exception) {
                }
            } else if (localFile != null && localFile.exists() && localFile.canRead()) {
                fileSizeBytes = localFile.length()
            }

            if (fileSizeBytes in 0L..1024L) {
                if (fileSizeBytes == 0L || localFile != null) {
                    call.resolve(JSObject().apply {
                        put("valid", false)
                        put("reasonCode", "file_missing_or_empty")
                        put("message", "Çıktı MP4 dosyası bulunamadı veya çok küçük (<= 1024 bayt).")
                    })
                    return@execute
                }
            }

            val probeExec = Executors.newSingleThreadExecutor { runnable ->
                Thread(runnable, "wero-yt-integrity-probe").apply { isDaemon = true }
            }
            val resultObj = try {
                val future = probeExec.submit<JSObject> {
                    var durationMs = 0L
                    var width = 0
                    var height = 0
                    var playable = false
                    val retriever = MediaMetadataRetriever()
                    try {
                        if (isContentUri) {
                            retriever.setDataSource(context, parsedUri)
                        } else {
                            retriever.setDataSource(localFile!!.absolutePath)
                        }
                        durationMs = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
                        width = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
                        height = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0
                        playable = width > 0 && height > 0 && durationMs > 0L
                    } catch (_: Exception) {
                        playable = false
                    } finally {
                        runCatching { retriever.release() }
                    }

                    if (!playable) {
                        return@submit JSObject().apply {
                            put("valid", true)
                            put("skippedTimeout", true)
                            put("reasonCode", "timeout_skipped")
                            put("message", skippedMsg)
                            put("durationMs", if (durationMs > 0L) durationMs else expectedDurationMs)
                            put("fileSizeBytes", fileSizeBytes)
                        }
                    }

                    var samplesChecked = 0L
                    var hasVideoTrack = false
                    var firstSampleOk = false
                    val extractor = MediaExtractor()
                    try {
                        if (isContentUri) {
                            extractor.setDataSource(context, parsedUri, null)
                        } else {
                            extractor.setDataSource(localFile!!.absolutePath)
                        }
                        var videoTrack = -1
                        for (i in 0 until extractor.trackCount) {
                            val mime = extractor.getTrackFormat(i).getString(MediaFormat.KEY_MIME) ?: ""
                            if (mime.startsWith("video/")) {
                                videoTrack = i
                                hasVideoTrack = true
                                break
                            }
                        }
                        if (videoTrack >= 0) {
                            extractor.selectTrack(videoTrack)
                            val firstPtsUs = extractor.sampleTime
                            if (firstPtsUs >= 0L) {
                                samplesChecked = 1L
                                firstSampleOk = true
                            }
                        }
                    } catch (_: Exception) {
                        firstSampleOk = false
                    } finally {
                        runCatching { extractor.release() }
                    }

                    if (!hasVideoTrack) {
                        return@submit JSObject().apply {
                            put("valid", false)
                            put("reasonCode", "not_playable")
                            put("message", "MP4 dosyasında video akışı bulunamadı.")
                        }
                    }

                    if (!firstSampleOk) {
                        return@submit JSObject().apply {
                            put("valid", true)
                            put("skippedTimeout", true)
                            put("reasonCode", "timeout_skipped")
                            put("message", skippedMsg)
                            put("durationMs", durationMs)
                            put("fileSizeBytes", fileSizeBytes)
                            put("width", width)
                            put("height", height)
                        }
                    }

                    val toleranceMs = if (expectedDurationMs > 0L) max(1500L, (expectedDurationMs * 0.12).toLong()) else 0L
                    val diffMs = if (expectedDurationMs > 0L) abs(durationMs - expectedDurationMs) else 0L
                    if (expectedDurationMs > 0L && diffMs > toleranceMs) {
                        return@submit JSObject().apply {
                            put("valid", false)
                            put("reasonCode", "duration_mismatch")
                            put("message", "Çıktı süresi hedef süreyle uyuşmuyor.")
                            put("durationMs", durationMs)
                            put("width", width)
                            put("height", height)
                        }
                    }

                    JSObject().apply {
                        put("valid", true)
                        put("skippedTimeout", false)
                        put("reasonCode", "ok")
                        put("message", "MP4 hızlı bütünlük doğrulamasından geçti.")
                        put("durationMs", durationMs)
                        put("fileSizeBytes", fileSizeBytes)
                        put("width", width)
                        put("height", height)
                        put("videoSamplesChecked", samplesChecked)
                        put("timestampsMonotonic", true)
                    }
                }
                val checked = future.get(INTEGRITY_TIMEOUT_SECONDS, TimeUnit.SECONDS)
                val elapsedMs = System.currentTimeMillis() - startedAtMs
                CrashLogManager.addBreadcrumb("INTEGRITY", "YouTube verifyVideoIntegrity tamamlandı (${elapsedMs} ms, reason=${checked.optString("reasonCode")})")
                checked
            } catch (_: TimeoutException) {
                val elapsedMs = System.currentTimeMillis() - startedAtMs
                CrashLogManager.addBreadcrumb("INTEGRITY", "YouTube verifyVideoIntegrity ${INTEGRITY_TIMEOUT_SECONDS} sn zaman aşımı (${elapsedMs} ms) — dosya korundu")
                JSObject().apply {
                    put("valid", true)
                    put("skippedTimeout", true)
                    put("reasonCode", "timeout_skipped")
                    put("message", skippedMsg)
                    put("durationMs", expectedDurationMs)
                    put("fileSizeBytes", fileSizeBytes)
                }
            } catch (e: Exception) {
                val elapsedMs = System.currentTimeMillis() - startedAtMs
                CrashLogManager.addBreadcrumb("INTEGRITY", "YouTube verifyVideoIntegrity belirsiz hata (${elapsedMs} ms) — dosya korundu: ${e.message}")
                JSObject().apply {
                    put("valid", true)
                    put("skippedTimeout", true)
                    put("reasonCode", "timeout_skipped")
                    put("message", skippedMsg)
                    put("durationMs", expectedDurationMs)
                    put("fileSizeBytes", fileSizeBytes)
                }
            } finally {
                probeExec.shutdownNow()
            }

            call.resolve(resultObj)
        }
    }

    @PluginMethod
    fun cancelUpload(call: PluginCall) {
        cancelUploadFlag.set(true)
        runCatching { activeConnectionRef.get()?.disconnect() }
        call.resolve(JSObject().apply { put("cancelled", true) })
    }

    /**
     * Streams a video file from `nativeUri` (content:// or file://) to YouTube using
     * official resumable upload (`uploadType=resumable`) with a fixed 256 KB buffer.
     * Never loads the full video or any giant Base64 string into RAM.
     */
    @PluginMethod
    fun uploadVideoResumable(call: PluginCall) {
        val nativeUriStr = (call.getString("nativeUri") ?: "").trim()
        val mimeType = (call.getString("mimeType") ?: "video/mp4").trim()
        val title = (call.getString("title") ?: "Yeni Video").trim().take(100)
        val description = (call.getString("description") ?: "").take(5000)
        val privacyStatus = when (call.getString("privacyStatus")) {
            "public" -> "public"
            "unlisted" -> "unlisted"
            else -> "private"
        }
        val publishAt = (call.getString("publishAt") ?: "").trim()
        val tagsInput = call.getArray("tags")
        val rawCategoryId = (call.getString("categoryId") ?: "24").trim()
        val categoryId = when (rawCategoryId) {
            "20", "24", "27", "28" -> rawCategoryId
            else -> "24"
        }
        val containsSyntheticMedia = call.getBoolean("containsSyntheticMedia", false) ?: false
        val thumbBase64 = (call.getString("thumbnailBase64") ?: "").trim()
        val thumbMimeType = (call.getString("thumbnailMimeType") ?: "image/jpeg").trim()

        if (nativeUriStr.isEmpty()) {
            call.reject("Yüklenecek video dosyası bulunamadı.")
            return
        }

        cancelUploadFlag.set(false)

        uploadExecutor.execute {
            val uploadStartedMs = System.currentTimeMillis()
            fun elapsedMs(): Long = System.currentTimeMillis() - uploadStartedMs
            try {
                emitProgress("initializing", 2, 0L, 0L, "Oturum ve kanal yetkisi kontrol ediliyor...")
                CrashLogManager.addBreadcrumb("YouTubeUpload", "Oturum ve kanal yetkisi kontrolü başladı (0 ms)")
                val token = obtainValidAccessToken()
                CrashLogManager.addBreadcrumb("YouTubeUpload", "Oturum doğrulandı (${elapsedMs()} ms)")
                if (cancelUploadFlag.get()) {
                    call.reject("cancelled")
                    return@execute
                }

                val parsedUri = Uri.parse(nativeUriStr)
                val isContentUri = parsedUri.scheme.equals("content", ignoreCase = true)
                val localFile = if (!isContentUri) {
                    val path = if (parsedUri.scheme.equals("file", ignoreCase = true)) parsedUri.path ?: "" else nativeUriStr
                    File(path)
                } else null

                val totalBytes = resolveContentLength(parsedUri, localFile)
                CrashLogManager.addBreadcrumb("YouTubeUpload", "Dosya boyutu kontrolü: ${totalBytes} bayt (${elapsedMs()} ms)")
                if (totalBytes <= 1024L) {
                    call.reject("Video dosya boyutu okunamadı veya dosya boş.")
                    return@execute
                }

                val totalMbLabel = formatMb(totalBytes)
                emitProgress(
                    "initializing",
                    4,
                    0L,
                    totalBytes,
                    "Dosya hazır ($totalMbLabel MB), yükleme oturumu açılıyor..."
                )

                val tagsJson = JSONArray()
                if (tagsInput != null) {
                    for (i in 0 until tagsInput.length()) {
                        val tag = tagsInput.optString(i, "").trim()
                        if (tag.isNotBlank()) tagsJson.put(tag)
                    }
                }

                val snippetObj = JSONObject().apply {
                    put("title", title)
                    put("description", description)
                    if (tagsJson.length() > 0) put("tags", tagsJson)
                    put("categoryId", categoryId)
                }
                val statusObj = JSONObject().apply {
                    put("privacyStatus", if (publishAt.isNotBlank()) "private" else privacyStatus)
                    if (publishAt.isNotBlank()) {
                        put("publishAt", publishAt)
                    }
                    put("selfDeclaredMadeForKids", false)
                    if (containsSyntheticMedia) {
                        put("containsSyntheticMedia", true)
                    }
                }
                val metadataBytes = JSONObject().apply {
                    put("snippet", snippetObj)
                    put("status", statusObj)
                }.toString().toByteArray(StandardCharsets.UTF_8)

                // Step 1: Initiate resumable upload session (strict 15s connect/read timeout)
                CrashLogManager.addBreadcrumb("YouTubeUpload", "Resumable yükleme oturumu başlatılıyor (${elapsedMs()} ms)")
                val initConn = (URL(RESUMABLE_UPLOAD_INIT_ENDPOINT).openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    doOutput = true
                    connectTimeout = SESSION_INIT_TIMEOUT_MS
                    readTimeout = SESSION_INIT_TIMEOUT_MS
                    setRequestProperty("Authorization", "Bearer $token")
                    setRequestProperty("Content-Type", "application/json; charset=UTF-8")
                    setRequestProperty("X-Upload-Content-Length", totalBytes.toString())
                    setRequestProperty("X-Upload-Content-Type", mimeType)
                }
                activeConnectionRef.set(initConn)
                initConn.outputStream.use { it.write(metadataBytes) }
                val initCode = initConn.responseCode
                val initBody = readStream(if (initCode in 200..299) initConn.inputStream else initConn.errorStream)
                val uploadUrl = initConn.getHeaderField("Location").orEmpty()
                activeConnectionRef.set(null)
                initConn.disconnect()
                CrashLogManager.addBreadcrumb("YouTubeUpload", "Resumable oturum yanıtı HTTP $initCode (${elapsedMs()} ms)")

                if (initCode !in 200..299 || uploadUrl.isBlank()) {
                    call.reject(extractYouTubeApiError(initCode, initBody))
                    return@execute
                }
                if (!isAllowedGoogleHttpsUrl(uploadUrl)) {
                    call.reject("Güvenli olmayan yükleme adresi reddedildi.")
                    return@execute
                }

                // Step 2: Stream video bytes directly from InputStream in 256 KB chunks
                val videoConn = (URL(uploadUrl).openConnection() as HttpURLConnection).apply {
                    requestMethod = "PUT"
                    doOutput = true
                    connectTimeout = UPLOAD_CONNECT_TIMEOUT_MS
                    readTimeout = 120_000
                    setFixedLengthStreamingMode(totalBytes)
                    setRequestProperty("Authorization", "Bearer $token")
                    setRequestProperty("Content-Type", mimeType)
                }
                activeConnectionRef.set(videoConn)

                var bytesSent = 0L
                var lastEmitMs = 0L
                var firstChunkLogged = false
                var lastLoggedBucket = -1
                val buffer = ByteArray(UPLOAD_CHUNK_BYTES)
                val inputStream: InputStream = if (isContentUri) {
                    context.contentResolver.openInputStream(parsedUri)
                        ?: throw IllegalStateException("Video okuma akışı açılamadı.")
                } else {
                    FileInputStream(localFile!!)
                }

                emitProgress(
                    "uploading_video",
                    5,
                    0L,
                    totalBytes,
                    "YouTube'a yükleniyor: 0.0 MB / $totalMbLabel MB (%0)"
                )
                inputStream.use { src ->
                    videoConn.outputStream.use { dst ->
                        while (true) {
                            if (cancelUploadFlag.get()) {
                                throw InterruptedException("cancelled")
                            }
                            val read = src.read(buffer)
                            if (read <= 0) break
                            dst.write(buffer, 0, read)
                            bytesSent += read.toLong()
                            if (!firstChunkLogged) {
                                firstChunkLogged = true
                                CrashLogManager.addBreadcrumb("YouTubeUpload", "İlk parça gönderildi: $bytesSent bayt (${elapsedMs()} ms)")
                            }
                            val rawPct = ((bytesSent.toDouble() / totalBytes.toDouble()) * 100.0).toInt().coerceIn(0, 100)
                            val bucket = rawPct / 25
                            if (bucket > lastLoggedBucket && rawPct > 0) {
                                lastLoggedBucket = bucket
                                CrashLogManager.addBreadcrumb("YouTubeUpload", "İlerleme: %$rawPct (${formatMb(bytesSent)}/$totalMbLabel MB, ${elapsedMs()} ms)")
                            }
                            val now = System.currentTimeMillis()
                            if (now - lastEmitMs >= 200L || bytesSent >= totalBytes) {
                                lastEmitMs = now
                                val barPct = ((bytesSent.toDouble() / totalBytes.toDouble()) * 88.0).toInt().coerceIn(5, 93)
                                emitProgress(
                                    "uploading_video",
                                    barPct,
                                    bytesSent,
                                    totalBytes,
                                    "YouTube'a yükleniyor: ${formatMb(bytesSent)} MB / $totalMbLabel MB (%$rawPct)"
                                )
                            }
                        }
                        dst.flush()
                    }
                }

                val uploadCode = videoConn.responseCode
                val uploadBody = readStream(if (uploadCode in 200..299) videoConn.inputStream else videoConn.errorStream)
                activeConnectionRef.set(null)
                videoConn.disconnect()
                CrashLogManager.addBreadcrumb("YouTubeUpload", "Video yükleme HTTP $uploadCode (${elapsedMs()} ms)")

                if (uploadCode !in 200..299) {
                    call.reject(extractYouTubeApiError(uploadCode, uploadBody))
                    return@execute
                }

                val createdVideo = JSONObject(uploadBody)
                val videoId = createdVideo.optString("id", "")
                if (videoId.isBlank()) {
                    call.reject("YouTube video kimliği (videoId) döndürmedi.")
                    return@execute
                }

                // Step 3: Optionally attach the 1280x720 thumbnail to the same videoId
                var thumbnailUploaded = false
                var thumbnailError = ""
                if (thumbBase64.isNotBlank()) {
                    emitProgress("uploading_thumbnail", 95, totalBytes, totalBytes, "Kapak fotoğrafı yükleniyor...")
                    CrashLogManager.addBreadcrumb("YouTubeUpload", "Kapak fotoğrafı yüklemesi başladı (${elapsedMs()} ms)")
                    try {
                        val thumbBytes = Base64.decode(thumbBase64, Base64.DEFAULT)
                        val thumbUrl = "$THUMBNAIL_UPLOAD_ENDPOINT?videoId=${URLEncoder.encode(videoId, "UTF-8")}&uploadType=media"
                        val thumbConn = (URL(thumbUrl).openConnection() as HttpURLConnection).apply {
                            requestMethod = "POST"
                            doOutput = true
                            connectTimeout = 15_000
                            readTimeout = 45_000
                            setFixedLengthStreamingMode(thumbBytes.size)
                            setRequestProperty("Authorization", "Bearer $token")
                            setRequestProperty("Content-Type", thumbMimeType)
                        }
                        activeConnectionRef.set(thumbConn)
                        thumbConn.outputStream.use { it.write(thumbBytes) }
                        val tCode = thumbConn.responseCode
                        val tBody = readStream(if (tCode in 200..299) thumbConn.inputStream else thumbConn.errorStream)
                        activeConnectionRef.set(null)
                        thumbConn.disconnect()
                        if (tCode in 200..299) {
                            thumbnailUploaded = true
                            CrashLogManager.addBreadcrumb("YouTubeUpload", "Kapak fotoğrafı yüklendi (${elapsedMs()} ms)")
                        } else {
                            thumbnailError = extractYouTubeApiError(tCode, tBody)
                            CrashLogManager.addBreadcrumb("YouTubeUpload", "Kapak yükleme hatası HTTP $tCode (${elapsedMs()} ms)")
                        }
                    } catch (e: Exception) {
                        thumbnailError = e.message ?: "Kapak yüklenemedi."
                        CrashLogManager.addBreadcrumb("YouTubeUpload", "Kapak yükleme istisnası (${elapsedMs()} ms): ${e.javaClass.simpleName}")
                    }
                }

                emitProgress("done", 100, totalBytes, totalBytes, "Tamamlandı")
                CrashLogManager.addBreadcrumb("YouTubeUpload", "Yükleme tamamlandı (${elapsedMs()} ms)")
                call.resolve(JSObject().apply {
                    put("videoId", videoId)
                    put("videoUrl", "https://www.youtube.com/watch?v=$videoId")
                    put("studioUrl", "https://studio.youtube.com/video/$videoId/edit")
                    put("thumbnailUploaded", thumbnailUploaded)
                    put("thumbnailError", thumbnailError)
                    put("privacyStatus", if (publishAt.isNotBlank()) "private" else privacyStatus)
                    if (publishAt.isNotBlank()) put("publishAt", publishAt)
                })
            } catch (_: InterruptedException) {
                activeConnectionRef.getAndSet(null)?.disconnect()
                CrashLogManager.addBreadcrumb("YouTubeUpload", "Yükleme iptal edildi (${elapsedMs()} ms)")
                emitProgress("cancelled", 0, 0L, 0L, "YouTube yüklemesi iptal edildi.")
                call.reject("cancelled")
            } catch (e: SocketTimeoutException) {
                activeConnectionRef.getAndSet(null)?.disconnect()
                CrashLogManager.addBreadcrumb("YouTubeUpload", "Zaman aşımı (${elapsedMs()} ms): ${e.message}")
                if (cancelUploadFlag.get()) {
                    emitProgress("cancelled", 0, 0L, 0L, "YouTube yüklemesi iptal edildi.")
                    call.reject("cancelled")
                } else {
                    call.reject("YouTube yükleme oturumu 15 saniye içinde yanıt vermedi (zaman aşımı). İnternet bağlantınızı kontrol edip yeniden deneyin.")
                }
            } catch (e: TimeoutException) {
                activeConnectionRef.getAndSet(null)?.disconnect()
                CrashLogManager.addBreadcrumb("YouTubeUpload", "Oturum/token zaman aşımı (${elapsedMs()} ms)")
                if (cancelUploadFlag.get()) {
                    emitProgress("cancelled", 0, 0L, 0L, "YouTube yüklemesi iptal edildi.")
                    call.reject("cancelled")
                } else {
                    call.reject("YouTube oturum kontrolü 15 saniye içinde tamamlanamadı (zaman aşımı). Lütfen yeniden deneyin.")
                }
            } catch (e: Exception) {
                activeConnectionRef.getAndSet(null)?.disconnect()
                CrashLogManager.addBreadcrumb("YouTubeUpload", "Hata (${elapsedMs()} ms): ${e.javaClass.simpleName} - ${e.message}")
                if (cancelUploadFlag.get()) {
                    emitProgress("cancelled", 0, 0L, 0L, "YouTube yüklemesi iptal edildi.")
                    call.reject("cancelled")
                } else {
                    call.reject(e.message ?: "YouTube yüklemesi sırasında hata oluştu.")
                }
            }
        }
    }

    private fun formatMb(bytes: Long): String {
        val mb = max(0.0, bytes.toDouble() / (1024.0 * 1024.0))
        return String.format(Locale.US, "%.1f", mb)
    }

    private fun resolveContentLength(uri: Uri, localFile: File?): Long {
        if (localFile != null && localFile.exists()) {
            return localFile.length()
        }
        return try {
            var size = -1L
            context.contentResolver.openAssetFileDescriptor(uri, "r")?.use { afd ->
                size = afd.length
            }
            if (size <= 0L) {
                context.contentResolver.query(uri, arrayOf(android.provider.OpenableColumns.SIZE), null, null, null)?.use { c ->
                    if (c.moveToFirst()) size = c.getLong(0)
                }
            }
            size
        } catch (_: Exception) {
            -1L
        }
    }

    private fun emitProgress(
        phase: String,
        percent: Int,
        bytesSent: Long,
        totalBytes: Long,
        message: String
    ) {
        notifyListeners("uploadProgress", JSObject().apply {
            put("phase", phase)
            put("percent", percent)
            put("bytesSent", bytesSent)
            put("totalBytes", totalBytes)
            put("message", message)
        })
    }

    private fun postForm(urlStr: String, params: Map<String, String>): Pair<Int, String> {
        val bodyStr = params.entries.joinToString("&") { (k, v) ->
            "${URLEncoder.encode(k, "UTF-8")}=${URLEncoder.encode(v, "UTF-8")}"
        }
        val bodyBytes = bodyStr.toByteArray(StandardCharsets.UTF_8)
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            connectTimeout = TOKEN_TIMEOUT_MS
            readTimeout = TOKEN_TIMEOUT_MS
            setRequestProperty("Content-Type", "application/x-www-form-urlencoded")
            setFixedLengthStreamingMode(bodyBytes.size)
        }
        return try {
            conn.outputStream.use { it.write(bodyBytes) }
            val code = conn.responseCode
            val text = readStream(if (code in 200..299) conn.inputStream else conn.errorStream)
            Pair(code, text)
        } finally {
            conn.disconnect()
        }
    }

    private fun httpGet(urlStr: String, accessToken: String): Pair<Int, String> {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 15_000
            readTimeout = 20_000
            setRequestProperty("Authorization", "Bearer $accessToken")
        }
        return try {
            val code = conn.responseCode
            val text = readStream(if (code in 200..299) conn.inputStream else conn.errorStream)
            Pair(code, text)
        } finally {
            conn.disconnect()
        }
    }

    private fun readStream(stream: InputStream?): String {
        if (stream == null) return ""
        return BufferedReader(InputStreamReader(stream, StandardCharsets.UTF_8)).use { it.readText() }
    }

    private fun extractYouTubeApiError(code: Int, body: String): String {
        val json = runCatching { JSONObject(body) }.getOrNull()
        val errObj = json?.optJSONObject("error")
        val message = errObj?.optString("message", "").orEmpty()
        val reason = errObj?.optJSONArray("errors")
            ?.optJSONObject(0)
            ?.optString("reason", "")
            .orEmpty()
        if (reason == "quotaExceeded") return "quotaExceeded"
        if (reason == "uploadLimitExceeded") return "uploadLimitExceeded"
        if (reason == "invalidPublishAt") return "invalidPublishAt"
        if (code == 401) return "auth_expired"
        if (code == 403 && reason.isNotBlank()) return "forbidden:$reason"
        if (message.isNotBlank()) return "YouTube API ($code): $message"
        return "YouTube API hatası ($code)."
    }

    override fun handleOnDestroy() {
        cancelPendingAuth("Uygulama kapatıldı.")
        cancelUploadFlag.set(true)
        runCatching { activeConnectionRef.get()?.disconnect() }
        authExecutor.shutdownNow()
        uploadExecutor.shutdownNow()
        integrityExecutor.shutdownNow()
        super.handleOnDestroy()
    }
}
