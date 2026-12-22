// v0.9.0 Native OkHttp WebSocket bridge.
//
// Android WebView's JS `new WebSocket(...)` opens the Noise gateway with
// `Origin: file://` (or `null`), a WebView User-Agent (`; wv` / `Version/4.0`)
// and — most painfully — hides the HTTP upgrade status code, reason phrase and
// response body inside an opaque `onerror` event, leaving the user with
// "WebSocket 升级失败（无法取得 HTTP 状态）".
//
// This bridge opens the socket with OkHttp instead:
//   - standard TLS verification stays ON (platform default trust manager);
//   - `Origin: https://muse.ai` + a clean Chrome User-Agent are attached;
//   - muse.ai cookies are attached only when requested or for the Hatch VM
//     gateway host (hatch.metaaivm.com) — never logged;
//   - upgrade failures report the real `HTTP <code> <reason>` and up to 240
//     chars of the sanitized response body back to JS.
//
// Events are dispatched to the page on the UI thread through
//   window.__museWsEvent(connId, eventType, payloadJson)
// with eventType one of "open" | "binary" | "text" | "close" | "error".
package top.muse.canvas

import android.webkit.CookieManager
import android.webkit.WebView
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.decodeBase64
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

class NativeWsBridge(
    private val webView: WebView,
    private val userAgentProvider: () -> String,
) {
    companion object {
        private const val MAX_BODY_SNIPPET = 240
        private const val ALLOWED_ORIGIN = "https://muse.ai"
        private const val FALLBACK_USER_AGENT =
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 " +
                "(KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"

        // Strip WebView-only tokens so the gateway sees a normal Chrome UA.
        fun cleanUserAgent(raw: String): String {
            var ua = raw
                .replace("; wv", "")
                .replace(";wv", "")
                .replace(Regex("\\s*Version/4\\.0\\s*"), " ")
                .replace(Regex("\\s+"), " ")
                .trim()
            if (ua.isEmpty()) ua = FALLBACK_USER_AGENT
            return ua
        }

        private val TOKEN_QUERY_RE = Regex(
            "(?i)(auth_token|notary_token|access_token|refresh_token|token|request_id)=([^&\\s\"'<>]+)"
        )
        private val BEARER_RE = Regex("(?i)(bearer\\s+)[A-Za-z0-9._\\-]{8,}")
        private val COOKIE_PAIR_RE = Regex("(?i)(^|[;,\\s])([^=;,\\s]+)=([^;,\\s]+)")

        /** Mask token query values / bearer tokens / cookie values. Never log secrets. */
        fun sanitize(text: String): String {
            if (text.isEmpty()) return text
            var s = TOKEN_QUERY_RE.replace(text) { m -> "${m.groupValues[1]}=***" }
            s = BEARER_RE.replace(s) { m -> "${m.groupValues[1]}***" }
            // If the body looks like a Cookie/Set-Cookie header, mask its values too.
            if (s.contains("session", ignoreCase = true) && s.contains("=")) {
                s = COOKIE_PAIR_RE.replace(s) { m ->
                    val prefix = m.groupValues[1]
                    val name = m.groupValues[2]
                    "$prefix$name=***"
                }
            }
            return s
        }
    }

    private val clientLazy = lazy {
        OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(0, TimeUnit.MILLISECONDS) // WebSocket: no idle read timeout
            .writeTimeout(15, TimeUnit.SECONDS)
            .retryOnConnectionFailure(true)
            // Default sslSocketFactory / X509TrustManager: standard TLS
            // verification stays ON. Do not customise.
            .build()
    }
    private val client: OkHttpClient by clientLazy

    private val sockets = ConcurrentHashMap<String, WebSocket>()

    /** Open a WebSocket; `headersJson` is `{ "headers": {...}, "useCookie": true }`. */
    fun open(connId: String, url: String, headersJson: String) {
        try {
            val uri = android.net.Uri.parse(url)
            val scheme = (uri.scheme ?: "").lowercase()
            val host = (uri.host ?: "").lowercase()
            if (scheme != "wss") {
                emitError(connId, 0, "只允许 wss:// 加密 WebSocket 地址（收到 ${scheme.ifEmpty { "空" }}://）", "", "InvalidUrl")
                return
            }
            if (host.isEmpty()) {
                emitError(connId, 0, "WebSocket 地址缺少主机名", "", "InvalidUrl")
                return
            }

            val parsed = if (headersJson.isBlank()) JSONObject() else JSONObject(headersJson)
            val headersObj = parsed.optJSONObject("headers")
            val useCookieFlag = parsed.optBoolean("useCookie", false) ||
                parsed.optBoolean("cookie", false)

            val builder = Request.Builder()
                .url(url)
                // Explicit browser-like headers (never overridden by caller input).
                .header("Origin", ALLOWED_ORIGIN)
                .header("User-Agent", cleanUserAgent(userAgentProvider()))
                .header("Pragma", "no-cache")
                .header("Cache-Control", "no-cache")

            if (headersObj != null) {
                val names = headersObj.keys()
                while (names.hasNext()) {
                    val rawKey = names.next() ?: continue
                    val key = rawKey.trim()
                    if (key.isEmpty()) continue
                    val lk = key.lowercase()
                    // Protocol headers are owned by OkHttp; Origin/UA/Cookie are owned here.
                    if (lk == "host" || lk == "content-length" || lk == "connection" ||
                        lk == "upgrade" || lk == "sec-websocket-key" ||
                        lk == "sec-websocket-version" || lk == "sec-websocket-extensions" ||
                        lk == "origin" || lk == "user-agent" || lk == "cookie"
                    ) continue
                    val value = headersObj.optString(rawKey, "")
                    if (value.isNotEmpty()) builder.header(key, value)
                }
            }

            val wantsCookie = useCookieFlag ||
                host == "hatch.metaaivm.com" || host.endsWith(".hatch.metaaivm.com")
            if (wantsCookie) {
                val cookie = try {
                    CookieManager.getInstance().getCookie("https://muse.ai")
                } catch (_: Exception) {
                    null
                }
                if (!cookie.isNullOrBlank()) builder.header("Cookie", cookie)
            }

            // Replace any stale socket with the same id.
            sockets.remove(connId)?.let { old -> try { old.cancel() } catch (_: Exception) {} }

            val finished = AtomicBoolean(false)
            val listener = object : WebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) {
                    sockets[connId] = webSocket
                    emit(connId, "open", JSONObject())
                }

                override fun onMessage(webSocket: WebSocket, text: String) {
                    emit(connId, "text", JSONObject().put("text", text))
                }

                override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
                    emit(connId, "binary", JSONObject().put("b64", bytes.base64()))
                }

                override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                    // Acknowledge the server's close frame (OkHttp requires it).
                    try {
                        webSocket.close(code, reason)
                    } catch (_: Exception) {
                        /* ignore */
                    }
                }

                override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                    finished.set(true)
                    sockets.remove(connId, webSocket)
                    emit(
                        connId,
                        "close",
                        JSONObject().put("code", code).put("reason", sanitize(reason).take(160)),
                    )
                }

                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                    finished.set(true)
                    sockets.remove(connId, webSocket)
                    val status = response?.code ?: 0
                    val reasonPhrase = response?.message?.trim().orEmpty()
                    val rawSnippet = extractBodySnippet(response)
                    val bodySnippet = sanitize(rawSnippet)
                        .replace(Regex("\\s+"), " ")
                        .trim()
                        .take(MAX_BODY_SNIPPET)
                    val message = if (status > 0) {
                        // Real HTTP reason phrase (e.g. "Forbidden"), keeping
                        // the exception text only when the phrase is empty.
                        reasonPhrase.ifEmpty {
                            sanitize(t.message ?: t.javaClass.simpleName).take(160)
                        }
                    } else {
                        sanitize(t.message ?: t.javaClass.simpleName).take(200)
                    }
                    emitError(
                        connId,
                        status,
                        message,
                        bodySnippet,
                        t.javaClass.simpleName.ifEmpty { "WebSocketFailure" },
                    )
                }
            }

            val ws = client.newWebSocket(builder.build(), listener)
            sockets[connId] = ws
            // If the failure callback already fired before the put above,
            // drop the stale entry.
            if (finished.get()) sockets.remove(connId, ws)
        } catch (e: Exception) {
            emitError(
                connId,
                0,
                sanitize(e.message ?: e.javaClass.simpleName).take(200),
                "",
                e.javaClass.simpleName.ifEmpty { "OpenFailed" },
            )
        }
    }

    private fun extractBodySnippet(response: Response?): String {
        if (response == null) return ""
        return try {
            // peekBody does not consume the one-shot error body, so it is
            // safe even though OkHttp closes the response right after
            // onFailure returns.
            val peeked = response.peekBody(1024).string()
            if (peeked.isNotEmpty()) peeked
            else response.body?.string().orEmpty()
        } catch (_: Exception) {
            try {
                response.body?.string().orEmpty()
            } catch (_: Exception) {
                ""
            }
        }
    }

    fun sendBinary(connId: String, base64Data: String) {
        val ws = sockets[connId]
        if (ws == null) {
            emitError(connId, 0, "WebSocket 尚未连接，无法发送", "", "NotConnected")
            return
        }
        val bytes = try {
            base64Data.decodeBase64()
        } catch (_: Exception) {
            null
        }
        if (bytes == null) {
            emitError(connId, 0, "二进制数据 base64 解码失败", "", "BadPayload")
            return
        }
        try {
            val ok = ws.send(bytes)
            if (!ok) emitError(connId, 0, "发送队列已关闭", "", "SendFailed")
        } catch (e: Exception) {
            emitError(connId, 0, "发送失败：${sanitize(e.message ?: e.javaClass.simpleName)}", "", "SendFailed")
        }
    }

    fun sendText(connId: String, text: String) {
        val ws = sockets[connId] ?: return
        try {
            ws.send(text)
        } catch (e: Exception) {
            emitError(connId, 0, "发送失败：${sanitize(e.message ?: e.javaClass.simpleName)}", "", "SendFailed")
        }
    }

    fun close(connId: String, code: Int, reason: String) {
        val ws = sockets.remove(connId) ?: return
        try {
            val safeCode = if (code in 1000..4999) code else 1000
            ws.close(safeCode, reason.take(120))
        } catch (_: Exception) {
            try {
                ws.cancel()
            } catch (_: Exception) {
                /* ignore */
            }
        }
    }

    fun closeAll() {
        val keys = sockets.keys.toList()
        for (key in keys) {
            val ws = sockets.remove(key) ?: continue
            try {
                ws.cancel()
            } catch (_: Exception) {
                /* ignore */
            }
        }
    }

    fun shutdown() {
        closeAll()
        try {
            if (clientLazy.isInitialized()) {
                client.dispatcher.executorService.shutdown()
                client.connectionPool.evictAll()
            }
        } catch (_: Exception) {
            /* ignore */
        }
    }

    private fun emitError(
        connId: String,
        status: Int,
        message: String,
        bodySnippet: String,
        errorClass: String,
    ) {
        emit(
            connId,
            "error",
            JSONObject()
                .put("status", status)
                .put("message", message)
                .put("bodySnippet", bodySnippet)
                .put("errorClass", errorClass),
        )
    }

    /** Dispatch to JS on the UI thread. Never logs URLs, cookies or tokens. */
    private fun emit(connId: String, eventType: String, payload: JSONObject) {
        val payloadJson = payload.toString()
        val js = "window.__museWsEvent && window.__museWsEvent(" +
            JSONObject.quote(connId) + "," +
            JSONObject.quote(eventType) + "," +
            JSONObject.quote(payloadJson) + ")"
        webView.post {
            try {
                webView.evaluateJavascript(js, null)
            } catch (_: Exception) {
                /* page gone */
            }
        }
    }
}
