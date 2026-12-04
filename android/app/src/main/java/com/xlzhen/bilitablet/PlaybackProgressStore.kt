package com.xlzhen.bilitablet

import android.content.Context

/**
 * 播放进度记忆。
 *
 * 只存在本地（SharedPreferences），按「视频标识」记住看到的位置，
 * 下次打开同一个视频时由播放页脚本续播。不依赖账号，也不依赖上报接口。
 */
object PlaybackProgressStore {

    private const val PREFS = "playback_progress"

    /** 条目上限，超出后按记录时间清理最旧的一部分。 */
    private const val MAX_ENTRIES = 400

    private fun prefs(context: Context) =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /** 取上次的播放位置（秒），没有记录时返回 0。 */
    fun get(context: Context, key: String): Float {
        val raw = prefs(context).getString(key, null) ?: return 0f
        return raw.substringBefore('|').toFloatOrNull() ?: 0f
    }

    /**
     * 是否存在该视频（bvid / aid / ep:epid）任意分P的本地记录。
     * 供代理层判断是否抹掉 playurl 的服务端续播进度用。
     */
    fun hasAnyForVideo(context: Context, videoId: String?): Boolean {
        if (videoId.isNullOrBlank()) {
            return false
        }
        val prefix = "$videoId|"
        for (key in prefs(context).all.keys) {
            if (key.startsWith(prefix)) {
                return true
            }
        }
        return false
    }

    /**
     * 保存播放位置（秒）。
     *
     * 快结束（离结尾不足 5 秒）或刚开始（不足 1 秒）时直接清掉记录，
     * 避免下次从片尾或片头无意义地续播。
     */
    fun save(context: Context, key: String, position: Float, duration: Float) {
        if (key.isBlank()) {
            return
        }
        val store = prefs(context)
        if (position < 1f || (duration > 0f && position >= duration - 5f)) {
            if (store.contains(key)) {
                store.edit().remove(key).apply()
            }
            return
        }
        store.edit().putString(key, "$position|${System.currentTimeMillis()}").apply()
        prune(store)
    }

    fun clear(context: Context, key: String) {
        prefs(context).edit().remove(key).apply()
    }

    private fun prune(store: android.content.SharedPreferences) {
        val all = store.all
        if (all.size <= MAX_ENTRIES) {
            return
        }
        val oldest = all.entries
            .sortedBy { (it.value as? String)?.substringAfter('|')?.toLongOrNull() ?: 0L }
            .take(all.size - MAX_ENTRIES + 50)
            .map { it.key }
        store.edit().apply {
            oldest.forEach { remove(it) }
        }.apply()
    }
}
