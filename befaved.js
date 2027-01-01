// befaved: kind:7などをくれた人のpubkeyを抽出する
// 複数リレーに同時に問い合わせ、同じイベントはIDで重複排除して1件と数える。
// サインイン状態は本体(flowgazer)と同じauth.js / localStorageのnostr_authを共有する。

const MAX_RELAYS = 5;
// kind:10002を探すときと、未サインイン時の初期表示に使うリレー
const FALLBACK_RELAYS = ['wss://nos.lol/', 'wss://r.kojira.io/'];

const pool = new window.NostrTools.SimplePool();

function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, (c) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
}

function normalizeRelayUrl(url) {
    const trimmed = String(url || '').trim();
    if (!trimmed) return null;
    try {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== 'wss:' && parsed.protocol !== 'ws:') return null;
        return parsed.href;
    } catch {
        return null;
    }
}

// リレー一覧をチェックボックスで表示する（最大MAX_RELAYS件まで選択可）
function renderRelayList(relays) {
    const listEl = document.getElementById('relay-list');
    listEl.innerHTML = relays.map((relay, i) => `
        <label><input type="checkbox" class="relay-check" value="${escapeHtml(relay)}" ${i < MAX_RELAYS ? 'checked' : ''}>${escapeHtml(relay)}</label>
    `).join('');
    listEl.querySelectorAll('.relay-check').forEach((cb) => {
        cb.addEventListener('change', () => {
            const checked = listEl.querySelectorAll('.relay-check:checked');
            if (checked.length > MAX_RELAYS) {
                cb.checked = false;
                alert(`リレーは最大${MAX_RELAYS}件までです`);
            }
        });
    });
}

function selectedRelays() {
    const relays = Array.from(document.querySelectorAll('.relay-check:checked'))
        .map((cb) => normalizeRelayUrl(cb.value))
        .filter(Boolean);
    const extra = normalizeRelayUrl(document.getElementById('relay').value);
    if (extra && !relays.includes(extra)) relays.push(extra);
    return relays.slice(0, MAX_RELAYS);
}

// kind:10002からread指定のリレーだけを取り出す（指定なしはread/write両方として扱う）
async function fetchReadRelays(pubkey) {
    const searchRelays = [...FALLBACK_RELAYS];
    const mainRelay = normalizeRelayUrl(localStorage.getItem('relayUrl'));
    if (mainRelay && !searchRelays.includes(mainRelay)) searchRelays.push(mainRelay);

    const event = await pool.get(searchRelays, { kinds: [10002], authors: [pubkey] });
    if (!event) return [];
    const relays = [];
    for (const tag of event.tags) {
        if (tag[0] !== 'r') continue;
        if (tag[2] && tag[2] !== 'read') continue;
        const url = normalizeRelayUrl(tag[1]);
        if (url && !relays.includes(url)) relays.push(url);
    }
    return relays;
}

async function applySignin() {
    const statusEl = document.getElementById('signin-status');
    const buttonEl = document.getElementById('signin');
    const auth = window.nostrAuth;
    if (!auth.isLoggedIn()) {
        statusEl.textContent = '';
        buttonEl.textContent = 'サインイン';
        renderRelayList(FALLBACK_RELAYS);
        return;
    }
    const npub = window.NostrTools.nip19.npubEncode(auth.pubkey);
    document.getElementById('npub').value = npub;
    statusEl.textContent = npub.slice(0, 16) + '...';
    buttonEl.textContent = 'サインアウト';
    statusEl.textContent += ' リレー取得中...';
    try {
        const relays = await fetchReadRelays(auth.pubkey);
        if (relays.length > 0) {
            renderRelayList(relays);
            statusEl.textContent = npub.slice(0, 16) + '...';
        } else {
            renderRelayList(FALLBACK_RELAYS);
            statusEl.textContent = npub.slice(0, 16) + '... kind:10002が見つからなかったので初期リレーを表示中';
        }
    } catch (e) {
        renderRelayList(FALLBACK_RELAYS);
        statusEl.textContent = npub.slice(0, 16) + '... リレー取得エラー: ' + e.message;
    }
}

document.getElementById('signin').addEventListener('click', async () => {
    const auth = window.nostrAuth;
    if (auth.isLoggedIn()) {
        auth.logout();
        document.getElementById('npub').value = '';
        await applySignin();
        return;
    }
    try {
        await auth.loginWithExtension();
        await applySignin();
    } catch (e) {
        alert(e.message + '。npubを直接入力して使うこともできます。');
    }
});

async function fetchInteractionsCount(targetHex, relays, sinceSec, untilSec) {
    const events = await pool.querySync(relays, {
        kinds: [1, 6, 7],
        '#p': [targetHex],
        since: sinceSec,
        until: untilSec
    });
    const seenIds = new Set();
    const counts = {};
    for (const event of events) {
        if (seenIds.has(event.id)) continue;
        seenIds.add(event.id);
        counts[event.pubkey] = (counts[event.pubkey] || 0) + 1;
    }
    return counts;
}

async function fetchProfiles(pubkeys, relays) {
    const events = await pool.querySync(relays, { kinds: [0], authors: pubkeys });
    const latest = {};
    for (const event of events) {
        if (!latest[event.pubkey] || event.created_at > latest[event.pubkey].created_at) {
            latest[event.pubkey] = event;
        }
    }
    const profiles = {};
    for (const [pubkey, event] of Object.entries(latest)) {
        try {
            const content = JSON.parse(event.content);
            profiles[pubkey] = { name: content.name || content.display_name || '' };
        } catch {
            profiles[pubkey] = { name: '' };
        }
    }
    return profiles;
}

async function runExtraction() {
    const npub = document.getElementById('npub').value.trim();
    const relays = selectedRelays();
    let sinceSec = toUnixSecondsFromInput(document.getElementById('since'));
    let untilSec = toUnixSecondsFromInput(document.getElementById('until'));
    const resultEl = document.getElementById('result');

    if (!npub) {
        resultEl.textContent = 'npubを入力するか、サインインしてください。';
        return;
    }
    if (relays.length === 0) {
        resultEl.textContent = 'リレーを1つ以上選んでください。';
        return;
    }
    resultEl.textContent = '抽出中...';

    try {
        const decoded = window.NostrTools.nip19.decode(npub);
        if (decoded.type !== 'npub') throw new Error('npub形式が不正です');
        const targetHex = decoded.data;

        const nowSec = Math.floor(Date.now() / 1000);
        if (!untilSec) untilSec = nowSec;
        if (!sinceSec) sinceSec = nowSec - 24 * 60 * 60;

        const counts = await fetchInteractionsCount(targetHex, relays, sinceSec, untilSec);
        const pubkeys = Object.keys(counts);
        if (pubkeys.length === 0) {
            resultEl.textContent = 'リアクションはありませんでした。';
            return;
        }

        const profiles = await fetchProfiles(pubkeys, relays);
        const rows = pubkeys.map((pk) => ({
            pubkey: pk,
            count: counts[pk],
            name: profiles[pk]?.name || ''
        }));
        rows.sort((a, b) => b.count - a.count);

        resultEl.innerHTML = `
  <div class="result-actions">
    <button onclick="checkAll(true)">check</button>
    <button onclick="checkAll(false)">remove</button>
    <button onclick="extractSelected()">pick</button>
  </div>

  <textarea id="extracted-hexes" rows="2" placeholder="picked"></textarea>

  <div class="table-wrapper">
    <table id="result-table">
      <thead>
        <tr>
          <th class="flame"></th>
          <th class="name-cell">name</th>
          <th class="pubkey-cell">hexpubkey</th>
          <th class="count">count</th>
        </tr>
      </thead>
      <tbody>
        ${rows.map((r) => `
          <tr>
            <td class="flame"><input type="checkbox" class="row-check" value="${r.pubkey}" checked></td>
            <td class="name-cell">${escapeHtml(r.name)}</td>
            <td class="pubkey-cell">${r.pubkey}</td>
            <td class="count">${r.count}</td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  </div>
`;
    } catch (e) {
        console.error(e);
        resultEl.textContent = 'エラー: ' + e.message;
    }
}

function toUnixSecondsFromInput(inputEl) {
    const v = inputEl.value;
    if (!v) return null;
    const ms = new Date(v).getTime();
    if (Number.isNaN(ms)) return null;
    return Math.floor(ms / 1000);
}

document.getElementById('run').addEventListener('click', runExtraction);

function checkAll(flag) {
    document.querySelectorAll('.row-check').forEach((cb) => {
        cb.checked = flag;
    });
}

function extractSelected() {
    const selected = Array.from(
        document.querySelectorAll('.row-check:checked')
    ).map((cb) => cb.value);

    document.getElementById('extracted-hexes').value = selected.join(',');
}

applySignin();
