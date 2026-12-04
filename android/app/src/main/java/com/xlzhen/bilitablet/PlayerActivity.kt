package com.xlzhen.bilitablet

import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.RectF
import android.media.AudioManager
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.view.MotionEvent
import androidx.lifecycle.Lifecycle
import org.json.JSONObject
import java.lang.ref.WeakReference
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * 播放页独立 Activity：
 * - 和首页在同一个任务里（最近任务只留一条），单实例复用；
 * - 最小化回桌面，全屏切换进入系统 PiP，关闭只结束播放页（回首页不刷新）；
 * - 同一条视频只保留一个播放页：首页卡片既触发 <a href> 导航，又会调用
 *   window/openPlayerWindow，两条路径都会走到 openPlayer。
 */
class PlayerActivity : BiliWebActivity() {

    companion object {
        const val EXTRA_URL = "player_url"

        /** 两次打开请求的间隔小于该值时视为同一次点击。 */
        private const val DEDUPE_WINDOW_MS = 1500L

        /** 长按多久开始 2.0 倍速。 */
        private const val LONG_PRESS_MS = 400L

        /** 左右滑动快进/快退的秒数范围（滑动距离越远越大）。 */
        private const val SEEK_MIN_SECONDS = 5
        private const val SEEK_MAX_SECONDS = 60

        /** 长按时临时提升到的倍速。 */
        private const val SPEED_BOOST = 2.0

        /**
         * 播放进度记忆脚本，页面每次加载后注入一次。
         *
         * 监听页面上任意 <video> 的 loadedmetadata：有本地记录就续播；
         * 播放中每 5 秒、暂停 / 播完 / 离开页面时把进度写回本地。
         * key 由视频标识（bvid/aid/epid/seasonId）+ 分P 组成，多 P / 多集之间不会串。
         *
         * 续播时序（关键，不要改回「loadedmetadata 立即 seek」）：
         * - render 加载完视频信息后会 history.replaceState 改写页面 URL（补上
         *   type/aid/cid/page 等参数），早于或晚于首次 loadedmetadata 都有可能，
         *   所以 key 在初始化阶段会「漂移」；
         * - 官方播放器启动阶段还会重载一次播放源（选清晰度），初始化中途的 seek
         *   会和它打架：seek → 源重载冲掉位置 → 再 seek → 再重载，表现为反复
         *   「播到记录位置又重来一次」。
         * 因此现在的做法是：首次 loadedmetadata 时只查记录并**暂停**视频，
         * 等源加载稳定（1.2 秒内无新的 emptied/loadedmetadata）后再一次性
         * seek 到记录位置并恢复播放；期间若用户手动点播放，则立即 seek 过去。
         * 之后保留 12 秒重试窗口兜底迟到的源重载。
         *
         * 服务端续播（playurl 的 last_play_time，由原生代理按需置 0）和这里的本地
         * 续播是两套机制：本地有记录时代理会抹掉服务端进度，避免播了几秒后
         * 播放器又按更旧的服务端记录「已为您定位至xx」跳回去一次。
         */
        private val PROGRESS_SCRIPT = """
            (function(){
              if(window.__tblProgressInstalled)return;
              window.__tblProgressInstalled=true;
              var bridge=window.AndroidBridge;
              if(!bridge||!bridge.getPlaybackProgress)return;
              var lastSaveAt=0;
              var resumeState=null;
              var resumeTimer=null;
              var settleTimer=null;

              function mainVideo(){
                var list=document.querySelectorAll('video');
                for(var i=0;i<list.length;i++){
                  if(isFinite(list[i].duration)&&list[i].duration>0)return list[i];
                }
                return list[0]||null;
              }

              function keyOf(v){
                var bvid='',aid='',p='',epid='',ss='';
                try{
                  var u=new URL(location.href);
                  bvid=u.searchParams.get('bvid')||'';
                  aid=u.searchParams.get('aid')||'';
                  p=u.searchParams.get('p')||u.searchParams.get('page')||'';
                  epid=u.searchParams.get('epid')||u.searchParams.get('ep_id')||'';
                  ss=u.searchParams.get('seasonId')||u.searchParams.get('season_id')||'';
                }catch(e){}
                // 番剧没有 bvid/aid，用 epid / seasonId 区分，否则所有剧集共用一条记录。
                var id=bvid||aid||(epid?('ep:'+epid):'')||(ss?('ss:'+ss):'')||location.pathname;
                // 不能把时长放进 key：播放器启动时先报 ~590 秒，稳定后是 588.8 秒，
                // 同一个视频会因为取整不同对不上记录。
                return id+'|'+p;
              }

              function readSaved(k){
                try{return parseFloat(bridge.getPlaybackProgress(k))||0;}catch(e){return 0;}
              }

              /**
               * 读记录并处理 key 漂移：render 改写 URL 前后 page 参数可能从空变成 1，
                * 第一集（P1）的记录可能落在「视频标识|」或「视频标识|1」任一个里。
                * 只在 P1 时互为兜底，其他分P不兜底避免串位置。
                * 返回 {key,pos} 或 null。
                */
              function findSaved(rawKey){
                var pos=readSaved(rawKey);
                if(pos>5)return {key:rawKey,pos:pos};
                var sep=rawKey.indexOf('|');
                if(sep<0)return null;
                var id=rawKey.slice(0,sep),p=rawKey.slice(sep+1);
                if(p==='1'||p===''){
                  var alt=id+(p==='1'?'|':'|1');
                  var altPos=readSaved(alt);
                  if(altPos>5)return {key:alt,pos:altPos};
                }
                return null;
              }

              function stopResume(){
                if(resumeTimer){clearInterval(resumeTimer);resumeTimer=null;}
                if(settleTimer){clearTimeout(settleTimer);settleTimer=null;}
                resumeState=null;
              }

              function armSettle(delay){
                if(settleTimer)clearTimeout(settleTimer);
                settleTimer=setTimeout(settledResume,delay);
              }

              /** 源加载稳定后的续播落地：seek 到记录位置并恢复播放。 */
              function settledResume(){
                settleTimer=null;
                if(!resumeState||Date.now()>resumeState.until){stopResume();return;}
                var v=mainVideo();
                if(!v){armSettle(500);return;}
                if(!isFinite(v.duration)||v.duration<=0){armSettle(500);return;}
                // URL 改写导致 key 漂移：重新查一次记录
                var k=keyOf(v);
                if(k!==resumeState.key){
                  var found=findSaved(k);
                  if(found){resumeState.key=found.key;resumeState.pos=found.pos;}
                  else{stopResume();return;}
                }
                if(Math.abs(v.currentTime-resumeState.pos)<=2){
                  // 已经在目标位置（例如播放器自己定位过），续播完成。
                  stopResume();return;
                }
                if(v.currentTime>resumeState.pos+3){
                  // 已经越过目标位置（用户主动拖动等），放弃续播。
                  stopResume();return;
                }
                try{v.currentTime=resumeState.pos;}catch(e){armSettle(500);return;}
                var p=v.play();
                if(p&&p.catch)p.catch(function(){});
                if(!resumeTimer)resumeTimer=setInterval(tickResume,800);
              }

              /** 落地后的兜底重试：应对迟到的源重载把位置冲掉。 */
              function tickResume(){
                if(!resumeState){return;}
                if(Date.now()>resumeState.until){
                  stopResume();return;
                }
                var v=mainVideo();
                if(!v)return;
                if(!isFinite(v.duration)||v.duration<=0)return;
                if(keyOf(v)!==resumeState.key){
                  stopResume();return;
                }
                if(Math.abs(v.currentTime-resumeState.pos)<=2){
                  stopResume();return;
                }
                if(v.currentTime>resumeState.pos+3){
                  stopResume();return;
                }
                try{v.currentTime=resumeState.pos;}catch(e){stopResume();}
              }

              function beginResume(v){
                if(!v||!isFinite(v.duration)||v.duration<=0)return;
                var k=keyOf(v);
                if(resumeState){
                  // 记录已在等 settle，只需因源重载重新计时。
                  if(resumeState.key===k)armSettle(1200);
                  return;
                }
                var found=findSaved(k);
                if(!found)return;
                if(v.currentTime>found.pos+3)return;
                resumeState={key:found.key,pos:found.pos,until:Date.now()+12000};
                // 初始化阶段先暂停，避免从片头播放一小段（源重载完成后由
                // settledResume 一次性 seek + 播放）。
                try{if(!v.paused)v.pause();}catch(e){}
                armSettle(1200);
              }

              function save(v,force){
                if(!v||!isFinite(v.duration)||v.duration<=0)return;
                // 刚打开的前几秒不落盘：这时的 0~5 秒会覆盖掉上次看到的位置。
                if(v.currentTime<5)return;
                // 续播窗口内位置还在片头时也不要落盘。
                if(resumeState&&Date.now()<=resumeState.until&&Math.abs(v.currentTime-resumeState.pos)>2)return;
                var now=Date.now();
                if(!force&&now-lastSaveAt<5000)return;
                lastSaveAt=now;
                try{bridge.savePlaybackProgress(keyOf(v),String(v.currentTime),String(v.duration));}catch(e){}
              }

              document.addEventListener('loadedmetadata',function(e){
                var v=e.target;
                if(v&&v.tagName==='VIDEO'){
                  beginResume(v);
                  // 源重载后的新 metadata：settle 重新计时，等新源稳定。
                  if(resumeState)armSettle(1200);
                }
              },true);

              // 播放源重载（选清晰度等）：把位置冲掉前会先 emptied，这里重新等稳定。
              document.addEventListener('emptied',function(e){
                var v=e.target;
                if(v&&v.tagName==='VIDEO'&&resumeState){
                  armSettle(1200);
                  try{if(!v.paused&&v.currentTime<resumeState.pos-3)v.pause();}catch(err){}
                }
              },true);

              // 等待期间用户手动点了播放：立即跳到记录位置，不要从片头播。
              document.addEventListener('play',function(e){
                var v=e.target;
                if(v&&v.tagName==='VIDEO'&&resumeState&&
                    Math.abs(v.currentTime-resumeState.pos)>2&&
                    v.currentTime<resumeState.pos+3){
                  try{v.currentTime=resumeState.pos;}catch(err){}
                }
              },true);

              document.addEventListener('timeupdate',function(e){
                var v=e.target;
                if(v&&v.tagName==='VIDEO')save(v,false);
              },true);

              document.addEventListener('pause',function(e){
                var v=e.target;
                if(v&&v.tagName==='VIDEO')save(v,true);
              },true);

              document.addEventListener('ended',function(e){
                var v=e.target;
                if(v&&v.tagName==='VIDEO')save(v,true);
              },true);

              window.addEventListener('pagehide',function(){save(mainVideo(),true);});
              window.__tblFlushProgress=function(){save(mainVideo(),true);};

              var v0=mainVideo();
              if(v0&&isFinite(v0.duration)&&v0.duration>0)beginResume(v0);
            })()
        """.trimIndent()

        private var live: WeakReference<PlayerActivity>? = null
        private var lastLaunchUrl: String? = null
        private var lastLaunchAt = 0L

        fun currentInstance(): PlayerActivity? = live?.get()

        /** 上一个播放页可能还没创建完成（startActivity 是异步的），用请求时间兜底去重。 */
        fun isLaunchingSameVideo(url: String): Boolean {
            val previous = lastLaunchUrl ?: return false
            return isSameVideo(previous, url) &&
                (SystemClock.elapsedRealtime() - lastLaunchAt < DEDUPE_WINDOW_MS)
        }

        fun rememberLaunch(url: String) {
            lastLaunchUrl = url
            lastLaunchAt = SystemClock.elapsedRealtime()
        }

        fun isSameVideo(a: String?, b: String?): Boolean {
            if (a.isNullOrBlank() || b.isNullOrBlank()) {
                return false
            }
            val keyA = videoKey(a)
            val keyB = videoKey(b)
            return if (keyA != null && keyB != null) keyA == keyB else a == b
        }

        /** 首页两条路径给出的 URL 参数并不完全一致，按视频标识而不是整串 URL 比较。 */
        private fun videoKey(url: String): String? {
            val uri = Uri.parse(url)
            uri.getQueryParameter("bvid")?.takeIf { it.isNotEmpty() }?.let { return "bvid:$it" }
            uri.getQueryParameter("aid")?.takeIf { it.isNotEmpty() }?.let { return "aid:$it" }
            uri.getQueryParameter("epid")?.takeIf { it.isNotEmpty() }?.let { return "epid:$it" }
            uri.getQueryParameter("seasonId")?.takeIf { it.isNotEmpty() }?.let { return "season:$it" }
            return null
        }
    }

    /** 退出 PiP 后是否还没回到前台（区分「展开播放页」和「关掉小窗」）。 */
    private var pipExitPending = false

    /** 启动请求里的原始地址，可能是 `/player.html?...` 或绝对地址。 */
    val rawUrl: String
        get() = intent.getStringExtra(EXTRA_URL) ?: "/player.html"

    /** 实际加载的绝对地址。 */
    val playUrl: String
        get() = startUrl

    override val startUrl: String
        get() {
            val raw = rawUrl
            return if (raw.startsWith("/")) {
                "https://bilipc.bilibili.com$raw"
            } else {
                raw
            }
        }

    override val windowType: String = "PlayerWindowTheme"

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        gestureHud = PlayerGestureHud(this)
        addOverlay(gestureHud)
        live = WeakReference(this)
    }

    /** 页面每次加载完成后注入进度记忆脚本（续播 + 定时上报位置）。 */
    override fun onPageLoaded(url: String) {
        evaluateJavascript(PROGRESS_SCRIPT)
    }

    override fun onPause() {
        // 退到后台 / 进小窗前把当前进度落盘，最多损失 5 秒。
        evaluateJavascript("(function(){if(window.__tblFlushProgress)window.__tblFlushProgress();})()")
        super.onPause()
    }

    /**
     * 播放页触摸手势：
     * - 画面左半区上下滑：调屏幕亮度；右半区上下滑：调媒体音量；
     * - 画面左右滑：快进 / 快退；
     * - 长按画面：临时 2.0 倍速，松手取消；
     * - 横屏评论区右滑：收起评论区；收起后右侧 1/4 屏幕左滑：展开评论区
     *   （该区域内左滑不再当快退，右滑仍是快进）。
     *
     * 这里只观察事件、不消费，页面自己的按钮和交互不受影响；
     * 手势是否生效用页面里 <video> / 评论区面板的实际矩形做过命中判断，
     * 不会和评论区内的滚动、播放器的手势互相干扰。
     */
    private enum class GestureMode { NONE, UNDECIDED, HORIZONTAL, VERTICAL }

    private val gestureHandler = Handler(Looper.getMainLooper())
    private var gestureMode = GestureMode.NONE
    private var downX = 0f
    private var downY = 0f
    private var touchSeq = 0

    /** 本次触摸是否落在视频画面上（由页面坐标异步判断）。 */
    private var touchOnVideo = false

    /** 本次触摸是否落在右侧评论区上（仅横屏、面板展开时有意义）。 */
    private var touchOnPanel = false

    /** 手势方向定下后是否已声明为「展开评论区」（该手势不再作为快退处理）。 */
    private var panelShowClaimed = false

    /** 面板收起时右侧 1/4 屏幕为展开热区（窗口像素，竖屏/全屏时禁用）。 */
    private val panelHotspotActive: Boolean
        get() = panelHidden && !isInNativeFullscreen() &&
            currentWebView().width > currentWebView().height

    private var panelHidden = false

    /** 视频画面在页面里的位置（CSS px），用于区分左右半区和命中判断。 */
    private val videoRect = RectF()

    /** 评论区面板在页面里的位置（CSS px），横屏时用于「右滑收起」命中判断。 */
    private val panelRect = RectF()
    private var boosting = false
    private var brightnessBase = 0.5f
    private var volumeBase = 0
    private var volumeMax = 1

    /** 手势提示浮层（亮度/音量/气泡）。 */
    private lateinit var gestureHud: PlayerGestureHud

    private val gestureSlop: Float
        get() = 12f * resources.displayMetrics.density

    private val seekMinDistance: Float
        get() = 40f * resources.displayMetrics.density

    private val longPressRunnable = Runnable {
        if (gestureMode == GestureMode.UNDECIDED && touchOnVideo && !isInPictureInPictureMode) {
            startSpeedBoost()
            gestureHud.showSpeed(downX, downY, SPEED_BOOST)
        }
    }

    override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
        handlePlayerGesture(ev)
        return super.dispatchTouchEvent(ev)
    }

    private fun handlePlayerGesture(ev: MotionEvent) {
        if (isFinishing || isInPictureInPictureMode) {
            return
        }
        when (ev.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                gestureMode = GestureMode.UNDECIDED
                boosting = false
                panelShowClaimed = false
                downX = ev.x
                downY = ev.y
                touchOnVideo = false
                touchOnPanel = false
                // 原生全屏时 customView 会盖在浮层上面，把手势提示提到最前。
                gestureHud.bringToFront()
                captureGestureBase()
                val seq = ++touchSeq
                queryTouchTargets(ev.x, ev.y, seq)
                gestureHandler.removeCallbacks(longPressRunnable)
                gestureHandler.postDelayed(longPressRunnable, LONG_PRESS_MS)
            }
            MotionEvent.ACTION_POINTER_DOWN -> {
                // 多指（缩放等）时放弃手势，避免误调。
                if (ev.pointerCount > 1) {
                    cancelGesture(restoreSpeed = true)
                }
            }
            MotionEvent.ACTION_MOVE -> {
                if (boosting || ev.pointerCount > 1) {
                    return
                }
                val dx = ev.x - downX
                val dy = ev.y - downY
                if (gestureMode == GestureMode.UNDECIDED) {
                    if (abs(dx) <= gestureSlop && abs(dy) <= gestureSlop) {
                        return
                    }
                    gestureHandler.removeCallbacks(longPressRunnable)
                    gestureMode =
                        if (abs(dx) > abs(dy)) GestureMode.HORIZONTAL else GestureMode.VERTICAL
                }
                if (!touchOnVideo) {
                    return
                }
                if (gestureMode == GestureMode.HORIZONTAL) {
                    // 面板收起时，右侧 1/4 屏幕里的左滑声明为「展开评论区」，
                    // 这段手势不再按快退处理，避免和快进/快退手势打架。
                    if (!panelShowClaimed && panelHotspotActive &&
                        downX >= currentWebView().width * 3f / 4f && dx < -gestureSlop
                    ) {
                        panelShowClaimed = true
                    }
                    if (panelShowClaimed) {
                        return
                    }
                    // 快进/快退在松手时才真正跳转，拖动过程中只更新气泡里的秒数。
                    if (abs(dx) >= seekMinDistance) {
                        gestureHud.showSeek(ev.x, ev.y, seekSeconds(dx), dx > 0)
                    }
                    return
                }
                // 手指往上滑 dy 为负，换算成正向增量。
                val delta = -dy / currentWebView().height.coerceAtLeast(1)
                if (isLeftHalfOfVideo()) {
                    val target = (brightnessBase + delta).coerceIn(0.02f, 1f)
                    applyBrightness(target)
                    gestureHud.showBrightness(target)
                } else {
                    val target = (volumeBase + delta * volumeMax)
                        .roundToInt()
                        .coerceIn(0, volumeMax)
                    applyVolume(target)
                    gestureHud.showVolume(target.toFloat() / volumeMax)
                }
            }
            MotionEvent.ACTION_UP -> {
                gestureHandler.removeCallbacks(longPressRunnable)
                val dx = ev.x - downX
                if (boosting) {
                    stopSpeedBoost()
                    gestureHud.dismiss()
                } else if (touchOnPanel && gestureMode == GestureMode.HORIZONTAL &&
                    dx >= seekMinDistance && !panelRect.isEmpty
                ) {
                    // 横屏评论区右滑收起。
                    togglePanel()
                    gestureHud.showToast(downX, downY, "已收起评论区")
                } else if (panelShowClaimed) {
                    // 面板收起后热区左滑展开；距离不够就只当一次普通触摸。
                    if (-dx >= seekMinDistance) {
                        togglePanel()
                        gestureHud.showToast(downX, downY, "已展开评论区")
                    } else {
                        gestureHud.dismiss()
                    }
                } else if (touchOnVideo && gestureMode == GestureMode.HORIZONTAL) {
                    if (abs(dx) >= seekMinDistance) {
                        val seconds = seekSeconds(dx)
                        seekBy(if (dx > 0) seconds else -seconds)
                    }
                    gestureHud.dismiss()
                }
                gestureMode = GestureMode.NONE
            }
            MotionEvent.ACTION_CANCEL -> cancelGesture(restoreSpeed = true)
        }
    }

    private fun cancelGesture(restoreSpeed: Boolean) {
        gestureHandler.removeCallbacks(longPressRunnable)
        if (restoreSpeed && boosting) {
            stopSpeedBoost()
        }
        gestureMode = GestureMode.NONE
        gestureHud.dismiss()
    }

    /**
     * 用页面坐标判断触摸点落在 <video> 还是评论区上，并记下两者的矩形。
     * 评论区只有在横屏 + 展开时才算有效热区（竖屏布局里面板在播放器下方，
     * 不参与「右滑收起」手势）。
     */
    private fun queryTouchTargets(x: Float, y: Float, seq: Int) {
        if (isInNativeFullscreen()) {
            // 原生全屏时 WebView 被隐藏，整个窗口就是画面。
            touchOnVideo = true
            touchOnPanel = false
            panelHidden = false
            return
        }
        val density = resources.displayMetrics.density
        val px = x / density
        val py = y / density
        val script = """
            (function(){
              var out={panel:{hidden:true}};
              var ap=document.querySelector('.app_player');
              if(ap){
                var body=document.querySelector('.app_player--right-body');
                var visible=ap.classList.contains('show-right')&&
                    window.innerWidth>window.innerHeight;
                if(visible&&body){
                  var pb=body.getBoundingClientRect();
                  out.panel={hidden:false,l:pb.left,t:pb.top,r:pb.right,b:pb.bottom};
                }
              }
              var v=document.querySelector('video');
              if(v){
                var r=v.getBoundingClientRect();
                out.v={l:r.left,t:r.top,r:r.right,b:r.bottom};
              }
              // 注意：evaluateJavascript 回调拿到的就是对象字面量文本，
              // 不能再 JSON.stringify 一层（会带引号导致 JSONObject 解析失败）。
              return out;
            })()
        """.trimIndent()
        evaluateJavascript(script) { value ->
            if (seq != touchSeq) {
                return@evaluateJavascript
            }
            touchOnVideo = false
            touchOnPanel = false
            if (value.isNullOrBlank()) {
                panelHidden = true
                return@evaluateJavascript
            }
            try {
                val obj = JSONObject(value)
                val panel = obj.optJSONObject("panel")
                if (panel != null && !panel.optBoolean("hidden", true)) {
                    panelRect.set(
                        panel.getDouble("l").toFloat(),
                        panel.getDouble("t").toFloat(),
                        panel.getDouble("r").toFloat(),
                        panel.getDouble("b").toFloat()
                    )
                    panelHidden = false
                    touchOnPanel = panelRect.contains(px, py)
                } else {
                    panelRect.setEmpty()
                    panelHidden = true
                }
                val rect = obj.optJSONObject("v")
                if (rect != null) {
                    videoRect.set(
                        rect.getDouble("l").toFloat(),
                        rect.getDouble("t").toFloat(),
                        rect.getDouble("r").toFloat(),
                        rect.getDouble("b").toFloat()
                    )
                    touchOnVideo = videoRect.contains(px, py)
                } else {
                    videoRect.setEmpty()
                }
            } catch (_: Exception) {
                touchOnVideo = false
                touchOnPanel = false
                panelHidden = true
            }
        }
    }

    /** 用播放器自带的收起按钮切换评论区（和桌面端 X 快捷键走同一条路径）。 */
    private fun togglePanel() {
        evaluateJavascript(
            "(function(){var b=document.querySelector('.btn-toggle-panel');" +
                "if(b)b.click();return 'ok';})()"
        )
    }

    private fun isLeftHalfOfVideo(): Boolean {
        if (isInNativeFullscreen() || videoRect.isEmpty) {
            return downX < currentWebView().width / 2f
        }
        return downX / resources.displayMetrics.density < videoRect.centerX()
    }

    private fun captureGestureBase() {
        val attrs = window.attributes
        brightnessBase =
            if (attrs.screenBrightness >= 0f) attrs.screenBrightness else systemBrightness()
        val audio = getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
        volumeMax = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC).coerceAtLeast(1)
        volumeBase = audio.getStreamVolume(AudioManager.STREAM_MUSIC)
    }

    private fun systemBrightness(): Float = try {
        Settings.System.getInt(contentResolver, Settings.System.SCREEN_BRIGHTNESS)
            .coerceIn(1, 255) / 255f
    } catch (_: Exception) {
        0.5f
    }

    private fun applyBrightness(value: Float) {
        try {
            val attrs = window.attributes
            attrs.screenBrightness = value.coerceIn(0.02f, 1f)
            window.attributes = attrs
        } catch (_: Exception) {
            /* 个别 ROM 不允许改窗口亮度时忽略 */
        }
    }

    private fun applyVolume(target: Int) {
        val audio = getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
        try {
            if (audio.getStreamVolume(AudioManager.STREAM_MUSIC) != target) {
                audio.setStreamVolume(AudioManager.STREAM_MUSIC, target, 0)
            }
        } catch (_: Exception) {
            /* 忽略调音量失败 */
        }
    }

    /** 长按画面：临时 2.0 倍速。播放器监听 ratechange，会把倍速状态同步到自己的设置和 UI。 */
    private fun startSpeedBoost() {
        boosting = true
        evaluateJavascript(
            "(function(){var v=document.querySelector('video');if(!v)return 0;" +
                "window.__tblRateBeforeBoost=v.playbackRate||1;" +
                "v.playbackRate=$SPEED_BOOST;return v.playbackRate;})()"
        ) { value ->
            if (value?.trim() == "0") {
                boosting = false
            }
        }
    }

    /** 松手恢复长按前的倍速。 */
    private fun stopSpeedBoost() {
        boosting = false
        evaluateJavascript(
            "(function(){var v=document.querySelector('video');if(!v)return 0;" +
                "v.playbackRate=window.__tblRateBeforeBoost||1;return v.playbackRate;})()"
        )
    }

    /** 横向位移换算成快进/快退秒数：滑得越远跳得越多。 */
    private fun seekSeconds(dx: Float): Int {
        val width = currentWebView().width.coerceAtLeast(1)
        return (abs(dx) / width * SEEK_MAX_SECONDS)
            .roundToInt()
            .coerceIn(SEEK_MIN_SECONDS, SEEK_MAX_SECONDS)
    }

    private fun seekBy(seconds: Int) {
        evaluateJavascript(
            "(function(){var v=document.querySelector('video');if(!v)return 0;" +
                "var d=v.duration||0;var t=v.currentTime+($seconds);" +
                "if(t<0)t=0;if(d>0&&t>d)t=d;" +
                "v.currentTime=t;return t;})()"
        )
    }

    override fun onDestroy() {
        gestureHandler.removeCallbacks(longPressRunnable)
        if (live?.get() === this) {
            live = null
            // 播放页已经关掉，下一次点同一个视频不应该被去重逻辑吞掉。
            lastLaunchUrl = null
        }
        super.onDestroy()
    }

    /** 同一个播放页窗口里切换视频。 */
    fun loadVideo(url: String) {
        setIntent(Intent(intent).putExtra(EXTRA_URL, url))
        loadUrl(startUrl)
    }

    /** 同一视频重复点击时，把已在运行的播放页带回前台，而不是再开一个。 */
    fun bringToFrontIfNeeded() {
        if (isInPictureInPictureMode || hasWindowFocus()) {
            return
        }
        startActivity(
            Intent(this, PlayerActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
                .putExtra(EXTRA_URL, rawUrl)
        )
    }

    override fun onToggleMaximize() {
        enterPip()
    }

    override fun onPictureInPictureModeChanged(
        isInPictureInPictureMode: Boolean,
        newConfig: Configuration
    ) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        // 退出 PiP 有两种情况：点小窗/全屏按钮回到播放页，或直接关掉小窗。
        // 这里先记下，交给 onResume / onStop 决定，不能一退出 PiP 就 finish，
        // 否则「回到播放页」也会被一起关掉。
        pipExitPending = !isInPictureInPictureMode
    }

    override fun onResume() {
        super.onResume()
        // 回到了前台：是展开播放页，不是关闭小窗。
        pipExitPending = false
    }

    override fun onStop() {
        super.onStop()
        // 退到后台时不要把手势停在半路（例如长按中按了 Home），倍速要还原。
        cancelGesture(restoreSpeed = true)
        if (!pipExitPending || isChangingConfigurations) {
            return
        }
        // 小窗被关闭时 Activity 会进入后台且不再恢复；展开播放页则很快 onResume，
        // onResume 会把 pipExitPending 清掉，这里就不再结束播放页。
        window.decorView.postDelayed({
            if (pipExitPending && !isFinishing && !isDestroyed &&
                !isInPictureInPictureMode &&
                !lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)
            ) {
                finish()
            }
        }, 1000)
    }

    override fun shouldBlockExternalNavigation(uri: Uri): Boolean {
        // 播放页只保留客户端 render；网页版会把 PiP 退出后的画面带偏。
        val host = uri.host ?: return false
        return host == "www.bilibili.com" ||
            host == "bilibili.com" ||
            host == "m.bilibili.com"
    }

    override fun onClose() {
        finish()
    }

    override fun shouldHandleWebBack(): Boolean = false
}
