<p align="center">
  <b>简体中文（Android 版）</b> ·
  <a href="README_linux.MD">Linux 桌面版</a> ·
  <a href="README_en.MD">English</a>（Linux） ·
  <a href="README_zh-tw.MD">繁體中文</a>（Linux）
</p>

# Bili Tablet

**把哔哩哔哩 PC 客户端搬到 Android 平板。**

不是网页版套壳，也不是把手机 App 等比放大——这个项目直接复用官方桌面客户端的
`render` 界面，在 Android WebView 里还原 PC 端的顶栏、左侧导航、四列卡片、
播放器和窗口交互。

[下载 APK](https://github.com/xlzhen-940218/bilibili-linux-android/releases) ·
[截图](#截图) · [实现原理](#实现原理) · [构建](#构建)

## 截图

<p align="center">
  <img src="./res/screenshots/android/home.webp" width="49%" alt="首页：单行顶栏、左侧导航、四列卡片" />
  <img src="./res/screenshots/android/player.webp" width="49%" alt="播放页：左侧视频、右侧简介与推荐" />
</p>
<p align="center">
  <img src="./res/screenshots/android/home-dark.webp" width="49%" alt="深色模式首页" />
  <img src="./res/screenshots/android/pip.webp" width="49%" alt="画中画：首页浏览时小窗继续播放" />
</p>

### 竖屏 / 手机

<p align="center">
  <img src="./res/screenshots/android/portrait/home-recommends.webp" width="24%" alt="竖屏首页推荐：底部导航、双列卡片" />
  <img src="./res/screenshots/android/portrait/home-live.webp" width="24%" alt="竖屏直播页" />
  <img src="./res/screenshots/android/portrait/home-hots.webp" width="24%" alt="竖屏热门页" />
  <img src="./res/screenshots/android/portrait/home-bangumi.webp" width="24%" alt="竖屏追番页：三列卡片" />
</p>
<p align="center">
  <img src="./res/screenshots/android/portrait/home-pgc.webp" width="24%" alt="竖屏影视页：三列卡片" />
  <img src="./res/screenshots/android/portrait/selected.webp" width="24%" alt="竖屏精选页：上下滑动切换视频" />
  <img src="./res/screenshots/android/portrait/dynamic.webp" width="24%" alt="竖屏动态页：关注者直播横向条" />
  <img src="./res/screenshots/android/portrait/mine-history.webp" width="24%" alt="竖屏我的：历史记录双列" />
</p>
<p align="center">
  <img src="./res/screenshots/android/portrait/mine-favorite.webp" width="24%" alt="竖屏我的-收藏" />
  <img src="./res/screenshots/android/portrait/mine-download.webp" width="24%" alt="竖屏我的-离线缓存" />
  <img src="./res/screenshots/android/portrait/space.webp" width="24%" alt="竖屏个人空间" />
  <img src="./res/screenshots/android/portrait/settings.webp" width="24%" alt="竖屏设置页" />
</p>
<p align="center">
  <img src="./res/screenshots/android/portrait/inbox.webp" width="24%" alt="竖屏收件箱：全屏消息面板" />
  <img src="./res/screenshots/android/portrait/more.webp" width="24%" alt="竖屏更多菜单：空间 / 投稿 / 消息 / 主题 / 设置" />
  <img src="./res/screenshots/android/portrait/player.webp" width="24%" alt="竖屏播放页：上 1/3 播放器 + 下 2/3 简介评论面板" />
</p>

## 为什么做这个

Android 平板上的哔哩哔哩 HD 版，本质是手机 UI 放大：

- 顶部大搜索栏 + 巨型轮播，首屏只有 1 个推荐和 4 个矮卡片；
- 底部手机 tab 栏占掉一块屏幕；
- 没有左侧导航、没有多列信息密度、没有 hover / 右键 / 分屏。

PC 客户端是另一套信息架构：左侧竖排导航、顶部频道栏、四列卡片网格、
视频页左视频右推荐。这个项目把 PC 客户端的 `render` 页面直接搬进 Android，
让 11 寸平板得到接近桌面的浏览体验。

## 特性

### 桌面级界面

- 官方 render 页面：单行顶栏、直播 / 推荐 / 热门 / 追番 / 影视、
  左侧导航（首页 / 精选 / 动态 / 我的）、四列视频卡片；
- 播放页：左侧视频 + 右侧简介 / 评论 / UP 主 / 推荐，纯黑沉浸背景无白边；
- 个人空间与动态：支持关注人动态流、全部动态、投稿视频、合集和系列；
- 深色模式：浅色 / 深色 / 跟随系统，切换立即生效，重启后保持。

### 完整功能

- **登录**：官方 passport 登录页，二维码 / 账号密码 / 短信，Cookie 与主界面及原生代理共享；
  登录态对齐 PC 客户端：登录时拦截 passport 接口拿到 `refresh_token` 并落盘，
  启动时恢复 Cookie，并按客户端的票据续期流程定期续期，避免「今天登录、明天就掉线」；
- **播放器**：官方 nano 播放核心，视频、弹幕、字幕、倍速、选集、全屏，纯黑背景沉浸体验；
- **播放页**：和首页在同一任务里，单实例复用（切换视频只换内容）；
  关闭播放页回首页不刷新，不会在最近任务里堆出多个窗口；
- **播放页手势**：画面左半区上下滑调屏幕亮度、右半区上下滑调媒体音量；
  左右滑动快进 / 快退（5~60 秒，跟滑动距离相关）；长按画面临时 2.0 倍速、松手恢复；
  触屏交互时画面单击显示 / 隐藏播放控制条（播放中数秒后自动收起），
  双击切换播放/暂停（防止误触，鼠标单击保持原行为）；
  控制条按钮触摸命中区扩大（上下各扩 16px），点画质 / 倍速 / 设置等按钮
  打开二级菜单后控制条不再自动收起，菜单可正常操作；
  横屏时评论区右滑收起、收起后在屏幕右侧 1/4 区域左滑展开；
  长按倍速不会弹出播放器的右键菜单；
  手势只在视频画面内生效，播放器按钮和右侧评论 / 推荐区照常操作；
- **手势提示动效**：调亮度时画面中央的小太阳持续转圈并带亮度弧线，
  调音量时扬声器声波随音量变化，快进/快退与长按倍速在手指位置弹出半透明圆角气泡
  （「前进中 15 秒…」「倍速 2.0x 播放中…」），松手淡出；
- **播放进度记忆**：看到一半退出，下次打开同一个视频自动从上次位置继续；
  按视频 / 分P 分别记录，看完整部后自动清除，开头几秒退出不会覆盖已有记录；
- **直播间**：首页直播卡片打开独立直播间窗口，加载官方桌面端直播间页面
  （标题栏 / 播放器 / 聊天区 / 礼物栏），和 PC 客户端一致；
  同一时间只保留一个直播间窗口，切换房间时复用当前窗口；
- **窗口按钮**：首页最小化回桌面 / 全屏无响应 / 关闭退出；
  播放页最小化回桌面 / 全屏切换进 PiP / 关闭回首页；
  直播间「回到主界面」/ 前进后退 / 最小化（进 PiP）/ 关闭；
- **画中画**：播放页、迷你播放器或直播间按 Home 进入 Android 系统 PiP，小窗继续播放；
  直播间的小窗只显示播放器并铺满，不带标题栏、聊天和礼物栏；
- **媒体通知**：封面、标题、UP 主/简介、进度条、播放/暂停，MediaSession 同步状态；
  直播间通知显示房间标题与主播；点击通知回到对应页面，页面关闭时通知自动撤销；
- **离线缓存与下载**：
  - 视频播放页支持按清晰度（1080P、720P、480P 等）加入离线缓存；
  - 下载过程中在系统通知栏实时展示下载进度（百分比、已下载大小 / 总大小），界面同步刷新；
  - 下载完成后在通知栏弹出提示，点击可通过 `FileProvider` 直接调用外部系统播放器播放本地视频文件；
  - 首页「我的 -> 离线缓存」完整支持「已缓存视频」和「正在缓存」任务管理，带视频封面、时长、UP 主与体积；
  - 启动时自动扫描本地离线目录（默认 `/sdcard/Download/Bilibili/`），已有视频直接同步展示；
  - 支持在设置页面中自定义离线缓存存储目录（基于 Android SAF 存储框架）或一键恢复默认路径；
- **设置**：启动项、离线下载路径、播放、消息等配置持久化；
- **其他**：返回键导航优化、非 http(s) 协议处理、自适应图标。

### 大屏与平板

- 横屏与竖屏都做了适配：竖屏下左侧导航变为底部导航栏，头像 / 投稿 / 消息 / 主题 / 设置收进「更多」菜单；
- 竖屏播放页：顶部 1/3 播放器 + 下方 2/3 简介 / 评论面板（tab 切换、评论、合集、推荐照常滚动）；
- 首页推荐 / 直播卡片按内容区实际宽度自适应列数（2~6 列）：
  横屏四列，竖屏或窄窗口下自动减列，不会把卡片挤成一条；
- 11 寸及以上平板体验最佳；
- 手机窄屏会自动退回移动布局，避免桌面布局被压到不可读。

## 下载

**https://github.com/xlzhen-940218/bilibili-linux-android/releases**

- Android 8.0+（minSdk 26）；
- 首次启动请允许通知权限（Android 13+），用于播放页媒体通知和离线下载进度；
- 侧载安装，不需要 root。

## 实现原理

项目没有重写客户端，而是复用官方桌面客户端的 Web 前端：

1. 从本机官方 Windows 客户端
   `C:\Program Files\bilibili\resources\app.asar` 提取 `render/`（Vue 应用，26.7 MB）；
2. WebView 加载 `https://bilipc.bilibili.com/index.html`，
   `shouldInterceptRequest` 把该域映射到 `assets/render/`；
3. 注入 `bridge.js`，复刻 Electron preload 的 `window.biliBridgePc`，
   补齐 `app/getInitInfo`、`system/getPlayerInfo`、`auth/getUserInfo`、`download/*` 等核心接口；
4. 原生代理 `api.bilibili.com` / `app.bilibili.com` / `api.vc.bilibili.com` 的 GET 请求，
   带 Cookie / Referer，回显 `Origin` 并补 CORS 头
   （WebView 跨域，不能像 Electron 主进程那样直接放行）；
   并按需改写部分接口：空间投稿接口升级为 wbi 签名 + 风控指纹参数（旧路径会被 -799 风控拒绝）、
   本地有观看记录时抹掉 playurl 的服务端续播进度；
5. Android 侧接管登录 Activity、播放器 / 直播间窗口与通知、系统 PiP、离线下载管理器与任务存储、主题和设置持久化。

### 目录

```
android/
├── app/src/main/
│   ├── assets/
│   │   ├── bridge.js              # biliBridgePc polyfill（IPC、配置、下载桥接）
│   │   └── render/                # 官方客户端 render 资源
│   ├── java/com/xlzhen/bilitablet/
│   │   ├── BiliWebActivity.kt     # WebView 基类：请求拦截、代理、PiP、主题、JS 桥
│   │   ├── MainActivity.kt        # 首页：独立任务，关闭退出软件
│   │   ├── PlayerActivity.kt      # 播放页：单实例复用、PiP、触摸手势、播放进度记忆
│   │   ├── PlayerGestureHud.kt    # 手势提示层：旋转小太阳 / 扬声器声波 / 半透明气泡
│   │   ├── PlaybackProgressStore.kt # 播放进度本地记忆（按视频 / 分P）
│   │   ├── LiveRoomActivity.kt    # 直播间：官方桌面端直播间页、单实例复用、PiP、播放通知
│   │   ├── LoginActivity.kt       # 官方 passport 登录 + 拦截登录接口取 refresh_token
│   │   ├── LoginSessionManager.kt # 登录态判定、Cookie 恢复、票据自动续期
│   │   ├── AuthCookieStore.kt     # 登录 Cookie / refresh_token 持久化
│   │   ├── BiliPassportApi.kt     # passport 票据相关接口
│   │   ├── BiliCrypto.kt          # 票据 AES-256-GCM 加解密
│   │   ├── DownloadHelper.kt      # 视频流式下载、通知栏实时进度、调起本地播放器
│   │   ├── DownloadTaskStore.kt   # 离线缓存任务持久化、本地视频目录扫描与管理
│   │   ├── PlaybackNotification.kt
│   │   ├── PlaybackController.kt
│   │   ├── PlaybackActionReceiver.kt
│   │   ├── ThemePrefs.kt
│   │   └── SettingsStore.kt       # 设置项持久化与 SAF 目录管理
│   └── res/
│       ├── xml/file_paths.xml     # FileProvider 路径配置
│       └── ...                    # 自适应图标、多尺寸 WebP
└── gradle/                        # Gradle 9.6.0 wrapper
```

## 构建

要求：JDK 17、Android SDK Platform 35。

```bash
cd android
export JAVA_HOME=/path/to/jdk17
./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

> 工程当前使用 AGP 9.4.0 / Kotlin 2.2.10 / Gradle 9.6.0。

## 已验证

在 Pixel 6（Android 17）和 11 寸 Android 平板（HyperOS / Android 16）上验证：

- 首页渲染出客户端原生顶栏、左侧竖排导航、四列卡片和真实推荐数据；
- 首页点击视频只打开一个播放页，连续打开多个视频 / 直播间也只会复用同一个窗口，
  最近任务里不会堆出重复条目；
- 首页直播卡片打开独立直播间窗口，官方桌面端直播间的标题栏、播放器、聊天区和礼物栏正常；
- 直播间按 Home 进入系统 PiP，小窗只显示播放器且铺满（无黑边、无聊天区）；
  展开回全屏后页面仍是 100% 比例，右上角最小化 / 窗口 / 关闭按钮与底部礼物栏完整可见，
  画面不会放大、也不会被手指拖动；
- 真实账号登录后，头像、昵称、等级、大会员、动态/关注/粉丝、历史记录正常；
- 个人空间「动态」和「投稿」正常加载真实内容，关注人动态列表正常刷新展示；
- 播放页视频、字幕、评论、推荐正常，播放器采用纯黑背景，可回到主界面；
- 播放页手势正常：左半画面上下滑亮度 0.12↔0.62、右半画面上下滑音量 2↔17，
  左右滑动快进 / 快退约 15 秒；长按 1 秒倍速变 2.0x（播放器倍速菜单同步高亮 2.0x），松手恢复 1.0x；
  提示层的转圈小太阳、扬声器声波和半透明气泡正常显示并在松手后淡出；
- 播放进度记忆正常：看到 300 秒退出，重新打开从 305 秒继续；拖到结尾看完后记录清除、下次从头播放；
- 离线缓存下载功能正常：选择清晰度加入下载、通知栏实时显示进度条与体积；下载完成后点击通知直接调起本地播放器播放；首页「我的 -> 离线缓存」正常展示已下载和正在缓存视频；
- 播放页按 Home 或迷你播放器按钮进入系统 PiP，关闭按钮可退出并回首页；
- 媒体通知包含封面、标题、UP 主/简介、进度和播放/暂停，状态与视频同步；
  直播间通知显示房间标题、主播与封面，通知栏暂停 / 播放能控制直播声音；
  播放页、直播间关闭后对应的媒体通知会自动撤销；
- 深色模式切换立即生效，重启后保持；设置页各配置项与离线下载目录选择重启后保持。

## 已知限制

- POST 请求（点赞、投币、评论等）未代理：`shouldInterceptRequest` 拿不到 POST body；
  登录页在 `passport.bilibili.com` 同域内完成，不经过该代理，因此登录本身不受影响；
- 空间页动态/投稿、评论详情依赖对官方 render JS 的本地补丁：
  `Space.92980501.js`、`AllFeedFragment.c4785211.js`、`index.75356589.js`
  （APP_VERSION 兜底、评论详情改用 `reload` 重置状态）；客户端资源更新后需要重新打；
  官方每次更新都会重算 chunk 文件名里的内容哈希，打补丁前需先按内容定位新文件，
  且文件名变化后 `bridge.js` 里的 `APP_VERSION` 也要同步为新客户端版本；
- 系统 PiP 小窗里页面按钮不可点击（Android 限制），只能使用系统提供的关闭/全屏；
- 播放进度只存在本机，不随 B 站账号同步（换设备或重装后不保留）；
- 开机自启、托盘行为等桌面能力在 Android 上尚未支持。

## 更新记录

### 1.0.5（2026-12-01）

**新增**

- 播放页移动端触摸手势：左半画面上下滑调屏幕亮度、右半画面上下滑调媒体音量，
  左右滑动快进 / 快退（5~60 秒，滑动越远跳得越多），长按画面临时 2.0 倍速、松手恢复；
  手势只在视频画面内生效，页面按钮、右侧评论和推荐区照常操作；
- 手势提示动效：调亮度时画面中央的小太阳持续转圈并带亮度弧线，调音量时扬声器声波随音量变化，
  快进 / 快退与长按倍速在手指位置弹出半透明圆角气泡
  （「前进中 15 秒…」「倍速 2.0x 播放中…」），松手淡出；
- 播放进度记忆：观看位置每 5 秒、暂停、退出时保存到本地，下次打开同一视频自动续播；
  按视频 / 分P 分别记录，看完整部后自动清除，开头 5 秒内退出不会覆盖已有记录；
- 竖屏适配：左侧导航变为底部导航栏（首页 / 精选 / 动态 / 我的 / 更多），
  头像、投稿、消息、主题、设置收进「更多」悬浮菜单；顶栏搜索框收成左上角圆形按钮，
  点击展开输入，隐藏桌面 logo 与窗口按钮；
- 竖屏首页：推荐 / 直播双列、热门双列、追番 / 影视三列；精选页支持上下滑动切换视频，
  与播放器亮度 / 音量手势隔离，离开页面自动挂起播放器、返回后继续播放；
- 竖屏动态 / 我的 / 个人空间 / 设置 / 收件箱：关注者直播改为顶部横向条，动态卡片占满宽度；
  我的头部与数据横排、收藏和离线缓存网格两列；空间头部纵向排列；设置页去掉右侧目录留白；
  收件箱面板铺满全屏，消息列表和会话详情正常点击。

**修复**

- 播放器启动会重载一次播放源，刚 seek 的续播位置会被冲掉，并可能用 0 附近的进度
  覆盖已存记录：续播增加 12 秒重试窗口，且在续播落地前不写入进度；
- 续播 key 曾包含取整后的时长（播放器启动先报 590 秒、稳定后 588.8 秒），导致同一视频
  对不上记录：key 改为 bvid/aid + 分P；
- 离开精选页后播放器遮罩仍盖在其他页面上，导致动态 / 我的等页面黑屏：
  已失活的精选页改为仅在非精选路由隐藏；
- 竖屏收件箱的空遮罩层拦截触摸、消息列表点不动：移除全屏遮罩，保留面板自身可点击；
- 竖屏下部分页面仍按桌面固定宽度渲染（历史 / 收藏卡片、空间动态、设置项等）导致内容被裁切：
  按路由挂载对应的竖屏样式。

### 1.0.4（2026-11-26）

**新增**

- 独立直播间窗口：首页直播卡片（或侧边「直播间」）打开官方桌面端直播间页面
  `live.bilibili.com/desktop/<房间号>`，带标题栏、播放器、聊天区和礼物栏；
  同一时间只保留一个直播间，切换房间复用当前窗口；
- 直播间媒体通知：房间标题、主播、封面、播放 / 暂停同步到通知栏，点击通知回到直播间；
- 直播间画中画：按 Home 进入系统 PiP，小窗只显示播放器并铺满
  （隐藏标题栏、聊天区、礼物栏和主播信息）；
- 首页推荐 / 直播卡片按内容区宽度自适应列数（2~6 列），竖屏和窄窗口不再被挤成一条。

**修复**

- 直播间从画中画展开回全屏后页面被放大到约 109%（`visualViewport.scale ≈ 1.0937`）：
  画面以左上角为原点、可用手指拖动，右上角窗口按钮和底部约 10% 内容被裁掉；
  现在退出画中画会把内核页面缩放复位到 100%；
- 直播间画中画只显示上半部分、下半是纯黑：隐藏礼物栏后仍占着一行网格高度，
  改为单行网格让播放器真正铺满小窗；
- 直播间画中画往返后布局错乱：进小窗前保存播放器容器的内联样式，退出时还原并触发 resize；
- 播放页退出（直接结束 Activity）后媒体通知不消失：Activity 销毁时兜底撤销自己的通知；
- 不断打开视频 / 直播间会在最近任务里堆出多份窗口预览：取消 `NEW_TASK` / 独立任务亲和，
  播放页和直播间改为同一任务内单实例复用；
- 首页渲染空白：`system/isWin` 误对所有页面返回 true，导致 render 进入 Windows 分支
  读取桌面接口失败；改为只在直播间域名返回 true，并补齐 `system/getFontsInfo` 等接口。

## 声明

- 非官方项目，与哔哩哔哩无任何关联；
- `render/` 资源版权归哔哩哔哩，仅供个人学习与自用；
- 请勿用于商业分发或上架应用商店。

## 致谢

- [bilibili-linux](https://github.com/msojocs/bilibili-linux)：本项目的思路来源；
- 哔哩哔哩官方桌面客户端：render 界面与播放器核心。
