package com.sparkleapp.plugins;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.ContentObserver;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.LruCache;
import android.util.Size;

import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;

/**
 * Native MediaStore access for the "Add to Story" gallery.
 *
 * The web build has no equivalent of the phone's media library, so the JS
 * side asks this plugin for the real device library instead of scanning a
 * couple of directories with @capacitor/filesystem (which sees almost nothing
 * on a scoped-storage device and can only ever return a handful of files).
 *
 * Everything here stays on the phone: MediaStore rows are queried directly,
 * thumbnails are decoded natively at a small size, and a picked item is copied
 * into the app cache only when the user actually selects it for a story.
 */
@CapacitorPlugin(name = "MediaGallery")
public class MediaGalleryPlugin extends Plugin {

    /** Default number of rows returned by one queryMedia call. */
    private static final int DEFAULT_PAGE_SIZE = 60;
    private static final int MAX_PAGE_SIZE = 200;
    /** Long edge (px) of the generated thumbnails. */
    private static final int DEFAULT_THUMBNAIL_SIZE = 256;
    private static final int MAX_THUMBNAIL_SIZE = 512;
    /** Coalescing window for MediaStore change notifications. */
    private static final long OBSERVER_DEBOUNCE_MS = 700L;
    /** Upper bound for a single system-picker selection. */
    private static final int MAX_PICK_ITEMS = 50;

    private static final String CACHE_DIR_NAME = "sparkle_media";

    /** Decoded thumbnails, keyed by "<uri>@<size>". Small LRU keeps the grid
     *  snappy when the user scrolls back and forth. */
    private final LruCache<String, String> thumbnailCache = new LruCache<String, String>(24 * 1024) {
        @Override
        protected int sizeOf(String key, String value) {
            return value.length();
        }
    };

    private ContentObserver mediaObserver;
    private Handler observerHandler;
    private final Runnable observerNotify = new Runnable() {
        @Override
        public void run() {
            JSObject payload = new JSObject();
            payload.put("changed", true);
            notifyListeners("mediaChanged", payload);
        }
    };

    // ── Permissions ──────────────────────────────────────────────────────────

    private MediaPermissionState readMediaPermissionState() {
        Context context = getContext();
        if (context == null) return evaluateMediaPermission(false, false, false);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            boolean images = ContextCompat.checkSelfPermission(context, Manifest.permission.READ_MEDIA_IMAGES) == PackageManager.PERMISSION_GRANTED;
            boolean videos = ContextCompat.checkSelfPermission(context, Manifest.permission.READ_MEDIA_VIDEO) == PackageManager.PERMISSION_GRANTED;
            boolean partial = false;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                partial = ContextCompat.checkSelfPermission(context, "android.permission.READ_MEDIA_VISUAL_USER_SELECTED") == PackageManager.PERMISSION_GRANTED;
            }
            return evaluateMediaPermission(images, videos, partial);
        }

        boolean legacy = ContextCompat.checkSelfPermission(context, Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
        return evaluateMediaPermission(legacy, legacy, false);
    }

    /**
     * True when the app may read at least part of the shared media library.
     *
     * Android 14+ can grant access to a user-selected subset only
     * (READ_MEDIA_VISUAL_USER_SELECTED). That is a legitimate, working state:
     * MediaStore then returns exactly the selected items, so the gallery shows
     * those and nothing else.
     */
    private boolean hasMediaReadPermission() {
        return readMediaPermissionState().granted;
    }

    /**
     * The media permission state as this plugin sees it: full access, the
     * Android 14+ partial selection, or nothing at all. The web side uses it
     * to tell "you declined" apart from "the gallery broke".
     */
    @PluginMethod
    public void getPermissionStatus(PluginCall call) {
        MediaPermissionState state = readMediaPermissionState();

        JSObject ret = new JSObject();
        ret.put("images", state.images);
        ret.put("videos", state.videos);
        ret.put("partial", state.partial);
        ret.put("granted", state.granted);
        call.resolve(ret);
    }

    // ── Query ────────────────────────────────────────────────────────────────

    private Uri filesCollection() {
        return MediaStore.Files.getContentUri("external");
    }

    /**
     * The canonical per-type MediaStore URI. The unified "file" collection can
     * be queried, but only the image/video collections are guaranteed to open
     * a stream and to hand out a thumbnail.
     */
    private Uri mediaUriFor(long id, boolean isVideo) {
        Uri collection = isVideo
                ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI
                : MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
        return ContentUris.withAppendedId(collection, id);
    }

    /**
     * The media permission state, derived from the individual grants.
     * Extracted from the plugin so the decision can be unit-tested without a
     * device: a partial Android 14 grant is a working state, not a denial.
     */
    static final class MediaPermissionState {
        final boolean images;
        final boolean videos;
        final boolean partial;
        final boolean granted;

        MediaPermissionState(boolean images, boolean videos, boolean partial) {
            this.images = images;
            this.videos = videos;
            this.partial = partial;
            this.granted = images || videos || partial;
        }
    }

    static MediaPermissionState evaluateMediaPermission(boolean images, boolean videos, boolean partial) {
        return new MediaPermissionState(images, videos, partial);
    }

    /**
     * The MediaStore selection for "photos and videos the user can see".
     * Pending rows (still being written) and empty files are excluded.
     */
    static String buildMediaSelection(boolean includeImages, boolean includeVideos, int sdkInt) {
        StringBuilder placeholders = new StringBuilder();
        if (includeImages) placeholders.append("?");
        if (includeVideos) {
            if (placeholders.length() > 0) placeholders.append(",");
            placeholders.append("?");
        }

        StringBuilder selection = new StringBuilder();
        selection.append(MediaStore.Files.FileColumns.MEDIA_TYPE).append(" IN (").append(placeholders).append(")");
        selection.append(" AND ").append(MediaStore.MediaColumns.SIZE).append(" > 0");
        if (sdkInt >= Build.VERSION_CODES.Q) {
            // Rows that are still being written are not readable yet.
            selection.append(" AND ").append(MediaStore.MediaColumns.IS_PENDING).append(" = 0");
        }
        return selection.toString();
    }

    /** The selection arguments that go with {@link #buildMediaSelection}. */
    static String[] buildMediaTypeArgs(boolean includeImages, boolean includeVideos) {
        List<String> typeArgs = new ArrayList<>();
        if (includeImages) typeArgs.add(String.valueOf(MediaStore.Files.FileColumns.MEDIA_TYPE_IMAGE));
        if (includeVideos) typeArgs.add(String.valueOf(MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO));
        return typeArgs.toArray(new String[0]);
    }

    /**
     * Page through the shared media library, newest first.
     *
     * Images and videos come from a single MediaStore.Files query so the two
     * kinds stay interleaved by date the way the phone's own gallery shows
     * them. LIMIT/OFFSET is appended to the sort order (MediaStore is backed by
     * SQLite and accepts it); if a provider rejects it, the query is retried
     * without it and the window is applied in Java.
     */
    @PluginMethod
    public void queryMedia(PluginCall call) {
        if (!hasMediaReadPermission()) {
            call.reject("Media permission is not granted", "PERMISSION_DENIED");
            return;
        }

        int limit = Math.min(Math.max(call.getInt("limit", DEFAULT_PAGE_SIZE), 1), MAX_PAGE_SIZE);
        int offset = Math.max(call.getInt("offset", 0), 0);
        boolean includeImages = call.getBoolean("includeImages", true);
        boolean includeVideos = call.getBoolean("includeVideos", true);

        JSArray items = new JSArray();
        if (!includeImages && !includeVideos) {
            JSObject ret = new JSObject();
            ret.put("items", items);
            ret.put("hasMore", false);
            call.resolve(ret);
            return;
        }

        String selection = buildMediaSelection(includeImages, includeVideos, Build.VERSION.SDK_INT);
        String[] args = buildMediaTypeArgs(includeImages, includeVideos);
        String[] projection = buildProjection();
        String sortOrder = MediaStore.MediaColumns.DATE_ADDED + " DESC, " + MediaStore.MediaColumns._ID + " DESC";

        List<JSObject> rows = new ArrayList<>();
        boolean hasMore = false;
        try {
            // Ask for one extra row so "there is more" is exact, not guessed.
            String pagedSort = sortOrder + " LIMIT " + (limit + 1) + " OFFSET " + offset;
            rows = queryRows(projection, selection.toString(), args, pagedSort, 0);
            if (rows.size() > limit) {
                hasMore = true;
                rows = new ArrayList<>(rows.subList(0, limit));
            }
        } catch (Exception primaryError) {
            try {
                rows = queryRows(projection, selection.toString(), args, sortOrder, offset);
                if (rows.size() > limit) {
                    hasMore = true;
                    rows = new ArrayList<>(rows.subList(0, limit));
                }
            } catch (Exception fallbackError) {
                call.reject("Could not read the device gallery: " + fallbackError.getMessage(), "QUERY_FAILED");
                return;
            }
        }

        for (JSObject row : rows) {
            items.put(row);
        }

        JSObject ret = new JSObject();
        ret.put("items", items);
        ret.put("hasMore", hasMore);
        call.resolve(ret);
    }

    private String[] buildProjection() {
        List<String> columns = new ArrayList<>();
        columns.add(MediaStore.MediaColumns._ID);
        columns.add(MediaStore.MediaColumns.DISPLAY_NAME);
        columns.add(MediaStore.MediaColumns.MIME_TYPE);
        columns.add(MediaStore.MediaColumns.WIDTH);
        columns.add(MediaStore.MediaColumns.HEIGHT);
        columns.add(MediaStore.MediaColumns.SIZE);
        columns.add(MediaStore.MediaColumns.DATE_ADDED);
        columns.add(MediaStore.MediaColumns.DATE_MODIFIED);
        columns.add("bucket_display_name");
        columns.add("duration");
        columns.add("orientation");
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            columns.add(MediaStore.MediaColumns.RELATIVE_PATH);
        }
        return columns.toArray(new String[0]);
    }

    private List<JSObject> queryRows(String[] projection, String selection, String[] args, String sortOrder, int skip) {
        List<JSObject> rows = new ArrayList<>();
        ContentResolver resolver = getContext().getContentResolver();
        Cursor cursor = null;
        try {
            cursor = resolver.query(filesCollection(), projection, selection, args, sortOrder);
            if (cursor == null) return rows;
            int idIndex = cursor.getColumnIndex(MediaStore.MediaColumns._ID);
            int nameIndex = cursor.getColumnIndex(MediaStore.MediaColumns.DISPLAY_NAME);
            int mimeIndex = cursor.getColumnIndex(MediaStore.MediaColumns.MIME_TYPE);
            int widthIndex = cursor.getColumnIndex(MediaStore.MediaColumns.WIDTH);
            int heightIndex = cursor.getColumnIndex(MediaStore.MediaColumns.HEIGHT);
            int sizeIndex = cursor.getColumnIndex(MediaStore.MediaColumns.SIZE);
            int dateAddedIndex = cursor.getColumnIndex(MediaStore.MediaColumns.DATE_ADDED);
            int dateModifiedIndex = cursor.getColumnIndex(MediaStore.MediaColumns.DATE_MODIFIED);
            int bucketIndex = cursor.getColumnIndex("bucket_display_name");
            int durationIndex = cursor.getColumnIndex("duration");
            int orientationIndex = cursor.getColumnIndex("orientation");
            int relativeIndex = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                ? cursor.getColumnIndex(MediaStore.MediaColumns.RELATIVE_PATH)
                : -1;

            int index = 0;
            while (cursor.moveToNext()) {
                if (skip > 0 && index < skip) {
                    index++;
                    continue;
                }
                index++;
                if (idIndex < 0) continue;

                long id = cursor.getLong(idIndex);
                String mimeType = mimeIndex >= 0 ? cursor.getString(mimeIndex) : null;
                boolean isVideo = mimeType != null && mimeType.startsWith("video/");
                if (mimeType == null) {
                    isVideo = durationIndex >= 0 && cursor.getLong(durationIndex) > 0;
                }

                JSObject row = new JSObject();
                row.put("id", id);
                row.put("uri", mediaUriFor(id, isVideo).toString());
                row.put("name", nameIndex >= 0 ? cursor.getString(nameIndex) : "");
                row.put("mimeType", mimeType == null ? "" : mimeType);
                row.put("width", widthIndex >= 0 ? cursor.getInt(widthIndex) : 0);
                row.put("height", heightIndex >= 0 ? cursor.getInt(heightIndex) : 0);
                row.put("size", sizeIndex >= 0 ? cursor.getLong(sizeIndex) : 0L);
                row.put("dateAdded", dateAddedIndex >= 0 ? cursor.getLong(dateAddedIndex) : 0L);
                row.put("dateModified", dateModifiedIndex >= 0 ? cursor.getLong(dateModifiedIndex) : 0L);
                row.put("bucket", bucketIndex >= 0 && cursor.getString(bucketIndex) != null ? cursor.getString(bucketIndex) : "");
                row.put("duration", durationIndex >= 0 ? cursor.getLong(durationIndex) : 0L);
                row.put("orientation", orientationIndex >= 0 ? cursor.getInt(orientationIndex) : 0);
                row.put("relativePath", relativeIndex >= 0 && cursor.getString(relativeIndex) != null ? cursor.getString(relativeIndex) : "");
                row.put("isVideo", isVideo);
                rows.add(row);
            }
        } finally {
            if (cursor != null) cursor.close();
        }
        return rows;
    }

    // ── Thumbnails ───────────────────────────────────────────────────────────

    /**
     * Decode thumbnails for a batch of MediaStore ids.
     *
     * Decoding happens natively (the WebView never sees a full-resolution
     * bitmap) and the result is cached, so scrolling back over already seen
     * items costs nothing.
     */
    @PluginMethod
    public void getThumbnails(PluginCall call) {
        if (!hasMediaReadPermission()) {
            call.reject("Media permission is not granted", "PERMISSION_DENIED");
            return;
        }

        JSArray ids = call.getArray("ids");
        if (ids == null || ids.length() == 0) {
            JSObject empty = new JSObject();
            empty.put("thumbnails", new JSObject());
            call.resolve(empty);
            return;
        }

        int size = Math.min(Math.max(call.getInt("size", DEFAULT_THUMBNAIL_SIZE), 64), MAX_THUMBNAIL_SIZE);
        JSObject thumbnails = new JSObject();

        List<Long> idList = new ArrayList<>();
        List<Object> raw;
        try {
            raw = ids.toList();
        } catch (Exception e) {
            raw = new ArrayList<>();
        }
        for (Object value : raw) {
            if (value instanceof Number) {
                idList.add(((Number) value).longValue());
            }
        }

        java.util.Map<Long, Boolean> videoFlags = queryVideoFlags(idList);

        for (Long id : idList) {
            String key = id + "@" + size;
            String cached = thumbnailCache.get(key);
            if (cached != null) {
                thumbnails.put(key, cached);
                continue;
            }
            String dataUrl = buildThumbnail(id, size, videoFlags.getOrDefault(id, Boolean.FALSE));
            if (dataUrl != null) {
                thumbnailCache.put(key, dataUrl);
                thumbnails.put(key, dataUrl);
            }
        }

        JSObject ret = new JSObject();
        ret.put("thumbnails", thumbnails);
        call.resolve(ret);
    }

    /**
     * Which of the requested ids are videos. One extra query for the whole
     * batch keeps the thumbnail loop free of per-item round trips.
     */
    private java.util.Map<Long, Boolean> queryVideoFlags(List<Long> ids) {
        java.util.Map<Long, Boolean> flags = new java.util.HashMap<>();
        if (ids.isEmpty()) return flags;

        StringBuilder placeholders = new StringBuilder();
        String[] args = new String[ids.size()];
        for (int i = 0; i < ids.size(); i++) {
            if (i > 0) placeholders.append(",");
            placeholders.append("?");
            args[i] = String.valueOf(ids.get(i));
        }

        Cursor cursor = null;
        try {
            cursor = getContext().getContentResolver().query(
                    filesCollection(),
                    new String[]{MediaStore.MediaColumns._ID, MediaStore.MediaColumns.MIME_TYPE},
                    MediaStore.MediaColumns._ID + " IN (" + placeholders + ")",
                    args,
                    null
            );
            if (cursor != null) {
                int idIndex = cursor.getColumnIndex(MediaStore.MediaColumns._ID);
                int mimeIndex = cursor.getColumnIndex(MediaStore.MediaColumns.MIME_TYPE);
                while (cursor.moveToNext()) {
                    if (idIndex < 0) continue;
                    String mime = mimeIndex >= 0 ? cursor.getString(mimeIndex) : null;
                    flags.put(cursor.getLong(idIndex), mime != null && mime.startsWith("video/"));
                }
            }
        } catch (Exception ignored) {
        } finally {
            if (cursor != null) cursor.close();
        }
        return flags;
    }

    private String buildThumbnail(long id, int size, boolean isVideo) {
        ContentResolver resolver = getContext().getContentResolver();
        Uri uri = mediaUriFor(id, isVideo);
        Bitmap bitmap = null;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                bitmap = resolver.loadThumbnail(uri, new Size(size, size), null);
            } else {
                bitmap = isVideo
                        ? MediaStore.Video.Thumbnails.getThumbnail(resolver, id, MediaStore.Video.Thumbnails.MINI_KIND, null)
                        : MediaStore.Images.Thumbnails.getThumbnail(resolver, id, MediaStore.Images.Thumbnails.MINI_KIND, null);
                if (bitmap == null) {
                    bitmap = isVideo
                            ? MediaStore.Images.Thumbnails.getThumbnail(resolver, id, MediaStore.Images.Thumbnails.MINI_KIND, null)
                            : MediaStore.Video.Thumbnails.getThumbnail(resolver, id, MediaStore.Video.Thumbnails.MINI_KIND, null);
                }
            }
            if (bitmap == null) return null;

            ByteArrayOutputStream out = new ByteArrayOutputStream();
            bitmap.compress(Bitmap.CompressFormat.JPEG, 80, out);
            byte[] bytes = out.toByteArray();
            return "data:image/jpeg;base64," + Base64.encodeToString(bytes, Base64.NO_WRAP);
        } catch (Exception ignored) {
            return null;
        } finally {
            if (bitmap != null && !bitmap.isRecycled()) bitmap.recycle();
        }
    }

    // ── Export to the app cache ──────────────────────────────────────────────

    /**
     * Copy a content:// item into the app cache and hand the JS side a file
     * URI it can read (and upload) without knowing anything about MediaStore.
     */
    @PluginMethod
    public void exportToCache(PluginCall call) {
        String uriString = call.getString("uri");
        if (uriString == null || uriString.isEmpty()) {
            call.reject("Missing uri");
            return;
        }

        try {
            Uri source = Uri.parse(uriString);
            String mimeType = call.getString("mimeType");
            if (mimeType == null) {
                mimeType = getContext().getContentResolver().getType(source);
            }
            String name = call.getString("name");
            if (name == null || name.isEmpty()) {
                name = queryDisplayName(source);
            }
            if (name == null || name.isEmpty()) {
                name = "media-" + System.currentTimeMillis();
            }

            File target;
            if ("file".equals(source.getScheme())) {
                target = new File(source.getPath());
            } else {
                File dir = new File(getContext().getCacheDir(), CACHE_DIR_NAME);
                if (!dir.exists() && !dir.mkdirs()) {
                    call.reject("Could not create the media cache directory");
                    return;
                }
                target = new File(dir, System.currentTimeMillis() + "_" + sanitizeFileName(name));
                copyToCache(source, target);
            }

            JSObject ret = new JSObject();
            ret.put("path", target.getAbsolutePath());
            ret.put("fileUri", Uri.fromFile(target).toString());
            ret.put("mimeType", mimeType == null ? "" : mimeType);
            ret.put("name", name);
            ret.put("size", target.exists() ? target.length() : 0L);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not read the selected media: " + e.getMessage(), "EXPORT_FAILED");
        }
    }

    private void copyToCache(Uri source, File target) throws Exception {
        ContentResolver resolver = getContext().getContentResolver();
        try (InputStream input = resolver.openInputStream(source)) {
            if (input == null) throw new IllegalStateException("could not open " + source);
            try (OutputStream output = new FileOutputStream(target)) {
                byte[] buffer = new byte[64 * 1024];
                int read;
                while ((read = input.read(buffer)) > 0) {
                    output.write(buffer, 0, read);
                }
                output.flush();
            }
        } catch (Exception e) {
            if (target.exists() && !target.delete()) {
                target.deleteOnExit();
            }
            throw e;
        }
    }

    private String queryDisplayName(Uri uri) {
        ContentResolver resolver = getContext().getContentResolver();
        Cursor cursor = null;
        try {
            cursor = resolver.query(uri, new String[]{MediaStore.MediaColumns.DISPLAY_NAME}, null, null, null);
            if (cursor != null && cursor.moveToFirst()) {
                return cursor.getString(0);
            }
        } catch (Exception ignored) {
        } finally {
            if (cursor != null) cursor.close();
        }
        return null;
    }

    private String sanitizeFileName(String name) {
        String cleaned = name.replaceAll("[^A-Za-z0-9._-]", "_");
        if (cleaned.length() > 80) {
            cleaned = cleaned.substring(cleaned.length() - 80);
        }
        return cleaned.isEmpty() ? "media" : cleaned;
    }

    // ── System photo picker (fallback when full access is not granted) ───────

    /**
     * Open the Android photo picker so the user can still add media when the
     * library permission was declined or only partially granted.
     */
    @PluginMethod
    public void pickMedia(PluginCall call) {
        Intent intent = buildSystemPickerIntent();
        if (intent == null) intent = buildDocumentPickerIntent();
        startActivityForResult(call, intent, "pickMediaResult");
    }

    /**
     * The platform photo picker. Only Android 14+ can return photos *and*
     * videos at once, so older devices use the document picker instead.
     * Returns null when the device has no photo picker at all.
     */
    private Intent buildSystemPickerIntent() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return null;

        Intent intent = new Intent(MediaStore.ACTION_PICK_IMAGES);
        intent.setType("image/*");
        intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"image/*", "video/*"});
        intent.putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, MAX_PICK_ITEMS);
        if (intent.resolveActivity(getContext().getPackageManager()) == null) return null;
        return intent;
    }

    /**
     * Storage Access Framework fallback: works on every API level and can
     * hand back both images and videos.
     */
    private Intent buildDocumentPickerIntent() {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"image/*", "video/*"});
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        return intent;
    }

    @ActivityCallback
    private void pickMediaResult(PluginCall call, ActivityResult result) {
        if (call == null) return;

        JSArray items = new JSArray();
        if (result != null && result.getResultCode() == Activity.RESULT_OK) {
            Intent data = result.getData();
            List<Uri> picked = new ArrayList<>();
            if (data != null) {
                ClipData clip = data.getClipData();
                if (clip != null) {
                    for (int i = 0; i < clip.getItemCount(); i++) {
                        Uri uri = clip.getItemAt(i).getUri();
                        if (uri != null) picked.add(uri);
                    }
                } else if (data.getData() != null) {
                    picked.add(data.getData());
                }
            }
            for (Uri uri : picked) {
                JSObject item = describePickedItem(uri);
                if (item != null) items.put(item);
            }
        }

        JSObject ret = new JSObject();
        ret.put("items", items);
        call.resolve(ret);
    }

    private JSObject describePickedItem(Uri uri) {
        ContentResolver resolver = getContext().getContentResolver();
        String name = null;
        String mimeType = resolver.getType(uri);
        long size = 0;
        long duration = 0;

        Cursor cursor = null;
        try {
            cursor = resolver.query(
                uri,
                new String[]{
                    MediaStore.MediaColumns.DISPLAY_NAME,
                    MediaStore.MediaColumns.MIME_TYPE,
                    MediaStore.MediaColumns.SIZE,
                    "duration"
                },
                null,
                null,
                null
            );
            if (cursor != null && cursor.moveToFirst()) {
                int nameIndex = cursor.getColumnIndex(MediaStore.MediaColumns.DISPLAY_NAME);
                int mimeIndex = cursor.getColumnIndex(MediaStore.MediaColumns.MIME_TYPE);
                int sizeIndex = cursor.getColumnIndex(MediaStore.MediaColumns.SIZE);
                int durationIndex = cursor.getColumnIndex("duration");
                if (nameIndex >= 0) name = cursor.getString(nameIndex);
                if (mimeIndex >= 0 && cursor.getString(mimeIndex) != null) mimeType = cursor.getString(mimeIndex);
                if (sizeIndex >= 0) size = cursor.getLong(sizeIndex);
                if (durationIndex >= 0) duration = cursor.getLong(durationIndex);
            }
        } catch (Exception ignored) {
        } finally {
            if (cursor != null) cursor.close();
        }

        if (name == null || name.isEmpty()) {
            name = uri.getLastPathSegment();
        }
        if (name == null || name.isEmpty()) {
            name = "media";
        }
        if (mimeType == null) {
            mimeType = "";
        }

        JSObject item = new JSObject();
        item.put("uri", uri.toString());
        item.put("name", name);
        item.put("mimeType", mimeType);
        item.put("size", size);
        item.put("duration", duration);
        item.put("isVideo", mimeType.startsWith("video/"));
        return item;
    }

    // ── Live updates ─────────────────────────────────────────────────────────

    /**
     * Watch MediaStore for new or removed media. The observer is debounced so
     * a burst of camera writes does not trigger a dozen re-queries.
     */
    @PluginMethod
    public void watchMedia(PluginCall call) {
        if (mediaObserver != null) {
            call.resolve();
            return;
        }
        try {
            observerHandler = new Handler(Looper.getMainLooper());
            mediaObserver = new ContentObserver(observerHandler) {
                @Override
                public void onChange(boolean selfChange) {
                    scheduleNotify();
                }

                @Override
                public void onChange(boolean selfChange, Uri uri) {
                    scheduleNotify();
                }
            };
            getContext().getContentResolver().registerContentObserver(filesCollection(), true, mediaObserver);
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not watch the media store: " + e.getMessage());
        }
    }

    @PluginMethod
    public void stopWatching(PluginCall call) {
        unregisterObserver();
        call.resolve();
    }

    private void scheduleNotify() {
        if (observerHandler == null) return;
        observerHandler.removeCallbacks(observerNotify);
        observerHandler.postDelayed(observerNotify, OBSERVER_DEBOUNCE_MS);
    }

    private void unregisterObserver() {
        if (mediaObserver != null) {
            try {
                getContext().getContentResolver().unregisterContentObserver(mediaObserver);
            } catch (Exception ignored) {
            }
            mediaObserver = null;
        }
        if (observerHandler != null) {
            observerHandler.removeCallbacks(observerNotify);
            observerHandler = null;
        }
    }

    @Override
    protected void handleOnDestroy() {
        unregisterObserver();
        super.handleOnDestroy();
    }
}
