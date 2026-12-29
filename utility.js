/**
 * Nostr自分用ユーティリティライブラリ
 */
const MyNostrUtils = {
    // --- 0. 共通定数 ---
    DEFAULT_RELAY: 'wss://r.kojira.io/',
    // 各ページ共通のリレー候補（kensaku の検索先だけ固有候補）
    RELAY_SUGGESTIONS: [
        'wss://r.kojira.io/',
        'wss://yabu.me/',
        'wss://nostr.compile-error.net/',
        'wss://relay-jp.nostr.wirednet.jp/',
        'wss://relay.damus.io/',
        'wss://nos.lol/',
        'wss://relay.primal.net/'
    ],
    _CLIENT_TAG: ['client', 'flowgazer', '31990:a19caaa8404721584746fb0e174cf971a94e0f51baaf4c4e8c6e54fa88985eaf:1755917022711', 'wss://relay.nostr.band/'],
    // 署名時に書き換えられても元が汚れないようコピーを返す
    clientTag() { return [...this._CLIENT_TAG]; },
    _relayListFetchedFor: new Set(),

    // data-relay-suggestions を持つ datalist に共通候補を入れる
    initRelaySuggestions() {
        document.querySelectorAll('datalist[data-relay-suggestions]').forEach(list => {
            this._appendRelayOptions(list, this.RELAY_SUGGESTIONS);
        });
    },
    _appendRelayOptions(list, urls) {
        const seen = new Set([...list.options].map(o => o.value.replace(/\/+$/, '')));
        urls.forEach(url => {
            if (!url || seen.has(url.replace(/\/+$/, ''))) return;
            seen.add(url.replace(/\/+$/, ''));
            const opt = document.createElement('option');
            opt.value = url;
            list.appendChild(opt);
        });
    },
    // サインイン時に kind:10002 を既存接続で取得し、候補に追加する（新規接続は作らない）
    fetchMyRelaySuggestions(relayManager, pubkey) {
        const list = document.querySelector('datalist[data-relay-suggestions]');
        if (!list || !relayManager || !pubkey) return;
        const key = `${pubkey}@${relayManager.url || ''}`;
        if (this._relayListFetchedFor.has(key)) return;
        this._relayListFetchedFor.add(key);
        let done = false;
        const finish = () => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            relayManager.unsubscribe('my-relay-list');
        };
        const timer = setTimeout(finish, 8000);
        const ok = relayManager.subscribe('my-relay-list', { kinds: [10002], authors: [pubkey], limit: 1 }, (type, event) => {
            if (type === 'EVENT' && event) {
                const urls = event.tags.filter(t => t[0] === 'r' && t[1]).map(t => t[1]);
                this._appendRelayOptions(list, urls);
                finish();
            } else if (type === 'EOSE') {
                finish();
            }
        });
        if (!ok) { this._relayListFetchedFor.delete(key); finish(); }
    },

    // --- 1. 識別子・デコード系 ---

    /**
     * npub, nprofile, NIP-05, HexをHex(64文字)に正規化する
     */
    async normalizeToHex(input) {
        if (!input) return null;
        const str = input.trim();

        // NIP-05 (user@domain)
        if (str.includes('@')) {
            try {
                const profile = await window.NostrTools.nip05.queryProfile(str);
                return profile?.pubkey || null;
            } catch (e) {
                console.error("NIP-05解決エラー:", e);
                return null;
            }
        }

        // NIP-19 (npub, nprofile)
        if (str.startsWith('npub1') || str.startsWith('nprofile1')) {
            try {
                const decoded = window.NostrTools.nip19.decode(str);
                return decoded.type === 'nprofile' ? decoded.data.pubkey : decoded.data;
            } catch (e) {
                console.error("NIP-19デコードエラー:", e);
                return null;
            }
        }

        // 素のHex
        if (/^[a-f0-9]{64}$/i.test(str)) return str;

        return null;
    },

    // --- 2. 名前解決系 ---

    /**
     * プロフィールオブジェクトから最適な表示名を取得する
     */
    getDisplayName(profile, pubkey) {
        if (!profile) return pubkey.substring(0, 8); // プロフィールがなければHex短縮

        // 優先順位: name > display_name > nip05(ドメイン) > Hex短縮
        if (profile.name?.trim()) return profile.name;
        if (profile.display_name?.trim()) return profile.display_name;

        if (profile.nip05?.includes('@')) {
            return profile.nip05.split('@')[1];
        }

        return pubkey.substring(0, 8);
    },

    // --- 3. デザイン・色彩系 ---

    /**
     * 16進数6桁から色相(0-360)を算出（RGB→HSL変換）
     */
    hexToHue(hex6) {
        const r = parseInt(hex6.slice(0, 2), 16) / 255;
        const g = parseInt(hex6.slice(2, 4), 16) / 255;
        const b = parseInt(hex6.slice(4, 6), 16) / 255;

        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        const d = max - min;

        let h = 0;

        if (d !== 0) {
            switch (max) {
                case r:
                    h = ((g - b) / d) % 6;
                    break;
                case g:
                    h = (b - r) / d + 2;
                    break;
                case b:
                    h = (r - g) / d + 4;
                    break;
            }
            h *= 60;
            if (h < 0) h += 360;
        }

        return Math.round(h);
    },

    /**
     * 公開鍵から色相(0-360)を算出
     */
    pubkeyToHue(pubkey) {
        const hex6 = pubkey.substring(0, 6);
        return this.hexToHue(hex6);
    },

    /**
     * 色相から読みやすいHSLカラーを生成（ダーク/ライトモード自動判定）
     */
    getHslColor(pubkey, isDark = null) {
        const hue = this.pubkeyToHue(pubkey);

        // isDark が null の場合、settingsのテーマ（bodyのクラス）を優先して参照する。
        // クラスがどちらも付いていない場合（対象外ページや初期化前）は
        // ブラウザの prefers-color-scheme にフォールバックする。
        if (isDark === null) {
            const bodyClass = document.body?.classList;
            if (bodyClass?.contains('dark-mode')) {
                isDark = true;
            } else if (bodyClass?.contains('light-mode')) {
                isDark = false;
            } else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
                isDark = true;
            } else {
                isDark = false;
            }
        }
        // 黄色系(50-190)はライトモードで見づらいため明るさを調整
        const lightness = isDark ? 80 : ((hue >= 50 && hue <= 190) ? 45 : 60);
        return `hsl(${hue}, 95%, ${lightness}%)`;
    },

    // --- 4. テキスト処理・セキュリティ系 ---

    /**
     * contentがJSONメタデータのkindを1行表示用に要約する。
     * 対象外のkindでは null を返す（呼び出し側で通常表示する）
     */
    summarizeJsonContent(event) {
        const labels = { 0: 'Profile', 40: 'Channel Create', 41: 'Channel Data', 31990: 'App', 30030: 'Emoji Set' };
        const label = labels[event.kind];
        if (!label) return null;
        try {
            const parsed = JSON.parse(event.content || '{}');
            if (event.kind === 0) {
                return `[Profile: ${parsed.display_name || ''}@${parsed.name || 'noname'} bio:${parsed.about || 'none'} web:${parsed.website || 'none'}]`.replace(/\n/g, ' ');
            }
            const name = parsed.name || parsed.title || 'Untitled';
            const about = parsed.about ? ` ${String(parsed.about).replace(/\n/g, ' ')}` : '';
            return `[${label}: ${name}]${about}`;
        } catch (e) {
            return `[${label}]`;
        }
    },

    /**
     * HTMLエスケープ処理
     */
    escapeHtml(str) {
        if (!str) return '';
        const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
        return str.replace(/[&<>"']/g, m => map[m]);
    },

    /**
     * バイト数を考慮した文字列カット
     */
    truncateByByte(str, maxBytes) {
        let b = 0;
        for (let i = 0; i < str.length; i++) {
            const c = str.charCodeAt(i);
            b += (c <= 0x7f) ? 1 : 2;
            if (b > maxBytes) return str.substring(0, i) + '...';
        }
        return str;
    },

    // --- 5. メディア・リンク処理系 ---

    /**
     * URLを判定して、画像/動画/リンクのHTML要素(または文字列)を返す
     */
parseUrl(url, options = { expandMedia: false }) {
        const escapeAttr = (str) => String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');

        const escapeHtml = (str) => String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');

        // http: / https: スキームのみ許可（XSS対策）
        let isSafeHttpUrl = false;
        try {
            const parsed = new URL(String(url), window.location.href);
            isSafeHttpUrl = parsed.protocol === 'http:' || parsed.protocol === 'https:';
        } catch (_) {
            isSafeHttpUrl = false;
        }

        if (!isSafeHttpUrl) {
            return escapeHtml(url);
        }

        const safeUrlAttr = escapeAttr(url);
        const safeUrlHtml = escapeHtml(url);

        if (!window.__flowgazerModalLinkDelegated) {
            window.__flowgazerModalLinkDelegated = true;
            document.addEventListener('click', (event) => {
                // 中クリック・修飾キー押下時はブラウザのデフォルト動作（新規タブ等）を尊重
                if (
                    event.defaultPrevented ||
                    event.button !== 0 ||
                    event.metaKey ||
                    event.ctrlKey ||
                    event.shiftKey ||
                    event.altKey
                ) {
                    return;
                }

                const link = event.target.closest('a.nostr-ref[data-modal-url]');
                if (!link) return;

                const targetUrl = link.getAttribute('data-modal-url');
                if (!targetUrl) return;

                event.preventDefault();
                if (typeof window.openModal === 'function') {
                    window.openModal(targetUrl);
                }
            });
        }

        const isImage = /\.(jpeg|jpg|gif|png|webp|avif|heic|svg)([?#].*)?$/i.test(url);
        const isVideo = /\.(mp4|webm|ogv|mov)([?#].*)?$/i.test(url);

        if (isImage || isVideo) {
            // オプションで「メディア展開」が有効な場合
            if (options.expandMedia) {
                if (isImage) {
                    return `<img src="${safeUrlAttr}" alt="image" class="post-image" style="max-width:100%; height:auto; display:block; margin:10px 0;">`;
                }
                if (isVideo) {
                    return `<video src="${safeUrlAttr}" controls class="post-video" style="max-width:100%; height:auto; display:block; margin:10px 0;"></video>`;
                }
            }

            // デフォルト（従来通り）：モーダル用のリンクを返す（hrefは実URL、通常クリックは委譲ハンドラでモーダル表示）
            const label = isImage ? '[画像を表示]' : '[動画を表示]';
            return `<a href="${safeUrlAttr}" data-modal-url="${safeUrlAttr}" class="nostr-ref">${label}</a>`;
        }

        // 画像・動画以外
        return `<a href="${safeUrlAttr}" target="_blank" rel="noopener noreferrer" class="nostr-ref">${safeUrlHtml}</a>`;
    },

    // linkify も options を受け取る
    // options.hashtag: 'kensaku'（kensaku.htmlのtタグ検索へ）/ 'ehagaki'（ehagakiモーダルを#タグ入りで開く）/ 'ehagaki-link'（ehagakiを別タブで#タグ入りで開く）
    // options.hashtagTags を渡した場合は、その t タグがあるハッシュタグだけをリンクにする。
    // flowgazer 本体で書いた # は t タグにならないため、本文中の見た目だけで
    // リンク化せず、eHagaki 等で t タグ付きになったものだけを描画し分ける。
    linkify(text, options = { expandMedia: false }) {
        const combinedRegex = /(https?:\/\/[\w/:%#\$&\?\(\)~\.=\+\-;\*!@]+)|(nostr:[a-z0-9]+1[a-z0-9]+)|(?<=^|[\s>])#([\p{L}\p{N}_]+)/giu;
        const hashtagTags = Array.isArray(options.hashtagTags)
            ? new Set(options.hashtagTags
                .filter(tag => tag?.[0] === 't' && tag[1])
                .map(tag => String(tag[1]).toLowerCase()))
            : null;

        return text.replace(combinedRegex, (match, url, nostrRef, hashtag) => {
            if (hashtag) {
                if (hashtagTags && !hashtagTags.has(hashtag.toLowerCase())) return match;
                if (options.hashtag === 'ehagaki') {
                    return `<a href="#" class="hashtag-link" onclick="window.ehagakiManager?.open({ content: '#${hashtag} ' }); return false;">#${hashtag}</a>`;
                }
                if (options.hashtag === 'ehagaki-link') {
                    return `<a href="https://lokuyow.github.io/ehagaki/?content=${encodeURIComponent('#' + hashtag + ' ')}" target="_blank" rel="noreferrer" class="hashtag-link">#${hashtag}</a>`;
                }
                if (options.hashtag === 'kensaku') {
                    return `<a href="./kensaku.html?tag=${encodeURIComponent(hashtag)}" target="_blank" rel="noreferrer" class="hashtag-link">#${hashtag}</a>`;
                }
                return match;
            }
            if (match.toLowerCase().startsWith("nostr:")) {
                const nip19 = match.substring(6);
                return `<a href="./tweet?id=${nip19}" target="_blank" rel="noreferrer" class="nostr-ref">nostr:${nip19.substring(0, 10)}...</a>`;
            }
            // parseUrl にオプションを渡す
            return this.parseUrl(match, options);
        });
    },

    // --- 6. モーダル・初期化系 ---

    /**
     * モーダルのHTML/CSSを自動注入し、イベントを設定する
     */
    initModal() {
        // 1. CSSを自動注入
        if (!document.getElementById('my-nostr-modal-style')) {
            const style = document.createElement('style');
            style.id = 'my-nostr-modal-style';
            style.textContent = `
                .hashtag-link { color: #66B3FF; text-decoration: none; }
                .event-liked { border-right-width: .3rem; border-right-style: solid; }
                .modal { display:none; position:fixed; z-index:9999; left:0; top:0; width:100%; height:100%; overflow:auto; background-color:rgba(0,0,0,0.2); backdrop-filter:blur(5px); -webkit-backdrop-filter:blur(5px); }
                .modal-content { margin:auto; display:flex; align-items:center; justify-content:center; width:100%; height:100%; position:relative; }
                .modal-image { max-width:90%; max-height:85svh; object-fit:contain; }
                .modal-video { max-width:90%; max-height:85svh; }
                .close-button { position:absolute; top:20px; right:30px; color:#fff; font-size:40px; font-weight:bold; cursor:pointer; transition:0.3s; z-index:10001; }
                .close-button:hover { color:#ccc; }
            `;
            document.head.appendChild(style);
        }

        // 2. HTML構造を自動作成（placeholderがなければbody直下に追加）
        let placeholder = document.getElementById('modal-placeholder');
        if (!placeholder) {
            placeholder = document.createElement('div');
            placeholder.id = 'modal-placeholder';
            document.body.appendChild(placeholder);
        }

        placeholder.innerHTML = `
            <div id="modal" class="modal">
                <span class="close-button">&times;</span>
                <div class="modal-content">
                    <img id="modal-image" class="modal-image" src="" alt="image">
                    <video id="modal-video" class="modal-video" controls playsinline style="display:none;"></video>
                </div>
            </div>
        `;

        // 3. イベントリスナーの設定
        const modal = document.getElementById('modal');
        const closeBtn = modal.querySelector('.close-button');

        const modalVideo = document.getElementById('modal-video');
        const closeModal = () => {
            modal.style.display = 'none';
            if (modalVideo) {
                modalVideo.pause();
                modalVideo.removeAttribute('src');
                modalVideo.load();
            }
        };

        closeBtn.onclick = closeModal;
        // 動画プレイヤーの操作（再生/停止・シーク）で閉じないよう、動画自体のクリックは対象外
        modal.onclick = (e) => { if (e.target === modal || e.target.classList.contains('modal-content') || e.target.id === 'modal-image') closeModal(); };

        document.addEventListener('keydown', (e) => {
            if (e.key === "Escape" && modal.style.display === "block") closeModal();
        });

        // 4. グローバル関数 openModal を定義（既存コードとの互換性のため）
        window.openModal = (mediaUrl) => {
            const modalImg = document.getElementById('modal-image');
            const modalVid = document.getElementById('modal-video');
            if (!modal || !modalImg) return;
            const isVideo = /\.(mp4|webm|ogv|mov)$/i.test(String(mediaUrl || '').split(/[?#]/)[0]);
            if (isVideo && modalVid) {
                // 自動再生はしない。controls で再生/停止・シークできる
                modalImg.style.display = 'none';
                modalImg.removeAttribute('src');
                modalVid.src = mediaUrl;
                modalVid.style.display = 'block';
            } else {
                if (modalVid) {
                    modalVid.pause();
                    modalVid.removeAttribute('src');
                    modalVid.load();
                    modalVid.style.display = 'none';
                }
                modalImg.src = mediaUrl;
                modalImg.style.display = '';
            }
            modal.style.display = 'block';
        };
    },

    // utility.js に追加
    toNevent(event, relayUrl) {
        return window.NostrTools.nip19.neventEncode({
            id: event.id,
            author: event.pubkey,
            kind: event.kind,
            relays: relayUrl ? [relayUrl] : []
        });
    }
};

// utility.js が読み込まれたら自動で初期化を実行
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { MyNostrUtils.initModal(); MyNostrUtils.initRelaySuggestions(); });
} else {
    MyNostrUtils.initModal();
    MyNostrUtils.initRelaySuggestions();
}