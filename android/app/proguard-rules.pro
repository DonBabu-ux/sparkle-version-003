# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# If your project uses WebView with JS, uncomment the following
# and specify the fully qualified class name to the JavaScript interface
# class:
#-keepclassmembers class fqcn.of.javascript.interface.for.webview {
#   public *;
#}

# Keep line numbers so R8-minified release stack traces stay diagnosable
# (Crashlytics reporting works without the mapping-file upload; without these
# attributes the stacks it receives would be useless).
-keepattributes SourceFile,LineNumberTable

# Capacitor reads plugin metadata reflectively at runtime: PluginHandle looks
# up the plugin's @CapacitorPlugin annotation with Class.getAnnotation() and
# hands it to Bridge.getPermissionStates().
#
# R8 removed PluginHandle's pluginAnnotation / legacyPluginAnnotation fields
# (the reflective lookup was considered side-effect free), so
# getPluginAnnotation() returned null and Bridge.getPermissionStates() threw a
# NullPointerException the first time the web layer asked for a permission
# state - the app opened, rendered the dashboard and then died with
# "Sparkle keeps stopping". Keeping these classes intact stops R8 from
# dropping the annotation handles.
-keep class com.getcapacitor.PluginHandle { *; }
-keep class com.getcapacitor.Plugin { *; }
-keep class com.getcapacitor.Bridge { *; }
-keep class com.getcapacitor.annotation.** { *; }
-keepattributes RuntimeVisibleAnnotations,RuntimeVisibleParameterAnnotations,RuntimeInvisibleAnnotations,AnnotationDefault,Signature,InnerClasses,EnclosingMethod,Exceptions

# Preserve WorkManager worker instantiated via reflection
-keep class com.sparkleapp.plugins.SparkleIntelligenceSyncWorker { *; }
-keep class com.sparkleapp.plugins.SparkleIntelligencePlugin { *; }

# If you keep the line number information, uncomment this to
# hide the original source file name.
#-renamesourcefileattribute SourceFile
