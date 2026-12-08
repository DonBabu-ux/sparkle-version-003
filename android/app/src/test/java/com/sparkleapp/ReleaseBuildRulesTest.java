package com.sparkleapp;

import static org.junit.Assert.assertTrue;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

/**
 * Release-build rules that the crash-free cold start depends on.
 *
 * Both failures only ever showed up in the shrunk, signed release build:
 *
 *  1. Without the Crashlytics Gradle plugin the Crashlytics SDK has no
 *     com.google.firebase.crashlytics.mapping_file_id resource, so
 *     FirebaseInitProvider threw "The Crashlytics build ID is missing" while
 *     the process was still starting and the app died right after the splash
 *     screen.
 *  2. R8 dropped PluginHandle's annotation fields, so Capacitor's
 *     getPluginAnnotation() returned null and Bridge.getPermissionStates()
 *     threw a NullPointerException the first time the web layer asked for a
 *     permission state.
 *
 * These tests read the build files, so they hold in a plain unit test run and
 * fail loudly if either rule is dropped again.
 */
@RunWith(RobolectricTestRunner.class)
@Config(manifest = Config.NONE, sdk = 34)
public class ReleaseBuildRulesTest {

    private static String read(String path) throws Exception {
        File file = new File(path);
        assertTrue(path + " not found at " + file.getAbsolutePath(), file.exists());
        return new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8);
    }

    @Test
    public void crashlyticsGradlePluginIsApplied() throws Exception {
        String rootBuild = read("build.gradle");
        assertTrue("The Crashlytics Gradle plugin must be on the buildscript classpath",
                rootBuild.contains("firebase-crashlytics-gradle"));

        String appBuild = read("app/build.gradle");
        assertTrue("The Crashlytics Gradle plugin must be applied to the app module",
                appBuild.contains("com.google.firebase.crashlytics"));
        assertTrue("Mapping upload has to stay off - the Firebase CLI is not on the build machines",
                appBuild.contains("mappingFileUploadEnabled = false"));
    }

    @Test
    public void capacitorRuntimeIsKeptForReflection() throws Exception {
        String rules = read("app/proguard-rules.pro");
        assertTrue("PluginHandle holds the @CapacitorPlugin annotation R8 used to drop",
                rules.contains("-keep class com.getcapacitor.PluginHandle { *; }"));
        assertTrue("Capacitor resolves plugin annotations and methods reflectively",
                rules.contains("-keepattributes RuntimeVisibleAnnotations"));
    }
}
