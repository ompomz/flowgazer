// cusemo.js

class CustomEmojiManager {
    constructor() {
        // shortcode -> { url, source }
        // source: 直接指定(own)なら null、30030由来なら "30030:pubkey:d" のアドレス文字列
        this.emojis = new Map();
        this._pendingSetRefs = [];

        // ピッカーからの選択結果を受け取るコールバック
        this._pickerCallback = null;

        // 🆕 取得経路の差し替え口。(filters: Object[]) => Promise<event[]>
        // 未設定なら relayManager（okkake / kit-ten / lite 等）を使う
        this.queryProvider = null;

        // 🆕 ピッカー用のキーボード操作ハンドラを登録
        this._bindPickerKeyboard();
    }

    _query(subId, filters, timeoutMs = 8000) {
        if (this.queryProvider) return this.queryProvider(filters);

        return new Promise((resolve) => {
            // 固定ID だと同時呼び出しで購読が上書きされるため一意化
            const uniqId = `${subId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
            const events = [];
            let done = false;

            const finish = () => {
                if (done) return;
                done = true;
                clearTimeout(timer);
                window.relayManager?.unsubscribe(uniqId);
                resolve(events);
            };
            const timer = setTimeout(finish, timeoutMs);

            const ok = window.relayManager?.subscribe(uniqId, filters, (type, event) => {
                if (type === 'EVENT') {
                    events.push(event);
                } else if (type === 'EOSE') {
                    finish();
                }
            });
            if (!ok) finish();
        });
    }

    // ==========================
    // キャッシュ（リレーへのクエリを減らすため）
    // kind:10030 が変わらず、保存から24時間以内なら kind:30030 を再取得しない。
    // セット作者が kind:30030 を更新した場合も、24時間経てば追いつく。
    // ==========================
    _cacheKey(pubkey) {
        return `cusemoCache:v1:${pubkey}`;
    }

    _loadCache(pubkey) {
        try {
            const raw = localStorage.getItem(this._cacheKey(pubkey));
            if (!raw) return null;
            const cache = JSON.parse(raw);
            if (cache?.v !== 1 || cache.pubkey !== pubkey || !Array.isArray(cache.emojis)) return null;
            return cache;
        } catch (e) {
            return null;
        }
    }

    _saveCache(pubkey, listCreatedAt) {
        try {
            // 直近1ユーザー分だけ保持する（容量と、端末共有時のプライバシーのため）
            for (let i = localStorage.length - 1; i >= 0; i--) {
                const key = localStorage.key(i);
                if (key?.startsWith('cusemoCache:v1:') && key !== this._cacheKey(pubkey)) {
                    localStorage.removeItem(key);
                }
            }
            const cache = {
                v: 1,
                pubkey,
                listCreatedAt,
                savedAt: Date.now(),
                // 順序を保持するため配列で保存する（ピッカーの並びが安定する）
                emojis: Array.from(this.emojis.entries())
                    .map(([shortcode, data]) => [shortcode, data.url, data.source]),
            };
            localStorage.setItem(this._cacheKey(pubkey), JSON.stringify(cache));
        } catch (e) {
            // 保存できなくても通常動作には影響させない
            console.warn('カスタム絵文字キャッシュの保存に失敗:', e);
        }
    }

    async fetchMyEmojis(pubkey) {
        if (!pubkey) return;

        // キャッシュがあれば即復元してピッカーを使える状態にし、確認は裏で走らせる
        const cache = this._loadCache(pubkey);
        if (cache) {
            this.emojis.clear();
            for (const [shortcode, url, source] of cache.emojis) {
                if (shortcode && url) this.emojis.set(shortcode, { url, source: source || null });
            }
            console.log(`📦 キャッシュからカスタム絵文字を ${this.emojis.size} 件復元しました`);
            this._finishLoading();
        }

        console.log('🔍 カスタム絵文字(kind:10030)を取得中...');
        const events = (await this._query('fetch-emojis', [{ kinds: [10030], authors: [pubkey] }]))
            .filter(ev => ev?.kind === 10030);

        if (events.length === 0) {
            // 取得できない回はキャッシュ表示のまま（消さない）
            if (!cache) this._finishLoading();
            return;
        }
        events.sort((a, b) => b.created_at - a.created_at);
        const listEvent = events[0];

        const TTL_MS = 24 * 60 * 60 * 1000;
        if (cache && cache.listCreatedAt === listEvent.created_at
                && Date.now() - cache.savedAt < TTL_MS) {
            console.log('📦 kind:10030 に変更なし・TTL内のため、外部セットの再取得を省略します');
            return;
        }

        this.emojis.clear();
        this.parseEmojiSet(listEvent);
        const complete = await this.fetchEmojiSets(this._pendingSetRefs);

        // 全セット揃った回だけキャッシュを更新する。
        // タイムアウト等で一部しか返らなかった部分集合で、良いキャッシュを上書きしない
        if (complete) {
            this._saveCache(pubkey, listEvent.created_at);
        } else {
            console.log('📦 外部セットが揃わなかったため、キャッシュは更新しません');
        }
    }

    parseEmojiSet(event) {
        if (!event || event.kind !== 10030) return;

        this._pendingSetRefs = [];

        for (const tag of event.tags) {
            if (tag[0] === 'emoji' && tag[1] && tag[2]) {
                this.emojis.set(tag[1], { url: tag[2], source: null });

            } else if (tag[0] === 'a' && tag[1]) {
                // "30030:<pubkey>:<d-identifier>"
                const parts = tag[1].split(':');
                if (parts[0] === '30030' && parts[1]) {
                    this._pendingSetRefs.push({
                        pubkey: parts[1],
                        dTag: parts.slice(2).join(':'), // dにコロンが含まれる可能性を考慮
                        address: tag[1],
                        relayHint: tag[2] || null // 🆕 現状未使用（下記メモ参照）
                    });
                }
            }
        }

        console.log(`📦 直接指定の絵文字: ${this.emojis.size}件 / 外部セット参照: ${this._pendingSetRefs.length}件`);
    }

    // 🆕 aタグで参照された kind:30030 をまとめて取得
    // 戻り値: 参照した全セットが揃ったら true（一部欠けたら false）
    async fetchEmojiSets(refs) {
        if (!refs || refs.length === 0) {
            this._finishLoading();
            return true;
        }
        const filters = refs.map(r => ({
            kinds: [30030], authors: [r.pubkey], '#d': [r.dTag], limit: 1
        }));

        const events = await this._query('fetch-emoji-sets', filters);
        const received = new Set();
        events.filter(ev => ev?.kind === 30030).forEach(ev => {
            const dTag = ev.tags.find(t => t[0] === 'd')?.[1] || '';
            received.add(`30030:${ev.pubkey}:${dTag}`);
            this._mergeEmojiSet(ev);
        });
        this._finishLoading();
        return refs.every(r => received.has(r.address));
    }

    _mergeEmojiSet(event) {
        const dTag = event.tags.find(t => t[0] === 'd')?.[1] || '';
        const address = `30030:${event.pubkey}:${dTag}`;

        for (const tag of event.tags) {
            if (tag[0] === 'emoji' && tag[1] && tag[2]) {
                // 直接指定(own)を優先し、まだ無いショートコードだけ追加
                if (!this.emojis.has(tag[1])) {
                    this.emojis.set(tag[1], { url: tag[2], source: address });
                }
            }
        }
    }

    _finishLoading() {
        console.log(`✨ カスタム絵文字を ${this.emojis.size} 件読み込みました`);
        // ピッカーが開いていれば再描画（読み込みが遅れて反映される場合のため）
        this.renderPicker();
    }

    getEmojiList() {
        return Array.from(this.emojis.entries()).map(([shortcode, data]) => ({
            shortcode,
            url: data.url,
            source: data.source
        }));
    }

    getUrl(shortcode) {
        return this.emojis.get(shortcode)?.url;
    }

    getSource(shortcode) {
        return this.emojis.get(shortcode)?.source || null;
    }

    // ==========================
    // 🆕 ピッカーUI制御
    // ==========================

    _ensurePickerDom() {
        // すでにHTML側にあればそれを使う
        if (document.getElementById('emoji-picker-modal')) return;

        // 🆕 アプリのダークモード変数（--panel, --txt, --border等）に完全連動するスタイル
        const style = document.createElement('style');
        style.id = 'cusemo-picker-style';
        style.textContent = `
            .cusemo-picker-item {
                border: 2px solid transparent;
                border-radius: 4px;
                box-sizing: border-box;
                cursor: pointer;
            }
            .cusemo-picker-item.cusemo-selected {
                background-color: #f0eefe;
            }

            /* ダークモード時：既存のCSS変数に合わせる */
            body.dark-mode #emoji-picker-modal > div {
                background: var(--panel, #1b263b) !important;
                color: var(--txt, #ccc) !important;
                border: 1px solid var(--border, #444) !important;
                box-shadow: 0 4px 20px rgba(0, 0, 0, 0.6);
            }
            body.dark-mode #cusemo-manual-char {
                background: var(--bg, #132639) !important;
                color: var(--txt, #ccc) !important;
                border-color: var(--border, #444) !important;
            }
            body.dark-mode #cusemo-manual-send {
                color: #132639 !important; /* アクセントカラーが明るい場合の文字色調整 */
                font-weight: bold;
            }
            body.dark-mode .cusemo-picker-item.cusemo-selected {
                background-color: rgba(240, 173, 78, 0.2) !important; /* アクセントカラーを薄く敷く例 */
            }
        `;
        document.head.appendChild(style);

        const modal = document.createElement('div');
        modal.id = 'emoji-picker-modal';
        modal.style.cssText = 'display:none; position:fixed; inset:0; background:rgba(0,0,0,0.5); z-index:2000; align-items:center; justify-content:center;';

        modal.innerHTML = `
  <div style="border-radius:8px; padding:0.75rem; max-width:320px; width:90%; max-height:60vh; overflow-y:auto; background:#fff; color:#333; box-shadow: 0 4px 16px rgba(0,0,0,0.2);">
    <div style="display:flex; gap:0.5rem; margin-bottom:0.5rem; width:100%;">
      <input id="cusemo-manual-char" type="text" maxlength="8" placeholder="enter an emoji🌞"
             style="flex: 1; min-width: 0; padding:0.4rem; border:1px solid #ddd; border-radius:4px; box-sizing: border-box;">
      <button id="cusemo-manual-send" style="flex-shrink: 0; min-width: 2rem; padding: 0.4rem 0.8rem; background: #66b3ff; color: #fff; border: none; border-radius: 4px; cursor: pointer; box-sizing: border-box;">OK</button>
    </div>
    <div id="emoji-picker-list" style="display:flex; flex-wrap:wrap; gap:4px;"></div>
  </div>`;
        document.body.appendChild(modal);
    }

    _bindManualInput() {
        const btn = document.getElementById('cusemo-manual-send');
        const input = document.getElementById('cusemo-manual-char');
        if (!btn || !input || btn.dataset.bound) return;

        btn.dataset.bound = 'true';

        const submit = () => {
            const val = input.value.trim();
            if (val) {
                // 入力欄に文字があるときは、入力内容を最優先で送信
                this.selectManual(val);
                input.value = '';
            } else {
                // 空欄のときだけ、選択中アイテム（⭐など）を決定
                const selectedItem = document.querySelector(
                    '#emoji-picker-modal .cusemo-picker-item.cusemo-selected'
                );
                if (selectedItem) selectedItem.click();
            }
        };

        btn.addEventListener('click', submit);

        input.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter') return;

            // IME変換確定のEnterは送信しない
            if (e.isComposing || e.keyCode === 229) return;

            // 🔑 ここが肝：document側のキーボードハンドラへ伝播させない
            e.preventDefault();
            e.stopPropagation();

            submit();
        });
    }

    // ピッカー表示中のキーボード操作（矢印キーで移動、Enterで決定）
    _bindPickerKeyboard() {
        document.addEventListener('keydown', (e) => {
            const modal = document.getElementById('emoji-picker-modal');
            if (!modal || modal.style.display === 'none') return;

            // IME変換中は無視
            if (e.isComposing || e.keyCode === 229) return;

            // Escは入力欄にフォーカスがあっても閉じられるようにする
            if (e.key === 'Escape') {
                this.closePicker();
                return;
            }

            // 🔑 入力欄・ボタン・リンクなど「それ自身がEnterの意味を持つ要素」が起点なら、
            // ピッカーのキーボード操作は一切扱わず、ブラウザ標準の動作（ボタンのクリックなど）に任せる
            if (e.target instanceof Element &&
                e.target.closest('input, textarea, select, button, a')) {
                return;
            }

            const items = Array.from(modal.querySelectorAll('.cusemo-picker-item'));
            if (items.length === 0) return;

            let currentIndex = items.findIndex(el => el.classList.contains('cusemo-selected'));
            if (currentIndex === -1) currentIndex = 0;

            if (e.key === 'Enter') {
                e.preventDefault();
                e.stopPropagation();
                items[currentIndex]?.click();
            } else if (['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(e.key)) {
                e.preventDefault();
                items[currentIndex].classList.remove('cusemo-selected');

                if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                    currentIndex = (currentIndex + 1) % items.length;
                } else {
                    currentIndex = (currentIndex - 1 + items.length) % items.length;
                }
                items[currentIndex].classList.add('cusemo-selected');
            }
        });
    }

    // 🆕 手動入力欄のリセット（出口が複数あるため、開く時・閉じる時の両方で呼ぶ）
    _resetManualInput() {
        const input = document.getElementById('cusemo-manual-char');
        if (input) input.value = '';
    }

    openPicker(onSelect) {
        this._ensurePickerDom();
        this._bindManualInput();
        this._pickerCallback = onSelect;
        this._resetManualInput(); // 🆕
        this.renderPicker();
        const modal = document.getElementById('emoji-picker-modal');
        if (modal) modal.style.display = 'flex';
    }

    closePicker() {
        const modal = document.getElementById('emoji-picker-modal');
        if (modal) modal.style.display = 'none';
        this._pickerCallback = null;
        this._resetManualInput(); // 🆕
    }

    renderPicker() {
        const list = document.getElementById('emoji-picker-list');
        if (!list) return;
        list.innerHTML = '';

        const inputElem = document.getElementById('kind-7-content-input');
        const favMark = (inputElem && inputElem.value) || localStorage.getItem('favMark') || '⭐';

        // 🆕 先頭の「固定ふぁぼマーク」（初期状態で cusemo-selected を付与してフォーカス状態にする）
        const favMarkItem = document.createElement('div');
        favMarkItem.className = 'cusemo-picker-item cusemo-selected';
        favMarkItem.textContent = favMark;
        favMarkItem.title = 'ふぁぼマーク: ' + favMark;
        favMarkItem.style.cssText =
            'width:1.6rem; height:1.6rem; display:flex; align-items:center; justify-content:center; ' +
            'font-size:1.1rem; cursor:pointer; border:none; border-radius:4px; box-sizing:border-box;';
        favMarkItem.addEventListener('click', () => this.selectManual(favMark));
        list.appendChild(favMarkItem);

        this.getEmojiList().forEach(({ shortcode, url }) => {
            const img = document.createElement('img');
            img.className = 'cusemo-picker-item';
            img.src = url;
            img.alt = shortcode;
            img.title = shortcode;
            img.style.cssText = 'width:1.6rem; height:1.6rem; cursor:pointer; object-fit:contain;';
            img.addEventListener('click', () => this.selectCustomEmoji(shortcode));
            list.appendChild(img);
        });
    }

    selectCustomEmoji(shortcode) {
        const data = this.emojis.get(shortcode);
        if (!data) return;
        this._pickerCallback?.({ type: 'custom', shortcode, url: data.url, source: data.source });
        this.closePicker();
    }

    selectManual(char) {
        this._pickerCallback?.({ type: 'manual', content: char });
        this.closePicker();
    }
}

document.addEventListener('click', (e) => {
    const modal = document.getElementById('emoji-picker-modal');
    if (modal && e.target === modal) {
        window.customEmojiManager?.closePicker();
    }
});

window.customEmojiManager = new CustomEmojiManager();