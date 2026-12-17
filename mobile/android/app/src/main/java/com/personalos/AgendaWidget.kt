package com.personalos

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews
import android.os.Build
import android.webkit.WebView
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import org.json.JSONObject

class AgendaPackage : ReactPackage {
    override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
        listOf(AgendaModule(context))
    override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> =
        emptyList()
}

class AgendaModule(private val app: ReactApplicationContext) : ReactContextBaseJavaModule(app) {
    override fun getName() = "Agenda"

    override fun getConstants(): MutableMap<String, Any> {
        val version = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            runCatching { WebView.getCurrentWebViewPackage()?.versionName ?: "missing" }
                .getOrDefault("unknown")
        } else "unknown"
        return mutableMapOf("webViewVersion" to version)
    }

    @ReactMethod
    fun update(value: String) {
        val prefs = app.getSharedPreferences("agenda", Context.MODE_PRIVATE)
        val snapshot = runCatching { JSONObject(value) }.getOrNull()
        val changes = prefs.edit().clear()
        if (snapshot != null && snapshot.optJSONArray("items") != null) {
            changes.putString("date", snapshot.optString("date"))
            val items = snapshot.getJSONArray("items")
            val lines = (0 until minOf(5,items.length())).mapNotNull { i ->
                val item = items.optJSONObject(i) ?: return@mapNotNull null
                val icon = if (item.optBoolean("done")) "✓" else "○"
                val time = item.optString("time").ifBlank { "全天" }
                val title = item.optString("title").replace('\n',' ').take(38)
                "$icon  $time    $title"
            }
            changes.putString("lines", lines.joinToString("\n").ifBlank { "今日暂无安排" })
        }
        changes.apply()
        val manager = AppWidgetManager.getInstance(app)
        AgendaWidget().onUpdate(app, manager, manager.getAppWidgetIds(ComponentName(app, AgendaWidget::class.java)))
    }
}

class AgendaWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        val prefs = context.getSharedPreferences("agenda", Context.MODE_PRIVATE)
        val today = SimpleDateFormat("yyyy-MM-dd", Locale.US).run {
            timeZone = TimeZone.getTimeZone("Asia/Shanghai")
            format(Date())
        }
        val text = if (prefs.getString("date", null) == today) prefs.getString("lines", "")
                   else "打开 Personal OS，同步今日安排"
        val intent = Intent(context, MainActivity::class.java)
        val open = PendingIntent.getActivity(context, 0, intent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        for (id in ids) {
            val view = RemoteViews(context.packageName, R.layout.agenda)
            view.setTextViewText(R.id.widget_title, "今日安排   " + today.substring(5).replace('-', '/'))
            view.setTextViewText(R.id.agenda_items, text)
            view.setOnClickPendingIntent(R.id.agenda_root, open)
            manager.updateAppWidget(id, view)
        }
    }
}
