package za.co.fleetwise.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // The app's own plugin (downloads and printing, FilesPlugin), registered before the
        // bridge starts so the page sees it as Capacitor.Plugins.FleetwiseFiles.
        registerPlugin(FilesPlugin.class);
        // The phone's permissions (app 1.4.0): asked on first start, shown in Your account.
        registerPlugin(PermissionsPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
