// v0.11.2 — Hardened card-key licensing bridge (Android).
//
// Privacy-safe machine identity: sha256("muse-canvas|" + ANDROID_ID + "|" +
// Build.MANUFACTURER + "|" + Build.MODEL + "|" + Build.BOARD) — only the hash
// ever leaves the device; the human-readable code is its first 12 hex chars
// grouped as XXXX-XXXX-XXXX.
//
// v0.11.2 hardening:
//   * APK signature pinning: the running APK's signing certificate SHA-256
//     must equal PINNED_CERT_SHA256 (PackageManager.GET_SIGNING_CERTIFICATES
//     on API 28+, legacy GET_SIGNATURES fallback). A modified / re-signed APK
//     is refused at the license bridge and blocked in the WebView UI.
//     Integrity is decided strictly by the pinned certificate — NOT by
//     FLAG_DEBUGGABLE (our permanently-signed release APK is built from an
//     assembleDebug/assembleRelease variant and must keep passing).
//   * Encrypted native license storage: AES-256-GCM via an AndroidKeyStore
//     non-exportable key (alias `muse_canvas_lic_key`) in private prefs
//     `muse_lic_sec`, with GCM AAD bound to the device fingerprint; exotic
//     ROMs where Keystore fails fall back to HMAC-derived device-bound
//     AES-GCM in the same private prefs.
//
// Network: only the card-key license servers are allowed (primary
// https://license.chengshuting.eu.cc + its backup domain); POST JSON bodies
// are sent on a background executor by MainActivity (never on JavaBridge).
package top.muse.canvas

import android.content.Context
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.security.KeyStore
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.Mac
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

object LicenseBridge {
    private const val PREFS = "muse-canvas"
    private const val PREF_FALLBACK_ID = "license_fallback_machine_id"

    /** Permanent release signing certificate SHA-256 (human lowercase hex). */
    const val PINNED_CERT_SHA256 =
        "255c9fd4ab151f19f2df9b72f80a8c6cd81c13a08ecfcdf063355ef4027d96d6"

    /** Honest refusal shown when the running APK is not signed by our cert. */
    const val TAMPERED_MESSAGE = "检测到安装包被篡改，请从官方渠道重新安装"

    private const val SEC_PREFS = "muse_lic_sec"
    private const val SEC_PREF_RECORD = "record_v1"
    private const val KEYSTORE_PROVIDER = "AndroidKeyStore"
    private const val KEYSTORE_ALIAS = "muse_canvas_lic_key"
    private const val SCHEME_KEYSTORE = 1
    private const val SCHEME_FALLBACK = 2

    /** Exact licence hosts allowed for client verification (license + backup). */
    val allowedHosts: Set<String> = setOf(
        "license.chengshuting.eu.cc",
        "1550807331-be0wfgadnb.ap-guangzhou.tencentscf.com",
    )

    private fun sha256HexBytes(bytes: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
        val sb = StringBuilder(digest.size * 2)
        for (b in digest) sb.append(String.format("%02x", b))
        return sb.toString()
    }

    private fun sha256Hex(input: String): String =
        sha256HexBytes(input.toByteArray(Charsets.UTF_8))

    private fun androidId(context: Context): String {
        val fromSystem = runCatching {
            Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID)
        }.getOrNull()?.trim().orEmpty()
        if (fromSystem.isNotEmpty()) return fromSystem
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val saved = prefs.getString(PREF_FALLBACK_ID, null)
        if (!saved.isNullOrEmpty()) return saved
        val fresh = UUID.randomUUID().toString()
        runCatching { prefs.edit().putString(PREF_FALLBACK_ID, fresh).apply() }
        return fresh
    }

    /** Stable privacy-safe device fingerprint (64 hex chars). */
    fun machineId(context: Context): String {
        val raw = "muse-canvas|" + androidId(context) + "|" +
            Build.MANUFACTURER + "|" + Build.MODEL + "|" + Build.BOARD
        return sha256Hex(raw)
    }

    /** Short human-readable code: first 12 hex chars as XXXX-XXXX-XXXX. */
    fun displayCode(context: Context): String {
        val hex = machineId(context).take(12).uppercase()
        return "${hex.substring(0, 4)}-${hex.substring(4, 8)}-${hex.substring(8, 12)}"
    }

    /* ------------------------------------------------------------------ */
    /* v0.11.2 APK signature pinning (防重签 / 防重打包)                    */
    /* ------------------------------------------------------------------ */

    /** SHA-256 of the running APK's signing certificate, lowercase hex. */
    fun signingCertificateSha256(context: Context): String? {
        return try {
            val pm = context.packageManager
            val pkg = context.packageName
            val certBytes: ByteArray? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                val info = pm.getPackageInfo(pkg, PackageManager.GET_SIGNING_CERTIFICATES)
                val signingInfo = info.signingInfo
                if (signingInfo == null) {
                    null
                } else if (signingInfo.hasMultipleSigners()) {
                    signingInfo.apkContentsSigners?.firstOrNull()?.toByteArray()
                } else {
                    // History is ordered oldest -> newest; the last is current.
                    signingInfo.signingCertificateHistory?.lastOrNull()?.toByteArray()
                }
            } else {
                @Suppress("DEPRECATION")
                val info = pm.getPackageInfo(pkg, PackageManager.GET_SIGNATURES)
                @Suppress("DEPRECATION")
                info.signatures?.firstOrNull()?.toByteArray()
            }
            if (certBytes == null || certBytes.isEmpty()) null else sha256HexBytes(certBytes)
        } catch (_: Throwable) {
            null
        }
    }

    /**
     * True only when the APK is signed with our pinned release certificate.
     * Deliberately NOT tied to FLAG_DEBUGGABLE: signature pinning is the sole
     * trust decision, so our own permanently-signed builds always pass.
     */
    fun verifyAppIntegrity(context: Context): Boolean {
        val actual = signingCertificateSha256(context) ?: return false
        return actual.equals(PINNED_CERT_SHA256, ignoreCase = true)
    }

    /** Informational only — never used to block licensing. */
    fun isDebuggable(context: Context): Boolean =
        (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0

    fun identityJson(context: Context): String {
        val integrityOk = runCatching { verifyAppIntegrity(context) }.getOrDefault(false)
        val deviceId = runCatching { machineId(context) }.getOrElse { "unknown" }
        val deviceLabel = runCatching { displayCode(context) }.getOrDefault("")
        return try {
            JSONObject()
                .put("machineId", deviceId)
                .put("machineLabel", deviceLabel)
                .put("integrityOk", integrityOk)
                .put("tampered", !integrityOk)
                .put("debuggable", isDebuggable(context))
                .toString()
        } catch (_: Throwable) {
            "{\"machineId\":\"unknown\",\"machineLabel\":\"\",\"integrityOk\":false,\"tampered\":true,\"debuggable\":false}"
        }
    }

    /* ------------------------------------------------------------------ */
    /* v0.11.2 Encrypted native license storage (防改 localStorage 绕过)    */
    /* ------------------------------------------------------------------ */

    private fun securePrefs(context: Context) =
        context.getSharedPreferences(SEC_PREFS, Context.MODE_PRIVATE)

    private fun aadFor(context: Context): ByteArray =
        ("muse-canvas-license|" + machineId(context)).toByteArray(Charsets.UTF_8)

    private fun getKeystoreKey(create: Boolean): SecretKey? {
        val ks = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
        val existing = (ks.getEntry(KEYSTORE_ALIAS, null) as? KeyStore.SecretKeyEntry)?.secretKey
        if (existing != null) return existing
        if (!create) return null
        val generator = KeyGenerator.getInstance(
            KeyProperties.KEY_ALGORITHM_AES,
            KEYSTORE_PROVIDER,
        )
        val spec = KeyGenParameterSpec.Builder(
            KEYSTORE_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build()
        generator.init(spec)
        return generator.generateKey()
    }

    private fun encryptKeystore(context: Context, plain: ByteArray): String {
        val key = getKeystoreKey(create = true)
            ?: throw IllegalStateException("AndroidKeyStore unavailable")
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key)
        cipher.updateAAD(aadFor(context))
        val iv = cipher.iv
        val ct = cipher.doFinal(plain)
        val out = ByteArray(2 + iv.size + ct.size)
        out[0] = SCHEME_KEYSTORE.toByte()
        out[1] = iv.size.toByte()
        System.arraycopy(iv, 0, out, 2, iv.size)
        System.arraycopy(ct, 0, out, 2 + iv.size, ct.size)
        return Base64.encodeToString(out, Base64.NO_WRAP)
    }

    private fun decryptKeystore(context: Context, bytes: ByteArray): ByteArray? {
        if (bytes.size < 3) return null
        val ivLen = bytes[1].toInt() and 0xFF
        if (ivLen !in 1..32 || bytes.size <= 2 + ivLen) return null
        val key = getKeystoreKey(create = false) ?: return null
        val iv = bytes.copyOfRange(2, 2 + ivLen)
        val ct = bytes.copyOfRange(2 + ivLen, bytes.size)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, iv))
        cipher.updateAAD(aadFor(context))
        return cipher.doFinal(ct)
    }

    /** HMAC-SHA256(machineId, salt) -> 32-byte device-bound AES key. */
    private fun fallbackAesKey(context: Context, salt: ByteArray): SecretKeySpec {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(
            SecretKeySpec(
                ("muse-lic-fallback|" + machineId(context)).toByteArray(Charsets.UTF_8),
                "HmacSHA256",
            ),
        )
        val derived = mac.doFinal(salt)
        return SecretKeySpec(derived, 0, 32, "AES")
    }

    private fun encryptFallback(context: Context, plain: ByteArray): String {
        val salt = ByteArray(16).also { SecureRandom().nextBytes(it) }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, fallbackAesKey(context, salt))
        cipher.updateAAD(aadFor(context))
        val iv = cipher.iv
        val ct = cipher.doFinal(plain)
        val out = ByteArray(2 + salt.size + 1 + iv.size + ct.size)
        out[0] = SCHEME_FALLBACK.toByte()
        out[1] = salt.size.toByte()
        System.arraycopy(salt, 0, out, 2, salt.size)
        out[2 + salt.size] = iv.size.toByte()
        System.arraycopy(iv, 0, out, 2 + salt.size + 1, iv.size)
        System.arraycopy(ct, 0, out, 2 + salt.size + 1 + iv.size, ct.size)
        return Base64.encodeToString(out, Base64.NO_WRAP)
    }

    private fun decryptFallback(context: Context, bytes: ByteArray): ByteArray? {
        if (bytes.size < 4) return null
        val saltLen = bytes[1].toInt() and 0xFF
        val ivLenOffset = 2 + saltLen
        if (saltLen !in 8..32 || bytes.size <= ivLenOffset + 1) return null
        val ivLen = bytes[ivLenOffset].toInt() and 0xFF
        if (ivLen !in 1..32 || bytes.size <= ivLenOffset + 1 + ivLen) return null
        val salt = bytes.copyOfRange(2, 2 + saltLen)
        val iv = bytes.copyOfRange(ivLenOffset + 1, ivLenOffset + 1 + ivLen)
        val ct = bytes.copyOfRange(ivLenOffset + 1 + ivLen, bytes.size)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, fallbackAesKey(context, salt), GCMParameterSpec(128, iv))
        cipher.updateAAD(aadFor(context))
        return cipher.doFinal(ct)
    }

    /**
     * Persist the license record encrypted at rest (Keystore AES-256-GCM,
     * falling back to HMAC-derived device-bound AES-GCM on exotic ROMs).
     * The GCM AAD is bound to this device's machineId, so a record copied to
     * another device fails authentication cleanly and `loadLicenseRecord`
     * returns an empty string.
     */
    @Synchronized
    fun saveLicenseRecord(context: Context, json: String): Boolean {
        if (json.isEmpty()) return clearLicenseRecord(context)
        return try {
            val plain = json.toByteArray(Charsets.UTF_8)
            val blob = try {
                encryptKeystore(context, plain)
            } catch (_: Throwable) {
                encryptFallback(context, plain)
            }
            securePrefs(context).edit().putString(SEC_PREF_RECORD, blob).commit()
        } catch (_: Throwable) {
            false
        }
    }

    @Synchronized
    fun loadLicenseRecord(context: Context): String {
        return try {
            val raw = securePrefs(context).getString(SEC_PREF_RECORD, null)
            if (raw.isNullOrBlank()) return ""
            val bytes = Base64.decode(raw, Base64.NO_WRAP)
            if (bytes.isEmpty()) return ""
            val plain = when (bytes[0].toInt()) {
                SCHEME_KEYSTORE -> decryptKeystore(context, bytes)
                SCHEME_FALLBACK -> decryptFallback(context, bytes)
                else -> null
            }
            if (plain == null) "" else String(plain, Charsets.UTF_8)
        } catch (_: Throwable) {
            // Tampered ciphertext / copied to another device: reject cleanly.
            ""
        }
    }

    @Synchronized
    fun clearLicenseRecord(context: Context): Boolean {
        return try {
            securePrefs(context).edit().remove(SEC_PREF_RECORD).commit()
        } catch (_: Throwable) {
            false
        }
    }

    /* ------------------------------------------------------------------ */
    /* License server HTTP transport                                      */
    /* ------------------------------------------------------------------ */

    fun isAllowedUrl(url: String): Boolean {
        return runCatching {
            val uri = Uri.parse(url)
            uri.scheme == "https" && allowedHosts.contains((uri.host ?: "").lowercase())
        }.getOrDefault(false)
    }

    /**
     * Blocking POST JSON to an allowed license host. ONLY call from the
     * bounded background executor (MuseAccountPool.submitNetworkTask).
     * Returns JSON: { ok, status, body, error? } — same envelope as the
     * existing __museFetchCallback async bridge.
     *
     * v0.11.2: refuses activation/check when the APK signature does not match
     * our pinned certificate (modified & re-signed APK).
     */
    fun postJson(context: Context, url: String, bodyJson: String, timeoutMs: Int = 12000): String {
        if (!verifyAppIntegrity(context)) {
            return JSONObject()
                .put("ok", false).put("status", 0).put("body", "")
                .put("error", TAMPERED_MESSAGE).toString()
        }
        if (!isAllowedUrl(url)) {
            return JSONObject()
                .put("ok", false).put("status", 0).put("body", "")
                .put("error", "只允许请求卡密验证服务器").toString()
        }
        val timeout = timeoutMs.coerceIn(4000, 30000)
        return try {
            val conn = URL(url).openConnection() as HttpURLConnection
            conn.requestMethod = "POST"
            conn.connectTimeout = minOf(timeout, 8000)
            conn.readTimeout = timeout
            conn.instanceFollowRedirects = true
            conn.doInput = true
            conn.setRequestProperty("Content-Type", "application/json")
            conn.setRequestProperty("Accept", "application/json")
            conn.setRequestProperty(
                "User-Agent",
                "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 " +
                    "(KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36",
            )
            val bytes = bodyJson.toByteArray(Charsets.UTF_8)
            conn.doOutput = true
            conn.setFixedLengthStreamingMode(bytes.size)
            conn.outputStream.use { it.write(bytes) }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.let {
                BufferedReader(InputStreamReader(it, Charsets.UTF_8)).readText()
            } ?: ""
            conn.disconnect()
            JSONObject()
                .put("ok", code in 200..299)
                .put("status", code)
                .put("body", text)
                .toString()
        } catch (e: Exception) {
            JSONObject()
                .put("ok", false).put("status", 0).put("body", "")
                .put("error", e.message ?: e.javaClass.simpleName).toString()
        }
    }
}
