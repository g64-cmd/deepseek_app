package com.g64_cmd.whalechat;

import static org.junit.Assert.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.security.InvalidKeyException;
import java.security.ProviderException;
import java.security.UnrecoverableKeyException;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.MockedStatic;

/** Real JCA AES/GCM; only Android preferences/Base64 and Keystore access are replaced. */
public class SecureStoragePluginTest {
    private String stored;
    private FixturePlugin plugin;
    private MockedStatic<Base64> base64;

    private class FixturePlugin extends SecureStoragePlugin {
        final Context context = mock(Context.class);
        SecretKey key;
        Exception failure;
        int resets;

        FixturePlugin() throws Exception { key = newKey(); }
        @Override public Context getContext() { return context; }
        @Override synchronized SecretKey getKey() throws Exception {
            if (failure != null) { throw failure; }
            return key;
        }
        @Override synchronized void resetKey() throws Exception {
            resets++;
            failure = null;
            key = newKey();
        }
    }

    private SecretKey newKey() throws Exception {
        KeyGenerator generator = KeyGenerator.getInstance("AES");
        generator.init(256);
        return generator.generateKey();
    }

    @Before public void setUp() throws Exception {
        base64 = mockStatic(Base64.class);
        base64.when(() -> Base64.encodeToString(any(byte[].class), anyInt()))
                .thenAnswer(call -> java.util.Base64.getEncoder().encodeToString(call.getArgument(0)));
        base64.when(() -> Base64.decode(anyString(), anyInt()))
                .thenAnswer(call -> java.util.Base64.getDecoder().decode((String) call.getArgument(0)));
        plugin = new FixturePlugin();
        SharedPreferences preferences = mock(SharedPreferences.class);
        SharedPreferences.Editor editor = mock(SharedPreferences.Editor.class);
        when(plugin.context.getSharedPreferences("secure_storage", Context.MODE_PRIVATE)).thenReturn(preferences);
        when(preferences.getString(eq("api_key"), isNull())).thenAnswer(call -> stored);
        when(preferences.edit()).thenReturn(editor);
        when(editor.putString(eq("api_key"), anyString())).thenAnswer(call -> { stored = call.getArgument(1); return editor; });
        when(editor.remove("api_key")).thenAnswer(call -> { stored = null; return editor; });
    }

    @After public void tearDown() { base64.close(); }

    private PluginCall write(String value) {
        PluginCall call = mock(PluginCall.class);
        when(call.getString("value")).thenReturn(value);
        plugin.set(call);
        return call;
    }

    private JSObject read() {
        PluginCall call = mock(PluginCall.class);
        plugin.get(call);
        ArgumentCaptor<JSObject> result = ArgumentCaptor.forClass(JSObject.class);
        verify(call).resolve(result.capture());
        return result.getValue();
    }

    @Test public void encryptsAndDecryptsWithRealAesGcm() {
        verify(write("fixture-key")).resolve();
        assertNotNull(stored);
        assertFalse(stored.contains("fixture-key"));
        assertEquals("fixture-key", read().getString("value"));
    }

    @Test public void nullAndEmptyValuesClearWithoutKeystoreAccess() {
        write("fixture-key");
        plugin.failure = new ProviderException("temporary");
        verify(write(null)).resolve();
        assertNull(stored);
        verify(write("")).resolve();
        assertNull(stored);
    }

    @Test public void corruptedRecordsAreClearedAndCanBeReplaced() {
        for (String damaged : new String[] { "bad", "not-base64:bad", "AA==:AA==" }) {
            stored = damaged;
            assertFalse(read().has("value"));
            assertNull(stored);
        }
        write("fixture-key");
        String[] parts = stored.split(":");
        byte[] bytes = java.util.Base64.getDecoder().decode(parts[1]);
        bytes[0] ^= 1;
        stored = parts[0] + ":" + java.util.Base64.getEncoder().encodeToString(bytes);
        assertFalse(read().has("value"));
        assertNull(stored);
        verify(write("replacement")).resolve();
        assertEquals("replacement", read().getString("value"));
    }

    @Test public void transientProviderFailurePreservesCiphertextForRetry() {
        write("fixture-key");
        String original = stored;
        plugin.failure = new ProviderException("temporary");
        PluginCall call = mock(PluginCall.class);
        plugin.get(call);
        verify(call).reject(eq("secure storage read failed"), any(Exception.class));
        verify(call, never()).resolve(any(JSObject.class));
        assertEquals(original, stored);
        assertEquals(0, plugin.resets);
        plugin.failure = null;
        assertEquals("fixture-key", read().getString("value"));
    }

    @Test public void invalidKeyOnWriteIsRebuiltAndRetried() {
        plugin.failure = new InvalidKeyException("invalidated");
        verify(write("replacement")).resolve();
        assertEquals(1, plugin.resets);
        assertEquals("replacement", read().getString("value"));
    }

    @Test public void unrecoverableKeyOnReadIsRebuiltForTheNextWrite() {
        write("fixture-key");
        plugin.failure = new UnrecoverableKeyException("invalidated");
        assertFalse(read().has("value"));
        assertNull(stored);
        assertEquals(1, plugin.resets);
        verify(write("replacement")).resolve();
        assertEquals("replacement", read().getString("value"));
    }
}
