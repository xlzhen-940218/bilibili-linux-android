# Android 模块

`com.xlzhen.bilitablet`：把哔哩哔哩 PC 客户端的 `render` 界面搬进 Android WebView 的平板客户端。
功能总览、截图和下载见[根目录 README](../README.md)，本文记录模块结构与实现细节。

## 结构

```
android/app/src/main/
├── assets/
│   ├── bridge.js                  # biliBridgePc polyfill：IPC、配置、下载、直播间桥接
│   └── render/                    # 官方客户端 render 资源（从 app.asar 提取）
├── java/com/xlzhen/bilitablet/
│   ├── BiliWebActivity.kt         # WebView 基类：拦截、代理、PiP、主题、JS 桥、退出 PiP 复位缩放
│   ├── MainActivity.kt            # 首页
│   ├── PlayerActivity.kt          # 播放页（player.html），单实例复用、触摸手势、进度记忆
│   ├── PlayerGestureHud.kt        # 手势提示层：旋转小太阳 / 扬声器声波 / 半透明气泡
│   ├── PlaybackProgressStore.kt   # 播放进度本地记忆（按视频 / 分P）
│   ├── LiveRoomActivity.kt        # 直播间（官方桌面端直播间宿主页）
│   ├── LoginActivity.kt           # 官方 passport 登录 + 拦截 refresh_token
│   ├── LoginSessionManager.kt     # 登录态判定、Cookie 恢复、票据续期
│   ├── AuthCookieStore.kt         # Cookie / refresh_token 持久化
│   ├── BiliPassportApi.kt         # passport 票据接口
│   ├── BiliCrypto.kt              # 票据 AES-256-GCM 加解密
│   ├── PlaybackNotification.kt    # MediaSession 通知（播放页 / 直播间共用）
│   ├── PlaybackController.kt      # 通知按钮 → 页面 <video>（播放页顶层文档 / 直播间 iframe）
│   ├── PlaybackActionReceiver.kt
│   ├── DownloadHelper.kt          # 视频流式下载、通知栏进度、调起本地播放器
│   ├── DownloadTaskStore.kt       # 离线任务持久化、本地视频扫描
│   ├── ThemePrefs.kt / SettingsStore.kt
│   └── （AndroidBridge 内嵌在 BiliWebActivity：openPlayer / openLiveRoom / closeWindow…）
└── res/                           # 自适应图标、多尺寸 WebP、FileProvider 配置
```

## 关键实现

### 复用官方 render

WebView 加载 `https://bilipc.bilibili.com/index.html`，`shouldInterceptRequest` 把该域映射到
`assets/render/`；`api.bilibili.com` / `app.bilibili.com` / `api.vc.bilibili.com` 的 GET 请求由原生代理
（带 Cookie / Referer，回显 `Origin`、补 CORS 头）。POST 不代理。

### bridge.js

复刻 Electron preload 的 `window.biliBridgePc`，补齐 render 依赖的同步 / 异步接口：

- 配置：`app/getInitInfo`、`app/version`、`app/getTheme`、`config/*`；
- 窗口：`window/openMainWindow`、`window/openPlayerWindow`、`window/openLiveRoomWindow`、
  `window/focusLiveRoomWindow`、`window/minimize`、`window/reload`、`window/isLiveRoomWindowOpened`；
- 桌面相关：`system/isWin` **只在 `live.bilibili.com` 返回 true**（首页 render 的 Windows 分支会读取
  `system/getFontsInfo` 等桌面接口，全局返回 true 会让首页空白），`system/getFontsInfo → []`；
- 交互：拦截直播卡片点击（`//live.bilibili.com/<房间号>`）转给 `AndroidBridge.openLiveRoom`；
- 布局：按内容区宽度计算卡片列数，写入 `--bili-tablet-cols`（2~6 列，横屏四列、竖屏自动减列）；
- 播放页右键菜单：长按画面倍速时 WebView 会派发 `contextmenu`，官方播放器监听后弹出
  「复制视频地址/视频统计信息」菜单。bridge.js 在 document-start 阶段挂 window/document
  两级捕获拦截，保证先于播放器核心注册的监听执行；
- 播放页竖屏布局：官方竖屏进入 `screen_mini` + `hide-right`，视频铺满整屏、简介评论面板
  整体 v-show 隐藏且无法用收起按钮翻回。竖屏媒体查询里用 CSS 强制显示面板容器和
  简介/评论 tab 栏（tab 内容区的显隐跟随 tab 切换，不动），按 URL 参数在 html 上挂
  `tbl-player-ugc` / `tbl-player-ogv` 区分 UGC（`ugc_right`）与 PGC（`ogv_right`）面板。
- 空间投稿接口：`x/space/arc/search` 旧路径 + 无指纹参数会被风控拒绝（-799「请求过于
  频繁」）。原生代理改写成网页版的 `/x/space/wbi/arc/search` 路径，补齐 `dm_img_*`
  指纹参数并用 wbi key 重新签名（key 取自 nav 接口，缓存 3 小时，失败退回旧请求）。

### 播放页与直播间

- 两者和首页在**同一任务**里，单实例复用：切换视频调用 `PlayerActivity.loadVideo()`，
  切换房间调用 `LiveRoomActivity.loadRoom()`，重复打开只 `REORDER_TO_FRONT`，不再新增最近任务；
- 直播间加载官方桌面端宿主页 `https://live.bilibili.com/desktop/<房间号>`（标题「桌面端直播间」），
  内部同源 iframe 加载 `/blanc/<房间号>?liteVersion=true&spmid_source=client`；
  宿主页依赖 `biliBridgePc`，所以 bridge 的注入来源是 `https://live.bilibili.com`；
- 直播间锁定横屏（`sensorLandscape`），返回键直接关闭窗口。

### 播放页触摸手势与提示层

`PlayerActivity` 重写 `dispatchTouchEvent` 旁路观察触摸（不消费事件，页面按钮照常工作）：

- 按下时用页面坐标查 `<video>` 的 `getBoundingClientRect()` 做命中判断，
  只有落在视频画面内的手势才生效，右侧评论 / 推荐区不会误触发；
- 垂直滑动：左半画面调 `WindowManager.LayoutParams.screenBrightness`，
  右半画面调 `AudioManager.STREAM_MUSIC`，全屏高度对应全量程；
- 水平滑动：松手才跳转，秒数按位移换算（5~60 秒）；
- 长按 400ms：把 `video.playbackRate` 置为 2.0，松手恢复长按前的倍速
  （播放器监听 `ratechange`，会把倍速同步到自己的设置和菜单）；
- 横屏评论区（简介/评论面板）右滑收起、面板收起后屏幕右侧 1/4 宽度内左滑展开；
  热区里的左滑不再按快退处理，右滑仍是快进，和前进/后退手势不冲突。
  面板显隐复用播放器自带的收起按钮（`.btn-toggle-panel`，桌面端 X 快捷键同一条路径）；
- 触屏交互时画面单击显示 / 隐藏底部播放控制条：横屏走播放器自己的
  mousemove / mouseleave 显隐逻辑（含自动收起），竖屏（screen_mini 下
  render 用 !important 钉成常驻）切换 html 上的 `tbl-ctrl-hidden` 类 +
  同级 !important 覆盖（3.5 秒无操作自动收起，暂停时保持可见）；
  双击切换播放/暂停（截获干净点击后直接调 `video.play()/pause()`）；
  鼠标单击保持官方单击切换的行为；
- 控制条按钮触摸命中区扩大（::after 上下各扩 16px），且控制条上的触摸
  不再触发播放器「收起控制条」的反应——画质 / 倍速 / 设置等二级菜单
  打开后可正常操作；
- 长按倍速不再弹出播放器菜单（见 bridge.js 一节）。

提示层 `PlayerGestureHud` 是叠在 WebView 之上的全屏自定义 View（不接收触摸）：
亮度画旋转的小太阳和外圈弧线，音量画扬声器和三段声波，
快进 / 倍速在手指上方画半透明圆角气泡；亮度 / 音量松手 700ms 后淡出，气泡松手即淡出。

### 播放进度记忆

`PlaybackProgressStore` 用 SharedPreferences 按 key 存播放位置，
key = bvid/aid（番剧为 `ep:<epid>` / `ss:<seasonId>`）+ 分P（`page`）。
`PlayerActivity` 在每次页面加载完成的 `onPageLoaded()` 里注入脚本：

- `loadedmetadata` 时只读记录并**暂停**视频，等播放器源加载稳定（1.2 秒无新的
  `emptied` / `loadedmetadata`）后再一次性 seek 到记录位置并恢复播放。
  官方播放器启动会重载一次播放源，初始化中途 seek 会和它打架（seek → 源重载
  冲掉位置 → 再 seek），表现为反复「播到记录位置又重来」；先暂停等稳定就没有
  这个循环，也不会从片头播出一小段。之后仍有 12 秒重试窗口兜底迟到的源重载，
  等待期间用户手动点播放则立即跳到记录位置；
- render 加载视频信息后会 `history.replaceState` 改写页面 URL（补上 page 等参数），
  key 在初始化阶段会漂移：读记录时对 P1 的「视频标识|」和「视频标识|1」互为兜底，
  settle 落地时若 URL 已改写还会按新 key 重查一次；
- 播放中每 5 秒（`timeupdate` 节流）、暂停、播完、`pagehide` 时写回进度；
  Activity `onPause` 再兜底 flush 一次；
- 开头 5 秒内不落盘；离结尾不足 5 秒视为看完，清掉记录。

`AndroidBridge` 暴露 `getPlaybackProgress` / `savePlaybackProgress` 两个方法给页面脚本。

本地记录优先于服务端进度：播放器的「已为您定位至xx」续播读的是 playurl 接口里的
`last_play_time`（服务端记录靠心跳上报，本客户端心跳 POST 未代理，通常更旧），
会在本地续播几秒后再次 seek 跳回去。所以 `BiliWebActivity.proxyRequest` 在本地存在
该视频记录时，把 playurl 响应里的 `last_play_time` 抹成 0，只保留本地续播；
本地没有记录（视频是在别的设备上看的）时原样透传，保留播放器的云端续播。

### 系统画中画

播放页和直播间按 Home 进入 16:9 画中画；直播间隔 5 秒轮询 iframe 内的 `video` / 标题 / 主播头像，
同步到媒体通知。

进入直播间小窗时会注入 CSS：隐藏宿主标题栏、聊天区、礼物栏、主播信息，
把 `#fullscreen-container` 改为单行网格让播放器铺满（原礼物栏还占着 99px 网格行）；
退出时移除注入样式、还原进小窗前保存的内联样式并派发 `resize`。

退出小窗后 WebView 内核会残留 >100% 的页面缩放（`visualViewport.scale ≈ 1.0937`），
表现为画面放大、左上角对齐、可手指拖动、右上角按钮和底部内容被裁掉。
`WebView.getScale()` / `zoomBy()` 管不到这个缩放，因此退出时注入脚本把
`<meta name="viewport">` 临时改成 `initial-scale=1.0001` 再还原，强制内核重新应用 100%；
并在 3 秒内每 250ms 复查一次，避免缩放出现在窗口尺寸切换完成之后。

### 媒体通知

`PlaybackNotification` + `PlaybackController`：播放页绑定顶层 `document`，
直播间绑定 iframe 文档（`bindLive`）。通知带封面、标题、简介、进度与播放/暂停，
点击回到播放页 / 直播间；Activity 销毁时用 `cancelIfOwner()` 只撤销自己发的通知。

### 离线下载

`DownloadHelper` 流式下载视频流并写入 SAF 目录（默认 `/sdcard/Download/Bilibili/`），
进度通过 `download/progressChange` 事件回写 render 并同步到通知栏；
完成后点击通知经 `FileProvider` 调起系统播放器。

## 构建

要求：JDK 17、Android SDK Platform 35。

```bash
cd android
export JAVA_HOME=/path/to/jdk17
./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

> 工程当前使用 AGP 9.4.0 / Kotlin 2.2.10 / Gradle 9.6.0。

## 调试

WebView 已开启 `setWebContentsDebuggingEnabled(true)`，可以连 Chrome DevTools：

```bash
adb shell cat /proc/net/unix | grep webview_devtools   # 取 pid
adb forward tcp:9222 localabstract:webview_devtools_remote_<pid>
# 浏览器打开 chrome://inspect，或直接访问 http://127.0.0.1:9222/json/list
```

## 更新记录

### 1.0.6（2026-12-04）

**新增**

- 播放页竖屏布局：顶部 1/3 播放器 + 底部 2/3 简介/评论面板（此前竖屏只有中间一条画面，
  面板整个隐藏）；简介 / 评论 tab 切换、评论加载均正常；
- 触屏播放/暂停改为双击切换：画面区单击改为显示 / 隐藏播放控制条（播放中自动收起），
  双击切换播放/暂停（防止误触），鼠标单击保持官方原行为；
- 控制条按钮命中区扩大，点画质 / 倍速 / 设置等按钮打开二级菜单后不再被
  自动收起，菜单可正常操作；
- 横屏评论区触摸手势：在评论区右滑收起，收起后屏幕右侧 1/4 宽度内左滑展开，
  展开时提示气泡；热区内左滑不再触发快退，其余区域前进 / 后退手势不受影响。

**修复**

- UP 主空间页投稿列表为空（显示「今天真是寂寞如雪啊~」空占位）：
  `x/space/arc/search` 被风控拒绝（-799），原生代理把请求改写成网页版的
  `/x/space/wbi/arc/search` 路径、补齐 `dm_img_*` 风控指纹参数并重新 wbi 签名；
- 长按画面 2.0 倍速时会同时弹出播放器的右键菜单（复制视频地址/视频统计信息等）：
  bridge.js 在 document-start 阶段以捕获方式拦截播放器区域的 contextmenu 事件，
  比播放器核心注册的监听更早生效；
- 有观看记录的视频续播后播几秒又触发一次「已为您定位至xx」跳回旧位置：
  服务端记录（playurl 的 `last_play_time`）在本地有记录时由原生代理抹成 0，
  只保留更新鲜的本地续播；本地无记录时透传，云端续播不受影响；
- 打开视频时反复「播到记录位置又重来一次」：本地续播 seek 和播放器启动期的
  源重载互相触发（seek → 重载冲掉位置 → 再 seek → 再重载）。改为初始化期暂停、
  源稳定后一次性 seek + 播放；同时修掉 render 改写 URL 导致 page 参数漂移、
  续播记录时而读不到的问题（P1 的两种 key 互为兜底）；
- 番剧（epid/seasonId）播放进度此前共用同一条记录，key 改为按剧集区分。

### 1.0.5（2026-12-01）

**新增**

- 播放页触摸手势：左半画面上下滑调亮度、右半画面上下滑调音量，
  左右滑快进 / 快退（5~60 秒），长按 400ms 临时 2.0 倍速、松手恢复；
  仅对视频画面生效，页面按钮与评论 / 推荐区不受影响；
- 手势提示层 `PlayerGestureHud`：亮度显示旋转小太阳 + 亮度弧线，音量显示扬声器 + 声波，
  快进 / 倍速显示手指上方的半透明圆角气泡；
- 播放进度记忆：本地保存观看位置，重新打开同一视频自动续播，按视频 / 分P 记录，看完自动清除；
- 竖屏导航：左侧导航改为底部导航栏（首页 / 精选 / 动态 / 我的 / 更多），
  头像、投稿、消息、主题、设置收进「更多」悬浮菜单；搜索框收成左上角圆形按钮，隐藏桌面窗口按钮；
- 竖屏布局：推荐 / 直播 / 热门双列，追番 / 影视三列；动态关注者直播改为顶部横向条；
  我的头部与数据横排、收藏和离线缓存两列；空间头部纵向排列、动态卡片占满宽度；
  设置页去掉目录留白；收件箱面板铺满全屏；
- 竖屏精选页：上下滑动切换视频，与播放器亮度 / 音量手势隔离，离开页面挂起播放器、返回后继续播放。

**修复**

- 播放器启动重载播放源会冲掉续播 seek、并用 0 附近进度覆盖记录：
  续播增加 12 秒重试窗口，落地前不落盘，开头 5 秒内不保存；
- 续播 key 曾包含取整时长（启动时 590 秒、稳定后 588.8 秒）导致对不上记录：
  key 改为 bvid/aid + 分P；
- 离开精选页后失活页面的播放器遮罩仍盖住其他页面：改为仅在非精选路由隐藏；
- 竖屏收件箱空遮罩拦截触摸、消息列表点不动：移除全屏遮罩，保留面板自身可点击；
- 竖屏页面仍按桌面固定宽度渲染导致内容被裁切（历史 / 收藏卡片、空间动态、设置项等）：
  按路由挂载对应的竖屏样式。

### 1.0.4（2026-11-26）

**新增**

- 独立直播间窗口：官方桌面端直播间页面（标题栏 / 播放器 / 聊天 / 礼物栏），
  与首页同任务、单实例复用，切换房间复用同一窗口，返回键直接关闭；
- 直播间媒体通知：房间标题、主播、封面、播放/暂停同步，点击通知回到直播间；
- 直播间画中画：小窗只显示播放器并铺满，隐藏标题栏、聊天区、礼物栏和主播信息；
- 首页推荐 / 直播卡片列数随内容区宽度自适应（2~6 列）。

**修复**

- 直播间展开画中画后页面被放大到约 109%（左上角对齐、可拖动、右上角按钮与底部内容不可见）：
  退出 PiP 时通过改写 viewport meta 把内核页面缩放复位到 100%；
- 直播间画中画只显示上半、下半纯黑：隐藏礼物栏后仍占一行网格，改为单行网格让播放器铺满；
- 直播间画中画往返后布局错乱：进入时保存播放器容器内联样式，退出时还原并触发 resize；
- 播放页 / 直播间退出后媒体通知残留：Activity 销毁时撤销自己的通知；
- 反复打开视频 / 直播间导致最近任务堆叠：去掉 `NEW_TASK` / `MULTIPLE_TASK` 与独立任务亲和，
  改为同一任务内单实例复用；
- 首页空白：`system/isWin` 只在直播间域名返回 true，并补齐 `system/getFontsInfo` 等桌面接口。

## 已知限制

- POST 请求（点赞、投币、评论等）未代理，`shouldInterceptRequest` 拿不到 POST body；
- 空间页动态 / 投稿、评论详情依赖对官方 render JS 的本地补丁，客户端资源更新后需重新打，
  并同步 `bridge.js` 里的 `APP_VERSION`；
- 系统 PiP 小窗内页面按钮不可点击（Android 限制），只能使用系统提供的关闭 / 全屏；
- 播放进度只存本机，不随 B 站账号同步（账号云进度需要代理播放器的 POST 心跳接口）。
