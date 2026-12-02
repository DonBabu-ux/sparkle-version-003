package com.sparkleapp.plugins;

import android.content.Context;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.SecureRandom;
import java.util.Iterator;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Layer-1 device-level cryptographic protection for Sparkle Intelligence.
 *
 * Design:
 *  - Master Key lives solely inside AndroidKeyStore (hardware-backed when supported),
 *    never exported in plaintext.
 *  - A random 256-bit AES-GCM Data Encryption Key (DEK) is wrapped using the
 *    Keystore Master Key and stored in private filesDir/sparkle_intel/dek_v{n}.wrapped.
 *  - Detailed local event records are encrypted in filesDir/sparkle_intel/records.enc
 *    using unique 12-byte nonces and 128-bit GCM authentication tags.
 *  - Copying the files off the device does NOT expose plaintext without the Keystore.
 */
public class SparkleIntelligenceCrypto {

    private static final String KEYSTORE_PROVIDER = "AndroidKeyStore";
    private static final String MASTER_ALIAS_PREFIX = "sparkle_intel_master_v";
    private static final String DIR_NAME = "sparkle_intel";
    private static final String META_FILE = "crypto_meta.json";
    private static final String RECORDS_FILE = "records.enc";
    private static final String DEK_FILE_PREFIX = "dek_v";
    private static final String OUTBOX_DIR = "outbox";
    private static final int GCM_TAG_BITS = 128;
    private static final int GCM_IV_BYTES = 12;

    private final Context context;
    private final SecureRandom secureRandom = new SecureRandom();
    private final Object lock = new Object();

    public SparkleIntelligenceCrypto(Context context) {
        this.context = context.getApplicationContext();
        ensureDirs();
    }

    public File getIntelDir() {
        File dir = new File(context.getFilesDir(), DIR_NAME);
        if (!dir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        }
        return dir;
    }

    public File getOutboxDir() {
        File dir = new File(getIntelDir(), OUTBOX_DIR);
        if (!dir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        }
        return dir;
    }

    private void ensureDirs() {
        getIntelDir();
        getOutboxDir();
    }

    public int getActiveKeyVersion() {
        synchronized (lock) {
            File metaFile = new File(getIntelDir(), META_FILE);
            if (!metaFile.exists()) {
                writeActiveKeyVersion(1);
                return 1;
            }
            try {
                byte[] bytes = readAllBytes(metaFile);
                JSONObject obj = new JSONObject(new String(bytes, StandardCharsets.UTF_8));
                return Math.max(1, obj.optInt("keyVersion", 1));
            } catch (Exception e) {
                return 1;
            }
        }
    }

    private void writeActiveKeyVersion(int version) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("keyVersion", version);
            obj.put("updatedAt", System.currentTimeMillis());
            writeAllBytesAtomic(new File(getIntelDir(), META_FILE), obj.toString().getBytes(StandardCharsets.UTF_8));
        } catch (Exception ignored) {
        }
    }

    private SecretKey getOrCreateMasterKey(int version) throws Exception {
        String alias = MASTER_ALIAS_PREFIX + version;
        KeyStore ks = KeyStore.getInstance(KEYSTORE_PROVIDER);
        ks.load(null);
        if (ks.containsAlias(alias)) {
            KeyStore.Entry entry = ks.getEntry(alias, null);
            if (entry instanceof KeyStore.SecretKeyEntry) {
                return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
            }
        }

        KeyGenerator keyGenerator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER);
        KeyGenParameterSpec.Builder builder = new KeyGenParameterSpec.Builder(
                alias,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .setRandomizedEncryptionRequired(true);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            // Best-effort StrongBox; falls back smoothly inside catch if hardware absent.
            try {
                KeyGenParameterSpec strongSpec = new KeyGenParameterSpec.Builder(
                        alias,
                        KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
                )
                        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                        .setKeySize(256)
                        .setRandomizedEncryptionRequired(true)
                        .setIsStrongBoxBacked(true)
                        .build();
                keyGenerator.init(strongSpec);
                return keyGenerator.generateKey();
            } catch (Exception ignored) {
                // Device lacks StrongBox; fall through to TEE-backed Keystore.
            }
        }

        keyGenerator.init(builder.build());
        return keyGenerator.generateKey();
    }

    private SecretKey getOrCreateDataKey(int version) throws Exception {
        File dekFile = new File(getIntelDir(), DEK_FILE_PREFIX + version + ".wrapped");
        SecretKey masterKey = getOrCreateMasterKey(version);

        if (dekFile.exists()) {
            byte[] blob = readAllBytes(dekFile);
            if (blob.length <= GCM_IV_BYTES) {
                throw new IllegalStateException("Corrupted wrapped DEK file");
            }
            byte[] iv = new byte[GCM_IV_BYTES];
            byte[] enc = new byte[blob.length - GCM_IV_BYTES];
            System.arraycopy(blob, 0, iv, 0, GCM_IV_BYTES);
            System.arraycopy(blob, GCM_IV_BYTES, enc, 0, enc.length);

            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, masterKey, new GCMParameterSpec(GCM_TAG_BITS, iv));
            byte[] rawDek = cipher.doFinal(enc);
            return new SecretKeySpec(rawDek, "AES");
        }

        byte[] rawDek = new byte[32];
        secureRandom.nextBytes(rawDek);
        SecretKey dek = new SecretKeySpec(rawDek, "AES");

        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, masterKey);
        byte[] iv = cipher.getIV();
        byte[] enc = cipher.doFinal(rawDek);

        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        baos.write(iv);
        baos.write(enc);
        writeAllBytesAtomic(dekFile, baos.toByteArray());
        java.util.Arrays.fill(rawDek, (byte) 0);
        return dek;
    }

    public byte[] encrypt(byte[] plaintext, int version) throws Exception {
        SecretKey dek = getOrCreateDataKey(version);
        byte[] iv = new byte[GCM_IV_BYTES];
        secureRandom.nextBytes(iv);

        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, dek, new GCMParameterSpec(GCM_TAG_BITS, iv));
        byte[] ciphertext = cipher.doFinal(plaintext);

        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        DataOutputStream dos = new DataOutputStream(baos);
        dos.writeInt(version);
        dos.write(iv);
        dos.write(ciphertext);
        dos.flush();
        return baos.toByteArray();
    }

    public byte[] decrypt(byte[] blob) throws Exception {
        if (blob == null || blob.length <= 4 + GCM_IV_BYTES) {
            throw new IllegalArgumentException("Invalid encrypted record blob");
        }
        DataInputStream dis = new DataInputStream(new java.io.ByteArrayInputStream(blob));
        int version = dis.readInt();
        byte[] iv = new byte[GCM_IV_BYTES];
        dis.readFully(iv);
        byte[] ciphertext = new byte[blob.length - 4 - GCM_IV_BYTES];
        dis.readFully(ciphertext);

        SecretKey dek = getOrCreateDataKey(version);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, dek, new GCMParameterSpec(GCM_TAG_BITS, iv));
        return cipher.doFinal(ciphertext);
    }

    /**
     * Reads all decrypted records map { recordId: payloadObject } inside trusted process.
     */
    public JSONObject loadRecordsMap() throws Exception {
        synchronized (lock) {
            File file = new File(getIntelDir(), RECORDS_FILE);
            if (!file.exists()) {
                return new JSONObject();
            }
            byte[] encrypted = readAllBytes(file);
            byte[] plain = decrypt(encrypted);
            return new JSONObject(new String(plain, StandardCharsets.UTF_8));
        }
    }

    public void saveRecordsMap(JSONObject map) throws Exception {
        synchronized (lock) {
            int version = getActiveKeyVersion();
            byte[] plain = map.toString().getBytes(StandardCharsets.UTF_8);
            byte[] encrypted = encrypt(plain, version);
            writeAllBytesAtomic(new File(getIntelDir(), RECORDS_FILE), encrypted);
        }
    }

    public void putRecords(JSONArray items) throws Exception {
        synchronized (lock) {
            JSONObject map = loadRecordsMap();
            for (int i = 0; i < items.length(); i++) {
                JSONObject item = items.optJSONObject(i);
                if (item == null) continue;
                String id = item.optString("id", "");
                if (!id.isEmpty()) {
                    map.put(id, item);
                }
            }
            saveRecordsMap(map);
        }
    }

    public void removeRecordIds(JSONArray ids) throws Exception {
        synchronized (lock) {
            JSONObject map = loadRecordsMap();
            for (int i = 0; i < ids.length(); i++) {
                String id = ids.optString(i, "");
                if (!id.isEmpty()) {
                    map.remove(id);
                }
            }
            saveRecordsMap(map);
        }
    }

    /**
     * Rotates the local Keystore master key + wrapped DEK without losing existing records.
     */
    public int rotateKey() throws Exception {
        synchronized (lock) {
            int oldVersion = getActiveKeyVersion();
            JSONObject map = loadRecordsMap();
            int newVersion = oldVersion + 1;

            writeActiveKeyVersion(newVersion);
            byte[] plain = map.toString().getBytes(StandardCharsets.UTF_8);
            byte[] encrypted = encrypt(plain, newVersion);
            writeAllBytesAtomic(new File(getIntelDir(), RECORDS_FILE), encrypted);

            // Best-effort secure deletion of obsolete key material
            File oldDek = new File(getIntelDir(), DEK_FILE_PREFIX + oldVersion + ".wrapped");
            if (oldDek.exists()) {
                overwriteAndDelete(oldDek);
            }
            try {
                KeyStore ks = KeyStore.getInstance(KEYSTORE_PROVIDER);
                ks.load(null);
                String oldAlias = MASTER_ALIAS_PREFIX + oldVersion;
                if (ks.containsAlias(oldAlias)) {
                    ks.deleteEntry(oldAlias);
                }
            } catch (Exception ignored) {
            }
            return newVersion;
        }
    }

    public void purgeAll() {
        synchronized (lock) {
            File dir = getIntelDir();
            deleteRecursive(dir);
            try {
                KeyStore ks = KeyStore.getInstance(KEYSTORE_PROVIDER);
                ks.load(null);
                java.util.Enumeration<String> aliases = ks.aliases();
                while (aliases.hasMoreElements()) {
                    String a = aliases.nextElement();
                    if (a.startsWith(MASTER_ALIAS_PREFIX)) {
                        ks.deleteEntry(a);
                    }
                }
            } catch (Exception ignored) {
            }
            ensureDirs();
        }
    }

    public String encryptValueBase64(String plaintext) throws Exception {
        int version = getActiveKeyVersion();
        byte[] enc = encrypt(plaintext.getBytes(StandardCharsets.UTF_8), version);
        return Base64.encodeToString(enc, Base64.NO_WRAP);
    }

    public String decryptValueBase64(String b64) throws Exception {
        byte[] enc = Base64.decode(b64, Base64.DEFAULT);
        byte[] plain = decrypt(enc);
        return new String(plain, StandardCharsets.UTF_8);
    }

    private static void deleteRecursive(File f) {
        if (f == null || !f.exists()) return;
        if (f.isDirectory()) {
            File[] children = f.listFiles();
            if (children != null) {
                for (File c : children) deleteRecursive(c);
            }
            //noinspection ResultOfMethodCallIgnored
            f.delete();
        } else {
            overwriteAndDelete(f);
        }
    }

    private static void overwriteAndDelete(File f) {
        try {
            long len = f.length();
            if (len > 0 && len < 16 * 1024 * 1024) {
                byte[] zeros = new byte[(int) len];
                try (FileOutputStream fos = new FileOutputStream(f)) {
                    fos.write(zeros);
                    fos.getFD().sync();
                }
            }
        } catch (Exception ignored) {
        }
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }

    public static byte[] readAllBytes(File file) throws Exception {
        byte[] data = new byte[(int) file.length()];
        try (FileInputStream fis = new FileInputStream(file);
             DataInputStream dis = new DataInputStream(fis)) {
            dis.readFully(data);
        }
        return data;
    }

    public static void writeAllBytesAtomic(File target, byte[] data) throws Exception {
        File tmp = new File(target.getParentFile(), target.getName() + ".tmp");
        try (FileOutputStream fos = new FileOutputStream(tmp)) {
            fos.write(data);
            fos.getFD().sync();
        }
        if (!tmp.renameTo(target)) {
            try (FileOutputStream fos = new FileOutputStream(target)) {
                fos.write(data);
                fos.getFD().sync();
            }
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
        }
    }
}
