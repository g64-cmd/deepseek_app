package com.g64_cmd.whalechat;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.InvalidKeyException;
import java.security.UnrecoverableKeyException;
import javax.crypto.AEADBadTagException;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * API Key 的加密存储：AES-256-GCM，密钥保存在 AndroidKeyStore（不可导出），
 * 密文与 IV 落在应用私有 SharedPreferences。value 为 null 或空时清除记录。
 */
@CapacitorPlugin(name = "SecureStorage")
public class SecureStoragePlugin extends Plugin {

    private static final String PREFS_NAME = "secure_storage";
    private static final String PREF_KEY = "api_key";
    private static final String KEY_ALIAS = "whalechat_api_key";

    @PluginMethod
    public synchronized void set(PluginCall call) {
        String value = call.getString("value");
        try {
            Context context = getContext();
            if (value == null || value.isEmpty()) {
                context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                        .edit().remove(PREF_KEY).apply();
                call.resolve();
                return;
            }
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            try {
                cipher.init(Cipher.ENCRYPT_MODE, getKey());
            } catch (InvalidKeyException | UnrecoverableKeyException error) {
                resetKey();
                cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.ENCRYPT_MODE, getKey());
            }
            String stored = Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP)
                    + ":" + Base64.encodeToString(
                            cipher.doFinal(value.getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP);
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                    .edit().putString(PREF_KEY, stored).apply();
            call.resolve();
        } catch (Exception error) {
            call.reject("secure storage write failed", error);
        }
    }

    @PluginMethod
    public synchronized void get(PluginCall call) {
        JSObject result = new JSObject();
        try {
            String stored = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                    .getString(PREF_KEY, null);
            if (stored != null) {
                String[] parts = stored.split(":", -1);
                if (parts.length != 2) {
                    throw new IllegalArgumentException("Invalid encrypted record");
                }
                byte[] iv = Base64.decode(parts[0], Base64.NO_WRAP);
                byte[] ciphertext = Base64.decode(parts[1], Base64.NO_WRAP);
                if (iv.length != 12 || ciphertext.length < 16) {
                    throw new IllegalArgumentException("Invalid encrypted record size");
                }
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.DECRYPT_MODE, getKey(),
                        new GCMParameterSpec(128, iv));
                result.put("value", new String(
                        cipher.doFinal(ciphertext),
                        StandardCharsets.UTF_8));
            }
            call.resolve(result);
        } catch (Exception error) {
            if (error instanceof InvalidKeyException || error instanceof UnrecoverableKeyException) {
                try {
                    resetKey();
                    getKey();
                } catch (Exception recoveryError) {
                    call.reject("secure storage key recovery failed", recoveryError);
                    return;
                }
            } else if (!(error instanceof AEADBadTagException
                    || error instanceof IllegalArgumentException
                    || error instanceof ArrayIndexOutOfBoundsException)) {
                // Provider/Keystore 瞬时故障必须保留密文，供下次读取重试。
                call.reject("secure storage read failed", error);
                return;
            }
            getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                    .edit().remove(PREF_KEY).apply();
            call.resolve(result);
        }
    }

    /** 首次使用时在 AndroidKeyStore 生成不可导出的 AES-256 密钥 */
    synchronized SecretKey getKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        KeyStore.Entry entry = keyStore.getEntry(KEY_ALIAS, null);
        if (entry instanceof KeyStore.SecretKeyEntry) {
            return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
        }
        KeyGenerator generator = KeyGenerator.getInstance(
                KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
        return generator.generateKey();
    }

    synchronized void resetKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        keyStore.deleteEntry(KEY_ALIAS);
    }
}
