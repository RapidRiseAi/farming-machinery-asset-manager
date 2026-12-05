package za.co.fleetwise.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // The app's own plugin (downloads and printing, FilesPlugin), registered before the
        // bridge starts so the page sees it as Capacitor.Plugins.FleetwiseFiles.
        registerPlugin(FilesPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
