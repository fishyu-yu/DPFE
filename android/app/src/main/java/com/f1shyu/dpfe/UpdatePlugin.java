package com.f1shyu.dpfe;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.util.Arrays;
import java.util.concurrent.atomic.AtomicBoolean;
import javax.net.ssl.HttpsURLConnection;

@CapacitorPlugin(name = "DPFEUpdate")
public class UpdatePlugin extends Plugin {
    private static final String RELEASES = "https://github.com/fishyu-yu/DPFE/releases/download/";
    private static final int LIMIT = 128 * 1024 * 1024;
    private final AtomicBoolean busy = new AtomicBoolean();

    @PluginMethod
    public void install(PluginCall call) {
        String version = call.getString("version", "");
        if (!version.matches("[0-9]{1,8}\\.[0-9]{1,8}\\.[0-9]{1,8}")) {
            call.reject("版本格式无效");
            return;
        }
        if (Build.VERSION.SDK_INT >= 26 && !getContext().getPackageManager().canRequestPackageInstalls()) {
            try {
                getActivity().startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getContext().getPackageName())));
                call.reject("请允许 DPFE 安装应用，返回后再次点下载更新");
            } catch (RuntimeException e) {
                call.reject("请在系统设置中允许 DPFE 安装应用");
            }
            return;
        }
        if (!busy.compareAndSet(false, true)) {
            call.reject("更新正在下载");
            return;
        }
        new Thread(() -> {
            File apk = new File(getContext().getCacheDir(), "dpfe-" + version + ".apk");
            try {
                download(version, apk);
                if (!compatible(apk, version)) {
                    apk.delete();
                    call.reject("安装包签名、包名或版本不匹配，已停止更新。请勿卸载旧版。");
                    return;
                }
                Uri uri = FileProvider.getUriForFile(getContext(),
                    getContext().getPackageName() + ".fileprovider", apk);
                Intent intent = new Intent(Intent.ACTION_VIEW)
                    .setDataAndType(uri, "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                getActivity().startActivity(intent);
                call.resolve();
            } catch (Exception e) {
                apk.delete();
                call.reject("下载或打开安装包失败，请检查网络和存储空间");
            } finally {
                busy.set(false);
            }
        }, "dpfe-update").start();
    }

    private void download(String version, File apk) throws IOException {
        URL url = new URL(RELEASES + "v" + version + "/DPFE-v" + version + ".apk");
        HttpsURLConnection connection = (HttpsURLConnection) url.openConnection();
        connection.setConnectTimeout(15000);
        connection.setReadTimeout(30000);
        try {
            if (connection.getResponseCode() != 200 || connection.getContentLengthLong() > LIMIT)
                throw new IOException();
            try (InputStream in = connection.getInputStream(); FileOutputStream out = new FileOutputStream(apk)) {
                byte[] buffer = new byte[65536];
                int total = 0;
                for (int n; (n = in.read(buffer)) != -1;) {
                    total += n;
                    if (total > LIMIT) throw new IOException();
                    out.write(buffer, 0, n);
                }
            }
        } finally {
            connection.disconnect();
        }
    }

    @SuppressWarnings("deprecation")
    private boolean compatible(File apk, String version) throws PackageManager.NameNotFoundException {
        PackageManager pm = getContext().getPackageManager();
        String id = getContext().getPackageName();
        int flags = Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageInfo current = pm.getPackageInfo(id, flags);
        PackageInfo next = pm.getPackageArchiveInfo(apk.getAbsolutePath(), flags);
        if (next == null || !id.equals(next.packageName) || !version.equals(next.versionName)) return false;
        Signature[] before, after;
        if (Build.VERSION.SDK_INT >= 28) {
            if (next.getLongVersionCode() <= current.getLongVersionCode()
                || current.signingInfo == null || next.signingInfo == null) return false;
            before = current.signingInfo.getApkContentsSigners();
            after = next.signingInfo.getApkContentsSigners();
        } else {
            if (next.versionCode <= current.versionCode) return false;
            before = current.signatures;
            after = next.signatures;
        }
        return before != null && before.length > 0 && Arrays.equals(before, after);
    }
}
