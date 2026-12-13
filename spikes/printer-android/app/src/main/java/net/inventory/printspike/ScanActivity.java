package net.inventory.printspike;

import android.Manifest;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.activity.ComponentActivity;
import androidx.annotation.OptIn;
import androidx.camera.core.CameraSelector;
import androidx.camera.core.ExperimentalGetImage;
import androidx.camera.core.ImageAnalysis;
import androidx.camera.core.ImageProxy;
import androidx.camera.core.Preview;
import androidx.camera.lifecycle.ProcessCameraProvider;
import androidx.camera.view.PreviewView;

import com.google.common.util.concurrent.ListenableFuture;
import com.google.mlkit.vision.barcode.BarcodeScanner;
import com.google.mlkit.vision.barcode.BarcodeScannerOptions;
import com.google.mlkit.vision.barcode.BarcodeScanning;
import com.google.mlkit.vision.barcode.common.Barcode;
import com.google.mlkit.vision.common.InputImage;

import java.util.ArrayDeque;
import java.util.Deque;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** E4: scans labels with the bundled ML Kit model (works offline), as the real app will. */
public class ScanActivity extends ComponentActivity {
    private static final String CHECK = "0123456789ABCDEFGHJKMNPQRSTVWXYZ*~$=U";

    private final ExecutorService cameraThread = Executors.newSingleThreadExecutor();
    private final BarcodeScanner scanner = BarcodeScanning.getClient(new BarcodeScannerOptions.Builder()
            .setBarcodeFormats(Barcode.FORMAT_QR_CODE, Barcode.FORMAT_UPC_A, Barcode.FORMAT_EAN_13, Barcode.FORMAT_EAN_8)
            .build());
    private final Set<String> labels = new LinkedHashSet<>();
    private final Deque<String> recent = new ArrayDeque<>();
    private PreviewView preview;
    private TextView result, tally, history;
    private String lastCode;
    private long lastSeen, lastNew;
    private int repeats, rejected;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        int pad = (int) (12 * getResources().getDisplayMetrics().density);
        if (Build.VERSION.SDK_INT >= 30) root.setOnApplyWindowInsetsListener((v, insets) -> {
            android.graphics.Insets bars = insets.getInsets(android.view.WindowInsets.Type.systemBars());
            v.setPadding(pad + bars.left, pad + bars.top, pad + bars.right, pad + bars.bottom);
            return insets;
        });
        preview = new PreviewView(this);
        root.addView(preview, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        result = new TextView(this);
        result.setTextSize(26);
        result.setText("Point the camera at a label");
        root.addView(result);
        tally = new TextView(this);
        tally.setTextSize(18);
        root.addView(tally);
        history = new TextView(this);
        history.setTextSize(14);
        root.addView(history);
        Button reset = new Button(this);
        reset.setText("Reset count");
        reset.setOnClickListener(v -> {
            labels.clear();
            recent.clear();
            repeats = rejected = 0;
            lastCode = null;
            lastNew = 0;
            show("Count reset", Color.DKGRAY);
        });
        root.addView(reset);
        setContentView(root);
        updateTally();

        if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) startCamera();
        else requestPermissions(new String[] {Manifest.permission.CAMERA}, 1);
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) startCamera();
        else show("Camera permission refused", Color.RED);
    }

    private void startCamera() {
        ListenableFuture<ProcessCameraProvider> future = ProcessCameraProvider.getInstance(this);
        future.addListener(() -> {
            try {
                ProcessCameraProvider provider = future.get();
                Preview p = new Preview.Builder().build();
                p.setSurfaceProvider(preview.getSurfaceProvider());
                ImageAnalysis analysis = new ImageAnalysis.Builder()
                        .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                        .build();
                analysis.setAnalyzer(cameraThread, this::analyze);
                provider.unbindAll();
                provider.bindToLifecycle(this, CameraSelector.DEFAULT_BACK_CAMERA, p, analysis);
            } catch (Exception e) {
                show("Camera error: " + e, Color.RED);
            }
        }, getMainExecutor());
    }

    @OptIn(markerClass = ExperimentalGetImage.class)
    private void analyze(ImageProxy frame) {
        if (frame.getImage() == null) {
            frame.close();
            return;
        }
        InputImage image = InputImage.fromMediaImage(frame.getImage(), frame.getImageInfo().getRotationDegrees());
        scanner.process(image)
                .addOnSuccessListener(getMainExecutor(), codes -> {
                    for (Barcode b : codes) handle(b);
                })
                .addOnCompleteListener(t -> frame.close());
    }

    private void handle(Barcode barcode) {
        String code = barcode.getRawValue();
        if (code == null) return;
        long now = System.currentTimeMillis();
        boolean sameAsLast = code.equals(lastCode) && now - lastSeen < 2000;
        lastSeen = now;
        if (sameAsLast) return;
        lastCode = code;

        String label = parseLabel(code);
        if (label != null) {
            if (labels.add(code)) {
                String gap = lastNew == 0 ? "" : String.format(Locale.US, "  (+%.1f s)", (now - lastNew) / 1000.0);
                lastNew = now;
                show("✓ " + label + gap, Color.rgb(0, 120, 0));
                remember(labels.size() + ". " + label + gap);
                buzz();
            } else {
                repeats++;
                show("Already counted: " + label, Color.DKGRAY);
            }
        } else if (code.matches("\\d{8}|\\d{12}|\\d{13}")) {
            show("UPC/EAN " + code, Color.BLUE);
        } else {
            rejected++;
            show("Rejected: " + code, Color.RED);
            remember("Rejected: " + code);
        }
        updateTally();
    }

    /** Item, Container or Location ID with a valid mod-37 check character (design §5.7), else null. */
    static String parseLabel(String code) {
        if (!code.matches("[ICL][0-9A-HJKMNP-TV-Z]{4,}[0-9A-HJKMNP-TV-Z*~$=U]")) return null;
        String digits = code.substring(1, code.length() - 1);
        long n = 0;
        for (char c : digits.toCharArray()) n = n * 32 + CHECK.indexOf(c);
        char check = code.charAt(code.length() - 1);
        if (CHECK.charAt((int) (n % 37)) != check) return null;
        return code.charAt(0) + "-" + digits + "-" + check;
    }

    private void remember(String line) {
        recent.addFirst(line);
        while (recent.size() > 6) recent.removeLast();
        history.setText(String.join("\n", recent));
    }

    private void show(String text, int color) {
        result.setText(text);
        result.setTextColor(color);
        updateTally();
    }

    private void updateTally() {
        tally.setText(String.format(Locale.US, "Labels counted: %d   Repeats: %d   Rejected: %d", labels.size(), repeats, rejected));
    }

    private void buzz() {
        Vibrator v = getSystemService(Vibrator.class);
        if (v != null) v.vibrate(VibrationEffect.createOneShot(60, VibrationEffect.DEFAULT_AMPLITUDE));
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        scanner.close();
        cameraThread.shutdown();
    }
}
