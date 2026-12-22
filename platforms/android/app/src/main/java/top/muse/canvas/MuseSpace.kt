// Configurable Muse space slug shared by MainActivity's JS bridge and
// MuseAuthActivity's login probes.
//
// The user's configured slug lives in SharedPreferences (PREF_SPACE_SLUG) and
// is kept in sync with the WebView's localStorage (`muse-canvas-muse-space-slug`)
// through `window.MuseAndroid.getMuseSpaceSlug() / setMuseSpaceSlug()`.
// During login, any `/s/<slug>` page the user visits inside MuseAuthActivity
// is captured as a hint (PREF_SPACE_SLUG_HINT); the login probe then tries the
// hint first and the configured slug next, saving the first accessible one.
package top.muse.canvas

import android.content.Context
import android.net.Uri
import java.net.URLDecoder

object MuseSpace {
    const val PREFS = "muse-canvas"
    const val DEFAULT_SLUG = "libtvshi-wu-xian-hua-bu"
    const val PREF_SPACE_SLUG = "muse_space_slug"
    const val PREF_SPACE_SLUG_HINT = "muse_space_slug_hint"

    private val SLUG_REGEX = Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$")
    private val SPACE_PATH_REGEX = Regex("^/s/([^/?#]+)")

    /** Normalize a slug / full space URL / actions URL into the bare slug ("" if invalid). */
    fun normalize(input: String?): String {
        var raw = input?.trim().orEmpty()
        if (raw.isEmpty()) return ""
        raw = raw.trim('<', '>', '"', '\'', ' ')
        val match = Regex("(?:^|/)s/([^/?#\\s]+)", RegexOption.IGNORE_CASE).find(raw)
        if (match != null) {
            raw = try {
                URLDecoder.decode(match.groupValues[1], "UTF-8")
            } catch (_: Exception) {
                match.groupValues[1]
            }
        } else if (raw.startsWith("http://", ignoreCase = true) ||
            raw.startsWith("https://", ignoreCase = true)
        ) {
            return ""
        }
        raw = raw.trim('/')
        if (raw.isEmpty() || !SLUG_REGEX.matches(raw)) return ""
        return raw
    }

    /** Pull the `<slug>` out of `https://muse.ai/s/<slug>[/...]`, or null. */
    fun extractSlugFromUrl(url: String?): String? {
        if (url.isNullOrBlank()) return null
        val path = try {
            Uri.parse(url).path
        } catch (_: Exception) {
            null
        } ?: return null
        val match = SPACE_PATH_REGEX.find(path) ?: return null
        val slug = normalize(match.groupValues[1])
        return slug.ifEmpty { null }
    }

    fun getSlug(context: Context): String {
        val raw = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getString(PREF_SPACE_SLUG, null)
        return normalize(raw).ifEmpty { DEFAULT_SLUG }
    }

    fun setSlug(context: Context, input: String?): String {
        val slug = normalize(input).ifEmpty { DEFAULT_SLUG }
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString(PREF_SPACE_SLUG, slug)
            .apply()
        return slug
    }

    fun getHint(context: Context): String? {
        val raw = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getString(PREF_SPACE_SLUG_HINT, null)
        return normalize(raw).ifEmpty { null }
    }

    fun setHint(context: Context, input: String?) {
        val slug = normalize(input)
        if (slug.isEmpty()) return
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString(PREF_SPACE_SLUG_HINT, slug)
            .apply()
    }

    fun actionsUrl(slug: String): String = "https://muse.ai/s/$slug/actions"

    fun spaceUrl(slug: String): String = "https://muse.ai/s/$slug"
}
