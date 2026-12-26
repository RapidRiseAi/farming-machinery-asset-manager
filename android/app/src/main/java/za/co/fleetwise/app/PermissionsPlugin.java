package za.co.fleetwise.app;

import android.Manifest;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * The phone's permissions in one place (app 1.4.0, 26 December 2026).
 *
 * The founder: "it prompted me to allow all the permissions at the start; I want mine to do that
 * as well, and then have the option to turn it off or enable it later in settings". Until now each
 * permission was asked only when a feature first needed it (a voice note, a drive, notifications).
 * The page now asks for all three on the first start (PermissionsIntro) and shows them in
 * Your account, Phone permissions.
 *
 * Capacitor answers checkPermissions and requestPermissions from the aliases below. Android lets an
 * app ASK for a permission but never switch one off for the person: openSettings opens this app's
 * page in the phone's settings, where they turn any of them off or on again. That is also the only
 * way back once the person has answered "Don't allow" twice, when Android stops showing the question.
 *
 * The camera needs no permission: a photo opens the phone's own camera app.
 */
@CapacitorPlugin(
    name = "FleetwisePermissions",
    permissions = {
        @Permission(alias = "location", strings = { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }),
        @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO }),
        @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }),
    }
)
public class PermissionsPlugin extends Plugin {

    /** Below Android 13 notifications need no permission: they are on unless switched off in settings. */
    private JSObject states() {
        JSObject out = new JSObject();
        out.put("location", getPermissionState("location").toString());
        out.put("microphone", getPermissionState("microphone").toString());
        out.put("notifications", Build.VERSION.SDK_INT < 33 ? PermissionState.GRANTED.toString() : getPermissionState("notifications").toString());
        return out;
    }

    @Override
    @PluginMethod
    public void checkPermissions(PluginCall call) {
        call.resolve(states());
    }

    /** `permissions`: the aliases to ask for, one Android question each; answers with every state. */
    @Override
    @PluginMethod
    public void requestPermissions(PluginCall call) {
        java.util.List<String> asked = new java.util.ArrayList<>();
        try {
            if (call.getArray("permissions") != null) {
                for (Object alias : call.getArray("permissions").toList()) {
                    String name = String.valueOf(alias);
                    if (name.equals("notifications") && Build.VERSION.SDK_INT < 33) continue;
                    if (name.equals("location") || name.equals("microphone") || name.equals("notifications")) asked.add(name);
                }
            }
        } catch (org.json.JSONException ignored) {
            // A malformed list asks for nothing and answers the current states.
        }
        if (asked.isEmpty()) {
            call.resolve(states());
            return;
        }
        requestPermissionForAliases(asked.toArray(new String[0]), call, "answered");
    }

    @PermissionCallback
    private void answered(PluginCall call) {
        call.resolve(states());
    }

    /** This app's page in the phone's settings, where every permission is switched on or off. */
    @PluginMethod
    public void openSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getContext().getPackageName(), null));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(intent);
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("settings-unavailable");
        }
    }
}
