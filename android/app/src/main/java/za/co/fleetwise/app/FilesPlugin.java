package za.co.fleetwise.app;

import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.util.Base64;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;

/**
 * Files and printing for the FLEETWISE app (5 December 2026).
 *
 * The app's WebView has no download handler and ignores window.print(), so a report, a
 * statement or a QR sheet did nothing in the app while it worked in a browser. The page
 * fetches the file itself (DownloadLink) and hands the bytes here; this writes them to the
 * app's cache and opens them in an app that can show them, or the share sheet when none
 * can, from where the person saves or sends it. Printing prints the page itself through
 * Android's print service, which also offers "Save as PDF".
 *
 * Nothing here needs a storage permission: the file stays in the app's own cache and is
 * lent to the chosen app through the FileProvider declared in the manifest.
 */
@CapacitorPlugin(name = "FleetwiseFiles")
public class FilesPlugin extends Plugin {

    /** A name Android will accept: no path, nothing hidden, nothing odd. */
    static String safeName(String name) {
        String base = name == null ? "" : name.replaceAll("[\\/]", "_").replaceAll("[^A-Za-z0-9._ ()-]", "_").trim();
        while (base.startsWith(".")) base = base.substring(1);
        if (base.isEmpty()) base = "fleetwise-file";
        return base.length() > 120 ? base.substring(base.length() - 120) : base;
    }

    @PluginMethod
    public void open(PluginCall call) {
        String data = call.getString("data");
        String mime = call.getString("mime", "application/octet-stream");
        if (data == null || data.isEmpty()) {
            call.reject("missing_data");
            return;
        }
        String name = safeName(call.getString("name"));
        try {
            File dir = new File(getContext().getCacheDir(), "downloads");
            if (!dir.isDirectory() && !dir.mkdirs()) {
                call.reject("no_folder");
                return;
            }
            File file = new File(dir, name);
            byte[] bytes = Base64.decode(data, Base64.DEFAULT);
            try (FileOutputStream out = new FileOutputStream(file)) {
                out.write(bytes);
            }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);

            Intent view = new Intent(Intent.ACTION_VIEW);
            view.setDataAndType(uri, mime);
            view.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            JSObject result = new JSObject();
            try {
                getActivity().startActivity(view);
                result.put("how", "opened");
            } catch (ActivityNotFoundException none) {
                // Nothing on the phone shows this kind of file (a CSV, often): offer it to share or save.
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType(mime);
                send.putExtra(Intent.EXTRA_STREAM, uri);
                send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                getActivity().startActivity(Intent.createChooser(send, name));
                result.put("how", "shared");
            }
            call.resolve(result);
        } catch (Exception e) {
            call.reject("failed", e);
        }
    }

    @PluginMethod
    public void print(PluginCall call) {
        String title = safeName(call.getString("title", "FLEETWISE"));
        getActivity().runOnUiThread(() -> {
            try {
                PrintManager printer = (PrintManager) getActivity().getSystemService(Context.PRINT_SERVICE);
                PrintDocumentAdapter adapter = getBridge().getWebView().createPrintDocumentAdapter(title);
                printer.print(title, adapter, new PrintAttributes.Builder().build());
                call.resolve();
            } catch (Exception e) {
                call.reject("failed", e);
            }
        });
    }
}
