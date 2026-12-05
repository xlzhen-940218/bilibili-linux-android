/*
 * Bili Tablet — 官方 render 页面的 bridge polyfill。
 *
 * 官方客户端通过 Electron preload 注入 window.biliBridgePc；这里用纯 JS
 * 复刻 render 启动所需的同步/异步接口。返回值类型要和官方封装保持一致：
 *  - app/getInitInfo、system/getPlayerInfo 走 JSON.parse，返回 JSON 字符串；
 *  - auth/getUserInfo 直接当对象用，返回对象；
 *  - 其余未实现的接口返回 null，并在 console 里留痕。
 */
(function () {
    'use strict';

    if (window.__biliTabletBridge) {
        return;
    }
    window.__biliTabletBridge = true;

    // 播放页：屏蔽播放器区域的长按 / 右键菜单。
    // 触屏上长按画面是原生 2.0 倍速手势，WebView 会把长按转成 contextmenu 事件，
    // 官方播放器监听后弹出「复制视频地址/视频统计信息」菜单。播放器核心注册
    // 监听的时机不可控，这里必须在文档启动阶段就挂 window/document 两级捕获，
    // 才能保证比播放器核心的监听先执行。
    if (location.pathname.indexOf('player.html') >= 0) {
        var blockPlayerContextMenu = function (e) {
            var t = e.target;
            if (t && t.closest && t.closest('.app_video, .bpx-player-container')) {
                e.preventDefault();
                e.stopImmediatePropagation();
            }
        };
        try {
            window.addEventListener('contextmenu', blockPlayerContextMenu, true);
        } catch (e) { /* ignore */ }
        try {
            document.addEventListener('contextmenu', blockPlayerContextMenu, true);
        } catch (e) { /* ignore */ }
    }

    // 记录用户是否真的点击过页面：window/close 在播放页初始化时也会被调用，
    // 不能无条件跳回首页，否则 player.html 一加载就被带回去。
    window.__biliUserInteracted = false;
    try {
        document.addEventListener('click', function () {
            window.__biliUserInteracted = true;
        }, true);
    } catch (e) {
        /* ignore */
    }

    // 直播卡片是 <a target="_blank" href="//live.bilibili.com/房间号">，
    // WebView 里不支持多窗口，直接拦截点击交给原生直播间，避免首页自己跳走。
    try {
        document.addEventListener('click', function (ev) {
            var node = ev.target;
            if (!node || !node.closest) {
                return;
            }
            var link = node.closest('a[href]');
            if (!link) {
                return;
            }
            var href = link.getAttribute('href') || '';
            var match = href.match(/^(?:https?:)?\/\/live\.bilibili\.com\/(\d+)/);
            if (!match) {
                return;
            }
            ev.preventDefault();
            ev.stopPropagation();
            if (window.AndroidBridge && typeof window.AndroidBridge.openLiveRoom === 'function') {
                window.AndroidBridge.openLiveRoom(match[1]);
            }
        }, true);
    } catch (e) {
        /* ignore */
    }

    (function injectStyles() {
        var style = document.createElement('style');
        style.id = 'bili-tablet-custom-style';
        style.textContent = [
            'html.bili_dark, html.bili_dark body, html.bili_dark #app { background-color: #17181A !important; }',
            '.app_video, .app_video--player, .bpx-player-container, .bpx-player-video-wrap, .bpx-player-video-area, video { background-color: #000000 !important; }',
            '.bpx-player-container[data-screen=full], .bpx-player-container[data-screen=web], .bpx-player-container[data-screen=mini] { background-color: #000000 !important; }'
        ].join('\n');
        var head = document.head || document.getElementsByTagName('head')[0];
        if (head) {
            head.appendChild(style);
        } else {
            document.addEventListener('DOMContentLoaded', function () {
                var h = document.head || document.getElementsByTagName('head')[0];
                h && h.appendChild(style);
            });
        }
    })();

    // 首页推荐、直播页的卡片在桌面上写死为 col_3（4 列），在平板/手机上会挤成一条。
    // 这里按内容区的实际宽度动态计算列数，写入 --bili-tablet-cols 供下面的样式使用。
    (function layoutColumns() {
        var style = document.createElement('style');
        style.id = 'bili-tablet-grid-style';
        style.textContent = [
            '.home_recommends .row > [class*="col_3"], .home_live .row > [class*="col_3"] {',
            'flex: 0 0 calc(100% / var(--bili-tablet-cols, 4)) !important;',
            'max-width: calc(100% / var(--bili-tablet-cols, 4)) !important;',
            '}'
        ].join('\n');

        function update() {
            var row = document.querySelector('.home_recommends .row') ||
                document.querySelector('.home_live .row');
            if (!row || !row.clientWidth) {
                return;
            }
            // 220px 是卡片（封面 + 标题）比较舒适的最小宽度。
            var cols = Math.floor(row.clientWidth / 220);
            cols = Math.max(2, Math.min(6, cols));
            if (window.__biliTabletCols !== cols) {
                window.__biliTabletCols = cols;
                document.documentElement.style.setProperty('--bili-tablet-cols', String(cols));
            }
        }

        // 路由切换后由 syncRoute 调用；不再用 MutationObserver 监听整棵 DOM，
        // 否则页面每次批量更新都会在回调里读 clientWidth，触发同步重排。
        window.__biliTabletUpdateCols = update;

        function mount() {
            (document.head || document.documentElement).appendChild(style);
            update();
            window.addEventListener('resize', update);
            if (window.ResizeObserver) {
                try {
                    new ResizeObserver(update).observe(document.documentElement);
                } catch (e) {
                    /* ignore */
                }
            }
        }

        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', mount);
        } else {
            mount();
        }
    })();

    // 竖屏（平板/手机）改造：
    // 左侧菜单移到底部导航栏，头像/投稿/消息/主题/设置收进「更多」悬浮菜单；
    // 顶部搜索框收成圆形搜索按钮（点击展开输入），隐藏桌面窗口按钮。
    (function portraitShell() {
        var style = document.createElement('style');
        style.id = 'bili-tablet-portrait-style';
        style.textContent = [
            '@media (orientation: portrait) {',
            // 左侧栏 → 底部导航
            '.app_layout--sidebar { position: fixed !important; left: 0; right: 0; bottom: 0;' +
                'width: 100% !important; height: 58px !important; padding: 0 20vw 0 0 !important;' +
                'background: var(--bg2, #101011) !important; border-top: 1px solid rgba(128,128,128,.2);' +
                'z-index: 900; box-sizing: border-box; }',
            '.app_sidebar { flex-direction: row !important; align-items: stretch !important;' +
                'height: 100% !important; padding: 0 !important; }',
            '.app_sidebar--pages { flex: 1 1 0 !important; min-width: 0; height: 100% !important; }',
            '.app_sidebar--pages-back { display: none !important; }',
            '.app_sidebar--pages-wrap { display: flex !important; flex-direction: row !important;' +
                'height: 100% !important; margin: 0 !important; padding: 0 !important; }',
            '.app_sidebar--pages-wrap > li { flex: 1 1 0 !important; width: auto !important;' +
                'height: 100% !important; margin: 0 !important; }',
            '.app_sidebar--pages-wrap > li > a { display: flex !important; flex-direction: column !important;' +
                'align-items: center !important; justify-content: center !important; gap: 2px;' +
                'height: 100% !important; width: 100% !important; }',
            '.app_sidebar--pages-wrap svg { width: 22px !important; height: 22px !important; }',
            '.app_layout--content { width: 100% !important; padding-bottom: 58px !important; box-sizing: border-box; }',
            // 「更多」按钮（右上角 20% 宽度，和 4 个导航项并排）
            '#tbl-more-btn { position: fixed; right: 0; bottom: 0; width: 20vw; height: 58px;' +
                'display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px;' +
                'color: var(--text2, #A2A7AE); font-size: 11px; z-index: 901; cursor: pointer; }',
            '#tbl-more-btn svg { display: block; }',
            'html.tbl-more-open #tbl-more-btn { color: var(--brand_blue, #0087BD); }',
            // 「更多」悬浮菜单：复用侧栏原有的设置列表
            '.app_sidebar--settings { display: none !important; }',
            'html.tbl-more-open .app_sidebar--settings { display: flex !important; flex-direction: column !important;' +
                'position: fixed !important; left: auto !important; top: auto !important; right: 8px !important;' +
                'bottom: 66px !important; width: 150px !important; height: auto !important;' +
                'margin: 0 !important; padding: 6px !important; background: var(--bg1, #17181A) !important;' +
                'border-radius: 14px; box-shadow: 0 10px 30px rgba(0,0,0,.45); z-index: 1001; box-sizing: border-box; }',
            'html.tbl-more-open .app_sidebar--settings > li { display: flex !important; flex-direction: row !important;' +
                'align-items: center !important; gap: 10px; width: 100% !important; height: 42px !important;' +
                'padding: 0 12px !important; margin: 0 !important; border-radius: 9px; box-sizing: border-box; }',
            'html.tbl-more-open .app_sidebar--settings > li::after { content: attr(title); font-size: 13px;' +
                'color: var(--text1, #E7E9EB); }',
            'html.tbl-more-open .app_sidebar--settings > li svg { width: 20px !important; height: 20px !important; }',
            // 顶栏：隐藏 logo 和窗口按钮，搜索框收成圆形按钮
            '.app_header--left { display: none !important; }',
            '.app_header--right-divider, .app_header--right-btns { display: none !important; }',
            '.app_header--wrapper { padding: 0 8px !important; }',
            '.header_search { position: fixed !important; left: 10px !important; top: 19px !important;' +
                'width: 36px !important; height: 36px !important; z-index: 993; }',
            '.header_search--bg { display: none !important; }',
            '.header_search--input { position: absolute !important; left: 0 !important; top: 0 !important;' +
                'width: 36px !important; height: 36px !important;' +
                'background: var(--graph_bg_thick, #2F3134) !important; border-radius: 18px !important;' +
                'transition: width .18s ease; }',
            '.header_search--ipt { padding: 0 !important; height: 36px !important; width: 100% !important; }',
            '.header_search--input input { display: block !important; width: 0 !important; opacity: 0 !important;' +
                'padding: 0 !important; border: none !important; background: transparent !important;' +
                'height: 36px !important; line-height: 36px !important; font-size: 14px !important;' +
                'color: var(--text1, #E7E9EB) !important; }',
            '.header_search--input:focus-within { width: calc(100vw - 20px) !important; }',
            '.header_search--input:focus-within input { width: calc(100% - 44px) !important; opacity: 1 !important;' +
                'padding: 0 0 0 36px !important; }',
            '.search-icon { position: absolute !important; left: 0 !important; top: 0 !important; right: auto !important;' +
                'width: 100% !important; height: 36px !important; display: flex !important;' +
                'align-items: center !important; justify-content: center !important;' +
                // 原图标带 p_center_y 的 translateY(-50%)，会和定位叠加导致偏上
                'transform: none !important; margin: 0 !important; }',
            '.header_search--input:focus-within .search-icon { width: 36px !important; }',
            // 顶部频道标签让出搜索按钮的位置，超宽时可横向滚动
            '.header_slot { left: 54px !important; right: 10px !important;' +
                'width: calc(100vw - 64px) !important;' +
                'overflow-x: auto !important; overflow-y: hidden !important; }',
            '.header_slot::-webkit-scrollbar { display: none; }',
            // 热门页：桌面端左右各留 40px，竖屏收窄成 12px，卡片改成两列
            'html.tbl-route-hots .i_wrapper { padding: 0 12px !important; }',
            'html.tbl-route-hots .home_hots--tabs { left: 12px !important; right: 12px !important; }',
            // 列宽由 flex-basis 和 max-width 同时限定，两个都要覆盖
            'html.tbl-route-hots .home_hots_all--video { flex: 0 0 50% !important; max-width: 50% !important; }',
            // 追番 / 影视页：海报卡从一屏 6 个改成 3 个
            'html.tbl-route-pgc .i_wrapper { padding: 0 12px !important; }',
            'html.tbl-route-pgc .row.gutter_md > .col_2,' +
                'html.tbl-route-pgc .row.gutter_md > .col_3 {' +
                'flex: 0 0 33.3333% !important; max-width: 33.3333% !important; }',
            // 动态页：左侧 260px 的 UP 主列表改成顶部横向滑动条，动态卡占满屏宽
            'html.tbl-route-dynamic .i_wrapper { padding: 0 12px !important; }',
            'html.tbl-route-dynamic .app_dynamic--content { flex-direction: column !important; }',
            'html.tbl-route-dynamic .app_dynamic--content-aside {' +
                'width: 100% !important; height: 60px !important; max-height: 60px !important;' +
                'min-height: 60px !important; flex: 0 0 60px !important;' +
                'border-right: none !important; overflow: hidden !important;' +
                'border-bottom: 1px solid var(--line_light) !important; }',
            'html.tbl-route-dynamic .app_dynamic--content-aside .up_list {' +
                'display: flex !important; flex-direction: row !important; align-items: center;' +
                'height: 60px !important; padding: 6px 8px !important; box-sizing: border-box;' +
                'overflow-x: auto !important; overflow-y: hidden !important; }',
            'html.tbl-route-dynamic .up_list--item {' +
                'width: auto !important; height: 48px !important; flex: 0 0 auto !important;' +
                'padding: 0 10px !important; box-sizing: border-box; }',
            'html.tbl-route-dynamic .up_list--item--title {' +
                'max-width: 72px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
            'html.tbl-route-dynamic .up_list::-webkit-scrollbar { display: none; }',
            'html.tbl-route-dynamic .app_dynamic--content--main {' +
                'width: 100% !important; height: auto !important;' +
                'flex: 1 1 0 !important; min-height: 0; }',
            'html.tbl-route-dynamic .feed_fragment--wrapper {' +
                'display: flex !important; flex-direction: column !important;' +
                'align-items: stretch !important; max-width: none !important;' +
                'padding: 8px 12px !important; box-sizing: border-box; }',
            'html.tbl-route-dynamic .feed_fragment--inner {' +
                'width: 100% !important; min-height: 0 !important; align-items: stretch !important; }',
            'html.tbl-route-dynamic .feed_fragment--anchor { display: none !important; }',
            'html.tbl-route-dynamic .dynamic_card,' +
                'html.tbl-route-dynamic .dynamic_feed_fragment--login {' +
                'width: 100% !important; max-width: 100% !important; }',
            // 关注者直播：桌面端是右侧 sticky 栏，放在动态流后面会被整条流顶到最底部。
            // 竖屏改成动态流顶部的一条横向头像列表。
            'html.tbl-route-dynamic .dynamic_live {' +
                'order: -1; position: static !important; width: 100% !important;' +
                'min-width: 0 !important; padding: 0 0 6px !important; }',
            'html.tbl-route-dynamic .dynamic_live--inner {' +
                'width: 100% !important; height: auto !important;' +
                'display: flex !important; flex-direction: column; }',
            'html.tbl-route-dynamic .dynamic_live--item {' +
                'width: auto !important; padding: 2px 0 6px !important;' +
                'display: flex; align-items: center; }',
            'html.tbl-route-dynamic .dynamic_live--ups {' +
                'display: flex !important; flex-direction: row !important;' +
                'overflow-x: auto !important; overflow-y: hidden !important;' +
                'height: auto !important; padding: 2px 0 4px !important; }',
            'html.tbl-route-dynamic .dynamic_live--ups .dynamic_live--item {' +
                'flex: 0 0 auto !important; width: 74px !important; padding: 0 !important; }',
            'html.tbl-route-dynamic .dynamic_live_item { width: 100% !important; }',
            'html.tbl-route-dynamic .dynamic_live--ups::-webkit-scrollbar { display: none; }',
            // 动态-视频 tab：卡片从 4 列改成 2 列
            'html.tbl-route-dynamic .row.gutter_md > .home_hots_all--video {' +
                'flex: 0 0 50% !important; max-width: 50% !important; }',
            // 我的页：资料卡纵向排列，会员横幅改成通栏，收藏/历史/稍后再看的网格改两列
            'html.tbl-route-mine .i_wrapper { padding: 0 12px !important; }',
            'html.tbl-route-mine .mine { height: auto !important; flex-direction: column !important; }',
            'html.tbl-route-mine .mine-left {' +
                'padding: 16px 16px 72px !important; position: relative; }',
            // 竖屏下 .mine-content 在 flex 行里会被挤成 0 宽，显式给宽度，保证昵称/等级能显示
            'html.tbl-route-mine .mine-left .mine-content {' +
                'width: calc(100% - 80px) !important; flex: 0 0 auto !important; }',
            // 动态/关注/粉丝在资料卡底部单独占一行，避免 330px 的固定宽度被裁掉
            'html.tbl-route-mine .mine-data {' +
                'position: absolute !important; left: 16px !important; right: 16px !important;' +
                'bottom: 12px !important; width: auto !important;' +
                'justify-content: space-between; }',
            'html.tbl-route-mine .mine-data .space { margin-left: auto !important; }',
            'html.tbl-route-mine .mine-right {' +
                'width: 100% !important; flex-basis: auto !important; height: 64px !important;' +
                'margin-top: 8px; }',
            'html.tbl-route-mine .mine-right .big { display: none !important; }',
            'html.tbl-route-mine .mine-right .r1 { margin-top: 12px !important; }',
            'html.tbl-route-mine .mine-nav { margin-top: 8px !important; }',
            'html.tbl-route-mine .mine-nav-wp { overflow-x: auto !important; }',
            'html.tbl-route-mine .mine-nav-tabs { margin-right: 0 !important; }',
            'html.tbl-route-mine .row.gutter_md > .col_2,' +
                'html.tbl-route-mine .row.gutter_md > .col_3 {' +
                'flex: 0 0 50% !important; max-width: 50% !important; }',
            'html.tbl-route-mine .container.i_wrapper { padding: 0 12px !important; }',
            'html.tbl-route-mine .md-header { padding: 0 !important; }',
            'html.tbl-route-mine .container .clear-history-option { right: 0 !important; }',
            'html.tbl-route-mine .container .search-result-count { padding-left: 0 !important; }',
            'html.tbl-route-mine .h-content .t-label {' +
                'margin-left: -12px !important; margin-right: -12px !important;' +
                'padding-left: 12px !important; padding-right: 12px !important; }',
            // 我的收藏：左侧筛选项改成顶部横向滑动条，操作按钮单独一行
            'html.tbl-route-mine .mine_favorite--header {' +
                'flex-direction: column !important; height: auto !important;' +
                'align-items: stretch !important; row-gap: 8px; }',
            'html.tbl-route-mine .mine_favorite--header--left {' +
                'width: 100% !important; flex-wrap: nowrap !important; overflow-x: auto; }',
            'html.tbl-route-mine .mine_favorite--header--left > * { flex: 0 0 auto; }',
            'html.tbl-route-mine .mine_favorite--header--right {' +
                'width: 100% !important; justify-content: flex-start !important; }',
            // 离线缓存：缓存/下载两个 tab 不再被右侧按钮挤成竖排文字
            'html.tbl-route-mine .mine-download .md-header {' +
                'height: auto !important; flex-wrap: wrap !important;' +
                'padding: 0 12px !important; row-gap: 6px; }',
            'html.tbl-route-mine .mine-download .dl-tabs { flex: 1 0 100% !important; }',
            'html.tbl-route-mine .mine-download .dl-tabs .tab {' +
                'flex: 0 0 auto !important; margin-right: 20px !important; white-space: nowrap; }',
            'html.tbl-route-mine .mine-download .md-header .options {' +
                'width: 100% !important; justify-content: flex-start !important; }',
            'html.tbl-route-mine .mine-download .tab-content {' +
                'padding-left: 12px !important; padding-right: 12px !important; }',
            // 个人空间：资料区纵向排列，动态流卡片从 595px 改成满屏宽
            'html.tbl-route-space .app_space--nav {' +
                'flex-direction: column !important; align-items: stretch !important;' +
                'padding: 0 16px 8px !important; }',
            'html.tbl-route-space .space_author { width: 100% !important; margin-right: 0 !important; }',
            'html.tbl-route-space .space_author > .flex_start { width: 100% !important; }',
            'html.tbl-route-space .space_author .flex_1.min_w_0 {' +
                'width: auto !important; flex: 1 1 auto !important; min-width: 0; }',
            'html.tbl-route-space .n-statistics {' +
                'width: 100% !important; margin-top: 4px; justify-content: flex-start; }',
            'html.tbl-route-space .space_tabs.mx_40 {' +
                'margin-left: 12px !important; margin-right: 12px !important; }',
            'html.tbl-route-space .app_space--content-tabs {' +
                'left: 0 !important; width: 100vw !important; }',
            'html.tbl-route-space .feed_fragment--wrapper {' +
                'display: block !important; max-width: none !important;' +
                'padding: 8px 12px !important; box-sizing: border-box; }',
            'html.tbl-route-space .feed_fragment--inner { width: 100% !important; }',
            'html.tbl-route-space .dynamic_card {' +
                'width: 100% !important; max-width: 100% !important; }',
            // 设置页：去掉桌面右侧 300px 的目录留白，目录本身在竖屏下隐藏
            'html.tbl-route-settings .i_wrapper { padding: 0 12px !important; }',
            'html.tbl-route-settings .settings_content--padding { padding-right: 0 !important; }',
            'html.tbl-route-settings .settings_catalog { display: none !important; }',
            'html.tbl-route-settings .download-input { width: 100% !important; }',
            // 收件箱弹窗：桌面是 452px 的悬浮面板，竖屏下铺满全屏
            '.message-panel-container {' +
                'left: 0 !important; top: 75px !important;' +
                'width: 100vw !important; height: calc(100vh - 75px) !important; }',
            '.message-panel-container .message-panel {' +
                'width: 100% !important; height: 100% !important; border-top: none !important; }',
            '.message-panel-gallery { left: 0 !important; top: 75px !important; }',
            '.message-home {' +
                'display: flex !important; flex-direction: column !important;' +
                'padding-top: 10px !important; height: 100% !important; box-sizing: border-box; }',
            '.message-home .header {' +
                'flex: 0 0 auto; margin: 0 16px !important; width: auto !important; }',
            '.message-home .nav-tabs {' +
                'flex: 0 0 auto; margin: 8px 16px 0 !important; width: auto !important; }',
            '.message-home .nav-tabs:after { margin-right: 16px; }',
            '.message-home .content {' +
                'flex: 1 1 auto !important; height: auto !important; min-height: 0; }',
            // 动态详情浮层同样按全屏处理
            '.dynamic_details_viewer {' +
                'left: 0 !important; top: 0 !important;' +
                'width: 100vw !important; height: 100vh !important; }',
            // 离开精选页后页面只是加了 deactive 类但并未隐藏，播放器会盖在其他页面上。
            // 精选页自身也常驻 deactive 类，所以只能在非精选路由时隐藏。
            'html:not(.tbl-route-selected) .app_selected--deactive { display: none !important; }',
            // 播放页竖屏：官方会进入 screen_mini + hide-right（视频铺满整屏、
            // 简介评论面板整个隐藏，画面只在中间一条）。改成顶部 1/3 播放器 +
            // 底部 2/3 面板，面板复用横屏右侧那套（简介 / 评论 tab）。
            // .screen_mini.show-right 会用 !important 把播放器行宽算掉 380px，
            // 所以这里统一用更高优先级的选择器。
            'html body .app_player .app_player--wrap .app_player--player { width: 100% !important; height: 33.33vh !important; flex: 0 0 auto !important; }',
            'html body .app_player .app_video { width: 100% !important; height: 100% !important; }',
            'html body .app_player .app_player--player-right { display: none !important; }',
            'html body .app_player .app_player--right { top: 33.33vh !important; bottom: 0 !important;' +
                'height: auto !important; width: 100% !important; }',
            'html body .app_player .app_player--right-body { display: block !important; left: 0 !important;' +
                'right: 0 !important; top: 0 !important; width: 100% !important; height: 100% !important; }',
            // 面板内容被 v-show 藏着（竖屏下官方 mini 状态强制隐藏，点按钮也翻不回）。
            // 只强制「面板级」元素：面板容器和简介/评论 tab 栏。简介区（ugc_right--area）
            // 和评论区的显隐跟随 tab 切换，不能动，否则两个 tab 会叠在一起。
            'html body .app_player--right .ugc_right, html body .app_player--right .ugc_right_default_panel,' +
                'html body .app_player--right .ugc-tabs { display: block !important; width: 100% !important; }',
            'html body .app_player--right .ogv_right, html body .app_player--right .ogv-tabs,' +
                'html body .app_player--right .ogv_right--body { display: none !important; }',
            'html.tbl-player-ogv body .app_player--right .ugc_right { display: none !important; }',
            'html.tbl-player-ogv body .app_player--right .ogv_right, html.tbl-player-ogv body .app_player--right .ogv-tabs,' +
                'html.tbl-player-ogv body .app_player--right .ogv_right--body { display: block !important; width: 100% !important; }',
            '}'
        ].join('\n');

        function applyStyle() {
            (document.head || document.documentElement).appendChild(style);
        }

        /** 有应用壳（首页/精选/动态/我的）时才显示「更多」按钮。 */
        function ensureButton() {
            var shell = document.querySelector('.app_layout--sidebar');
            var btn = document.getElementById('tbl-more-btn');
            if (shell && !btn && document.body) {
                btn = document.createElement('div');
                btn.id = 'tbl-more-btn';
                btn.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor">' +
                    '<circle cx="5" cy="12" r="2"></circle>' +
                    '<circle cx="12" cy="12" r="2"></circle>' +
                    '<circle cx="19" cy="12" r="2"></circle></svg><span>更多</span>';
                btn.addEventListener('click', function (ev) {
                    ev.stopPropagation();
                    document.documentElement.classList.toggle('tbl-more-open');
                });
                document.body.appendChild(btn);
            } else if (!shell && btn && btn.parentNode) {
                btn.parentNode.removeChild(btn);
            }
        }

        function closeMenu() {
            document.documentElement.classList.remove('tbl-more-open');
        }

        /** 各页面的竖屏样式按路由挂到 html 上，避免互相影响。 */
        function syncRoute() {
            var hash = location.hash || '';
            var root = document.documentElement;
            root.classList.toggle('tbl-route-hots', hash.indexOf('/page/home/hots') >= 0);
            root.classList.toggle(
                'tbl-route-pgc',
                hash.indexOf('/page/home/bangumi') >= 0 || hash.indexOf('/page/home/pgc') >= 0
            );
            root.classList.toggle('tbl-route-dynamic', hash.indexOf('/page/dynamic') >= 0);
            root.classList.toggle('tbl-route-mine', hash.indexOf('/page/mine') >= 0);
            root.classList.toggle('tbl-route-selected', hash.indexOf('/page/selected') >= 0);
            root.classList.toggle('tbl-route-space', hash.indexOf('/page/space') >= 0);
            root.classList.toggle('tbl-route-settings', hash.indexOf('/page/settings') >= 0);
        }

        function mount() {
            applyStyle();
            syncRoute();
            ensureButton();
            // 页面路由用的是 history.pushState，不会触发 hashchange，这里用轮询兜底。
            var lastHash = location.hash;
            function refreshColumns() {
                if (typeof window.__biliTabletUpdateCols === 'function') {
                    window.__biliTabletUpdateCols();
                }
            }

            // 精选页的 bpx 播放器离开路由后不会销毁，dash.js 仍在后台跑定时器和网络活动，
            // 实测会让首页/切标签的主线程占用高 10 倍以上。这里在离开时 disconnect，
            // 回到精选页再 connect + play，播放进度由播放器自己保留。
            var wasOnSelected = (location.hash || '').indexOf('/page/selected') >= 0;
            var selectedSuspended = false;
            function eachSelectedPlayer(fn) {
                var players = window.selectedPlayers;
                if (!players || typeof players !== 'object') {
                    return;
                }
                Object.keys(players).forEach(function (key) {
                    var player = players[key];
                    if (player && typeof player === 'object') {
                        fn(player, key);
                    }
                });
            }
            function suspendSelected() {
                if ((location.hash || '').indexOf('/page/selected') >= 0) {
                    return; // 已经回到精选页，放弃这次挂起
                }
                eachSelectedPlayer(function (player) {
                    try {
                        player.pause();
                    } catch (e) {
                        /* ignore */
                    }
                    try {
                        player.disconnect();
                    } catch (e) {
                        /* ignore */
                    }
                });
                selectedSuspended = true;
            }
            function resumeSelected() {
                if (selectedSuspended === false ||
                    (location.hash || '').indexOf('/page/selected') < 0) {
                    return;
                }
                selectedSuspended = false;
                eachSelectedPlayer(function (player) {
                    try {
                        player.connect();
                    } catch (e) {
                        /* ignore */
                    }
                });
                var players = window.selectedPlayers;
                var active = players && players.activePlayer;
                if (active && typeof active.play === 'function') {
                    try {
                        var ret = active.play();
                        if (ret && typeof ret.catch === 'function') {
                            ret.catch(function () {
                                /* ignore */
                            });
                        }
                    } catch (e) {
                        /* ignore */
                    }
                }
            }
            function syncSelectedPlayback() {
                var onSelected = (location.hash || '').indexOf('/page/selected') >= 0;
                if (onSelected === wasOnSelected) {
                    return;
                }
                wasOnSelected = onSelected;
                if (onSelected) {
                    // 等页面把播放器恢复出来再连。
                    setTimeout(function () {
                        if (wasOnSelected) {
                            resumeSelected();
                        }
                    }, 120);
                } else {
                    // 等路由切走、播放器状态稳定后再断开。
                    setTimeout(function () {
                        if (!wasOnSelected) {
                            suspendSelected();
                        }
                    }, 250);
                }
            }

            function onRouteChange() {
                if (location.hash === lastHash) {
                    return;
                }
                lastHash = location.hash;
                syncRoute();
                closeMenu();
                // 新页面的卡片可能还没挂载完，补两次校准列数。
                setTimeout(refreshColumns, 60);
                setTimeout(refreshColumns, 400);
                syncSelectedPlayback();
            }
            // pushState 是同步切路由的，直接在这里挂类，
            // 避免等 300ms 轮询才应用竖屏样式、导致新页面先按桌面布局渲染再二次重排。
            ['pushState', 'replaceState'].forEach(function (name) {
                var orig = history[name];
                history[name] = function () {
                    var ret = orig.apply(this, arguments);
                    onRouteChange();
                    return ret;
                };
            });
            window.addEventListener('hashchange', onRouteChange);
            window.addEventListener('popstate', onRouteChange);
            setInterval(onRouteChange, 300);
            window.addEventListener('resize', function () {
                closeMenu();
                ensureButton();
            });
            window.addEventListener('orientationchange', closeMenu);
            // 点菜单项收起；点菜单和按钮以外的地方也收起。
            document.addEventListener('click', function (ev) {
                var node = ev.target;
                if (!node || !node.closest) {
                    return;
                }
                if (node.closest('#tbl-more-btn')) {
                    return;
                }
                if (node.closest('.settings-item') || !node.closest('.app_sidebar--settings')) {
                    closeMenu();
                }
            }, true);
            // 应用壳是 Vue 异步挂载的，启动阶段轮询几次补齐按钮。
            var tries = 0;
            (function waitShell() {
                ensureButton();
                if (!document.getElementById('tbl-more-btn') && tries++ < 30) {
                    setTimeout(waitShell, 500);
                }
            })();
        }

        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', mount);
        } else {
            mount();
        }
    })();

    // 精选页：上下滑动切换视频。
    // 页面右侧有「上一条 / 下一条」按钮，滑动后触发对应的按钮点击。
    //
    // 播放器自身带有一套「垂直拖动调音量」的手势（bpx 的 pan 手势），
    // 一旦和这里的切换手势同时响应就会互相打架：一次滑动既切视频又改音量。
    // 所以竖向滑动被识别后，直接在手势捕获阶段截断事件，播放器收不到该手势。
    (function selectedSwipe() {
        var startX = 0;
        var startY = 0;
        var tracking = false;
        var claimed = false;
        var cooldown = 0;

        function isSelectedPage() {
            return (location.hash || '').indexOf('/page/selected') >= 0;
        }

        function switchVideo(next) {
            var btns = document.querySelectorAll('.app_selected--btns button');
            if (btns.length < 2) {
                return;
            }
            var btn = next ? btns[1] : btns[0];
            // 等触摸事件处理完再点，避免和页面自身的手势状态打架。
            setTimeout(function () {
                btn.click();
            }, 50);
        }

        function onStart(ev) {
            tracking = false;
            claimed = false;
            if (!isSelectedPage() || ev.touches.length !== 1) {
                return;
            }
            var target = ev.target;
            if (!target || !target.closest) {
                return;
            }
            // 输入框、弹幕输入等交互区域不参与切换。
            if (target.closest('input, textarea, [contenteditable]')) {
                return;
            }
            // 控制栏（进度条、音量等）上的拖动交给播放器自己处理。
            if (target.closest('.app_selected--btns, .bpx-player-control-wrap')) {
                return;
            }
            // 只在画面区域内响应上下滑，避免在评论/详情区滑动时误切视频。
            if (!target.closest('.app_selected--item')) {
                return;
            }
            tracking = true;
            startX = ev.touches[0].clientX;
            startY = ev.touches[0].clientY;
        }

        function onMove(ev) {
            if (!tracking) {
                return;
            }
            var touch = ev.touches && ev.touches[0];
            if (!touch) {
                return;
            }
            if (!claimed) {
                var dx = touch.clientX - startX;
                var dy = touch.clientY - startY;
                // 判定为竖向手势后立刻独占，阻止播放器的调音量手势开始。
                claimed = Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx);
            }
            if (claimed) {
                // 独占后整段手势都不再冒泡给播放器。
                ev.stopPropagation();
            }
        }

        function onEnd(ev) {
            if (!tracking) {
                return;
            }
            tracking = false;
            if (claimed) {
                // 同样截断 touchend，避免播放器把它当作 pan/singletap 处理。
                ev.stopPropagation();
            }
            var touch = ev.changedTouches && ev.changedTouches[0];
            if (!touch) {
                return;
            }
            var dx = touch.clientX - startX;
            var dy = touch.clientY - startY;
            // 竖向滑动超过 60px，且明显以竖向为主才切换，避免误触。
            if (Math.abs(dy) < 60 || Math.abs(dy) < Math.abs(dx) * 1.2) {
                return;
            }
            var now = Date.now();
            if (now < cooldown) {
                return;
            }
            cooldown = now + 300;
            switchVideo(dy < 0); // 上滑 → 下一条，下滑 → 上一条
        }

        document.addEventListener('touchstart', onStart, {passive: true, capture: true});
        document.addEventListener('touchmove', onMove, {passive: true, capture: true});
        document.addEventListener('touchend', onEnd, {passive: true, capture: true});
        document.addEventListener('touchcancel', function () {
            tracking = false;
            claimed = false;
        }, true);
    })();

    // render 的 WBI 签名依赖 UNIFY_HTTP_WBI_CONFIG。
    // 原生登录页不会走官方 auth/setCookies，所以这里从 localStorage 的 wbi_img_urls
    // 还原 keys。
    //
    // 注意：不要在这里伪造 bili_ticket / bili_ticket_expires。
    // 官方客户端里这两个 cookie 由 render 自己的 forticket 流程获取并通过
    // auth/setCookies 写回（带真实 expirationDate），并且每 30 分钟检查一次是否临近过期。
    // 之前这里写死 max-age=86400 的假票据，会让 render 的过期判断一直认为票据还新鲜，
    // 于是永远不去换真正的票据；服务端那边的登录票据过期后登录态就掉了（约一天）。
    (function seedWbi() {
        try {
            var urls = localStorage.getItem('wbi_img_urls');
            if (urls && !window.UNIFY_HTTP_WBI_CONFIG) {
                var parts = urls.split('-');
                if (parts.length === 2) {
                    var img = parts[0].split('/').pop().split('.')[0];
                    var sub = parts[1].split('/').pop().split('.')[0];
                    window.UNIFY_HTTP_WBI_CONFIG = img + '-' + sub;
                }
            }
        } catch (e) {
            /* localStorage 不可用时忽略 */
        }
    })();

    // 播放页触摸单击/双击：
    // 官方播放器的控制条显隐由视频区的 mousemove / mouseleave 驱动（桌面鼠标
    // 路径），而触摸合成的 click 会切换播放；竖屏（screen_mini）下 render 还用
    // opacity:1!important 把控制条钉成常驻。触屏交互时这里截下画面内的
    // 「干净点击」（单指、无位移、短按）：
    //   - preventDefault 掐掉合成 mouse 事件，避免合成 click 切换播放；
    //   - 单击：横屏向视频区派发 mousemove / mouseleave 走播放器自己的显隐
    //     逻辑（含自动收起）；竖屏切换 html 上的 tbl-ctrl-hidden 类，配合
    //     覆盖 CSS 显隐（3.5 秒无操作自动收起，暂停时保持可见）；
    //   - 双击：调 video.play()/pause() 切换播放，控制条保持可见。
    // 鼠标路径完全不介入，桌面单击行为保持官方原样。
    // 长按倍速（原生手势按住 >400ms）和拖动（亮度/音量）不是干净点击，不受影响。
    (function playerTouchTap() {
        if (location.pathname.indexOf('player.html') < 0) {
            return;
        }
        var SLOP = 12;    // 点击允许的最大位移（CSS px）
        var MAX_MS = 250; // 单次点击最长时长
        var DBL_MS = 400; // 双击最大间隔
        var PORTRAIT_AUTO_HIDE_MS = 3500; // 竖屏控制条显示后自动收起的等待
        var lastTapAt = 0;
        var startX = 0;
        var startY = 0;
        var startT = 0;
        var tracking = false;
        var portraitHideTimer = null;

        // 触摸命中区扩展：控制条按钮太扁（22px 高），用 ::after 上下扩到整行；
        // 竖屏下 render 用 !important 把控制条钉成常驻，这里用同样级别的规则
        // 按 html.tbl-ctrl-hidden 类显隐（顺带掐掉命中，避免误触隐形按钮）
        try {
            var style = document.createElement('style');
            style.textContent = [
                '.bpx-player-control-bottom .bpx-player-ctrl-btn::after{',
                'content:"";position:absolute;left:-4px;right:-4px;top:-16px;bottom:-16px;}'
            ].join('');
            (document.head || document.documentElement).appendChild(style);
        } catch (e) { /* ignore */ }

        function addPortraitHideCss() {
            var el = document.getElementById('bili-tablet-ctrl-hide-style');
            if (el) {
                return;
            }
            var css = document.createElement('style');
            css.id = 'bili-tablet-ctrl-hide-style';
            css.textContent = [
                '@media (orientation: portrait) {',
                'html.tbl-ctrl-hidden .screen_mini.app_player--active .bpx-player-control-top,',
                'html.tbl-ctrl-hidden .screen_mini.app_player--active .bpx-player-control-bottom,',
                'html.tbl-ctrl-hidden .screen_mini.app_player--active .bpx-player-control-mask,',
                'html.tbl-ctrl-hidden .screen_mini.app_player--active .bpx-player-progress-area{',
                'opacity:0!important;pointer-events:none!important;}',
                '}'
            ].join('\n');
            (document.head || document.documentElement).appendChild(css);
        }

        function videoArea() {
            return document.querySelector('.bpx-player-video-area');
        }

        function inVideoArea(target) {
            if (!target || !target.closest) {
                return false;
            }
            // 控制栏、弹幕输入、菜单面板等交互区不参与
            if (target.closest(
                '.bpx-player-control-wrap,.bpx-player-ctrl-area,.bpx-player-dm-wrap,' +
                '.bpx-player-sending-bar,.bpx-player-context-area,input,textarea,button,[contenteditable]'
            )) {
                return false;
            }
            // .app_video 是 render 层的视频包装；暂停图标所在的
            // .app_video--panel-wrap 是常驻透明点击层（桌面端点视频切播放的
            // 实现载体），必须一并截下，否则单击会穿透成播放/暂停切换
            return !!target.closest(
                '.bpx-player-video-perch,.bpx-player-video-area,.bpx-player-container,.app_video'
            );
        }

        function isPortrait() {
            return window.matchMedia('(orientation: portrait)').matches;
        }

        function controlsShown() {
            if (isPortrait()) {
                return !document.documentElement.classList.contains('tbl-ctrl-hidden');
            }
            // 横屏：控制条透明度由播放器的 hover 状态驱动
            var b = document.querySelector('.bpx-player-control-bottom');
            if (!b) {
                return false;
            }
            return parseFloat(getComputedStyle(b).opacity) > 0.5;
        }

        /** 向视频区派发 mouse 事件，走播放器自己的控制条显隐逻辑（横屏） */
        function fireMouse(type) {
            var area = videoArea();
            if (!area) {
                return;
            }
            var r = area.getBoundingClientRect();
            area.dispatchEvent(new MouseEvent(type, {
                bubbles: true,
                cancelable: true,
                clientX: Math.round(r.left + r.width / 2),
                clientY: Math.round(r.top + r.height / 2)
            }));
        }

        function setPortraitHidden(hidden) {
            document.documentElement.classList.toggle('tbl-ctrl-hidden', hidden);
            if (portraitHideTimer) {
                clearTimeout(portraitHideTimer);
                portraitHideTimer = null;
            }
            if (!hidden) {
                // 显示后定时收起；暂停时保持可见
                portraitHideTimer = setTimeout(function () {
                    portraitHideTimer = null;
                    var v = document.querySelector('video');
                    if (v && !v.paused) {
                        setPortraitHidden(true);
                    }
                }, PORTRAIT_AUTO_HIDE_MS);
            }
        }

        function toggleControls() {
            if (isPortrait()) {
                setPortraitHidden(!document.documentElement.classList.contains('tbl-ctrl-hidden'));
            } else if (controlsShown()) {
                fireMouse('mouseleave');
                fireMouse('mouseout');
            } else {
                fireMouse('mousemove');
                fireMouse('mouseover');
            }
        }

        function showControls() {
            if (isPortrait()) {
                setPortraitHidden(false);
            } else {
                fireMouse('mousemove');
                fireMouse('mouseover');
            }
        }

        function togglePlay() {
            var v = document.querySelector('video');
            if (!v) {
                return;
            }
            if (v.paused) {
                var p = v.play();
                if (p && p.catch) {
                    p.catch(function () {});
                }
            } else {
                v.pause();
            }
        }

        // 注册在 window 捕获阶段：比播放器挂在 document / 元素上的监听更早
        // 触发，stopPropagation 才能真正拦住它自己的触摸处理。
        // 播放器的播放切换同时挂了 pointer / touch / click 多套监听
        // （pointerdown 在 touchstart 之前派发），三类都要拦。
        // 鼠标（pointerType != touch 且最近无触摸）不拦，保持桌面原行为。
        var lastTouchEndAt = 0;
        function inVideoAreaTouch(e) {
            if (e.pointerType !== undefined) {
                return e.pointerType === 'touch' && inVideoArea(e.target);
            }
            if (e.type === 'click') {
                return Date.now() - lastTouchEndAt < 500 && inVideoArea(e.target);
            }
            return true; // touch 事件本身
        }
        function stopVideoAreaEvent(e) {
            if (!inVideoAreaTouch(e)) {
                return;
            }
            if (e.touches !== undefined && e.touches.length !== 1) {
                return;
            }
            e.stopPropagation();
            if (e.type !== 'touchstart') {
                e.preventDefault();
            }
        }
        ['pointerdown', 'pointerup', 'click'].forEach(function (name) {
            window.addEventListener(name, stopVideoAreaEvent, {capture: true});
        });

        // 控制条 / 弹幕发送栏区域：掐断手势系统的触摸（它会把控制条连二级
        // 菜单一起收掉），但不 preventDefault——合成 mouse 事件照常派发，
        // 按钮的 click（isTrusted）照常触发，菜单功能不受影响
        function inControlBar(target) {
            if (!target || !target.closest) {
                return false;
            }
            return !!target.closest(
                '.bpx-player-control-bottom,.bpx-player-sending-bar'
            );
        }

        window.addEventListener('touchstart', function (e) {
            if (e.touches.length !== 1) {
                tracking = false;
                return;
            }
            if (inControlBar(e.target)) {
                e.stopPropagation();
                tracking = false;
                return;
            }
            tracking = inVideoArea(e.target);
            if (!tracking) {
                return;
            }
            // 掐断事件传播：播放器核心直接监听视频区的 touch 并切换播放；
            // preventDefault 掐掉合成 mouse 序列（合成 click 也会切播放）。
            // 视频区不需要鼠标合成，也无滚动需求。
            e.stopPropagation();
            e.preventDefault();
            startX = e.touches[0].clientX;
            startY = e.touches[0].clientY;
            startT = Date.now();
        }, {capture: true});

        window.addEventListener('touchend', function (e) {
            var endTarget = e.target;
            if (endTarget && endTarget.closest && inControlBar(endTarget)) {
                e.stopPropagation();
                tracking = false;
                return;
            }
            if (!tracking) {
                return;
            }
            tracking = false;
            var touch = e.changedTouches && e.changedTouches[0];
            if (!touch) {
                return;
            }
            var dt = Date.now() - startT;
            if (dt > MAX_MS ||
                Math.abs(touch.clientX - startX) > SLOP ||
                Math.abs(touch.clientY - startY) > SLOP) {
                return; // 长按倍速 / 亮度音量拖动：原生处理，只放行
            }
            var now = Date.now();
            lastTouchEndAt = now;
            if (now - lastTapAt <= DBL_MS) {
                lastTapAt = 0;
                togglePlay();
                // 播放/暂停后让控制条可见（已可见则不动）
                if (!controlsShown()) {
                    showControls();
                }
            } else {
                lastTapAt = now;
                // 单击：切换控制条显隐
                toggleControls();
            }
        }, {capture: true});

        window.addEventListener('touchcancel', function () {
            tracking = false;
        }, true);

        addPortraitHideCss();
    })();


    var INIT = {
        IS_MAC: false,
        IS_WIN: true,
        IS_LINUX: false,
        IS_DEV: false,
        IS_RELEASE: true,
        APP_VERSION: '1.20.0',
        IS_DEV_M: false,
        JSB_PRELOAD_URL: '',
        appId: 'com.bilibili.app',
        platform: 'win'
    };

    var GUEST = {
        isLogin: false,
        mid: 0,
        uname: '',
        face: '',
        level: 0,
        vip: 0
    };

    var listeners = {};

    var cachedUser = GUEST;

    /**
     * 登录后 Cookie 由原生 CookieManager 共享，这里用真实 nav 接口刷新用户信息。
     * 结果同时用于 auth/getUserInfo 的同步返回，以及 auth/userInfoChange 事件。
     */
    function refreshUser() {
        fetch('https://api.bilibili.com/x/web-interface/nav', { credentials: 'include' })
            .then(function (r) { return r.json(); })
            .then(function (res) {
                if (!res || !res.data) {
                    return;
                }
                cachedUser = res.data.isLogin ? res.data : GUEST;
                if (res.data.wbi_img) {
                    var img = (res.data.wbi_img.img_url || '').split('/').pop().split('.')[0];
                    var sub = (res.data.wbi_img.sub_url || '').split('/').pop().split('.')[0];
                    if (img && sub) {
                        window.UNIFY_HTTP_WBI_CONFIG = img + '-' + sub;
                        try {
                            localStorage.setItem('wbi_img_urls', img + '-' + sub);
                        } catch (e) {}
                    }
                }
                emit('auth/userInfoChange', { data: cachedUser });
            })
            .catch(function () {});
    }

    function add(event, cb, once) {
        (listeners[event] = listeners[event] || []).push({ cb: cb, once: once });
    }

    function remove(event, cb) {
        var list = listeners[event];
        if (!list) {
            return;
        }
        listeners[event] = list.filter(function (item) {
            return item.cb !== cb;
        });
    }

    function emit(event) {
        var args = [].slice.call(arguments, 1);
        var list = listeners[event] || [];
        listeners[event] = list.filter(function (item) {
            return !item.once;
        });
        list.forEach(function (item) {
            try {
                item.cb.apply(null, args);
            } catch (err) {
                console.error('[bili-tablet] listener error', event, err);
            }
        });
    }

    function getSetting(key, defaultValue) {
        return (window.AndroidBridge && typeof window.AndroidBridge.getSetting === 'function')
            ? window.AndroidBridge.getSetting(key, defaultValue)
            : defaultValue;
    }

    function setSetting(key, value) {
        if (window.AndroidBridge && typeof window.AndroidBridge.setSetting === 'function') {
            window.AndroidBridge.setSetting(key, String(value));
        }
    }

    function callNativeSync(action) {
        if (action === 'app/getTheme' || action === 'config/getTheme' ||
            action === 'config/getMainWindowTheme') {
            var windowType = arguments[1] || 'MainWindowTheme';
            return (window.AndroidBridge && typeof window.AndroidBridge.getTheme === 'function')
                ? window.AndroidBridge.getTheme(windowType)
                : 'light';
        }

        var stringSettings = {
            'config/getCustomConfig': ['customConfig', '{}'],
            'config/getGeneralConfig': ['generalConfig', '{}'],
            'config/getDownloadConfig': ['downloadConfig', '{}'],
            'config/getDownloadPath': ['downloadPath', '/storage/emulated/0/Download/Bilibili'],
            'config/getSystemFont': ['systemFont', 'system-ui'],
            'system/getAppCache': ['appCacheSize', '0']
        };
        if (stringSettings[action]) {
            return getSetting(stringSettings[action][0], stringSettings[action][1]);
        }

        var boolSettings = {
            'config/getIsQuitByCloseMain': ['isQuitByCloseMain', false],
            'config/getIsQuitDialogPoped': ['isQuitDialogPoped', true],
            'config/getIsShowConsoleLog': ['isShowConsoleLog', true],
            'config/getUseMediaSession': ['useMediaSession', false],
            'config/getIsSelectedFirst': ['isSelectedFirst', false],
            'config/getIsAppOpenAtLogin': ['isAppOpenAtLogin', false],
            'config/getIsDisableGpu': ['isDisableGpu', false],
            'config/getIsDevMode': ['isDevMode', false]
        };
        if (boolSettings[action]) {
            return getSetting(
                boolSettings[action][0],
                String(boolSettings[action][1])
            ) === 'true';
        }

        if (action === 'config/getDlParallelNum') {
            return parseInt(getSetting('dlParallelNum', '1'), 10) || 1;
        }

        switch (action) {
            case 'app/getInitInfo':
                return JSON.stringify(INIT);
            case 'app/mainProcessReady':
                return true;
            case 'app/version':
                // 桌面端直播间（live.bilibili.com/desktop）用它判断客户端能力。
                return INIT.APP_VERSION;
            case 'app/getTheme':
                return 'light';
            case 'system/isWin':
                // 首页 render 的 Windows 分支会去读 system/getFontsInfo 等桌面接口，
                // 只有官方桌面端直播间页面需要按 Win 布局。
                return location.hostname === 'live.bilibili.com';
            case 'system/getFontsInfo':
                return [];
            case 'window/getSurfaceInfo':
                return null;
            case 'window/isLiveRoomWindowOpened':
                return true;
            case 'window/isFocused':
            case 'window/isVisible':
            case 'window/isMaximized':
                return true;
            case 'window/isPined':
            case 'window/isMainWindowMini':
            case 'window/isPlayerWindowVisible':
            case 'window/isBiliPetVisible':
                return false;
            case 'window/isLiveRoomWindowVisible':
                return (window.AndroidBridge && typeof window.AndroidBridge.isLiveRoomVisible === 'function')
                    ? !!window.AndroidBridge.isLiveRoomVisible()
                    : false;
            case 'config/getIsShowConsoleLog':
                // 保留 console，方便在 logcat / DevTools 里定位 render 报错。
                return true;
            case 'config/getSystemFont':
                return 'system-ui';
            case 'config/getCustomConfig':
                return '{}';
            case 'config/getUseMediaSession':
                return false;
            case 'config/getIsQuitDialogPoped':
                return true;
            case 'system/getPlayerInfo':
                // 官方播放器核心在 render/assets/lib/core.js，player.html 会把它当 script 加载。
                // 注意这里必须返回对象：player.html 用 qs() 直接解构，不会 JSON.parse。
                return { playerSrc: '/assets/lib/core.js', playerExpInfo: {} };
            case 'system/getWxInstallInfo':
                // 推荐接口 Oc() 会直接解构这个返回值，返回 null 会让请求发不出去。
                return { isWeChatInstalled: false };
            case 'app/getAppInfo':
                return { version: '1.20.0', appId: 'com.bilibili.app', channel: 'official' };
            case 'config/getRemoteConfig':
            case 'config/getGeneralConfig':
            case 'system/getAbTestInfo':
                return '{}';
            case 'system/getFontsInfo':
                return '[]';
            case 'system/getIsDefaultPlayer':
                return false;
            case 'system/getBuvidWlCode':
                return '';
            case 'system/getBucketInfo':
                return '{}';
            case 'system/getAppCache':
                return '';
            case 'config/getDownloadInfo': {
                var raw = (window.AndroidBridge && typeof window.AndroidBridge.getDownloadInfo === 'function')
                    ? window.AndroidBridge.getDownloadInfo()
                    : null;
                if (raw) {
                    try {
                        return { code: 0, data: JSON.parse(raw) };
                    } catch (e) {}
                }
                return {
                    code: 0,
                    data: {
                        downloadPath: getSetting('downloadPath', '/storage/emulated/0/Download/Bilibili'),
                        isDefault: getSetting('isDownloadDefault', 'true') === 'true',
                        isAutoStart: true,
                        isDlNoSleep: false,
                        gameDownloadPath: '',
                        isGameDefault: true
                    }
                };
            }
            case 'config/getDlParallelNum':
                return { code: 0, data: parseInt(getSetting('dlParallelNum', '1'), 10) || 1 };
            case 'download/getCompletedGroups': {
                var raw = (window.AndroidBridge && typeof window.AndroidBridge.getCompletedGroups === 'function')
                    ? window.AndroidBridge.getCompletedGroups()
                    : '[]';
                try { return { code: 0, data: JSON.parse(raw) }; } catch (e) { return { code: 0, data: [] }; }
            }
            case 'download/getTaskList': {
                var raw = (window.AndroidBridge && typeof window.AndroidBridge.getTaskList === 'function')
                    ? window.AndroidBridge.getTaskList()
                    : '[]';
                try { return { code: 0, data: JSON.parse(raw) }; } catch (e) { return { code: 0, data: [] }; }
            }
            case 'system/isWin':
            case 'window/isMiniPlayerMode':
                return false;
            case 'system/gamepadAction':
                return null;
            case 'config/getIsShowLicense':
                // 协议弹窗只适合首次启动；原型阶段直接跳过，避免每次重装都挡一层。
                return false;
            case 'store/getData': {
                var key = arguments[1];
                if (key === 'PRIVACY_POLICY_DIALOG_HIDDEN') {
                    return true;
                }
                if (key === 'DYNAMIC_DEF_TAB_KEY') {
                    try {
                        var tab = localStorage.getItem('bili_store_' + key);
                        if (tab) {
                            try {
                                tab = JSON.parse(tab);
                            } catch (e) {}
                        }
                        if (tab === '2' || tab === 'video') return '2';
                    } catch (e) {}
                    return '1';
                }
                try {
                    var val = localStorage.getItem('bili_store_' + key);
                    if (val === null || val === undefined) {
                        return null;
                    }
                    try {
                        return JSON.parse(val);
                    } catch (e) {
                        return val;
                    }
                } catch (e) {
                    return null;
                }
            }
            case 'store/setData': {
                var key = arguments[1];
                var val = arguments[2];
                try {
                    localStorage.setItem('bili_store_' + key, JSON.stringify(val));
                } catch (e) {}
                return true;
            }
            case 'auth/getUserInfo':
                // 先返回已登录占位，避免首页在 nav 返回前一直按未登录渲染；
                // refreshUser 拿到真实 nav 后会 emit userInfoChange，触发重新读取。
                if (cachedUser && cachedUser.isLogin) {
                    return cachedUser;
                }
                if (window.AndroidBridge &&
                    typeof window.AndroidBridge.isLoggedIn === 'function' &&
                    window.AndroidBridge.isLoggedIn()) {
                    return { isLogin: true, mid: 0, uname: '', face: '', level: 0, vip: 0 };
                }
                return GUEST;
            default:
                console.log('[bridge-sync]', action);
                return null;
        }
    }

    function callNative(action) {
        console.log('[bridge-async]', action);
        if (action === 'store/getData') {
            var key = arguments[1];
            if (key === 'PRIVACY_POLICY_DIALOG_HIDDEN') {
                return Promise.resolve(true);
            }
            if (key === 'DYNAMIC_DEF_TAB_KEY') {
                try {
                    var tab = localStorage.getItem('bili_store_' + key);
                    if (tab) {
                        try {
                            tab = JSON.parse(tab);
                        } catch (e) {}
                    }
                    if (tab === '2' || tab === 'video') return Promise.resolve('2');
                } catch (e) {}
                return Promise.resolve('1');
            }
            try {
                var val = localStorage.getItem('bili_store_' + key);
                if (val === null || val === undefined) {
                    return Promise.resolve(null);
                }
                try {
                    return Promise.resolve(JSON.parse(val));
                } catch (e) {
                    return Promise.resolve(val);
                }
            } catch (e) {
                return Promise.resolve(null);
            }
        }
        if (action === 'store/setData') {
            var key = arguments[1];
            var val = arguments[2];
            try {
                localStorage.setItem('bili_store_' + key, JSON.stringify(val));
            } catch (e) {}
            return Promise.resolve({ code: 0 });
        }
        if (action === 'config/setTheme') {
            var windowType = arguments[1] || 'MainWindowTheme';
            var theme = arguments[2] || 'system';
            if (window.AndroidBridge && typeof window.AndroidBridge.setTheme === 'function') {
                window.AndroidBridge.setTheme(windowType, theme);
            }
            return Promise.resolve({ code: 0 });
        }
        if (action === 'auth/setCookies') {
            // 官方客户端的 setCookies 会带上 expirationDate / isExpiredRemove，
            // 并把 cookie 按真实过期时间持久化（secureStore）。
            // 这里必须照做：不带过期时间写 document.cookie 会变成会话 cookie，
            // 进程一死就没了，render 的票据过期判断也就永远失效。
            var list = arguments[1] || [];
            if (Array.isArray(list)) {
                var nativeCookies = [];
                list.forEach(function (c) {
                    if (c && c.name && c.value != null) {
                        try {
                            var name = c.name;
                            var value = String(c.value);
                            var expirationDate = typeof c.expirationDate === 'number' ? c.expirationDate : 0;
                            var expired = c.isExpiredRemove === true ||
                                (expirationDate > 0 && expirationDate * 1000 <= Date.now());
                            var cookieStr = name + '=' + value + '; path=/; domain=.bilibili.com';
                            if (expired) {
                                // 官方语义：isExpiredRemove 表示把该 cookie 标记为过期删除。
                                cookieStr += '; max-age=0';
                                expirationDate = 0;
                            } else if (expirationDate > 0) {
                                cookieStr += '; expires=' + new Date(expirationDate * 1000).toUTCString();
                            }
                            document.cookie = cookieStr;
                            if (window.AndroidBridge && typeof window.AndroidBridge.setCookie === 'function') {
                                window.AndroidBridge.setCookie('https://api.bilibili.com', cookieStr);
                                window.AndroidBridge.setCookie('https://bilipc.bilibili.com', cookieStr);
                                window.AndroidBridge.setCookie('https://www.bilibili.com', cookieStr);
                            }
                            nativeCookies.push({
                                name: name,
                                value: value,
                                expirationDate: expirationDate
                            });
                        } catch (e) {}
                    }
                });
                if (nativeCookies.length &&
                    window.AndroidBridge && typeof window.AndroidBridge.setAuthCookies === 'function') {
                    window.AndroidBridge.setAuthCookies(JSON.stringify(nativeCookies));
                }
            }
            return Promise.resolve({ code: 0 });
        }
        if (action === 'auth/setRefreshToken') {
            // 官方客户端在登录窗口拦截登录 XHR，拿到 refresh_token 后交给原生层保存，
            // 之后靠它续期登录票据。Android 侧由原生登录页拦截，这里做兜底转发。
            var payload = arguments[1] || {};
            var token = payload.token || payload.refresh_token || '';
            if (token && window.AndroidBridge && typeof window.AndroidBridge.setRefreshToken === 'function') {
                window.AndroidBridge.setRefreshToken(String(token));
            }
            return Promise.resolve({ code: 0 });
        }
        if (action === 'auth/getStoredCookies') {
            var stored = '[]';
            if (window.AndroidBridge && typeof window.AndroidBridge.getAuthCookies === 'function') {
                stored = window.AndroidBridge.getAuthCookies() || '[]';
            }
            return Promise.resolve({ code: 0, data: JSON.parse(stored) });
        }
        if (action === 'config/getDownloadInfo') {
            var raw = (window.AndroidBridge && typeof window.AndroidBridge.getDownloadInfo === 'function')
                ? window.AndroidBridge.getDownloadInfo()
                : null;
            var info = null;
            if (raw) {
                try {
                    info = JSON.parse(raw);
                } catch (e) {}
            }
            if (!info || !info.downloadPath || info.downloadPath.indexOf('[object') === 0) {
                var p = getSetting('downloadPath', '/storage/emulated/0/Download/Bilibili');
                if (!p || p.indexOf('[object') === 0) {
                    p = '/storage/emulated/0/Download/Bilibili';
                }
                info = {
                    downloadPath: p,
                    isDefault: getSetting('isDownloadDefault', 'true') === 'true',
                    isAutoStart: getSetting('isDlAutoStart', 'true') === 'true',
                    isDlNoSleep: getSetting('isDlNoSleep', 'false') === 'true',
                    gameDownloadPath: '',
                    isGameDefault: true
                };
            }
            return Promise.resolve({ code: 0, data: info });
        }
        if (action === 'config/setDownloadPath') {
            var opts = arguments[1] || {};
            if (opts.toDefault) {
                if (window.AndroidBridge && typeof window.AndroidBridge.resetDownloadDirectory === 'function') {
                    window.AndroidBridge.resetDownloadDirectory();
                }
            } else {
                if (window.AndroidBridge && typeof window.AndroidBridge.chooseDownloadDirectory === 'function') {
                    window.AndroidBridge.chooseDownloadDirectory();
                }
            }
            return Promise.resolve({ code: 0 });
        }
        if (action === 'config/getDlParallelNum') {
            return Promise.resolve({
                code: 0,
                data: parseInt(getSetting('dlParallelNum', '1'), 10) || 1
            });
        }
        if (action === 'config/setDownloadConfig') {
            var cfg = arguments[1] || {};
            if (cfg.type === 'parallel') {
                setSetting('dlParallelNum', cfg.value);
                emit('config/dlParallelNumChange', { data: cfg.value });
            } else if (cfg.type === 'autoStart') {
                setSetting('isDlAutoStart', cfg.value);
            } else if (cfg.type === 'noSleep') {
                setSetting('isDlNoSleep', cfg.value);
            }
            return Promise.resolve({ code: 0 });
        }
        if (action === 'download/reloadVideoList') {
            return Promise.resolve({ code: 0, data: [] });
        }
        if (action === 'download/getCompletedGroups') {
            var raw = (window.AndroidBridge && typeof window.AndroidBridge.getCompletedGroups === 'function')
                ? window.AndroidBridge.getCompletedGroups()
                : '[]';
            try {
                return Promise.resolve({ code: 0, data: JSON.parse(raw) });
            } catch (e) {
                return Promise.resolve({ code: 0, data: [] });
            }
        }
        if (action === 'download/getTaskList') {
            var raw = (window.AndroidBridge && typeof window.AndroidBridge.getTaskList === 'function')
                ? window.AndroidBridge.getTaskList()
                : '[]';
            try {
                return Promise.resolve({ code: 0, data: JSON.parse(raw) });
            } catch (e) {
                return Promise.resolve({ code: 0, data: [] });
            }
        }
        if (action === 'download/getGroupAllItems' || action === 'download/getGroupItems') {
            var p = arguments[1] || {};
            var gid = String(p.groupId || '');
            var raw = (window.AndroidBridge && typeof window.AndroidBridge.getGroupAllItems === 'function')
                ? window.AndroidBridge.getGroupAllItems(gid)
                : '[]';
            try {
                return Promise.resolve({ code: 0, data: JSON.parse(raw) });
            } catch (e) {
                return Promise.resolve({ code: 0, data: [] });
            }
        }
        if (action === 'download/getAllVideoList') {
            var p = arguments[1] || {};
            var search = String(p.search || '');
            var raw = (window.AndroidBridge && typeof window.AndroidBridge.getAllVideoList === 'function')
                ? window.AndroidBridge.getAllVideoList(search)
                : '[]';
            try {
                return Promise.resolve({ code: 0, data: JSON.parse(raw) });
            } catch (e) {
                return Promise.resolve({ code: 0, data: [] });
            }
        }
        if (action === 'download/deleteTasks') {
            var p = arguments[1] || {};
            var taskIds = p.taskIds || [];
            if (window.AndroidBridge && typeof window.AndroidBridge.deleteTasks === 'function') {
                window.AndroidBridge.deleteTasks(JSON.stringify(taskIds));
            }
            return Promise.resolve({ code: 0 });
        }
        if (action === 'download/deleteGroups') {
            var p = arguments[1] || {};
            var groupIds = p.groupIds || [];
            if (window.AndroidBridge && typeof window.AndroidBridge.deleteGroups === 'function') {
                window.AndroidBridge.deleteGroups(JSON.stringify(groupIds));
            }
            return Promise.resolve({ code: 0 });
        }
        if (action === 'download/deleteGroupItems') {
            var p = arguments[1] || {};
            var groupId = String(p.groupId || '');
            var itemIds = p.itemIds || [];
            if (window.AndroidBridge && typeof window.AndroidBridge.deleteGroupItems === 'function') {
                window.AndroidBridge.deleteGroupItems(groupId, JSON.stringify(itemIds));
            }
            return Promise.resolve({ code: 0 });
        }
        if (action === 'download/deleteAllTasks') {
            if (window.AndroidBridge && typeof window.AndroidBridge.deleteAllTasks === 'function') {
                window.AndroidBridge.deleteAllTasks();
            }
            return Promise.resolve({ code: 0 });
        }
        if (action === 'download/deleteAllGroups') {
            if (window.AndroidBridge && typeof window.AndroidBridge.deleteAllGroups === 'function') {
                window.AndroidBridge.deleteAllGroups();
            }
            return Promise.resolve({ code: 0 });
        }
        if (action === 'download/createTasks') {
            var payload = arguments[1] || {};
            var tasks = payload.tasks || payload;
            if (window.AndroidBridge && typeof window.AndroidBridge.createDownloadTasks === 'function') {
                window.AndroidBridge.createDownloadTasks(JSON.stringify(tasks));
            }
            return Promise.resolve({ code: 0, data: [] });
        }
        if (action.indexOf('download/') === 0) {
            return Promise.resolve({ code: 0, data: null });
        }
        var settingSetters = {
            'config/setCustomConfig': 'customConfig',
            'config/setGeneralConfig': 'generalConfig',
            'config/setSystemFont': 'systemFont',
            'config/setIsQuitByCloseMain': 'isQuitByCloseMain',
            'config/setIsQuitDialogPoped': 'isQuitDialogPoped',
            'config/setIsShowConsoleLog': 'isShowConsoleLog',
            'config/setUseMediaSession': 'useMediaSession',
            'config/setIsSelectedFirst': 'isSelectedFirst',
            'config/setIsAppOpenAtLogin': 'isAppOpenAtLogin',
            'config/setIsDisableGpu': 'isDisableGpu',
            'config/setIsDevMode': 'isDevMode'
        };
        if (settingSetters[action]) {
            setSetting(settingSetters[action], arguments[1]);
            return Promise.resolve({ code: 0 });
        }
        if (action === 'system/clearAppCache') {
            if (window.AndroidBridge && typeof window.AndroidBridge.clearAppCache === 'function') {
                window.AndroidBridge.clearAppCache();
            }
            return Promise.resolve({ code: 0 });
        }
        if (action === 'system/clearDNSCache') {
            return Promise.resolve({ code: 0 });
        }
        if (action === 'window/minimize') {
            // 首页/播放页的最小化：回到桌面，不关闭软件。
            if (window.AndroidBridge && typeof window.AndroidBridge.moveToBack === 'function') {
                window.AndroidBridge.moveToBack();
            }
            return Promise.resolve({ code: 0 });
        }
        if (action === 'window/miniPlayerWindow' || action === 'window/pinPlayerWindow') {
            // 直接进系统 PiP，不切 screen_mini：官方迷你布局会加载网页版小窗，
            // 在 Android 上会显示成网页版播放页。
            if (window.AndroidBridge && typeof window.AndroidBridge.enterPip === 'function') {
                window.AndroidBridge.enterPip();
            }
            return Promise.resolve({ code: 0 });
        }
        if (action === 'window/unminiPlayerWindow' || action === 'window/playerWindowRecover') {
            emit('window/playerWindowMiniChange', { data: false });
            return Promise.resolve({ code: 0 });
        }
        if (action === 'window/toggleMaximize') {
            // 首页无响应；播放页切到系统 PiP。
            if (window.AndroidBridge && typeof window.AndroidBridge.toggleMaximize === 'function') {
                window.AndroidBridge.toggleMaximize();
            }
            return Promise.resolve({ code: 0 });
        }
        if (action === 'window/close' || action === 'window/forceClose') {
            // 初始化阶段的 close 调用不处理，只有用户点击关闭按钮后才生效。
            if (!window.__biliUserInteracted) {
                return Promise.resolve({ code: 0 });
            }
            if (window.AndroidBridge && typeof window.AndroidBridge.closeWindow === 'function') {
                window.AndroidBridge.closeWindow();
            }
            return Promise.resolve({ code: 0 });
        }
        if (action === 'window/unpinPlayerWindow') {
            if (window.AndroidBridge && typeof window.AndroidBridge.exitPip === 'function') {
                window.AndroidBridge.exitPip();
            }
            return Promise.resolve({ code: 0 });
        }
        if (action === 'window/openMainWindow') {
            // 「回到主界面」：播放页/直播间都是独立 Activity，结束自己回首页（首页不刷新）。
            var inPlayer = location.pathname.indexOf('player.html') >= 0;
            var inLiveRoom = location.hostname === 'live.bilibili.com';
            if ((inPlayer || inLiveRoom) &&
                window.AndroidBridge &&
                typeof window.AndroidBridge.closeWindow === 'function') {
                window.AndroidBridge.closeWindow();
            }
            return Promise.resolve({ code: 0 });
        }
        if (action === 'window/minimize') {
            // 桌面端直播间标题栏的最小化：退到后台，系统会自动进入画中画。
            if (window.AndroidBridge && typeof window.AndroidBridge.moveToBack === 'function') {
                window.AndroidBridge.moveToBack();
            }
            return Promise.resolve({ code: 0 });
        }
        if (action === 'window/reload') {
            location.reload();
            return Promise.resolve({ code: 0 });
        }
        if (action === 'window/toggleDevTools' ||
            action === 'window/pin' ||
            action === 'window/unpin' ||
            action === 'window/closeSurface') {
            return Promise.resolve({ code: 0 });
        }
        if (action === 'window/openPlayerWindow') {
            // 首页打开播放页：独立 Activity，允许分屏；首页保持不刷新。
            var info = arguments[1] || {};
            var parts = [];
            if (info.type) parts.push('type=' + encodeURIComponent(info.type));
            if (info.bvid) parts.push('bvid=' + encodeURIComponent(info.bvid));
            if (info.aid) parts.push('aid=' + encodeURIComponent(info.aid));
            if (info.epid) parts.push('epid=' + encodeURIComponent(info.epid));
            if (info.seasonId) parts.push('seasonId=' + encodeURIComponent(info.seasonId));
            if (parts.length) {
                var playerUrl = '/player.html?' + parts.join('&');
                if (window.AndroidBridge && typeof window.AndroidBridge.openPlayer === 'function') {
                    window.AndroidBridge.openPlayer(playerUrl);
                } else {
                    location.href = playerUrl;
                }
            }
            return Promise.resolve({ code: 0 });
        }
        if (action === 'window/openLiveRoomWindow') {
            // 官方主进程会开一个独立直播间窗口，这里同样交给原生 Activity。
            var room = arguments[1];
            if (room && typeof room === 'object') {
                room = room.roomId != null ? room.roomId
                    : (room.room_id != null ? room.room_id : room.id);
            }
            room = (room === null || room === undefined) ? '' : String(room);
            if (room && window.AndroidBridge && typeof window.AndroidBridge.openLiveRoom === 'function') {
                window.AndroidBridge.openLiveRoom(room);
            }
            return Promise.resolve({ code: 0 });
        }
        if (action === 'window/focusLiveRoomWindow') {
            if (window.AndroidBridge && typeof window.AndroidBridge.focusLiveRoom === 'function') {
                window.AndroidBridge.focusLiveRoom();
            }
            return Promise.resolve({ code: 0 });
        }
        if (action === 'auth/signQueryParams') {
            // 官方主进程会用私有 appkey 给参数签名。Android 侧没有这套密钥，
            // 直播首页的 app-interface 请求由原生层接管并重新拉取公开接口数据，
            // 这里只需要把参数原样拼成 query（第二个参数为 true 时返回参数对象）。
            var src = arguments[1] || {};
            var asObject = arguments[2] === true;
            var parts = [];
            Object.keys(src).sort().forEach(function (k) {
                var v = src[k];
                if (v === null || v === undefined) {
                    return;
                }
                parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(v));
            });
            return Promise.resolve({
                code: 0,
                data: asObject ? Object.assign({}, src) : parts.join('&')
            });
        }
        if (action === 'auth/requestLogin') {
            // 官方 login.html 内嵌 Electron <webview>，Android 改为原生登录页。
            if (window.AndroidBridge && typeof window.AndroidBridge.startLogin === 'function') {
                window.AndroidBridge.startLogin();
            }
            return Promise.resolve({ code: 0 });
        }
        if (action === 'auth/reloadUserInfo') {
            refreshUser();
            return Promise.resolve(cachedUser);
        }
        if (action === 'window/splashWindowReady') {
            // 官方主进程收到 splashWindowReady 后会回调 render 的 handleMainWindowReady。
            setTimeout(function () {
                if (typeof window.handleMainWindowReady === 'function') {
                    window.handleMainWindowReady();
                }
            }, 30);
            return Promise.resolve({ code: 0 });
        }
        if (action === 'window/openMainWindowPage') {
            var payload = arguments[1] || {};
            var page = payload.page || '';
            var meta = payload.meta || null;
            if (window.AndroidBridge && typeof window.AndroidBridge.openMainWindowPage === 'function') {
                window.AndroidBridge.openMainWindowPage(page, meta ? JSON.stringify(meta) : '');
            } else {
                emit('events/goToPage', { data: { page: page, meta: meta } });
            }
            return Promise.resolve({ code: 0 });
        }
        if (action === 'window/setMiniPlayerBtnsVisible' || action === 'window/catchClose' ||
            action === 'window/playerWindowReady' || action === 'window/setPlayerVideoSize' ||
            action === 'app/logRenderMsg') {
            return Promise.resolve({ code: 0 });
        }
        return Promise.resolve(null);
    }

    window.biliBridgePc = {
        callNativeSync: callNativeSync,
        callNative: callNative,
        on: function (event, cb) { add(event, cb, false); },
        once: function (event, cb) { add(event, cb, true); },
        addListener: function (event, cb) { add(event, cb, false); },
        removeListener: remove,
        off: remove,
        emit: emit
    };
    window.biliBridge = window.biliBridgePc;

    // Chromium 自带只读的 window.cookieStore（Cookie Store API）时不要覆盖，否则脚本直接中断。
    if (!window.cookieStore) {
        try {
            Object.defineProperty(window, 'cookieStore', {
                configurable: true,
                value: {
                    get: function () { return Promise.resolve([]); },
                    set: function () { return Promise.resolve(); }
                }
            });
        } catch (e) {
            /* 原生实现不可写，直接沿用 */
        }
    }
    window.dataSync = function () {};

    /**
     * 竖屏播放页：官方进入 screen_mini 时会把简介/评论面板整体隐藏
     * （hide-right 类 + ugc_right/ogv_right 的 v-show，且竖屏下点收起按钮也
     * 翻不回来）。竖屏布局需要面板常驻在播放器下方，这里用 CSS 把面板内容
     * 强制显示出来；UGC / PGC 用的面板不同，按 URL 参数在 html 上挂
     * tbl-player-ogv / tbl-player-ugc 类来区分，页内切换视频时同步刷新。
     */
    function initPlayerPortraitKind() {
        if (location.pathname.indexOf('player.html') < 0) {
            return;
        }
        function syncKind() {
            var q = location.search;
            var ogv = /[?&](epid|ep_id|seasonId|season_id)=/.test(q) ||
                /[?&]type=pgc/.test(q);
            var root = document.documentElement;
            root.classList.toggle('tbl-player-ogv', ogv);
            root.classList.toggle('tbl-player-ugc', !ogv);
        }
        syncKind();
        // 页内切换视频走 pushState 改 search 参数，轮询兜底刷新。
        setInterval(syncKind, 1000);
    }

    /**
     * 播放页通知：标题、UP 主/简介、封面，以及播放/暂停按钮。
     * 通知按钮通过 PlaybackActionReceiver -> PlaybackController 控制 WebView 里的 <video>。
     */
    function initPlayback() {
        if (location.pathname.indexOf('player.html') < 0) {
            return;
        }

        var bvid = (location.search.match(/[?&]bvid=([^&]+)/) || [])[1] || '';
        var meta = { title: document.title || '', cover: '', desc: '' };

        function push() {
            var video = document.querySelector('video');
            if (!video) {
                return;
            }
            var info = {
                title: meta.title || document.title || 'Bili Tablet',
                cover: meta.cover || '',
                desc: (meta.desc || '').slice(0, 160),
                playing: !video.paused,
                position: Math.round((video.currentTime || 0) * 1000),
                duration: Math.round((video.duration || 0) * 1000)
            };
            if (window.AndroidBridge && typeof window.AndroidBridge.updatePlayback === 'function') {
                window.AndroidBridge.updatePlayback(JSON.stringify(info));
            }
        }

        function bind(video) {
            if (video.__biliPlaybackBound) {
                return;
            }
            video.__biliPlaybackBound = true;
            ['play', 'pause', 'loadedmetadata', 'durationchange', 'ended'].forEach(function (ev) {
                video.addEventListener(ev, function () {
                    setTimeout(push, 150);
                });
            });
            push();
        }

        function findVideo() {
            var video = document.querySelector('video');
            if (video) {
                bind(video);
                return true;
            }
            return false;
        }

        if (!findVideo()) {
            var timer = setInterval(function () {
                if (findVideo()) {
                    clearInterval(timer);
                }
            }, 1000);
        }

        if (bvid) {
            fetch(
                'https://api.bilibili.com/x/web-interface/view?bvid=' + encodeURIComponent(bvid),
                { credentials: 'include' }
            )
                .then(function (r) { return r.json(); })
                .then(function (res) {
                    if (!res || res.code !== 0 || !res.data) {
                        return;
                    }
                    meta.title = res.data.title || meta.title;
                    meta.cover = (res.data.pic || '').replace(/^http:/, 'https:');
                    var owner = res.data.owner ? res.data.owner.name : '';
                    var desc = res.data.desc || '';
                    meta.desc = owner ? (owner + ' · ' + desc) : desc;
                    push();
                })
                .catch(function () {});
        }

        window.addEventListener('beforeunload', function () {
            if (window.AndroidBridge && typeof window.AndroidBridge.hidePlayback === 'function') {
                window.AndroidBridge.hidePlayback();
            }
        });
    }

    // 首次启动先拉一次用户信息；登录成功回到主页面后会重新执行。
    setTimeout(refreshUser, 200);
    initPlayerPortraitKind();
    initPlayback();
})();
