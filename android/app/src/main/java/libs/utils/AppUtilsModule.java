package libs.utils;

import android.app.Activity;
import android.content.ComponentName;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.os.Handler;
import android.os.Looper;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Rect;
import android.util.Base64;
import android.view.WindowManager;

import androidx.annotation.NonNull;

import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.WritableArray;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.module.annotations.ReactModule;
import com.facebook.react.modules.core.DeviceEventManagerModule;

import com.reactnativecommunity.webview.RNCWebChromeClient;
import libs.ui.OpenDialogs;

import java.io.ByteArrayOutputStream;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import com.facebook.common.executors.CallerThreadExecutor;
import com.facebook.common.references.CloseableReference;
import com.facebook.imagepipeline.datasource.BaseBitmapDataSubscriber;
import com.facebook.datasource.DataSource;
import com.facebook.drawee.backends.pipeline.Fresco;
import com.facebook.imagepipeline.common.ResizeOptions;
import com.facebook.imagepipeline.common.ImageDecodeOptions;
import com.facebook.imagepipeline.image.CloseableImage;
import com.facebook.imagepipeline.request.ImageRequest;
import com.facebook.imagepipeline.request.ImageRequestBuilder;
import com.facebook.react.views.imagehelper.ImageSource;

@ReactModule(name = AppUtilsModule.NAME)
public class AppUtilsModule extends ReactContextBaseJavaModule {
    protected final ReactApplicationContext reactContext;

    public AppUtilsModule(ReactApplicationContext reactContext) {
        super(reactContext);
        this.reactContext = reactContext;
    }

    static final String NAME = "AppUtilsModule";

    /** Sample through the existing Fresco pipeline/cache, with bounded pixel/bridge work. */
    @ReactMethod
    public void getImageSample(String uri, Promise promise) {
        sampleImage(uri, false, false, promise);
    }

    /**
     * The same 32x32 grid, but each value is one pixel of the image as it is, not a blend of its neighbours:
     * the exact colours of flat artwork, the same on both platforms.
     */
    @ReactMethod
    public void getImagePointSample(String uri, Promise promise) {
        sampleImage(uri, true, false, promise);
    }

    @ReactMethod
    public void getAccountLogo(String uri, Promise promise) {
        sampleImage(uri, true, true, promise);
    }

    // Same white-paper treatment as iOS, on the decoded avatar, never on the 32px sample.
    private static String accountLogo(Bitmap original) {
        final int side = 180;
        Bitmap result = Bitmap.createBitmap(side, side, Bitmap.Config.ARGB_8888);
        try {
            Canvas canvas = new Canvas(result);
            canvas.drawColor(0xffffffff);
            canvas.drawBitmap(original, null, new Rect(0, 0, side, side), new Paint(Paint.FILTER_BITMAP_FLAG));
            // Bitmap.setPixels takes straight ARGB. Remove the white matte, then undo
            // premultiplication with rounding to preserve anti-aliased edges.
            int[] row = new int[side];
            for (int y = 0; y < side; y++) {
                result.getPixels(row, 0, side, 0, y, side, 1);
                for (int x = 0; x < side; x++) {
                    int r = (row[x] >> 16) & 255, g = (row[x] >> 8) & 255, b = row[x] & 255;
                    int white = Math.min(r, Math.min(g, b));
                    if (white == 0) continue;
                    int alpha = 255 - white;
                    if (alpha == 0) { row[x] = 0; continue; }
                    r = ((r - white) * 255 + alpha / 2) / alpha;
                    g = ((g - white) * 255 + alpha / 2) / alpha;
                    b = ((b - white) * 255 + alpha / 2) / alpha;
                    row[x] = (alpha << 24) | (r << 16) | (g << 8) | b;
                }
                result.setPixels(row, 0, side, 0, y, side, 1);
            }
            ByteArrayOutputStream png = new ByteArrayOutputStream();
            if (!result.compress(Bitmap.CompressFormat.PNG, 100, png)) return null;
            return "data:image/png;base64," + Base64.encodeToString(png.toByteArray(), Base64.NO_WRAP);
        } finally {
            result.recycle();
        }
    }

    private void sampleImage(String uri, boolean point, boolean asLogo, Promise promise) {
        if (uri == null || uri.isEmpty()) { promise.resolve(asLogo ? null : Arguments.createArray()); return; }
        AtomicBoolean finished = new AtomicBoolean(false);
        try {
            ImageSource image = new ImageSource(reactContext, uri);
            ImageRequest request = ImageRequestBuilder.newBuilderWithSource(image.getUri())
                    // The resize is for JPEG only: a PNG keeps its own pixels for the point sample.
                    .setResizeOptions(point ? new ResizeOptions(512, 512) : new ResizeOptions(32, 32))
                    .setImageDecodeOptions(ImageDecodeOptions.newBuilder()
                            .setBitmapConfig(Bitmap.Config.ARGB_8888).build()).build();
            DataSource<CloseableReference<CloseableImage>> source =
                    Fresco.getImagePipeline().fetchDecodedImage(request, reactContext);
            Handler handler = new Handler(Looper.getMainLooper());
            Runnable timeout = () -> {
                if (finished.compareAndSet(false, true)) {
                    source.close(); promise.resolve(asLogo ? null : Arguments.createArray());
                }
            };
            handler.postDelayed(timeout, 8000);
            source.subscribe(new BaseBitmapDataSubscriber() {
                @Override
                protected void onNewResultImpl(Bitmap original) {
                    if (!finished.compareAndSet(false, true)) return;
                    handler.removeCallbacks(timeout);
                    if (asLogo) {
                        String logo = null;
                        if (original != null) {
                            // Throwable: no memory for the picture is an Error, and the promise must still get its answer.
                            try { logo = accountLogo(original); } catch (Throwable ignored) {}
                        }
                        promise.resolve(logo);
                        return;
                    }
                    WritableArray sample = Arguments.createArray();
                    Bitmap scaled = null;
                    try {
                        if (original != null && point) {
                            int width = original.getWidth();
                            int height = original.getHeight();
                            int[] row = new int[width];
                            for (int y = 0; y < 32; y++) {
                                int sourceY = Math.min(height - 1, (int) ((y + 0.5) * height / 32));
                                original.getPixels(row, 0, width, 0, sourceY, width, 1);
                                for (int x = 0; x < 32; x++) {
                                    int sourceX = Math.min(width - 1, (int) ((x + 0.5) * width / 32));
                                    sample.pushDouble(row[sourceX] & 0xffffffffL);
                                }
                            }
                        } else if (original != null) {
                            scaled = Bitmap.createScaledBitmap(original, 32, 32, true);
                            int[] pixels = new int[1024];
                            scaled.getPixels(pixels, 0, 32, 0, 0, 32, 32);
                            for (int pixel : pixels) sample.pushDouble(pixel & 0xffffffffL);
                        }
                    } catch (Throwable ignored) { sample = Arguments.createArray(); }
                    finally {
                        if (scaled != null && scaled != original) scaled.recycle();
                    }
                    promise.resolve(sample);
                }
                @Override
                protected void onFailureImpl(DataSource<CloseableReference<CloseableImage>> result) {
                    if (finished.compareAndSet(false, true)) {
                        handler.removeCallbacks(timeout); promise.resolve(asLogo ? null : Arguments.createArray());
                    }
                }
            }, CallerThreadExecutor.getInstance());
        } catch (Exception ignored) {
            if (finished.compareAndSet(false, true)) promise.resolve(asLogo ? null : Arguments.createArray());
        }
    }

    @NonNull
    @Override
    public String getName() {
        return NAME;
    }


    private String getAppBuildNumber(){
        try {
            PackageInfo pInfo = reactContext.getPackageManager().getPackageInfo(getReactApplicationContext().getPackageName(), 0);
            return Integer.toString(pInfo.versionCode);
        } catch (Exception e) {
            return "unknown";
        }
    }

    private String getAppVersion(){
        try {
            PackageInfo pInfo = reactContext.getPackageManager().getPackageInfo(getReactApplicationContext().getPackageName(), 0);
            return pInfo.versionName;
        } catch (Exception e) {
            return "unknown";
        }
    }

    private Boolean isDebug(){
        try {
            ApplicationInfo aInfo = reactContext.getApplicationContext().getApplicationInfo();
            return (aInfo.flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        } catch (Exception e) {
            return false;
        }
    }

    @Override
    public Map<String, Object> getConstants() {
        final Map<String, Object> constants = new HashMap<>();
        constants.put("appVersion", this.getAppVersion());
        constants.put("buildNumber", this.getAppBuildNumber());
        constants.put("isDebug", this.isDebug());
        constants.put("isTestFlight", false);
        return constants;
    }


    /**
     * @author kristiansorens
     */
    @ReactMethod
    public void setFlagSecure(Boolean enable, Promise promise) {
        final Activity activity = getCurrentActivity();
        // Debug APK never sets FLAG_SECURE so screencap and e2e can capture the UI.
        final boolean applySecure = Boolean.TRUE.equals(enable) && !Boolean.TRUE.equals(isDebug());

        if (activity != null) {
            activity.runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (applySecure) {
                        activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
                    } else {
                        activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
                    }

                }
            });
        }

        promise.resolve(true);
    }


    @ReactMethod
    public void isFlagSecure(Promise promise) {
        if (Boolean.TRUE.equals(isDebug())) {
            promise.resolve(false);
            return;
        }

        final Activity activity = getCurrentActivity();

        if (activity != null) {
            if ((activity.getWindow().getAttributes().flags & WindowManager.LayoutParams.FLAG_SECURE) != 0) {
                promise.resolve(true);
            } else {
                promise.resolve(false);
            }
        } else {
            promise.resolve(false);
        }
    }


    @ReactMethod
    public void restartBundle() {
        PackageManager packageManager = reactContext.getPackageManager();
        Intent intent = packageManager.getLaunchIntentForPackage(reactContext.getPackageName());
        ComponentName componentName = intent.getComponent();
        Intent mainIntent = Intent.makeRestartActivityTask(componentName);
        reactContext.startActivity(mainIntent);
        Runtime.getRuntime().exit(0);
    }

    @ReactMethod
    public void exitApp() {
        android.os.Process.killProcess(android.os.Process.myPid());
        System.exit(1);
    }

    /**
     * Closes the dialogs that are a window of their own (alerts, the prompt, the action sheet): the
     * app calls this when it locks, because such a window is over the lock screen.
     */
    @ReactMethod
    public void closeOpenDialogs(final Promise promise) {
        final Activity activity = getCurrentActivity();
        if (activity == null) {
            promise.resolve(0);
            return;
        }
        activity.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    promise.resolve(OpenDialogs.closeAll(activity));
                } catch (Exception e) {
                    promise.resolve(0);
                }
            }
        });
    }

    /**
     * The pages of the web views can / can not show a dialog (alert(), confirm(), the camera
     * question). Not while the app is locked: such a dialog is a window over the lock screen.
     */
    @ReactMethod
    public void refuseWebDialogs(final boolean refuse) {
        RNCWebChromeClient.xamanRefuseDialogs(refuse);
    }

    @ReactMethod
    public void timeoutEvent(final String id, final int timeout) {
        Handler handler = new Handler();
        handler.postDelayed(new Runnable() {
            @Override
            public void run() {
                if (getReactApplicationContext().hasActiveReactInstance()) {
                    getReactApplicationContext()
                            .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class)
                            .emit("Utils.timeout", id);
                }
            }
        }, timeout);
    }

    @ReactMethod
    public void addListener(String eventName) {
        // Keep: Required for RN built in Event Emitter Calls.
    }

    @ReactMethod
    public void removeListeners(Integer count) {
        // Keep: Required for RN built in Event Emitter Calls.
    }
}
