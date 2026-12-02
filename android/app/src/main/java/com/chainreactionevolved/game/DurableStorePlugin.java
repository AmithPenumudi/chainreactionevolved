package com.chainreactionevolved.game;

import android.content.Context;
import android.content.SharedPreferences;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Iterator;
import java.util.Map;

/**
 * A native copy of player progress (see src/lib/durable-storage.ts).
 *
 * The WebView writes localStorage to disk lazily, so a kill within about half a second of a move
 * lost it. Writes here use commit(), which is on disk before the call resolves. Each write carries
 * the sequence number the web side stored beside the data; the native set is only ever copied
 * back when its sequence is ahead of the WebView's.
 */
@CapacitorPlugin(name = "DurableStore")
public class DurableStorePlugin extends Plugin {
  private static final String PREFS = "cr_durable_store";
  private static final String SEQ = "__seq";

  private SharedPreferences prefs() {
    return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
  }

  @PluginMethod
  public void write(PluginCall call) {
    JSObject entries = call.getObject("entries");
    long seq = call.getData().optLong("seq", 0);
    if (entries == null) {
      call.reject("entries missing");
      return;
    }
    synchronized (this) {
      SharedPreferences prefs = prefs();
      // Calls are handled in order, but never let an older write move the copy backwards.
      if (seq < prefs.getLong(SEQ, 0)) {
        call.resolve();
        return;
      }
      SharedPreferences.Editor editor = prefs.edit();
      Iterator<String> keys = entries.keys();
      while (keys.hasNext()) {
        String key = keys.next();
        if (SEQ.equals(key)) continue;
        if (entries.isNull(key)) editor.remove(key);
        else editor.putString(key, entries.optString(key));
      }
      editor.putLong(SEQ, seq);
      if (editor.commit()) call.resolve();
      else call.reject("commit failed");
    }
  }

  @PluginMethod
  public void readAll(PluginCall call) {
    SharedPreferences prefs = prefs();
    JSObject entries = new JSObject();
    for (Map.Entry<String, ?> e : prefs.getAll().entrySet()) {
      if (!SEQ.equals(e.getKey()) && e.getValue() instanceof String) {
        entries.put(e.getKey(), e.getValue());
      }
    }
    JSObject result = new JSObject();
    result.put("seq", prefs.getLong(SEQ, 0));
    result.put("entries", entries);
    call.resolve(result);
  }
}
