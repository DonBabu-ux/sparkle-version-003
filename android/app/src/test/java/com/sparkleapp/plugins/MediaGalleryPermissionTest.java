package com.sparkleapp.plugins;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.os.Build;

import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

/**
 * The media permissions behind the "Add to Story" gallery.
 *
 * The composer reads the phone's photo library through MediaStore, so the app
 * needs READ_MEDIA_IMAGES / READ_MEDIA_VIDEO (API 33+), the Android 14 partial
 * grant READ_MEDIA_VISUAL_USER_SELECTED, and READ_EXTERNAL_STORAGE on the
 * older releases that still use it. These tests pin the two halves of that
 * contract: the manifest declarations and the decision the plugin makes from
 * the individual grants.
 */
@RunWith(RobolectricTestRunner.class)
@Config(manifest = Config.NONE, sdk = 34)
public class MediaGalleryPermissionTest {

    private static String readManifest() throws Exception {
        File manifest = new File("src/main/AndroidManifest.xml");
        assertTrue("AndroidManifest.xml not found at " + manifest.getAbsolutePath(), manifest.exists());
        return new String(Files.readAllBytes(manifest.toPath()), StandardCharsets.UTF_8);
    }

    @Test
    public void manifestDeclaresEveryMediaPermissionTheGalleryNeeds() throws Exception {
        String manifest = readManifest();

        assertTrue(manifest.contains("android.permission.READ_MEDIA_IMAGES"));
        assertTrue(manifest.contains("android.permission.READ_MEDIA_VIDEO"));
        assertTrue(manifest.contains("android.permission.READ_MEDIA_VISUAL_USER_SELECTED"));
        assertTrue(manifest.contains("android.permission.READ_EXTERNAL_STORAGE"));
    }

    @Test
    public void legacyStoragePermissionIsCappedAtAndroid12L() throws Exception {
        String manifest = readManifest();

        int index = manifest.indexOf("android.permission.READ_EXTERNAL_STORAGE");
        assertTrue(index >= 0);
        int end = manifest.indexOf("/>", index);
        String declaration = manifest.substring(index, end);
        assertTrue("READ_EXTERNAL_STORAGE must not be requested above API 32: " + declaration,
                declaration.contains("android:maxSdkVersion=\"32\""));
    }

    @Test
    public void fullAccessIsGrantedWhenImagesAndVideosAreReadable() {
        MediaGalleryPlugin.MediaPermissionState state =
                MediaGalleryPlugin.evaluateMediaPermission(true, true, false);

        assertTrue(state.granted);
        assertTrue(state.images);
        assertTrue(state.videos);
        assertFalse(state.partial);
    }

    @Test
    public void partialAccessCountsAsGranted() {
        // Android 14 lets the user pick a subset of photos. MediaStore then
        // returns exactly those, so the gallery is usable — losing it would be
        // a bug, not a protection.
        MediaGalleryPlugin.MediaPermissionState state =
                MediaGalleryPlugin.evaluateMediaPermission(false, false, true);

        assertTrue(state.granted);
        assertTrue(state.partial);
    }

    @Test
    public void noGrantMeansNoAccess() {
        MediaGalleryPlugin.MediaPermissionState state =
                MediaGalleryPlugin.evaluateMediaPermission(false, false, false);

        assertFalse(state.granted);
    }

    @Test
    public void theQueryOnlyAsksForImagesAndVideos() {
        String selection = MediaGalleryPlugin.buildMediaSelection(true, true, Build.VERSION_CODES.Q);
        String[] args = MediaGalleryPlugin.buildMediaTypeArgs(true, true);

        assertTrue(selection.contains("media_type IN (?,?)"));
        assertTrue(selection.contains("size > 0"));
        assertTrue(selection.contains("is_pending = 0"));
        assertEquals(2, args.length);
    }

    @Test
    public void aSingleMediaTypeStillBuildsOnePlaceholder() {
        String selection = MediaGalleryPlugin.buildMediaSelection(true, false, Build.VERSION_CODES.Q);
        String[] args = MediaGalleryPlugin.buildMediaTypeArgs(true, false);

        assertTrue(selection.contains("media_type IN (?)"));
        assertEquals(1, args.length);
    }

    @Test
    public void pendingRowsAreNotFilteredOnOlderReleases() {
        // is_pending only exists from API 29; older providers would reject the
        // column outright.
        String selection = MediaGalleryPlugin.buildMediaSelection(true, true, Build.VERSION_CODES.P);

        assertFalse(selection.contains("is_pending"));
    }
}
