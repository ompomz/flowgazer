/**
 * reference-fetcher.js
 * 【責務】: 本文中の nostr:nevent1... / nostr:note1... を抽出し、未取得の参照先を
 *          単一リレーからバッチ取得して dataStore に格納する。
 *          （tweet-api.js の prefetchNostrReferences の flowgazer 版）
 * ※ 単一リレー前提のため nevent 内の relay ヒントは使わない。
 */
class ReferenceFetcher {
  constructor() {
    this.queue = new Set();       // 取得待ち eventId
    this.attempted = new Set();   // 一度問い合わせたID（見つからなくても再問い合わせしない）
    this.timer = null;
    this.batchDelay = 500;
    this.maxBatchSize = 50;
    this.timeoutMs = 8000;
    this.SCAN_KINDS = new Set([1, 1111, 42]);
    this.NIP19_REGEX = /nostr:(?:nevent1|note1)[a-z0-9]+/gi;
    this._storing = false;        // 自分が格納中のイベントは再スキャンしない（連鎖取得を1階層に限定）
    this._lastRelay = null;
  }

  /** dataStore.onEventAdded から呼ばれる */
  scan(event) {
    if (this._storing) return;
    if (!event) return;

    // kind:6,16（リツイート）: 元イベントを取得する
    if (event.kind === 6 || event.kind === 16) {
      this._scanRepost(event);
      return;
    }

    if (!event.content || !this.SCAN_KINDS.has(event.kind)) return;

    const matches = event.content.match(this.NIP19_REGEX);
    if (!matches) return;

    let added = false;
    for (const m of matches) {
      try {
        const decoded = window.NostrTools.nip19.decode(m.slice(6).toLowerCase()); // "nostr:" の6文字を除く
        const id = decoded.type === 'nevent' ? decoded.data.id
                 : decoded.type === 'note' ? decoded.data : null;
        if (!id || this.attempted.has(id) || window.dataStore.getEvent(id)) continue;
        this.queue.add(id);
        added = true;
      } catch (e) { /* デコード失敗は無視 */ }
    }
    if (added) this.scheduleFlush();
  }

  _scanRepost(event) {
    const targetId = event.tags?.find(t => t[0] === 'e' && t[1])?.[1];
    if (!targetId || window.dataStore.getEvent(targetId)) return;

    // kind:6 の content に元イベントのJSONが入っている場合はリレーに問い合わせない
    if (event.kind === 6 && event.content) {
      try {
        const original = JSON.parse(event.content);
        if (original?.id === targetId && original.pubkey && Array.isArray(original.tags)) {
          if (window.NostrTools?.verifyEvent && !window.NostrTools.verifyEvent(original)) return;
          original._referenceOnly = true;
          this._storing = true;
          try {
            if (window.dataStore.addEvent(original)) window.profileFetcher?.request(original.pubkey);
          } finally {
            this._storing = false;
          }
          return;
        }
      } catch (e) { /* JSONでなければ通常取得へ */ }
    }

    if (this.attempted.has(targetId)) return;
    this.queue.add(targetId);
    this.scheduleFlush();
  }

  // 連続受信で後回しにならないよう、デバウンスではなくスロットル
  scheduleFlush() {
    if (this.timer) return;
    this.timer = setTimeout(() => this.flush(), this.batchDelay);
  }

  flushNow() {
    clearTimeout(this.timer);
    this.flush();
  }

  /** リレー接続時に app.js から呼ぶ。リレーが変わったら「問い合わせ済み」を捨てる */
  onRelayConnected(url) {
    if (this._lastRelay !== url) {
      this.attempted.clear();
      this._lastRelay = url;
    }
    this.flushNow();
  }

  flush() {
    this.timer = null;
    if (this.queue.size === 0) return;
    if (!window.relayManager.isConnected()) return; // キューは保持。接続後に onRelayConnected で再開

    const ids = Array.from(this.queue)
      .filter(id => !window.dataStore.getEvent(id))
      .slice(0, this.maxBatchSize);
    ids.forEach(id => this.queue.delete(id));
    if (ids.length === 0) return;
    ids.forEach(id => this.attempted.add(id));

    const idSet = new Set(ids);
    const subId = `refs-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    let done = false;

    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timeoutId);
      window.relayManager.unsubscribe(subId);
      window.timeline?.refresh();                      // ProfileFetcher と同じ。自動更新OFFなら timeline 側で抑止
      if (this.queue.size > 0) this.scheduleFlush();   // 50件超の残り
    };
    const timeoutId = setTimeout(finish, this.timeoutMs);

    const ok = window.relayManager.subscribe(subId, { ids }, (type, event) => {
      if (type === 'EVENT') {
        if (!event || !idSet.has(event.id)) return;    // 要求していないイベントは弾く
        this._storing = true;
        try {
          // 引用先として取得しただけのイベント。タブの時間範囲を伸ばさないよう印を付ける
          event._referenceOnly = true;
          if (window.dataStore.addEvent(event)) window.profileFetcher?.request(event.pubkey);
        } finally {
          this._storing = false;
        }
      } else if (type === 'EOSE') {
        finish();
      }
    });

    if (!ok) { // 未接続だった場合は戻す
      clearTimeout(timeoutId);
      done = true;
      ids.forEach(id => { this.attempted.delete(id); this.queue.add(id); });
    }
  }
}

window.referenceFetcher = new ReferenceFetcher();