// v0.12.0 — Native Compose + Backdrop 2.0.1 Liquid Glass Home bridge (Kotlin side).
//
// The WebView pushes a lightweight JSON snapshot via
// `window.MuseAndroid.pushHomeSnapshot(json)`; Compose parses it here and
// dispatches user actions back with
// `window.__museNativeHomeAction(actionJson)`.
package top.muse.canvas

import org.json.JSONArray
import org.json.JSONObject

data class NativePrompt(
    val id: String,
    val kind: String,
    val category: String,
    val title: String,
    val subtitle: String,
    val tags: List<String>,
    val cover: String,
    val hasVideo: Boolean,
)

data class NativeCanvasSummary(
    val id: String,
    val title: String,
    val nodeCount: Int,
    val edgeCount: Int,
    val updatedAt: String,
)

data class NativeAccountsSummary(
    val total: Int,
    val available: Int,
    val activeLabel: String,
    val quotaLabel: String,
)

data class NativeDirectStatus(
    val mode: String,
    val label: String,
    val detail: String,
    val ready: Boolean,
)

data class NativeLicenseInfo(
    val unlocked: Boolean,
    val maskedKey: String,
    val maskedDevice: String,
    val planLabel: String,
    val statusLabel: String,
)

data class NativeHomeSnapshot(
    val schema: Int = 1,
    val tab: String = "home",
    val screen: String = "home",
    val nativeEligible: Boolean = false,
    val licenseUnlocked: Boolean = false,
    val license: NativeLicenseInfo = NativeLicenseInfo(false, "****", "****", "", "未授权"),
    val canvases: List<NativeCanvasSummary> = emptyList(),
    val prompts: List<NativePrompt> = emptyList(),
    val accountsSummary: NativeAccountsSummary = NativeAccountsSummary(0, 0, "", ""),
    val directStatus: NativeDirectStatus = NativeDirectStatus("local", "本地离线", "", false),
    val keepAliveEnabled: Boolean = false,
    val appVersion: String = "",
    val versionCode: Int = 0,
) {
    /**
     * LICENSE GATE LOCK: Compose may only cover the WebView when the license is
     * unlocked, the WebView is on its home screen and no WebView modal is open.
     */
    val nativeHomeVisible: Boolean
        get() = licenseUnlocked && screen == "home" && nativeEligible

    companion object {
        private const val MASK = "****"

        private fun str(o: JSONObject?, key: String, max: Int = 200): String {
            if (o == null || o.isNull(key)) return ""
            val raw = o.optString(key, "").replace(Regex("\\s+"), " ").trim()
            return raw.take(max)
        }

        /** Cover paths must stay inside the bundled assets/web/ folder. */
        private fun safeCover(raw: String): String {
            var s = raw.trim()
            if (s.isEmpty()) return ""
            s = s.replace(Regex("^https?://[^/]+/", RegexOption.IGNORE_CASE), "")
            s = s.replace(Regex("^\\.?/+"), "")
            val idx = s.indexOf("assets/web/")
            if (idx > 0) s = s.substring(idx + "assets/web/".length)
            if (s.startsWith("web/")) s = s.substring(4)
            s = s.substringBefore('?').substringBefore('#')
            if (s.contains("..")) return ""
            return s.take(300)
        }

        fun parse(json: String): NativeHomeSnapshot? {
            return try {
                val root = JSONObject(json)
                val lic = root.optJSONObject("license")
                val accounts = root.optJSONObject("accountsSummary")
                val direct = root.optJSONObject("directStatus")
                val canvasArr: JSONArray = root.optJSONArray("canvases") ?: JSONArray()
                val promptArr: JSONArray = root.optJSONArray("prompts") ?: JSONArray()

                val canvases = ArrayList<NativeCanvasSummary>()
                for (i in 0 until minOf(canvasArr.length(), 200)) {
                    val c = canvasArr.optJSONObject(i) ?: continue
                    val id = str(c, "id", 128)
                    if (id.isEmpty()) continue
                    canvases.add(
                        NativeCanvasSummary(
                            id = id,
                            title = str(c, "title", 120).ifBlank { "未命名画布" },
                            nodeCount = c.optInt("nodeCount", 0).coerceAtLeast(0),
                            edgeCount = c.optInt("edgeCount", 0).coerceAtLeast(0),
                            updatedAt = str(c, "updatedAt", 40),
                        ),
                    )
                }

                val prompts = ArrayList<NativePrompt>()
                for (i in 0 until minOf(promptArr.length(), 64)) {
                    val p = promptArr.optJSONObject(i) ?: continue
                    val id = str(p, "id", 128)
                    if (id.isEmpty()) continue
                    val tagsArr = p.optJSONArray("tags") ?: JSONArray()
                    val tags = ArrayList<String>()
                    for (j in 0 until minOf(tagsArr.length(), 4)) {
                        val t = tagsArr.optString(j, "").trim().take(24)
                        if (t.isNotEmpty()) tags.add(t)
                    }
                    prompts.add(
                        NativePrompt(
                            id = id,
                            kind = if (str(p, "kind") == "video") "video" else "image",
                            category = str(p, "category", 16).ifBlank { "图片" },
                            title = str(p, "title", 80),
                            subtitle = str(p, "subtitle", 140),
                            tags = tags,
                            cover = safeCover(p.optString("cover", "")),
                            hasVideo = p.optBoolean("hasVideo", false),
                        ),
                    )
                }

                val licenseUnlocked = root.optBoolean("licenseUnlocked", false)
                val license = NativeLicenseInfo(
                    unlocked = licenseUnlocked,
                    // Never trust / never display raw values: always masked.
                    maskedKey = MASK,
                    maskedDevice = MASK,
                    planLabel = str(lic, "planLabel", 60),
                    statusLabel = if (licenseUnlocked) "已授权" else "未授权",
                )
                val total = accounts?.optInt("total", 0)?.coerceAtLeast(0) ?: 0
                val available = (accounts?.optInt("available", 0) ?: 0).coerceIn(0, total)
                NativeHomeSnapshot(
                    schema = root.optInt("schema", 1),
                    tab = str(root, "tab", 16).ifBlank { "home" },
                    screen = if (str(root, "screen", 16) == "canvas") "canvas" else "home",
                    nativeEligible = root.optBoolean("nativeEligible", false),
                    licenseUnlocked = licenseUnlocked,
                    license = license,
                    canvases = canvases,
                    prompts = prompts,
                    accountsSummary = NativeAccountsSummary(
                        total = total,
                        available = available,
                        activeLabel = str(accounts, "activeLabel", 60),
                        quotaLabel = str(accounts, "quotaLabel", 80),
                    ),
                    directStatus = NativeDirectStatus(
                        mode = str(direct, "mode", 16).ifBlank { "local" },
                        label = str(direct, "label", 40).ifBlank { "本地离线" },
                        detail = str(direct, "detail", 120),
                        ready = direct?.optBoolean("ready", false) ?: false,
                    ),
                    keepAliveEnabled = root.optBoolean("keepAliveEnabled", false),
                    appVersion = str(root, "appVersion", 24),
                    versionCode = root.optInt("versionCode", 0).coerceAtLeast(0),
                )
            } catch (_: Throwable) {
                null
            }
        }
    }
}

/** Action payloads sent from Compose back to the WebView. */
object NativeHomeActions {
    fun openCanvas(id: String) = JSONObject().put("type", "openCanvas").put("id", id)
    fun createCanvas() = JSONObject().put("type", "createCanvas")
    fun renameCanvas(id: String, title: String) =
        JSONObject().put("type", "renameCanvas").put("id", id).put("title", title.take(120))
    fun deleteCanvas(id: String) = JSONObject().put("type", "deleteCanvas").put("id", id)
    fun openWatermarkModal() = JSONObject().put("type", "openWatermarkModal")
    fun openPrompt(id: String) = JSONObject().put("type", "openPrompt").put("id", id)
    fun openSettingsSection(section: String) =
        JSONObject().put("type", "openSettingsSection").put("section", section)
    fun openBackupExport() = JSONObject().put("type", "openBackupExport")
    fun openBackupImport() = JSONObject().put("type", "openBackupImport")
    fun openAccountPool() = JSONObject().put("type", "openAccountPool")
    fun refreshQuotas() = JSONObject().put("type", "refreshQuotas")
}
