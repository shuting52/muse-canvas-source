# v0.11.2 — R8 / ProGuard rules for Muse无限画布.
#
# Goal: shrink + obfuscate internal Kotlin/Java logic while keeping ONLY the
# WebView `@JavascriptInterface` bridge (and the classes it touches by name)
# intact. OkHttp ships its own consumer rules (META-INF/proguard/okhttp3.pro).

# Keep annotations (WebView reads @JavascriptInterface via reflection) and
# Kotlin metadata / signatures used by reflection.
-keepattributes *Annotation*
-keepattributes Signature
-keepattributes InnerClasses
-keepattributes EnclosingMethod
-keepattributes RuntimeVisibleAnnotations
-keepattributes RuntimeInvisibleAnnotations
-keepattributes AnnotationDefault

# ---- WebView JS bridge: every @JavascriptInterface method by name ----------
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

# Classes exposed to / invoked from the WebView bridge (kept tightly).
-keep class top.muse.canvas.MainActivity$* { *; }
-keep class top.muse.canvas.NativeWsBridge { *; }
-keep class top.muse.canvas.MuseAccountPool { *; }
-keep class top.muse.canvas.LicenseBridge { *; }
-keep class top.muse.canvas.KeepAliveService { *; }
-keep class top.muse.canvas.MuseSpace { *; }
-keep class top.muse.canvas.MuseCredentials { *; }
-keep class top.muse.canvas.GlassDialogs { *; }
-keep class top.muse.canvas.MediaGalleryBridge { *; }
-keep class top.muse.canvas.BuiltinMediaParser { *; }
# v0.12.0 native Compose + Backdrop 2.0.1 Liquid Glass Home.
-keep class top.muse.canvas.CrashGuard { *; }
-keep class top.muse.canvas.MuseCanvasApp { *; }
-keep class top.muse.canvas.NativeHomeController { *; }
-keep class top.muse.canvas.NativeHomeBridgeKt { *; }
-keep class top.muse.canvas.NativeHomeSnapshot { *; }
-keep class top.muse.canvas.NativeHomeActions { *; }
-keep class com.kyant.backdrop.** { *; }
-keep class com.kyant.shapes.** { *; }
-dontwarn org.jetbrains.annotations.**

# AndroidX Core FileProvider + WebKit used from MainActivity.
-keep class androidx.core.content.FileProvider { *; }
-keep class androidx.webkit.** { *; }
-dontwarn androidx.webkit.**

# OkHttp / Okio reflection & optional platform providers.
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**
-dontwarn javax.annotation.**

# Kotlin runtime metadata (reflection by kotlin libs).
-keep class kotlin.Metadata { *; }
-keepclassmembers class kotlin.Metadata {
    public <methods>;
}

# Keep line numbers for readable crash traces, hide the source file name.
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile
