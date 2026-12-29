/**
 * auth-ui.js
 * 認証UIの管理とイベントハンドリング
 */

let authEventHandlers = null;

/**
 * 認証UIを作成しDOMに追加
 */
function createAuthUI() {
    if (document.getElementById('auth-overlay')) {
        destroyAuthUI();
    }

    const overlay = document.createElement('div');
    overlay.id = 'auth-overlay';
    overlay.style.cssText = `
        position: fixed; top: 0; left: 0; width: 100%; height: 100%;
        background: rgba(0,0,0,0.5); backdrop-filter: blur(5px);
        z-index: 9998; display: none; justify-content: center; align-items: center;
    `;

    const panel = document.createElement('div');
    panel.style.cssText = `
        background: var(--fg-surface, #fff); padding: 1.5rem; border-radius: 8px;
        max-width: 400px; width: 90%; color: var(--fg-text, #666); font-size: .9rem;
        font-family: -apple-system, BlinkMacSystemFont, sans-serif;
    `;

    panel.innerHTML = `
    <div id="auth-status"></div>
    <div id="auth-login">
        <div style="display: flex;gap: 0.5rem;flex-wrap: wrap;margin-bottom: 1.25rem;">
            <button id="generate-trial-keypair" style="flex: 1 1 auto; font-size: 0.8rem; font-weight: bold; padding: 0 1rem; height: 2rem; border: none; border-radius: 999px; background-color: #f9c; color: #fff; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; white-space: nowrap;">新しい鍵ペアを生成</button>
            <button id="nip07-login" style="flex: 1 1 auto; font-size: 0.8rem; font-weight: bold; padding: 0 1rem; height: 2rem; border: none; border-radius: 999px; background-color: #e0f2f1; color: #00796b; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; white-space: nowrap;">NIP-07</button>
        </div>

        <div style="display: flex; align-items: center; gap: 0.5rem; margin-top: 0.5rem;">
            <form onsubmit="return false;" style="display: flex; gap: 0.5rem; flex-grow: 1; align-items: center;">
                <input type="text" name="username" autocomplete="username" style="display:none;">
                <input type="password" id="nsec-input" autocomplete="current-password" placeholder="nsec1..." style="flex-grow: 1; font-size: 0.9rem; padding: 0 0.5rem; height: 2rem; border: 1px solid var(--fg-border, #ddd); border-radius: 4px; box-sizing: border-box;"> 
                <button type="button" id="nsec-login" style="font-size: 0.8rem; font-weight: bold; padding: 0 1rem; height: 2rem; border: none; border-radius: 999px; background-color: var(--fg-auth-btn-bg, #e3f0ff); color: var(--fg-auth-btn-text, #1976c9); cursor: pointer; display: inline-flex; align-items: center; justify-content: center; white-space: nowrap;">🔑 nsec</button>
            </form>
        </div>
        <small style="color: var(--fg-muted, #999); display: block; margin-bottom: 0.5rem;">書き込み可能</small>

        <div style="display: flex; align-items: center; gap: 0.5rem;">
            <input type="text" id="npub-input" placeholder="npub1... or name@domain.com" style="flex-grow: 1; font-size: 0.9rem; padding: 0 0.5rem; height: 2rem; border: 1px solid var(--fg-border, #ddd); border-radius: 4px; box-sizing: border-box;">
            <button type="button" id="npub-login" style="font-size: 0.8rem; font-weight: bold; padding: 0 1rem; height: 2rem; border: none; border-radius: 999px; background-color: var(--fg-auth-btn-bg, #e3f0ff); color: var(--fg-auth-btn-text, #1976c9); cursor: pointer; display: inline-flex; align-items: center; justify-content: center; white-space: nowrap;">👀 npub</button>
        </div>
        <small style="color: var(--fg-muted, #999); display: block;">読み取り専用</small>
    </div>

    <div id="auth-info" style="display: none;">
        <p><span id="auth-mode" style="color: #999; font-size: 0.8rem;"></span><span> 公開鍵: <span id="auth-npub" style="font-family: monospace;"></span></span></p>
        <div id="copy-nsec-container"></div>
        <button id="logout-btn" style="background-color: var(--fg-danger-bg, #ffebee); color: var(--fg-danger-text, #c62828); border-radius: 999px; padding: 0 1rem; height: 2rem; border: none; margin: 1rem 0 0 0; cursor: pointer; display: inline-flex; align-items: center; justify-content: center;">サインアウト</button>
    </div>
    <button id="close-auth" style="font-weight: bold; margin-top: 1rem; background-color: var(--fg-primary, #66b3ff); color: #fff; border-radius: 999px; padding: 0 1rem; height: 2rem; border: none; cursor: pointer; width: 100%; display: inline-flex; align-items: center; justify-content: center;">とじる</button>
    `;

    overlay.appendChild(panel);
    document.body.appendChild(overlay);

    setupAuthEvents();
    updateAuthUI();
}

/**
 * 認証イベントのセットアップ
 */
function setupAuthEvents() {
    const handlers = {

        // ----------------------------------------
        // ローディング表示ヘルパー
        // ----------------------------------------

        /** モーダル内にローディングメッセージを表示し、入力UIを隠す */
        showLoading(msg) {
            const status = document.getElementById('auth-status');
            if (status) {
                status.textContent = msg;
                status.style.cssText = 'margin-bottom: 0.75rem; color: var(--fg-auth-btn-text, #1976c9); font-size: 0.85rem;';
            }
            document.getElementById('auth-login').style.display = 'none';
            document.getElementById('close-auth').style.display = 'none';
        },

        /** ローディング表示をリセットする */
        clearLoading() {
            const status = document.getElementById('auth-status');
            if (status) {
                status.textContent = '';
                status.style.cssText = '';
            }
            document.getElementById('close-auth').style.display = '';
        },

        // ----------------------------------------
        // pubkey 確定後の共通処理
        // kind:3 を待ってからモーダルを閉じる
        // ----------------------------------------

        /**
         * サインイン成功後の共通処理（UIの責務のみ）。
         *
         * 【責務の整理】
         * このメソッドは以下のUI処理のみを担当する:
         * 1. ウェルカムメッセージの表示
         * 2. 認証UIの状態更新
         * 3. ローディング表示（ビジネス処理の完了を待つ間）
         * 4. EventBus経由でビジネス処理の完了を待機
         * 5. モーダルを閉じる
         *
         * ビジネスロジック（kind:3取得・StreamPhase再起動など）は
         * app.js が EVENTS.AUTH_LOGIN_COMPLETED を受け取って処理する。
         *
         * @param {string} welcomeMsg - alert に表示するメッセージ（空文字なら表示しない）
         */
        onAuthSuccess: async (welcomeMsg) => {
            const myPubkey = window.nostrAuth.pubkey;
            if (!myPubkey) {
                console.error('onAuthSuccess: pubkey が未確定です');
                return;
            }
            console.log('Auth Success! pubkey:', myPubkey.substring(0, 8) + '...');

            if (welcomeMsg) alert(welcomeMsg);

            // ---- 認証UIを先に更新 ----
            updateAuthUI();
            if (window.app?.updateLoginUI) window.app.updateLoginUI();

            // ---- ビジネス処理の完了を待つ間、ローディングを表示 ----
            handlers.showLoading('📡 フォロー情報を取得中...');

            // [変更] EventBus 経由でビジネス処理を起動し、完了を待つ。
            // app.js が AUTH_LOGIN_COMPLETED を受け取り、kind:3取得・StreamPhase再起動などを行う。
            // Promise を payload に載せることで、ビジネス処理の完了まで await できる。
            await new Promise((resolve) => {
                window.eventBus.emit(window.EVENTS.AUTH_LOGIN_COMPLETED, {
                    pubkey: myPubkey,
                    onComplete: resolve   // app.js 側が処理完了後に呼ぶコールバック
                });
            });

            window.viewState?.renderNow();

            // ---- ローディングを消してモーダルを閉じる ----
            handlers.clearLoading();
            handlers.closeAuth();
        },

        // ----------------------------------------
        // 各サインイン方法（すべて async に統一）
        // ----------------------------------------

        nip07Login: async () => {
            try {
                await window.nostrAuth.loginWithExtension();
                await handlers.onAuthSuccess('いけた！');
            } catch (e) {
                handlers.clearLoading();
                alert(e.message);
            }
        },

        nsecLogin: async () => {
            const nsec = document.getElementById('nsec-input').value.trim();
            if (!nsec) return;
            try {
                window.nostrAuth.loginWithNsec(nsec); // 同期
                await handlers.onAuthSuccess('いけた！');
            } catch (e) {
                handlers.clearLoading();
                alert(e.message);
            }
        },

        npubLogin: async () => {
            const npub = document.getElementById('npub-input').value.trim();
            if (!npub) return;
            try {
                // loginWithNpub は async（NIP-05 解決に fetch が必要）なので await する
                await window.nostrAuth.loginWithNpub(npub);
                await handlers.onAuthSuccess('welcome to nostr!');
            } catch (e) {
                handlers.clearLoading();
                alert(e.message);
            }
        },

        generateTrial: async () => {
            if (!confirm(
                '新しい鍵ペアを生成します。\n' +
                '生成された秘密鍵（nsec）は失くすと見つからないので\n' +
                '大事に持っておいてね。')) return;
            try {
                const sk = window.NostrTools.generateSecretKey();
                const nsec = window.NostrTools.nip19.nsecEncode(sk);
                window.nostrAuth.loginWithNsec(nsec); // 同期
                await handlers.onAuthSuccess('welcome to nostr!');
            } catch (e) {
                handlers.clearLoading();
                alert(e.message);
            }
        },

        logout: () => {
            window.nostrAuth.logout();
            alert('またきてね');
            updateAuthUI();
            if (window.app?.updateLoginUI) window.app.updateLoginUI();
            showAuthUI();
        },

        closeAuth: () => {
            document.getElementById('auth-overlay').style.display = 'none';
            document.getElementById('nsec-input').value = '';
            document.getElementById('npub-input').value = '';
        }
    };

    // リスナー登録
    const bind = (id, fn) => document.getElementById(id)?.addEventListener('click', fn);
    bind('nip07-login', handlers.nip07Login);
    bind('nsec-login', handlers.nsecLogin);
    bind('npub-login', handlers.npubLogin);
    bind('generate-trial-keypair', handlers.generateTrial);
    bind('logout-btn', handlers.logout);
    bind('close-auth', handlers.closeAuth);

    // Escapeキー対応
    const escHandler = (e) => {
        if (e.key === 'Escape' && document.getElementById('auth-overlay').style.display === 'flex') {
            handlers.closeAuth();
        }
    };
    document.addEventListener('keydown', escHandler);
    handlers._escHandler = escHandler;

    authEventHandlers = handlers;
}

/**
 * 状態に応じたUI更新
 */
function updateAuthUI() {
    if (!document.getElementById('auth-login') || !document.getElementById('auth-info')) return;
    const isLogin = window.nostrAuth.isLoggedIn();
    document.getElementById('auth-login').style.display = isLogin ? 'none' : 'block';
    document.getElementById('auth-info').style.display = isLogin ? 'block' : 'none';

    if (isLogin) {
        const npub = NostrTools.nip19.npubEncode(window.nostrAuth.pubkey);
        document.getElementById('auth-npub').textContent = `${npub.slice(0, 10)}...${npub.slice(-4)}`;

        const mode = window.nostrAuth.readOnly ? 'ROM' : (window.nostrAuth.useNIP07 ? 'NIP-07' : 'nsec');
        const modeSpan = document.getElementById('auth-mode');
        modeSpan.textContent = mode;
        modeSpan.style.color = window.nostrAuth.readOnly ? 'var(--fg-muted, #999)' : 'var(--fg-primary, #66b3ff)';

        // 秘密鍵コピーボタンの制御
        const container = document.getElementById('copy-nsec-container');
        container.innerHTML = '';
        if (window.nostrAuth.nsec && !window.nostrAuth.useNIP07) {
            const btn = document.createElement('button');
            btn.textContent = '秘密鍵をコピー';
            btn.style.cssText = 'width: 100%; margin: 0.5rem 0 0 0; height: 2rem; padding: var(--fg-button-padding, 0.25rem 0.75rem); border-radius: 999px; border: 1px solid var(--fg-auth-btn-text, #1976c9); background: var(--fg-surface, #fff); color: var(--fg-auth-btn-text, #1976c9); cursor: pointer; font-size: 0.8rem;';
            btn.onclick = () => {
                navigator.clipboard.writeText(window.nostrAuth.nsec);
                alert('コピーしました！');
            };
            container.appendChild(btn);
        }
    }
}

/**
 * モーダル表示
 */
function showAuthUI() {
    // 初期化順や前段のエラーで未生成でも、書き込み操作から確実に出せるようにする。
    if (!document.getElementById('auth-overlay')) createAuthUI();
    updateAuthUI();
    const overlay = document.getElementById('auth-overlay');
    if (overlay) {
        overlay.style.display = 'flex';
        const target = window.nostrAuth.isLoggedIn() ? 'logout-btn' : 'nip07-login';
        setTimeout(() => document.getElementById(target)?.focus(), 50);
    }
}

/**
 * 破棄
 */
function destroyAuthUI() {
    if (authEventHandlers?._escHandler) {
        document.removeEventListener('keydown', authEventHandlers._escHandler);
    }
    document.getElementById('auth-overlay')?.remove();
    authEventHandlers = null;
}

/**
 * ========================================
 * settingsモーダル共通化（第一歩）
 *
 * 新規JSファイルを増やさず、auth-ui.js に同居させる。
 * 対象ページ: index / kit-ten / lite / okkake / kensaku / tweet
 * （hpp / whatsnostr / petit は対象外）
 *
 * - 共通項目は同じ部品で生成し、ページ固有項目だけ出し分ける
 * - 既存ページにある設定要素（id維持）は新規作成せず、要素ごと
 *   モーダルへ移動する（重複id防止・既存リスナー維持のため）
 * - 設定値は localStorage でページを通して保持する
 *   （kensakuの検索用リレー・okkakeの指定リレーは従来通り別管理）
 * - lite は英語表記＋固有色（CSS変数の上書き）
 * ========================================
 */

const FG_SETTINGS_PAGES = ['index.html', 'kit-ten.html', 'lite.html', 'okkake.html', 'kensaku.html', 'tweet.html'];

function fgPageName() {
    const path = window.location.pathname;
    if (path.endsWith('/') || path === '') return 'index.html';
    const name = path.split('/').pop();
    // 本番（GitHub Pages）では tweet へのリンクが ./tweet?id=... の
    // 拡張子なしURLで、pathname は /flowgazer/tweet になる。
    // そのままだと 'tweet.html' と一致せず settings が生成されないため、
    // 拡張子の無い名前には .html を補って判定する。
    return name.includes('.') ? name : name + '.html';
}

function fgIsLite() {
    return fgPageName() === 'lite.html';
}

/** テーマ（システム／ライト／ダーク、デフォルトはシステム） */
function fgThemeMode() {
    const saved = localStorage.getItem('themeMode');
    return (saved === 'light' || saved === 'dark') ? saved : 'system';
}

function fgApplyTheme() {
    if (!document.body) return;
    const mode = fgThemeMode();
    const dark = mode === 'dark' ||
        (mode === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.body.classList.toggle('dark-mode', dark);
    document.body.classList.toggle('light-mode', !dark);
    const select = document.getElementById('theme-select');
    if (select) select.value = mode;
    // 表示中の名前の色（hexpubkeyからのhsl）も、背景色と同じタイミングで塗り直す。
    // 色を付けた要素には data-fg-name-pubkey が入っている（timeline/okkake/kensaku/tweet-view）。
    if (typeof MyNostrUtils !== 'undefined' && MyNostrUtils.getHslColor) {
        document.querySelectorAll('[data-fg-name-pubkey]').forEach(el => {
            el.style.color = MyNostrUtils.getHslColor(el.dataset.fgNamePubkey, dark);
        });
    }
    // kensaku は名前の色が isDark に依存するため再描画する
    if (window.kensaku?.render) window.kensaku.render();
}

/** CSS変数（色・背景・文字サイズ・太さ・ボタン寸法）とモーダルのスタイル */
function fgInjectSettingsStyle() {
    if (document.getElementById('fg-settings-style')) return;
    const style = document.createElement('style');
    style.id = 'fg-settings-style';
    style.textContent = `
        :root {
            --fg-primary: #66b3ff;
            --fg-bg: #f7f7f7;
            --fg-surface: #fff;
            --fg-text: #666;
            --fg-border: #ddd;
            --fg-font-size: 0.9rem;
            --fg-font-weight: 400;
            --fg-muted: #999;
            --fg-auth-btn-bg: #e3f0ff;
            --fg-auth-btn-text: #1976c9;
            --fg-danger-bg: #ffebee;
            --fg-danger-text: #c62828;
            --fg-pink: #f9c;
            --fg-orange: #ffcc66;
            --fg-button-font-size: 0.8rem;
            --fg-button-height: 1.75rem;
            --fg-button-min-width: 4rem;
            --fg-button-padding: 0.25rem 0.75rem;
            --fg-panel: #fafafa;
            --fg-accent: #ffcc66;
            --link: #66b3ff;
        }
        /* lite は固有色を上書きする（英語表記・色数を減らした現行の見た目を維持） */
        html.fg-lite {
            --fg-primary: #0078D4;
            --fg-auth-btn-bg: #e5f1fb;
            --fg-auth-btn-text: #0078D4;
            --fg-bg: #F3F2F1;
            --fg-surface: #FFFFFF;
            --fg-text: #999;
            --fg-border: #E1DFDD;
            --link: #0078D4;
        }
        body.dark-mode {
            --fg-bg: #132639;
            --fg-surface: #1b263b;
            --fg-text: #ccc;
            --fg-border: #444;
            --fg-muted: #aaa;
            --fg-auth-btn-bg: #173a56;
            --fg-auth-btn-text: #9fd0ff;
            --fg-danger-bg: #4a2328;
            --fg-danger-text: #ffab91;
            --fg-primary: #66b3ff;
            --fg-panel: #1b263b;
            --fg-accent: #f0ad4e;
            --link: #4da3ff;
        }
        html.fg-lite body.dark-mode {
            --fg-primary: #0078D4;
            --fg-auth-btn-bg: #123a56;
            --fg-auth-btn-text: #7cc4ff;
            --link: #0078D4;
            --fg-accent: #0078D4;
            --text-soft: #aaa;
        }
        body.dark-mode #nip07-login {
            background-color: #00796b !important;
            color: #e0f2f1 !important;
        }
        * {
            margin: 0;
            padding: 0;
            box-sizing: border-box;
        }
        html {
            -webkit-text-size-adjust: 100%;
            text-size-adjust: 100%;
        }
        body {
            font-weight: 400;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans JP", "Helvetica Neue", Arial, sans-serif;
            padding: 0.5rem;
            line-height: 1.3;
            background-color: var(--fg-bg);
            color: var(--fg-text);
            font-size: 0.9rem;
        }
        .container {
            max-width: 600px;
            margin: 0 auto 0 0.5rem;
            padding: 0.5rem;
        }
        html.fg-page-okkake .container,
        html.fg-page-kensaku .container {
            padding-bottom: calc(env(safe-area-inset-bottom) + 4rem);
        }
        a { text-decoration: none; }
        html.fg-page-index a,
        html.fg-page-kit-ten a { color: var(--fg-text); }
        html.fg-page-lite a { color: var(--fg-primary); }
        h1 { font-size: 1.1rem; }
        .full-width { width: 100%; }
        .flex-wrap { flex-wrap: wrap; }
        .hidden { display: none; }
        .custom-emoji {
            height: 1.2rem;
            vertical-align: bottom;
        }
        .npub-link,
        .nostr-ref,
        .pubkey-ref {
            color: var(--link);
            text-decoration: none;
        }
        .post-content { overflow-wrap: anywhere; }
        .viewongithub {
            margin-top: 0.5rem;
            text-align: center;
            padding-bottom: 3rem;
        }
        .viewongithub a { color: var(--link) !important; }
        .settings-checkbox-row {
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            gap: 0.25rem;
            margin: 0;
        }
        .settings-checkbox-row input {
            flex-grow: 0 !important;
            width: auto;
            margin: 0;
        }
        .settings-checkbox-row label {
            display: inline-flex;
            align-items: center;
            cursor: pointer;
            white-space: nowrap;
            margin-left: 0.5rem;
            font-size: 0.85rem;
        }
        html.fg-page-okkake,
        html.fg-page-kensaku,
        html.fg-page-tweet { --fg-button-height: 2rem; }
        html.fg-page-tweet body { line-height: 1.5; }
        html.fg-page-tweet .profile-card,
        html.fg-page-tweet #profile-posts-list { line-height: 1.3; }
        button {
            font-weight: 700;
            white-space: nowrap;
            border: none;
            border-radius: 999px;
            cursor: pointer;
        }
        .container button { text-align: center; }
        li.event,
        .event {
            overflow-wrap: anywhere;
            padding: 0.5rem 0.25rem;
            border-top: 1px dashed var(--fg-border);
        }
        html.fg-page-okkake .event,
        html.fg-page-kensaku .event { padding: 0.4rem 0.25rem; }
        html:not(.fg-page-tweet) .post-content {
            display: inline;
            color: var(--fg-text);
        }
        html.fg-page-index .event-liked,
        html.fg-page-kit-ten .event-liked { border-right-color: gold; }
        html.fg-page-lite .event-liked { border-right-color: var(--fg-primary); }
        html.fg-page-okkake .event-liked,
        html.fg-page-kensaku .event-liked,
        html.fg-page-tweet .event-liked { border-right-color: #ffeb3b; }
        input[type="checkbox"] {
            vertical-align: middle;
            cursor: pointer;
        }
        html.fg-page-index .container button,
        html.fg-page-kit-ten .container button {
            background-color: var(--fg-border);
            color: #fff;
        }
        html.fg-page-lite .container button {
            background-color: var(--fg-border);
            color: var(--fg-text);
        }
        html.fg-page-okkake button,
        html.fg-page-kensaku button {
            line-height: 1;
            display: flex;
            align-items: center;
            justify-content: center;
            height: var(--fg-button-height);
            background-color: var(--fg-accent);
            color: #fff;
            margin: 0.25rem 0;
        }
        .flex-container {
            display: flex;
            align-items: center;
            margin: 0;
        }
        .flex-column {
            display: flex;
            flex-direction: column;
            gap: 0.25rem;
        }
        ul {
            list-style: none;
            padding: 0;
            margin: 0.25rem 0;
        }
        html.fg-page-index ul { margin: 0.5rem 0; }
        #timeline .post-content { white-space: normal; }
        html.fg-page-index .tab-button.active,
        html.fg-page-kit-ten .tab-button.active { background: var(--link); }
        #open-ehagaki-modal:hover { transform: scale(1.1); }
        html.fg-page-okkake .time,
        html.fg-page-okkake .author,
        html.fg-page-kensaku .time,
        html.fg-page-kensaku .author {
            color: var(--link);
            text-decoration: none;
            font-weight: normal;
        }
        #load-more.loading::before {
            content: "";
            width: 0.9rem;
            height: 0.9rem;
            background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23ffffff' stroke-width='3' stroke-linecap='round'><path d='M12 2a10 10 0 1 1-10 10' /></svg>");
            background-size: contain;
            animation: spin 1s linear infinite;
        }
        @keyframes spin {
            to { transform: rotate(360deg); }
        }
        .container button:not(.floating-btn):not(#open-tutorial-btn):not(#tutorial-close-button) {
            font-size: var(--fg-button-font-size) !important;
            min-height: var(--fg-button-height);
            min-width: var(--fg-button-min-width);
            padding: var(--fg-button-padding);
        }
        @media (max-width: 767px) {
            .container {
                max-width: 100%;
                margin: 0;
                padding: 0.5rem 0.25rem;
            }
            .container button:not(.floating-btn):not(#open-tutorial-btn) {
                font-size: 0.7rem !important;
            }
        }
        #timeline.pre-wrap-enabled .post-content {
            white-space: pre-wrap;
        }
        /* コンテナを右下に固定（かわいいスケスケボタン） */
        .floating-btn-container {
            position: fixed;
            bottom: 4rem;
            right: 0.5rem;
            display: flex;
            flex-direction: column;
            gap: 0.5rem;
            z-index: 998;
            opacity: 0.1;
            pointer-events: auto;
            transition: opacity 0.3s;
        }
        .floating-btn-container.is-visible {
            opacity: 0.6;
            pointer-events: auto;
        }
        /* ボタン共通 */
        .floating-btn {
            height: 2.5rem;
            width: 2.5rem;
            background-color: var(--link);
            color: white;
            border: none;
            border-radius: 999px;
            cursor: pointer;
            font-size: 1.5rem;
            /* ここはアイコン用の特殊サイズのため維持 */
            font-weight: normal;
            display: flex;
            justify-content: center;
            align-items: center;
            padding-top: 0;
            transition: opacity 0.3s;
        }
        .floating-btn:hover {
            opacity: 1;
        }
        /* 設定モーダル本体（IDで詳細度を高くする） */
        #settings-modal {
            position: fixed;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            background: rgba(0, 0, 0, 0.5);
            display: none;
            justify-content: center;
            align-items: center;
            z-index: 1002;
        }
        /* 設定モーダルの中身 */
        #settings-modal .settings-body {
            background: var(--fg-panel);
            color: var(--fg-text);
            font-size: var(--fg-font-size);
            font-weight: var(--fg-font-weight);
            padding: 0.75rem 1.5rem 1.5rem 1.5rem;
            border-radius: 0.5rem;
            width: 90%;
            max-width: 400px;
            max-height: 85vh;
            overflow-y: auto;
            box-sizing: border-box;
        }
        /* 閉じるボタン */
        #settings-modal .close-btn {
            background: transparent;
            border: none;
            color: inherit;
            font-size: 1.5rem;
            cursor: pointer;
            padding: 0;
        }
        #settings-modal a {
            color: var(--fg-accent);
        }
        .fg-settings-row {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 0.5rem;
            margin: 0.5rem 0;
        }
        /* ラベルは改行させない（okkake のスマホ向け input/select width:100% に
           圧迫されて「ダークモ／ード」と折り返していたため） */
        .fg-settings-row > span {
            white-space: nowrap;
            flex-shrink: 0;
        }
        .fg-settings-row select,
        .fg-settings-row input[type="text"] {
            font-size: var(--fg-font-size);
            color: var(--fg-text);
            background: var(--fg-surface);
            border: 1px solid var(--fg-border);
            border-radius: 4px;
            padding: 0.25rem 0.5rem;
            min-width: 0;
        }
        .fg-settings-row input[type="text"] {
            flex: 1;
        }
        /* kensaku の🔑ボタン（旧 kensaku.html 側CSSから移管） */
        #settings-modal #open-auth {
            background-color: var(--fg-border);
            min-width: 4rem;
            min-height: 2rem;
        }
        #kind-7-content-input { width: 2.2rem; height: 1.5rem; text-align: center; padding: 0; }
        .fg-switch {
            position: relative;
            display: inline-block;
            width: 2.5rem;
            height: 1.4rem;
            flex-shrink: 0;
        }
        .fg-switch input {
            opacity: 0;
            width: 0;
            height: 0;
        }
        .fg-switch .fg-slider {
            position: absolute;
            inset: 0;
            background: var(--fg-border);
            border-radius: 999px;
            transition: background 0.2s;
            cursor: pointer;
        }
        .fg-switch .fg-slider::before {
            content: '';
            position: absolute;
            width: 1.1rem;
            height: 1.1rem;
            left: 0.15rem;
            top: 0.15rem;
            background: #fff;
            border-radius: 50%;
            transition: transform 0.2s;
        }
        .fg-switch input:checked + .fg-slider {
            background: var(--fg-primary);
        }
        .fg-switch input:checked + .fg-slider::before {
            transform: translateX(1.1rem);
        }
        .fg-switch input:disabled + .fg-slider {
            opacity: 0.5;
            cursor: default;
        }
        /* ---- ダークモードの個別要素対応 ---- */
        body.dark-mode input,
        body.dark-mode textarea,
        body.dark-mode select {
            background-color: var(--fg-surface);
            color: var(--fg-text);
            border-color: var(--fg-border);
        }
        body.dark-mode input::placeholder,
        body.dark-mode textarea::placeholder {
            color: #888;
        }
        body.dark-mode li.event,
        body.dark-mode .event {
            border-top-color: var(--fg-border);
        }
        body.dark-mode a {
            color: var(--link);
        }
        body.dark-mode .main-nav {
            background-color: rgba(27, 38, 59, 0.92);
        }
        body.dark-mode .main-nav a {
            color: var(--fg-text);
        }
        body.dark-mode .main-nav a:hover {
            background-color: rgba(255, 255, 255, 0.08);
            color: #fff;
        }
        body.dark-mode .main-nav a span {
            color: #aaa;
        }
        body.dark-mode .site-title {
            color: var(--fg-text);
        }
        body.dark-mode #ehagaki-modal > div {
            background: var(--fg-surface);
        }
        /* 長押しメニュー（action-menu.js 生成） */
        body.dark-mode .lp-menu:not(.circular) {
            background: var(--fg-surface);
        }
        body.dark-mode .lp-menu:not(.circular) .lp-item {
            color: var(--fg-text);
        }
        body.dark-mode .lp-menu:not(.circular) .lp-item:hover,
        body.dark-mode .lp-menu:not(.circular) .lp-item.selected {
            background-color: rgba(255, 255, 255, 0.08);
        }
        body.dark-mode .lp-menu.circular .lp-item {
            background: var(--fg-surface);
        }
        body.dark-mode .lp-menu.circular .lp-item.selected {
            background: var(--fg-surface);
        }
        /* index / kit-ten: 白文字の薄いボタンとタブ */
        html.fg-page-index body.dark-mode .container button,
        html.fg-page-kit-ten body.dark-mode .container button {
            background-color: #33475f;
            color: #eee;
        }
        html.fg-page-index body.dark-mode .tab-button.active,
        html.fg-page-kit-ten body.dark-mode .tab-button.active {
            background-color: var(--link);
            color: #fff;
        }
        html.fg-page-index body.dark-mode #send-new-post,
        html.fg-page-index body.dark-mode #subscribe-relay,
        html.fg-page-index body.dark-mode #apply-filter,
        html.fg-page-index body.dark-mode #clear-filter,
        html.fg-page-kit-ten body.dark-mode #send-new-post,
        html.fg-page-kit-ten body.dark-mode #subscribe-relay,
        html.fg-page-kit-ten body.dark-mode #apply-filter,
        html.fg-page-kit-ten body.dark-mode #clear-filter {
            background-color: var(--fg-accent);
            color: #fff;
        }
        html.fg-page-index body.dark-mode #load-more,
        html.fg-page-kit-ten body.dark-mode #load-more {
            background-color: var(--link);
            color: #fff;
        }
        /* tweet: カード類 */
        html.fg-page-tweet body.dark-mode .related-post-card,
        html.fg-page-tweet body.dark-mode .reaction-group,
        html.fg-page-tweet body.dark-mode .profile-card,
        html.fg-page-tweet body.dark-mode a.ogp-card,
        html.fg-page-tweet body.dark-mode .channel-card,
        html.fg-page-tweet body.dark-mode .generic-event-card,
        html.fg-page-tweet body.dark-mode .fallback-card {
            background-color: var(--fg-surface);
            color: var(--fg-text);
            border-color: var(--fg-border);
        }
        html.fg-page-tweet body.dark-mode .profile-name,
        html.fg-page-tweet body.dark-mode .about-text {
            color: var(--fg-text);
        }
        html.fg-page-tweet body.dark-mode .reaction-container {
            background: rgba(255, 179, 193, 0.12);
        }
        html.fg-page-tweet body.dark-mode .repost-banner,
        html.fg-page-tweet body.dark-mode .channel-context-banner {
            background: rgba(124, 111, 224, 0.18);
        }
        html.fg-page-tweet body.dark-mode .chat-bubble,
        html.fg-page-tweet body.dark-mode .generic-event-json,
        html.fg-page-tweet body.dark-mode .fallback-json,
        html.fg-page-tweet body.dark-mode .fallback-id-text,
        html.fg-page-tweet body.dark-mode .fallback-relay-badge {
            background: var(--fg-surface);
            color: var(--fg-text);
        }
        html.fg-page-tweet body.dark-mode .ogp-card-description,
        html.fg-page-tweet body.dark-mode .channel-about,
        html.fg-page-tweet body.dark-mode .chat-meta {
            color: #aaa;
        }
        html.fg-page-tweet body.dark-mode .poll-vote-btn {
            background: var(--fg-surface);
        }
        html.fg-page-tweet body.dark-mode .profile-image,
        html.fg-page-tweet body.dark-mode .profile-picture,
        html.fg-page-tweet body.dark-mode .chat-avatar {
            background: var(--fg-surface);
        }
    `;
    document.head.appendChild(style);
}

/** 既存要素があればそれを使い、無ければ作る（id維持・重複防止） */
function fgTakeOrCreate(id, create) {
    const existing = document.getElementById(id);
    if (existing) {
        // 旧ラベルはモーダル側で作り直すので取り除く
        document.querySelectorAll(`label[for="${id}"]`).forEach(label => label.remove());
        existing.classList.remove('hidden');
        existing.style.display = '';
        return existing;
    }
    return create();
}

function fgCheckboxRow(labelText, input) {
    const row = document.createElement('div');
    row.className = 'fg-settings-row';
    const label = document.createElement('span');
    label.textContent = labelText;
    const switchLabel = document.createElement('label');
    switchLabel.className = 'fg-switch';
    const slider = document.createElement('span');
    slider.className = 'fg-slider';
    switchLabel.append(input, slider);
    row.append(label, switchLabel);
    return row;
}

function createSettingsUI() {
    const page = fgPageName();
    if (!FG_SETTINGS_PAGES.includes(page)) return;
    if (document.getElementById('fg-settings-built')) return;

    const lite = fgIsLite();
    document.documentElement.classList.add('fg-page-' + page.replace('.html', ''));
    if (lite) document.documentElement.classList.add('fg-lite');
    fgInjectSettingsStyle();

    const t = lite ? {
        title: 'settings',
        autoUpdate: 'auto update',
        preWrap: 'line break',
        kind42: 'view kind:42',
        kind7Fixed: 'kind:7 fixed',
        kind7Content: 'kind:7 content',
        theme: 'theme',
        themeSystem: 'system',
        themeLight: 'light',
        themeDark: 'dark',
    } : {
        title: 'settings',
        autoUpdate: '自動更新',
        preWrap: '改行を表示する',
        kind42: 'チャンネル投稿を表示する',
        kind7Fixed: 'ふぁぼ固定',
        kind7Content: 'ふぁぼマーク',
        theme: 'ダークモード',
        themeSystem: 'システム',
        themeLight: 'ライト',
        themeDark: 'ダーク',
    };

    // ページ固有要素は旧モーダルを消す前に確保する（リスナーごと移動する）
    const specific = {
        sortOrder: document.getElementById('sort-order'),
        showConfigBtn: document.getElementById('show-config-btn'),
        normalRelay: document.getElementById('normal-relay'),
        normalRelayNote: document.getElementById('normal-relay-note'),
        relaySuggestions: document.querySelector('#settings-modal datalist[data-relay-suggestions]'),
        openAuth: document.getElementById('open-auth'),
    };
    if (specific.normalRelay) {
        document.querySelectorAll('label[for="normal-relay"]').forEach(label => label.remove());
    }

    // 共通項目の要素（既存があれば移動、無ければ作成）
    const makeCheckbox = (id, checked) => () => {
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.id = id;
        input.checked = checked;
        return input;
    };
    const autoUpdateToggle = fgTakeOrCreate('auto-update-toggle', makeCheckbox('auto-update-toggle', true));
    const preWrapToggle = fgTakeOrCreate('pre-wrap-toggle', makeCheckbox('pre-wrap-toggle', false));
    const kind42Toggle = fgTakeOrCreate('toggle-kind42', makeCheckbox('toggle-kind42', false));
    const kind7FixedToggle = fgTakeOrCreate('kind-7-fixed-toggle', makeCheckbox('kind-7-fixed-toggle', true));
    const kind7ContentInput = fgTakeOrCreate('kind-7-content-input', () => {
        const input = document.createElement('input');
        input.type = 'text';
        input.id = 'kind-7-content-input';
        input.maxLength = 10;
        input.value = '⭐';
        return input;
    });
    // 旧 wrapper は作り直す（中身の input は確保済み）
    document.getElementById('kind-7-content-wrapper')?.remove();

    // 保存済み設定を反映（デフォルト: 自動更新オン／改行オフ／チャンネル投稿オフ／ふぁぼ固定する）
    autoUpdateToggle.checked = localStorage.getItem('autoUpdate') !== 'false';
    preWrapToggle.checked = localStorage.getItem('preWrapEnabled') === 'true';
    kind42Toggle.checked = localStorage.getItem('showKind42') === 'true';
    kind7FixedToggle.checked = (localStorage.getItem('kind7Mode') || 'fixed') !== 'picker';
    const savedFavMark = localStorage.getItem('favMark');
    if (savedFavMark) kind7ContentInput.value = savedFavMark;
    document.getElementById('timeline')?.classList.toggle('pre-wrap-enabled', preWrapToggle.checked);

    // モーダル本体
    const modal = document.createElement('div');
    modal.id = 'settings-modal';
    modal.style.display = 'none';
    const body = document.createElement('div');
    body.className = 'settings-body';
    modal.appendChild(body);

    const headerRow = document.createElement('div');
    headerRow.className = 'fg-settings-row';
    const title = document.createElement('span');
    title.textContent = t.title;
    title.style.fontWeight = 'bold';
    const closeBtn = document.createElement('button');
    closeBtn.id = 'close-settings';
    closeBtn.className = 'close-btn';
    closeBtn.textContent = '×';
    headerRow.append(title, closeBtn);
    body.appendChild(headerRow);

    const autoUpdateRow = fgCheckboxRow(t.autoUpdate, autoUpdateToggle);
    const preWrapRow = fgCheckboxRow(t.preWrap, preWrapToggle);
    const kind42Row = fgCheckboxRow(t.kind42, kind42Toggle);
    if (page === 'tweet.html') {
        // tweet詳細はタイムラインではないため、この3項目は隠す（要素はDOMに残す）
        autoUpdateRow.style.display = 'none';
        preWrapRow.style.display = 'none';
        kind42Row.style.display = 'none';
    }
    if (page === 'kensaku.html' || page === 'okkake.html') {
        // kensaku/okkakeでは自動更新とチャンネル投稿の意味が薄いため隠す（要素はDOMに残す）
        // 改行を表示するは投稿の見た目に関係するので残す
        autoUpdateRow.style.display = 'none';
        kind42Row.style.display = 'none';
    }
    body.append(autoUpdateRow, preWrapRow, kind42Row);
    const kind7FixedRow = fgCheckboxRow(t.kind7Fixed, kind7FixedToggle);
    if (page === 'index.html') {
        // index は初心者向けのため「ふぁぼ固定」トグルは隠す（要素自体は app.js が参照するので DOM には残す）
        kind7FixedRow.style.display = 'none';
    }
    body.appendChild(kind7FixedRow);

    const kind7Wrapper = document.createElement('div');
    kind7Wrapper.id = 'kind-7-content-wrapper';
    kind7Wrapper.className = 'fg-settings-row';
    const kind7Label = document.createElement('span');
    kind7Label.textContent = t.kind7Content;
    kind7Wrapper.append(kind7Label, kind7ContentInput);
    kind7Wrapper.style.display = (page === 'index.html' || kind7FixedToggle.checked) ? '' : 'none';
    body.appendChild(kind7Wrapper);

    // ダークモード（システム／ライト／ダーク）
    const themeRow = document.createElement('div');
    themeRow.className = 'fg-settings-row';
    const themeLabel = document.createElement('span');
    themeLabel.textContent = t.theme;
    const themeSelect = document.createElement('select');
    themeSelect.id = 'theme-select';
    [['system', t.themeSystem], ['light', t.themeLight], ['dark', t.themeDark]].forEach(([value, text]) => {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = text;
        themeSelect.appendChild(option);
    });
    themeSelect.value = fgThemeMode();
    themeRow.append(themeLabel, themeSelect);
    body.appendChild(themeRow);

    // ページ固有項目
    // okkake/kensakuのリンクは、クエリ付きで開いたときに
    // クエリなしのそのページへ戻るためのもの（自分自身を指す）
    if (page === 'okkake.html') {
        if (specific.sortOrder) body.appendChild(specific.sortOrder);
        const row = document.createElement('div');
        row.className = 'fg-settings-row';
        const link = document.createElement('a');
        link.href = './okkake.html';
        link.textContent = 'okkake';
        row.appendChild(link);
        if (specific.showConfigBtn) row.appendChild(specific.showConfigBtn);
        body.appendChild(row);
    }
    if (page === 'kensaku.html') {
        if (specific.normalRelay) {
            const row = document.createElement('div');
            row.className = 'fg-settings-row';
            const label = document.createElement('span');
            label.textContent = 'ふぁぼりつ先';
            row.append(label, specific.normalRelay);
            if (specific.relaySuggestions) row.appendChild(specific.relaySuggestions);
            body.appendChild(row);
            if (specific.normalRelayNote) body.appendChild(specific.normalRelayNote);
        }
        const row = document.createElement('div');
        row.className = 'fg-settings-row';
        const link = document.createElement('a');
        link.href = './kensaku.html';
        link.textContent = 'kensaku';
        row.appendChild(link);
        if (specific.openAuth) row.appendChild(specific.openAuth);
        body.appendChild(row);
    }

    // 旧モーダル（okkake/kensaku）を取り除いてから新しいものを置く
    document.querySelectorAll('#settings-modal').forEach(el => { if (el !== modal) el.remove(); });
    const builtMark = document.createElement('span');
    builtMark.id = 'fg-settings-built';
    builtMark.style.display = 'none';
    modal.appendChild(builtMark);
    document.body.appendChild(modal);

    // push-menu（kit-ten / lite）: 開閉の配線を共通化する
    // kit-ten は共通項目が抜けた分、高さを詰める。
    // lite は HTML 側の height / data-closed-margin をそのまま使う。
    if (page === 'kit-ten.html' || page === 'lite.html') {
        const pushMenu = document.getElementById('push-menu');
        if (pushMenu) {
            if (page === 'kit-ten.html') {
                pushMenu.style.height = '13.5rem';
                pushMenu.style.marginTop = '-11rem';
            }
            const closedMargin = pushMenu.dataset.closedMargin || '-11rem';
            // lite は見えている行の option ボタン（show/hide-settings）で開閉する。
            // ボタンの表示切替は app.js 側の詳細設定トグルが担当する。
            const toggleSelector = page === 'lite.html'
                ? '#show-settings, #hide-settings'
                : 'button[onclick*="push-menu"], #toggle-push-menu';
            document.querySelectorAll(toggleSelector).forEach(btn => {
                btn.removeAttribute('onclick');
                btn.addEventListener('click', () => {
                    const content = document.getElementById('menu-content');
                    if (pushMenu.style.marginTop === '0px') {
                        pushMenu.style.marginTop = closedMargin;
                        if (content) content.style.display = 'none';
                    } else {
                        pushMenu.style.marginTop = '0px';
                        if (content) content.style.display = 'flex';
                    }
                });
            });
        }
    }

    // フローティングボタン（画面上部に戻る＋settings）
    // okkake/kensaku は既存の floating-btn-container を活かす
    let openSettingsBtn = document.getElementById('open-settings');
    if (!openSettingsBtn) {
        const container = document.createElement('div');
        container.className = 'floating-btn-container';
        const scrollTopBtn = document.createElement('button');
        scrollTopBtn.type = 'button';
        scrollTopBtn.id = 'scroll-top-btn';
        scrollTopBtn.className = 'floating-btn';
        scrollTopBtn.textContent = '⏫';
        scrollTopBtn.style.display = 'none';
        scrollTopBtn.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
        window.addEventListener('scroll', () => {
            scrollTopBtn.style.display = window.scrollY > 400 ? 'flex' : 'none';
        }, { passive: true });
        openSettingsBtn = document.createElement('button');
        openSettingsBtn.type = 'button';
        openSettingsBtn.id = 'open-settings';
        openSettingsBtn.className = 'floating-btn settings-btn';
        openSettingsBtn.textContent = '⚙️';
        container.append(scrollTopBtn, openSettingsBtn);
        document.body.appendChild(container);
    }

    // スケスケボタン: スクロール時やホバー/フォーカス時に濃くする
    // okkake は自前の is-visible 制御があるため触らない
    if (page !== 'okkake.html') {
        const floatingContainer = openSettingsBtn.closest('.floating-btn-container');
        if (floatingContainer) {
            const updateFloatingVisibility = () => {
                floatingContainer.classList.toggle('is-visible', window.scrollY > 400);
            };
            window.addEventListener('scroll', updateFloatingVisibility, { passive: true });
            updateFloatingVisibility();
            floatingContainer.addEventListener('mouseenter', () => floatingContainer.classList.add('is-visible'));
            floatingContainer.addEventListener('mouseleave', updateFloatingVisibility);
            floatingContainer.addEventListener('focusin', () => floatingContainer.classList.add('is-visible'));
            floatingContainer.addEventListener('focusout', updateFloatingVisibility);
            floatingContainer.addEventListener('touchstart', () => floatingContainer.classList.add('is-visible'), { passive: true });
        }
    }

    const openModal = () => { modal.style.display = 'flex'; };
    const closeModal = () => { modal.style.display = 'none'; };
    openSettingsBtn.addEventListener('click', openModal);
    closeBtn.addEventListener('click', closeModal);
    modal.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && modal.style.display === 'flex') closeModal();
    });

    // 共通項目の保存（app.js / okkake.js / kensaku.js 側の既存ハンドラとも同じキー・同じ値）
    autoUpdateToggle.addEventListener('change', (e) => {
        localStorage.setItem('autoUpdate', e.target.checked.toString());
    });
    preWrapToggle.addEventListener('change', (e) => {
        localStorage.setItem('preWrapEnabled', e.target.checked.toString());
        document.getElementById('timeline')?.classList.toggle('pre-wrap-enabled', e.target.checked);
    });
    kind42Toggle.addEventListener('change', (e) => {
        localStorage.setItem('showKind42', e.target.checked.toString());
    });
    kind7FixedToggle.addEventListener('change', (e) => {
        localStorage.setItem('kind7Mode', e.target.checked ? 'fixed' : 'picker');
        kind7Wrapper.style.display = e.target.checked ? '' : 'none';
    });
    kind7ContentInput.addEventListener('change', (e) => {
        const chars = Array.from(e.target.value);
        const singleChar = chars.length > 0 ? chars[0] : '+';
        localStorage.setItem('favMark', singleChar);
        e.target.value = singleChar;
    });
    themeSelect.addEventListener('change', (e) => {
        localStorage.setItem('themeMode', e.target.value);
        fgApplyTheme();
    });

    fgApplyTheme();
}

// テーマは描画のちらつきを減らすため、読み込み時点で一度適用する
if (FG_SETTINGS_PAGES.includes(fgPageName())) {
    document.documentElement.classList.add('fg-page-' + fgPageName().replace('.html', ''));
    if (fgIsLite()) document.documentElement.classList.add('fg-lite');
    fgInjectSettingsStyle();
    fgApplyTheme();
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
        if (fgThemeMode() === 'system') fgApplyTheme();
    });
}

// 初期化
document.addEventListener('DOMContentLoaded', () => {
    createSettingsUI();
    createAuthUI();
});
window.addEventListener('beforeunload', destroyAuthUI);