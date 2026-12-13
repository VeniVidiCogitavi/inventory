package net.inventory.printspike;

import android.Manifest;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.RadioButton;
import android.widget.RadioGroup;
import android.widget.ScrollView;
import android.widget.TextView;

import com.brother.sdk.lmprinter.Channel;
import com.brother.sdk.lmprinter.OpenChannelError;
import com.brother.sdk.lmprinter.PrintError;
import com.brother.sdk.lmprinter.PrinterDriver;
import com.brother.sdk.lmprinter.PrinterDriverGenerateResult;
import com.brother.sdk.lmprinter.PrinterDriverGenerator;
import com.brother.sdk.lmprinter.PrinterModel;
import com.brother.sdk.lmprinter.setting.PrintImageSettings;
import com.brother.sdk.lmprinter.setting.QLPrintSettings;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/** Throwaway app for printer evaluation E2 and E6: prints the server-rendered label PNGs. */
public class MainActivity extends Activity {
    private EditText ip, mac;
    private RadioButton wifi, roll29;
    private TextView log;
    private final List<Button> buttons = new ArrayList<>();
    private List<String> labels = new ArrayList<>();

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        int pad = (int) (16 * getResources().getDisplayMetrics().density);
        // Android 15+ draws apps edge to edge: keep the controls clear of the status and navigation bars.
        if (Build.VERSION.SDK_INT >= 30) root.setOnApplyWindowInsetsListener((v, insets) -> {
            android.graphics.Insets bars = insets.getInsets(android.view.WindowInsets.Type.systemBars() | android.view.WindowInsets.Type.ime());
            v.setPadding(pad + bars.left, pad + bars.top, pad + bars.right, pad + bars.bottom);
            return insets;
        });

        RadioGroup link = new RadioGroup(this);
        wifi = radio(link, "Wi-Fi", true);
        radio(link, "Bluetooth (pair in Android settings first)", false);
        root.addView(link);
        ip = field(root, "Printer IP address", "192.168.50.85");
        ip.setInputType(InputType.TYPE_CLASS_PHONE);
        mac = field(root, "Bluetooth address (filled from paired QL-820NWB)", "");

        RadioGroup media = new RadioGroup(this);
        radio(media, "DK-1201 (29 × 90 mm die-cut)", true);
        roll29 = radio(media, "DK-2210 / DK-2211 (29 mm continuous)", false);
        root.addView(media);

        LinearLayout row = new LinearLayout(this);
        for (int n : new int[] {1, 5, 20, 30}) {
            Button b = new Button(this);
            b.setText("Print " + n);
            b.setOnClickListener(v -> print(n));
            row.addView(b);
            buttons.add(b);
        }
        root.addView(row);

        Button scan = new Button(this);
        scan.setText("Scan labels (ML Kit)");
        scan.setOnClickListener(v -> startActivity(new android.content.Intent(this, ScanActivity.class)));
        root.addView(scan);

        log = new TextView(this);
        log.setTextIsSelectable(true);
        ScrollView scroll = new ScrollView(this);
        scroll.addView(log);
        root.addView(scroll, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        setContentView(root);

        try {
            labels = copyLabels();
            say("Android " + Build.VERSION.RELEASE + " on " + Build.MANUFACTURER + " " + Build.MODEL);
            say(labels.size() + " labels ready. Label 1–5 end in * ~ $ = U.");
        } catch (Exception e) {
            say("Could not load labels: " + e);
        }
        if (Build.VERSION.SDK_INT >= 31 && (checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED
                || checkSelfPermission(Manifest.permission.BLUETOOTH_SCAN) != PackageManager.PERMISSION_GRANTED)) {
            requestPermissions(new String[] {Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_SCAN}, 1);
        } else {
            findPairedPrinter();
        }
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        boolean all = results.length > 0;
        for (int r : results) all &= r == PackageManager.PERMISSION_GRANTED;
        if (all) findPairedPrinter();
        else say("Bluetooth permission refused: only Wi-Fi will work.");
    }

    private void findPairedPrinter() {
        BluetoothAdapter adapter = bluetooth();
        if (adapter == null) return;
        try {
            for (BluetoothDevice d : adapter.getBondedDevices()) {
                String name = d.getName();
                if (name != null && name.startsWith("QL-820")) {
                    mac.setText(d.getAddress());
                    say("Paired printer found: " + name + " " + d.getAddress());
                    return;
                }
            }
            say("No paired QL-820NWB. For Bluetooth, pair it in Android settings and restart this app.");
        } catch (SecurityException e) {
            say("Bluetooth permission missing.");
        }
    }

    private BluetoothAdapter bluetooth() {
        BluetoothManager m = getSystemService(BluetoothManager.class);
        return m == null ? null : m.getAdapter();
    }

    private void print(int count) {
        if (count > labels.size()) return;
        boolean overWifi = wifi.isChecked();
        String address = (overWifi ? ip : mac).getText().toString().trim();
        boolean continuous = roll29.isChecked();
        String[] files = labels.subList(0, count).toArray(new String[0]);
        setBusy(true);
        say("—— " + count + " label(s) over " + (overWifi ? "Wi-Fi to " : "Bluetooth to ") + address
                + (continuous ? " on 29 mm roll" : " on 29 × 90 mm die-cut"));
        new Thread(() -> {
            long start = System.currentTimeMillis();
            try {
                Channel channel = overWifi
                        ? Channel.newWifiChannel(address)
                        : Channel.newBluetoothChannel(address, bluetooth());
                PrinterDriverGenerateResult opened = PrinterDriverGenerator.openChannel(channel);
                if (opened.getError().getCode() != OpenChannelError.ErrorCode.NoError) {
                    say("Could not connect: " + opened.getError().getCode());
                    return;
                }
                long connected = System.currentTimeMillis();
                PrinterDriver driver = opened.getDriver();
                try {
                    QLPrintSettings s = new QLPrintSettings(PrinterModel.QL_820NWB);
                    s.setLabelSize(continuous ? QLPrintSettings.LabelSize.RollW29 : QLPrintSettings.LabelSize.DieCutW29H90);
                    s.setScaleMode(PrintImageSettings.ScaleMode.ActualSize); // 1 pixel = 1 dot at 300 dpi
                    s.setHalftone(PrintImageSettings.Halftone.Threshold); // already black and white
                    s.setHAlignment(PrintImageSettings.HorizontalAlignment.Center);
                    s.setVAlignment(PrintImageSettings.VerticalAlignment.Center);
                    s.setAutoCut(true);
                    s.setAutoCutForEachPageCount(1);
                    s.setCutAtEnd(true);
                    s.setWorkPath(getFilesDir().toString());
                    PrintError result = driver.printImage(files, s);
                    long done = System.currentTimeMillis();
                    say(result.getCode() == PrintError.ErrorCode.NoError
                            ? "Printed. Connect " + secs(connected - start) + ", print " + secs(done - connected) + ", total " + secs(done - start) + "."
                            : "Print failed: " + result.getCode() + " after " + secs(done - start) + ". " + result.getErrorDescription());
                } finally {
                    driver.closeChannel();
                }
            } catch (Exception e) {
                say("Error: " + e);
            } finally {
                runOnUiThread(() -> setBusy(false));
            }
        }).start();
    }

    private List<String> copyLabels() throws Exception {
        List<String> paths = new ArrayList<>();
        try (BufferedReader r = new BufferedReader(new InputStreamReader(getAssets().open("labels.txt"), StandardCharsets.UTF_8))) {
            for (String line; (line = r.readLine()) != null; ) {
                String name = line.split(" ")[0];
                File f = new File(getFilesDir(), name);
                try (InputStream in = getAssets().open(name); OutputStream out = new FileOutputStream(f)) {
                    in.transferTo(out);
                }
                paths.add(f.getAbsolutePath());
            }
        }
        return paths;
    }

    private RadioButton radio(RadioGroup group, String text, boolean checked) {
        RadioButton b = new RadioButton(this);
        b.setText(text);
        group.addView(b);
        b.setChecked(checked);
        return b;
    }

    private EditText field(LinearLayout parent, String hint, String value) {
        TextView label = new TextView(this);
        label.setText(hint);
        parent.addView(label);
        EditText e = new EditText(this);
        e.setSingleLine(true);
        e.setText(value);
        parent.addView(e);
        return e;
    }

    private void setBusy(boolean busy) {
        for (Button b : buttons) b.setEnabled(!busy);
    }

    private static String secs(long ms) {
        return String.format(Locale.US, "%.1f s", ms / 1000.0);
    }

    private void say(String text) {
        String line = new SimpleDateFormat("HH:mm:ss", Locale.US).format(new Date()) + "  " + text + "\n";
        runOnUiThread(() -> log.append(line));
    }
}
