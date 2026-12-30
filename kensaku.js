/**
 * kensaku.js
 * 【責務】: NIP-50 キーワード＆期間指定検索ページ（kensaku.html）の制御
 *
 * リレーの使い分け:
 *   - 検索用リレー（NIP-50）: このファイル内の専用 WebSocket。検索 REQ だけを投げる
 *   - 通常リレー（kind:0取得 / kind:6,7送信 / kind:7の自分分取得 / カスタム絵文字）: window.relayManager
 *   検索専用リレーには書き込みも kind:0 取得もしない。
 */
(function () {
    'use strict';

    console.log('🚀 kensaku.js loaded');

    const DEFAULT_SEARCH_RELAY = 'wss://search.nos.today';
    const DEFAULT_NORMAL_RELAY = MyNostrUtils.DEFAULT_RELAY;
    // 本文検索（NIP-50 search）が意味を持つkind。これ以外は search を付けず、
    // author / タグなどの通常フィルターで取る（リレーに無理な依頼をしない）
    const SEARCHABLE_KINDS = [0, 1, 40, 41, 42, 54, 1018, 1111, 30023, 31990];
    const SEARCH_LIMIT = 100;
    const SEARCH_TIMEOUT_MS = 15000;
    const SCROLL_TOP_THRESHOLD = 200;

    const LS_SEARCH_RELAY = 'kensakuSearchRelay';
    const LS_NORMAL_RELAY = 'kensakuNormalRelay';

    const isValidRelayUrl = (url) => /^wss?:\/\/.+/i.test(url || '');
    const normalizeUrl = (url) => (url || '').trim().replace(/\/+$/, '').toLowerCase();
    const pad2 = (n) => String(n).padStart(2, '0');

    /* ---------- DataStore（okkake.js と同じ簡易版） ---------- */
    window.dataStore = {
        events: new Map(),
        profiles: new Map(),
        likedByMeIds: new Set(),
        addEvent(ev) { if (!this.events.has(ev.id)) this.events.set(ev.id, ev); },
        addProfile(pubkey, profile) { this.profiles.set(pubkey, profile); },
        markAsLikedByMe(eventId) { this.likedByMeIds.add(eventId); },
        isLikedByMe(eventId) { return this.likedByMeIds.has(eventId); }
    };

    /* ---------- 共通アクションメニュー ---------- */
    window.kensakuActionMenu = new NostrActionMenu({
      menuStyle: 'circular',
        getRelayUrl: () => window.relayManager.url,
        publish: async (event) => window.relayManager.publish(event)
    });

    /* ---------- カスタム絵文字（通常リレー経由） ---------- */
    let cusemoLoadedKey = null;
    function ensureCustomEmojisLoaded() {
        const mgr = window.customEmojiManager;
        const auth = window.nostrAuth;
        if (!mgr || !auth?.pubkey || !auth.canWrite() || !relayManager.isConnected()) return;

        const key = auth.pubkey + '@' + relayManager.url;
        if (cusemoLoadedKey === key) return;
        if (cusemoLoadedKey && !cusemoLoadedKey.startsWith(auth.pubkey + '@')) {
            mgr.emojis.clear();
        }
        cusemoLoadedKey = key;
        mgr.fetchMyEmojis(auth.pubkey);
    }

    /* ---------- ProfileFetcher（通常リレーのみ） ---------- */
    const PROFILE_CHUNK = 100;
    const profileFetcher = {
        queue: new Set(),
        inProgress: new Set(),
        timer: null,
        seq: 0,

        request(pubkey) {
            if (dataStore.profiles.has(pubkey) || this.inProgress.has(pubkey)) return;
            this.queue.add(pubkey);
            clearTimeout(this.timer);
            this.timer = setTimeout(() => this.flush(), 300);
        },

        flush() {
            if (this.queue.size === 0 || !relayManager.isConnected()) return;

            const all = Array.from(this.queue);
            this.queue.clear();

            for (let i = 0; i < all.length; i += PROFILE_CHUNK) {
                const pubkeys = all.slice(i, i + PROFILE_CHUNK);
                pubkeys.forEach(pk => this.inProgress.add(pk));
                const subId = `kensaku-profiles-${Date.now()}-${this.seq++}`;

                relayManager.subscribe(subId, { kinds: [0], authors: pubkeys }, (type, ev) => {
                    if (type === 'EVENT' && ev?.kind === 0 && window.NostrTools.verifyEvent(ev)) {
                        try {
                            const prev = dataStore.profiles.get(ev.pubkey);
                            if (!prev || (prev._created_at || 0) < ev.created_at) {
                                const profile = JSON.parse(ev.content);
                                profile._created_at = ev.created_at;
                                dataStore.addProfile(ev.pubkey, profile);
                            }
                        } catch (e) {
                            console.error('❌ profile parse error', e);
                        }
                    } else if (type === 'EOSE') {
                        relayManager.unsubscribe(subId);
                        pubkeys.forEach(pk => this.inProgress.delete(pk));
                        render();
                    }
                });
            }
        },

        flushNow() {
            clearTimeout(this.timer);
            this.flush();
        }
    };

    /* ---------- 通常リレー接続 ---------- */
    let normalRelayConnecting = null; // { url, promise }
    async function connectNormalRelay(url) {
        if (!isValidRelayUrl(url)) return false;
        // 接続済み・接続中の同じURLへ再接続しない（ソケット破棄で購読が落ちるため）
        if (relayManager.isConnected() && normalizeUrl(relayManager.url) === normalizeUrl(url)) return true;
        if (normalRelayConnecting && normalizeUrl(normalRelayConnecting.url) === normalizeUrl(url)) {
            return normalRelayConnecting.promise;
        }
        const promise = (async () => {
            try {
                await relayManager.connect(url);
                localStorage.setItem(LS_NORMAL_RELAY, url);
                return true;
            } catch (e) {
                console.warn('⚠️ 通常リレー接続失敗:', url, e);
                return false;
            } finally {
                if (normalRelayConnecting?.promise === promise) normalRelayConnecting = null;
            }
        })();
        normalRelayConnecting = { url, promise };
        return promise;
    }

    let searchSocket = null;
    let searchSeq = 0;
    let autoUntilValue = null; // 「さらに古い投稿」で自動入力したuntil。再検索時は引き継がない
    let currentEvents = [];

    function closeSearchSocket() {
        if (!searchSocket) return;
        try { searchSocket.close(); } catch (_) { /* noop */ }
        searchSocket = null;
    }

    function setClearButtonVisible(visible) {
        const clearBtn = document.getElementById('clear-btn');
        const shareBtn = document.getElementById('share-btn');
        const searchBtn = document.getElementById('search-btn');
        const shown = Boolean(visible);
        if (clearBtn) clearBtn.style.display = shown ? '' : 'none';
        if (shareBtn) shareBtn.style.display = shown ? '' : 'none';
        if (searchBtn) searchBtn.textContent = shown ? '再検索' : '検索';
    }

    function setStatus(msg) {
        const el = document.getElementById('status');
        if (el) el.textContent = msg;
    }

    function toUnix(value, addSeconds = 0) {
        if (!value) return null;
        const ms = new Date(value).getTime();
        return Number.isNaN(ms) ? null : Math.floor(ms / 1000) + addSeconds;
    }

    function toDatetimeLocal(unixSec) {
        const d = new Date(unixSec * 1000);
        return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}` +
            `T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
    }

    /* ---------- 検索（NIP-50） ---------- */
    function querySearchRelay(url, filter, allowedKinds = null) {
        return new Promise((resolve, reject) => {
            const subId = 'kensaku_' + Math.random().toString(36).slice(2, 9);
            const events = new Map();
            let settled = false;
            let ws;

            const finish = (err) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                if (searchSocket === ws) searchSocket = null;
                try {
                    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(['CLOSE', subId]));
                    ws?.close();
                } catch (_) { /* noop */ }

                if (err && events.size === 0) reject(err);
                else resolve({ events: Array.from(events.values()), error: err || null });
            };

            try {
                ws = new WebSocket(url);
            } catch (e) {
                reject(e);
                return;
            }
            searchSocket = ws;

            const timer = setTimeout(() => finish(new Error('タイムアウトしました')), SEARCH_TIMEOUT_MS);

            ws.onopen = () => ws.send(JSON.stringify(['REQ', subId, filter]));
            ws.onmessage = (e) => {
                let msg;
                try { msg = JSON.parse(e.data); } catch { return; }
                if (!Array.isArray(msg) || msg[1] !== subId) return;

                if (msg[0] === 'EVENT') {
                    const ev = msg[2];
                    if (!ev || (allowedKinds && !allowedKinds.includes(ev.kind)) || events.has(ev.id)) return;
                    if (!window.NostrTools.verifyEvent(ev)) return;
                    events.set(ev.id, ev);
                } else if (msg[0] === 'EOSE') {
                    finish();
                } else if (msg[0] === 'CLOSED') {
                    finish(new Error('リレーが検索を拒否しました: ' + (msg[2] || '')));
                }
            };
            ws.onerror = () => finish(new Error('リレーに接続できませんでした'));
            ws.onclose = () => finish(new Error('リレーとの接続が切れました'));
        });
    }

    function clearSearch() {
        searchSeq += 1;
        closeSearchSocket();

        ['keyword', 'since', 'until', 'author', 'hashtag'].forEach((id) => {
            const el = document.getElementById(id);
            if (el) el.value = '';
        });
        const kindSelect = document.getElementById('kind-select');
        if (kindSelect) kindSelect.value = '1,42';
        ['image-filter', 'url-filter'].forEach((id) => {
            const el = document.getElementById(id);
            if (el) el.value = '';
        });
        autoUntilValue = null;
        updateKindHint();
        setClearButtonVisible(false);

        const searchBtn = document.getElementById('search-btn');
        const moreBtn = document.getElementById('load-more-btn');
        if (searchBtn) searchBtn.disabled = false;
        if (moreBtn) moreBtn.disabled = false;

        currentEvents = [];
        dataStore.events.clear();
        dataStore.likedByMeIds.clear();

        const timelineEl = document.getElementById('timeline');
        if (timelineEl) timelineEl.innerHTML = '';

        setStatus('');
        render();
    }

    // NIP-05（name@domain / domainのみは _@domain）→ pubkey解決
    async function resolveNip05(raw) {
        const m = raw.match(/^(?:([\w.+-]+)@)?([\w-]+(?:\.[\w-]+)+)$/);
        if (!m) return null;
        const name = m[1] || '_';
        try {
            const res = await fetch(`https://${m[2]}/.well-known/nostr.json?name=${encodeURIComponent(name)}`);
            if (!res.ok) return null;
            const json = await res.json();
            const pk = json?.names?.[name];
            return /^[0-9a-f]{64}$/i.test(pk || '') ? pk.toLowerCase() : null;
        } catch (_) { return null; }
    }

    async function parsePubkeyOrNip05(raw) {
        return parsePubkey(raw) || await resolveNip05(raw);
    }

    function parsePubkey(raw) {
        if (!raw) return null;
        try {
            if (raw.startsWith('npub')) return NostrTools.nip19.decode(raw).data;
        } catch (_) { return null; }
        return /^[0-9a-f]{64}$/i.test(raw) ? raw.toLowerCase() : null;
    }

    // kind選択に応じた促し文。検索ワード欄・author欄の placeholder も切り替える
    function updateKindHint() {
        const kindValue = document.getElementById('kind-select')?.value ?? '1,42';
        const hint = document.getElementById('kind-hint');
        const keywordInput = document.getElementById('keyword');
        const authorInput = document.getElementById('author');
        let text = '';
        if (kindValue === 'client') {
            text = 'クライアント名を検索ワードに入れてください（最新分からclientタグで絞ります。authorと併用すると確実です）';
            if (keywordInput) keywordInput.placeholder = '例：flowgazer';
        } else if (kindValue === '') {
            text = '全kindを本文検索します。検索ワードが必須です';
            if (keywordInput) keywordInput.placeholder = '例：おいしい';
        } else {
            const kinds = kindValue.split(',').map(Number);
            if (kinds.every(k => SEARCHABLE_KINDS.includes(k))) {
                text = '本文検索できます。検索ワードか author か # のどれかを入れてください';
                if (keywordInput) keywordInput.placeholder = '例：おいしい';
            } else if (kinds.includes(3)) {
                text = '本文検索は使わず通常フィルターで取ります。author（その人のフォローリスト）か、検索ワードにnpub/hex/NIP-05（その人をフォローしている人）を入れてください';
                if (keywordInput) keywordInput.placeholder = 'npub / hex / NIP-05（フォロワー検索）';
            } else {
                text = '本文検索は使わず通常フィルターで取ります。author か # のどちらかが必須です';
                if (keywordInput) keywordInput.placeholder = '（このkindでは使いません）';
            }
        }
        if (hint) hint.textContent = text;
        if (authorInput) authorInput.placeholder = 'npub / hex / NIP-05';
    }

    function promptFor(id, msg) {
        const details = document.getElementById('options-toggle');
        if (details) details.open = true;
        setStatus(msg);
        document.getElementById(id)?.focus();
    }

    async function doSearch(append = false) {
        const isAppend = Boolean(append);
        const keyword = document.getElementById('keyword').value.trim();
        const searchRelay = document.getElementById('search-relay').value.trim();
        const normalRelay = document.getElementById('normal-relay').value.trim();
        const btn = document.getElementById('search-btn');
        const moreBtn = document.getElementById('load-more-btn');

        if (!isValidRelayUrl(searchRelay)) { alert('検索用リレーURL（wss://...）を入力してください'); return; }
        if (!isValidRelayUrl(normalRelay)) { alert('通常リレーURL（wss://...）を入力してください'); return; }

        const since = toUnix(document.getElementById('since').value);
        const until = toUnix(document.getElementById('until').value, 59);
        if (since !== null && until !== null && since > until) {
            alert('開始日時が終了日時より後になっています');
            return;
        }

        const kindValue = document.getElementById('kind-select')?.value ?? '1,42';
        const authorRaw = document.getElementById('author')?.value.trim();
        const author = authorRaw ? await parsePubkeyOrNip05(authorRaw) : null;
        if (authorRaw && !author) { promptFor('author', 'authorは npub / hex / NIP-05（name@domain）で入力してください'); return; }
        const hashtag = document.getElementById('hashtag')?.value.trim().replace(/^#/, '');

        const filter = { limit: SEARCH_LIMIT };
        let allowedKinds = null;

        if (kindValue === 'client') {
            if (!keyword) { promptFor('keyword', 'クライアント名を検索ワードに入れてください'); return; }
            // clientタグは本文検索では引けない（contentにクライアント名が無い投稿が大半）。
            // searchは付けず、最新分を受け取ってclientタグで絞る。authorと併用すると確実
            filter.kinds = [1, 42, 1111];
            // author無しでも何かしら出るよう、このときだけ取得件数を増やす
            if (!author) filter.limit = 500;
            allowedKinds = filter.kinds;
        } else if (kindValue === '') {
            if (!keyword) { promptFor('keyword', '全kind検索では検索ワードが必須です'); return; }
            filter.search = keyword;
        } else {
            const kinds = kindValue.split(',').map(Number);
            filter.kinds = kinds;
            allowedKinds = kinds;
            if (kinds.every(k => SEARCHABLE_KINDS.includes(k))) {
                if (!keyword && !hashtag && !author) {
                    promptFor('keyword', '検索ワードか author か # のどれかを入れてください');
                    return;
                }
                if (keyword) filter.search = keyword;
            } else {
                // 本文検索が効かないkind: searchは付けない。絞り込み条件を必須にする
                const keywordPubkey = (kinds.includes(3) && keyword) ? await parsePubkeyOrNip05(keyword) : null;
                if (keywordPubkey) filter['#p'] = [keywordPubkey];
                if (!author && !hashtag && !keywordPubkey) {
                    if (kinds.includes(3)) {
                        promptFor('author', 'authorか、検索ワードにnpub/hex/NIP-05（フォロワー検索）を入れてください');
                    } else {
                        promptFor('author', 'このkindは author か # のどちらかが必須です');
                    }
                    return;
                }
            }
        }
        if (author) filter.authors = [author];
        if (hashtag) filter['#t'] = [hashtag];
        if (since !== null) filter.since = since;
        if (until !== null) filter.until = until;

        localStorage.setItem(LS_SEARCH_RELAY, searchRelay);

        const seq = ++searchSeq;
        closeSearchSocket();

        if (btn) btn.disabled = true;
        if (moreBtn) moreBtn.disabled = true;
        setStatus(isAppend ? '追加読み込み中...' : '検索中...');

        const normalReady = connectNormalRelay(normalRelay);

        try {
            // searchフィールドが無い検索（#タグだけ等）は検索用リレーに拒否されることがあるので通常リレーへ
            const targetRelay = filter.search ? searchRelay : normalRelay;
            const { events, error } = await querySearchRelay(targetRelay, filter, allowedKinds);
            if (seq !== searchSeq) return;

            events.sort((a, b) => b.created_at - a.created_at);

            let addedEvents = events;
            if (kindValue === 'client') addedEvents = addedEvents.filter(ev => (ev.tags||[]).some(t => t[0]==='client' && (t[1]||'').toLowerCase().includes(keyword.toLowerCase())));
            const urlFilter = document.getElementById('url-filter')?.value;
            if (urlFilter) addedEvents = addedEvents.filter(ev => { const has = /https?:\/\//i.test(ev.content || ''); return urlFilter === 'with' ? has : !has; });
            const imageFilter = document.getElementById('image-filter')?.value;
            if (imageFilter) addedEvents = addedEvents.filter(ev => { const has = /\.(png|jpe?g|gif|webp)(\?|$)/i.test(ev.content||''); return imageFilter==='with' ? has : !has; });
            if (isAppend) {
                const existingIds = new Set(currentEvents.map(ev => ev.id));
                addedEvents = addedEvents.filter(ev => !existingIds.has(ev.id));
                currentEvents = currentEvents.concat(addedEvents);
            } else {
                currentEvents = addedEvents;
                dataStore.events.clear();
                dataStore.likedByMeIds.clear();
            }

            addedEvents.forEach(ev => dataStore.addEvent(ev));
            render();

            let msg = currentEvents.length === 0
                ? '該当する投稿は見つかりませんでした'
                : (isAppend
                    ? `表示中: ${currentEvents.length} 件（今回 +${addedEvents.length} 件）`
                    : `検索完了: ${currentEvents.length} 件`);
            const note = document.getElementById('normal-relay-note');
            if (note) note.style.display = filter.search ? 'none' : 'block';
            if (!filter.search) msg += `（searchが無いため ${normalRelay} より取得しました）`;
            if (error) msg += `（途中で終了: ${error.message}）`;
            setStatus(msg);

            // 通常リレーの接続待ちでボタンを止めない（接続できたら後からプロフィール等を取る）
            normalReady.then(normalOk => {
                if (seq !== searchSeq) return;
                if (!normalOk) {
                    setStatus(msg + ' ／ 通常リレーに接続できないため、プロフィール取得・ふぁぼ・RTは使えません');
                    return;
                }
                ensureCustomEmojisLoaded();
                addedEvents.forEach(ev => profileFetcher.request(ev.pubkey));
                profileFetcher.flushNow();
                fetchMyLikes(addedEvents);
            });
        } catch (err) {
            if (seq !== searchSeq) return;
            console.error('❌ 検索失敗:', err);
            setStatus('エラー: ' + err.message);
        } finally {
            if (seq === searchSeq) {
                if (btn) btn.disabled = false;
                if (moreBtn) moreBtn.disabled = false;
            }
        }
    }

    function fetchMyLikes(events) {
        const myPubkey = window.nostrAuth?.pubkey;
        if (!myPubkey || !relayManager.isConnected() || events.length === 0) return;

        const ids = events.map(ev => ev.id);
        let pending = 0;

        for (let i = 0; i < ids.length; i += 100) {
            const chunk = ids.slice(i, i + 100);
            const subId = `kensaku-likes-${Date.now()}-${i}`;
            pending++;

            const ok = relayManager.subscribe(subId, { kinds: [7], authors: [myPubkey], '#e': chunk }, (type, ev) => {
                if (type === 'EVENT') {
                    if (ev.kind !== 7 || ev.pubkey !== myPubkey) return;
                    const targetId = ev.tags.find(t => t[0] === 'e')?.[1];
                    if (targetId) dataStore.markAsLikedByMe(targetId);
                } else if (type === 'EOSE') {
                    relayManager.unsubscribe(subId);
                    if (--pending === 0) render();
                }
            });
            if (!ok) pending--;
        }
    }

    /* ---------- 描画 ---------- */
    let measureCtx = null;

    function formatTime(date) {
        return `${pad2(date.getMonth() + 1)}/${pad2(date.getDate())} ` +
            `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
    }

    function render() {
        const el = document.getElementById('timeline');
        el.innerHTML = '';

        if (!measureCtx) {
            measureCtx = document.createElement('canvas').getContext('2d');
            measureCtx.font = '14px sans-serif';
        }
        const maxNameWidth = measureCtx.measureText('[00:00:00]').width;
        const isDark = document.body.classList.contains('dark-mode');
        const relayHint = relayManager.url ? [relayManager.url] : [];

        for (const ev of currentEvents) {
            const li = document.createElement('li');
            li.className = 'event' + (dataStore.isLikedByMe(ev.id) ? ' event-liked' : '');
            li.setAttribute('data-id', ev.id);
            li.setAttribute('data-pubkey', ev.pubkey);

            const prof = dataStore.profiles.get(ev.pubkey);
            const fullName = MyNostrUtils.getDisplayName(prof, ev.pubkey);
            const color = MyNostrUtils.getHslColor(ev.pubkey, isDark);

            let truncatedName = '';
            let currentWidth = 0;
            let isTruncated = false;
            for (const char of fullName) {
                const charWidth = measureCtx.measureText(char).width;
                if (currentWidth + charWidth > maxNameWidth) { isTruncated = true; break; }
                truncatedName += char;
                currentWidth += charWidth;
            }
            const finalDisplayName = isTruncated ? truncatedName + '…' : fullName;

            const nevent = NostrTools.nip19.neventEncode({ id: ev.id, relays: relayHint });
            const npub = NostrTools.nip19.npubEncode(ev.pubkey);

            const timeSpan = document.createElement('span');
            timeSpan.className = 'time';
            timeSpan.innerHTML =
                `<a href="./tweet?id=${nevent}" target="_blank" style="color: inherit; text-decoration: none;">` +
                `[${formatTime(new Date(ev.created_at * 1000))}]</a>`;

            const authorSpan = document.createElement('span');
            authorSpan.className = 'author';
            authorSpan.dataset.fgNamePubkey = ev.pubkey;
            authorSpan.style.color = color;
            authorSpan.style.fontWeight = 'normal';
            authorSpan.innerHTML =
                `<a href="./tweet?id=${npub}" target="_blank" style="color: inherit; text-decoration: none;">` +
                `${MyNostrUtils.escapeHtml(finalDisplayName)}</a>`;

            const separator = document.createElement('span');
            separator.className = 'separator';
            separator.textContent = ' > ';

            const contentSpan = document.createElement('span');
            contentSpan.className = 'post-content';
            const summary = MyNostrUtils.summarizeJsonContent(ev);
            if (summary !== null) {
                contentSpan.textContent = summary;
            } else {
                contentSpan.innerHTML = MyNostrUtils.linkify(MyNostrUtils.escapeHtml(ev.content), { expandMedia: false, hashtag: 'ehagaki-link' });
            }

            li.appendChild(timeSpan);
            li.appendChild(document.createTextNode(' '));
            li.appendChild(authorSpan);
            li.appendChild(separator);
            li.appendChild(contentSpan);

            window.kensakuActionMenu.attach(li, ev);
            el.appendChild(li);
        }

        const moreWrapper = document.getElementById('more-wrapper');
        if (moreWrapper) moreWrapper.style.display = currentEvents.length > 0 ? '' : 'none';
    }

    // 今の入力でsearch（本文検索）が使われるか
    function willUseSearch() {
        const keyword = document.getElementById('keyword')?.value.trim();
        if (!keyword) return false;
        const kindValue = document.getElementById('kind-select')?.value ?? '1,42';
        if (kindValue === '') return true;
        if (kindValue === 'client') return false;
        return kindValue.split(',').map(Number).every(k => SEARCHABLE_KINDS.includes(k));
    }

    // 今の検索条件をクエリにしたシェアリンクを作る（ふぁぼりつ先リレーは含めない。
    // searchが無い検索では検索先リレーも使われないので含めない）
    async function shareSearch() {
        const params = new URLSearchParams();
        const put = (key, id) => {
            const v = document.getElementById(id)?.value.trim();
            if (v) params.set(key, v);
        };
        put('q', 'keyword');
        put('tag', 'hashtag');
        put('author', 'author');
        put('since', 'since');
        put('until', 'until');
        if (willUseSearch()) put('relay', 'search-relay');
        const kindValue = document.getElementById('kind-select')?.value;
        if (kindValue !== undefined && kindValue !== '1,42') params.set('kind', kindValue);
        put('media', 'image-filter');
        put('url', 'url-filter');
        const url = location.origin + location.pathname + (params.toString() ? '?' + params.toString() : '');
        try {
            await navigator.clipboard.writeText(url);
            const btn = document.getElementById('share-btn');
            if (btn) {
                const originalText = btn.textContent;
                btn.textContent = 'copied!';
                setTimeout(() => { btn.textContent = originalText; }, 2000);
            }
        } catch (err) {
            console.error('Share error:', err);
            alert('リンクの生成に失敗しました。');
        }
    }

    window.kensaku = { render, doSearch, clearSearch, shareSearch };

    /* ---------- EventBus ---------- */
    window.eventBus.on(window.EVENTS.AUTH_LOGIN_COMPLETED, ({ pubkey, onComplete }) => {
        console.log('📨 サインイン完了通知を受信:', pubkey.substring(0, 8) + '...');
        ensureCustomEmojisLoaded();
        if (currentEvents.length > 0) fetchMyLikes(currentEvents);
        onComplete();
    });

    window.eventBus.on(window.EVENTS.RELAY_CONNECTED, () => {
        ensureCustomEmojisLoaded();
        profileFetcher.flushNow();
    });

    /* ---------- UI 初期化 ---------- */
    function updateScrollTopVisibility() {
        const scrollTopBtn = document.getElementById('scroll-top-btn');
        if (scrollTopBtn) {
            scrollTopBtn.style.display = window.scrollY > SCROLL_TOP_THRESHOLD ? 'flex' : 'none';
        }
    }

    function startNewSearch() {
        // 「さらに古い投稿」で自動入力されたuntilは、条件を変えた再検索に引き継がない。
        // ユーザーが手で入れたuntil（自動入力値と違うもの）はそのまま使う。
        const untilInput = document.getElementById('until');
        if (untilInput && autoUntilValue !== null && untilInput.value === autoUntilValue) {
            untilInput.value = '';
        }
        autoUntilValue = null;
        setClearButtonVisible(true);
        doSearch(false);
    }

    function init() {
        const searchRelayInput = document.getElementById('search-relay');
        const normalRelayInput = document.getElementById('normal-relay');
        const searchBtn = document.getElementById('search-btn');
        const clearBtn = document.getElementById('clear-btn');
        const keywordInput = document.getElementById('keyword');
        const loadMoreBtn = document.getElementById('load-more-btn');
        const scrollTopBtn = document.getElementById('scroll-top-btn');

        searchRelayInput.value = localStorage.getItem(LS_SEARCH_RELAY) || DEFAULT_SEARCH_RELAY;
        normalRelayInput.value = localStorage.getItem(LS_NORMAL_RELAY)
            || localStorage.getItem('relayUrl')
            || DEFAULT_NORMAL_RELAY;

        const params = new URLSearchParams(location.search);
        const setVal = (id, key) => { const el = document.getElementById(id); if (el && params.get(key)) el.value = params.get(key); };
        setVal('keyword', 'q');
        setVal('hashtag', 'tag');
        setVal('author', 'author');
        setVal('since', 'since');
        setVal('until', 'until');
        setVal('search-relay', 'relay');
        setVal('image-filter', 'media');
        setVal('url-filter', 'url');
        if (params.has('kind')) {
            const kindSelect = document.getElementById('kind-select');
            if (kindSelect) kindSelect.value = params.get('kind');
        }
        document.getElementById('kind-select')?.addEventListener('change', updateKindHint);
        updateKindHint();
        searchBtn?.addEventListener('click', startNewSearch);
        document.getElementById('share-btn')?.addEventListener('click', shareSearch);
        if (params.get('q') || params.get('tag') || params.get('author')) startNewSearch();
        const onEnterSearch = (e) => {
            if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) startNewSearch();
        };
        keywordInput?.addEventListener('keydown', onEnterSearch);
        document.getElementById('hashtag')?.addEventListener('keydown', onEnterSearch);
        document.getElementById('author')?.addEventListener('keydown', onEnterSearch);
        clearBtn?.addEventListener('click', clearSearch);

        loadMoreBtn?.addEventListener('click', () => {
            if (currentEvents.length === 0) return;
            const oldest = currentEvents[currentEvents.length - 1];
            autoUntilValue = toDatetimeLocal(oldest.created_at);
            document.getElementById('until').value = autoUntilValue;
            doSearch(true);
        });

        if (scrollTopBtn) {
            scrollTopBtn.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
            window.addEventListener('scroll', updateScrollTopVisibility, { passive: true });
            updateScrollTopVisibility();
        }

        normalRelayInput.addEventListener('change', async () => {
            const url = normalRelayInput.value.trim();
            if (!isValidRelayUrl(url)) return;
            const ok = await connectNormalRelay(url);
            if (ok) {
                ensureCustomEmojisLoaded();
                currentEvents.forEach(ev => profileFetcher.request(ev.pubkey));
                profileFetcher.flushNow();
                fetchMyLikes(currentEvents);
            } else {
                setStatus('通常リレーに接続できませんでした: ' + url);
            }
        });

        const favInput = document.getElementById('kind-7-content-input');
        if (favInput) {
            const saved = localStorage.getItem('favMark');
            if (saved) favInput.value = saved;
            favInput.addEventListener('change', (e) => {
                const chars = Array.from(e.target.value);
                const singleChar = chars.length > 0 ? chars[0] : '+';
                localStorage.setItem('favMark', singleChar);
                e.target.value = singleChar;
            });
        }

        const kind7FixedToggle = document.getElementById('kind-7-fixed-toggle');
        const kind7ContentWrapper = document.getElementById('kind-7-content-wrapper');
        if (kind7FixedToggle) {
            const pickerAvailable = !!window.customEmojiManager?.openPicker;
            const saved = localStorage.getItem('kind7Mode') || 'fixed';
            const isFixed = (saved !== 'picker') || !pickerAvailable;

            kind7FixedToggle.checked = isFixed;
            if (kind7ContentWrapper) kind7ContentWrapper.style.display = isFixed ? '' : 'none';
            if (!pickerAvailable) kind7FixedToggle.disabled = true;

            kind7FixedToggle.addEventListener('change', (e) => {
                localStorage.setItem('kind7Mode', e.target.checked ? 'fixed' : 'picker');
                if (kind7ContentWrapper) kind7ContentWrapper.style.display = e.target.checked ? '' : 'none';
            });
        }

        connectNormalRelay(normalRelayInput.value.trim()).then(ok => { if (ok) ensureCustomEmojisLoaded(); });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();