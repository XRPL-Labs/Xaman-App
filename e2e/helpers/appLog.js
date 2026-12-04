// Which lines of an Android device log are about the app. For the evidence of a failed scenario
// (failureEvidence.js, logcat-app.txt). No device and no test driver is needed here, so that
// scripts/e2e/__tests__/harnessReliability.test.js can test it.
const APP_ID = 'com.xrpllabs.xumm';
const APP_LOG_LINES_KEPT = 6000;
// logcat -v threadtime: "12-04 12:17:56.008  5056  5056 I WebViewFactory: Loading ..."
const LOG_LINE = /^\d\d-\d\d \d\d:\d\d:\d\d\.\d+\s+(\d+)\s+\d+\s+[VDIWEFS]\s+(.*?)\s*: /;
// The system starts a process: "Start proc 5715:com.google.android.webview:sandboxed_process0:...
// for {com.xrpllabs.xumm/...}", "Start proc 5056:com.xrpllabs.xumm/u0a213 for ..."
const PROCESS_START = /Start proc (\d+):/;
// Tags that tell what a WebView did and what the system did to a process (start, freeze, kill, crash), from
// any process.
const APP_LOG_TAGS =
    /^(chromium|cr_\w+|WebView\w*|ReactNative\w*|AndroidRuntime|ActivityManager|Zygote|lmkd|libc|DEBUG)$/;
// The test driver runs inside the process of the app and writes a line for each look at the screen: with these
// tags the lines that tell something would be gone in a minute.
const DRIVER_TAGS = /^(Detox\w*|AccessibilityNodeInfoDumper|QueryController|WebSocketModule)$/;

/**
 * The lines of a device log (logcat -v threadtime) that are of the app or tell about it: every line of a process
 * of the app (the pids given, and each process that the system started for the app in this log, which covers
 * an app that was started again and the processes of its WebView), and every line with a tag of APP_LOG_TAGS.
 * Not the lines of the test driver (DRIVER_TAGS). The last `kept` of them.
 */
const appLogLines = (log, appPids = [], kept = APP_LOG_LINES_KEPT) => {
    const lines = String(log).split('\n');
    const pids = new Set(appPids.map(String));
    lines.forEach((line) => {
        if (line.includes(APP_ID)) {
            const started = PROCESS_START.exec(line);
            if (started) {
                pids.add(started[1]);
            }
        }
    });
    return lines
        .filter((line) => {
            const m = LOG_LINE.exec(line);
            return m && !DRIVER_TAGS.test(m[2]) && (pids.has(m[1]) || APP_LOG_TAGS.test(m[2]));
        })
        .slice(-kept)
        .join('\n');
};

module.exports = { APP_ID, appLogLines };
