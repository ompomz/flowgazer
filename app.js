/**
 * app.js
 * 【責務】: アプリケーション制御、リレー接続、ユーザーアクション処理
 * Baseline方式対応版
 */

// ========================================
// SubscriptionBuilder
// 購読フィルタの構築ロジックを集約するクラス。
// appState (FlowgazerApp) と dataStore への参照を受け取り、
// フィルタオブジェクトを返すことだけを責務とする。
// ========================================

class SubscriptionBuilder {
  /**
   * @param {FlowgazerApp} appState - cursorSince / showKind42 / filterAuthors の参照元
   * @param {DataStore} dataStore
   */
  constructor(appState, dataStore) {
    this.appState = appState;
    this.dataStore = dataStore;
  }

  /**
   * Stream Phase 用フィルタ配列を構築する
   * @param {string|null} myPubkey
   * @returns {Object[]}
   */
  buildStreamPhaseFilters(myPubkey) {
    const { cursorSince, showKind42, filterAuthors } = this.appState;
    const filters = [];

    // 1. グローバル
    const globalFilter = {
      kinds: showKind42 ? [1, 6, 16, 42, 1111] : [1, 6, 16, 1111],
      since: cursorSince
    };
    if (filterAuthors && filterAuthors.length > 0) {
      globalFilter.authors = filterAuthors;
    }
    filters.push(globalFilter);

    // === 2. フォローしている人の投稿フィルタ ===
    if (this.dataStore.followingPubkeys.size > 0) {
      const followingAuthors = Array.from(this.dataStore.followingPubkeys);
      let filteredFollowing;

      if (myPubkey) {
        filteredFollowing = this.dataStore.isFollowing(myPubkey)
          ? followingAuthors
          : followingAuthors.filter(pk => pk !== myPubkey);
      } else {
        filteredFollowing = followingAuthors;
      }

      if (filteredFollowing.length > 0) {
        filters.push({
          kinds: showKind42 ? [1, 6, 16, 42, 1111] : [1, 6, 16, 1111],
          authors: filteredFollowing,
          since: cursorSince
        });
      }
    }

    // === 3. 自分宛のリアクション ===
    if (myPubkey) {
      filters.push({ kinds: [7], '#p': [myPubkey], since: cursorSince });
      filters.push({ kinds: [6, 16], '#p': [myPubkey], since: cursorSince });
      filters.push({ kinds: [1, 1111], '#p': [myPubkey], since: cursorSince });

      const myPostIds = Array.from(this.dataStore.getEventIdsByAuthor(myPubkey));
      if (myPostIds.length > 0) {
        filters.push({
          kinds: [6, 16, 7],
          '#e': myPostIds.slice(0, 100),
          since: cursorSince
        });
      }
    }

    // === 4. 自分の投稿専用フィルタ（myposts のリアルタイム更新）===
    if (myPubkey) {
      filters.push({
        kinds: [1, 6, 16, 42, 1111],
        authors: [myPubkey],
        since: cursorSince
      });
    }

    return filters;
  }

  /**
   * LoadMore Step1 用フィルタ（タブ主データを until 指定で取得）を構築する
   * @param {string} tab
   * @param {number} untilTimestamp
   * @param {string|null} myPubkey
   * @returns {Object|null} フィルタオブジェクト。対象外タブの場合は null
   */
  buildLoadMoreStep1Filter(tab, untilTimestamp, myPubkey) {
    // ===== チャンネルタブ（kind:42、channelId指定）=====
    if (window.viewState.isChannelTab(tab)) {
      const channelId = window.viewState.getChannelId(tab);
      return {
        kinds: [42],
        '#e': [channelId],
        until: untilTimestamp - 1,
        limit: 50
      };
    }

    // ===== 通常タブ（kind:1ベース）=====
    const filter = {
      kinds: [1, 1111],
      until: untilTimestamp - 1,
      limit: 50
    };

    switch (tab) {
      case 'global':
        if (this.appState.filterAuthors?.length > 0) {
          filter.authors = this.appState.filterAuthors;
        }
        break;

      case 'following': {
        if (this.dataStore.followingPubkeys.size === 0) {
          console.warn('フォローリストが空です');
          return null;
        }
        const followingAuthors = Array.from(this.dataStore.followingPubkeys);
        filter.authors = myPubkey && !this.dataStore.isFollowing(myPubkey)
          ? followingAuthors.filter(pk => pk !== myPubkey)
          : followingAuthors;
        break;
      }

      case 'myposts':
        if (!myPubkey) return null;
        filter.authors = [myPubkey];
        break;

      case 'likes':
        if (!myPubkey) return null;
        filter.kinds = [1, 1111, 6, 16, 7];
        filter['#p'] = [myPubkey];
        break;

      default:
        return null;
    }

    return filter;
  }

  /**
   * LoadMore Step2 用フィルタ（kind:6, 42 の補完取得）を構築する
   * チャンネルタブ・likes タブは Step2 不要のため null を返す
   * @param {string} tab
   * @param {number} untilTimestamp
   * @param {number} sinceTimestamp
   * @param {string|null} myPubkey
   * @returns {Object|null}
   */
  buildLoadMoreStep2Filter(tab, untilTimestamp, sinceTimestamp, myPubkey) {
    if (window.viewState.isChannelTab(tab)) return null;
    if (tab === 'likes') return null;

    const { showKind42, filterAuthors } = this.appState;
    const filter = {
      kinds: showKind42 ? [6, 16, 42] : [6, 16],
      until: untilTimestamp - 1,
      since: sinceTimestamp
    };

    switch (tab) {
      case 'global':
        if (filterAuthors?.length > 0) {
          filter.authors = filterAuthors;
        }
        break;

      case 'following': {
        if (this.dataStore.followingPubkeys.size === 0) return null;
        const followingAuthors = Array.from(this.dataStore.followingPubkeys);
        filter.authors = myPubkey && !this.dataStore.isFollowing(myPubkey)
          ? followingAuthors.filter(pk => pk !== myPubkey)
          : followingAuthors;
        break;
      }

      case 'myposts':
        if (!myPubkey) return null;
        filter.authors = [myPubkey];
        break;

      default:
        return null;
    }

    return filter;
  }
}

class FlowgazerApp {
  constructor() {
    // ===== アプリケーション状態 =====
    this.currentTab = 'global';
    // 自動更新（デフォルトはオン。settingsモーダルと localStorage を共有）
    this.isAutoUpdate = localStorage.getItem('autoUpdate') !== 'false';
    this.filterAuthors = null;
    this.flowgazerOnly = false;
    this.forbiddenWords = [];
    this.lastActiveTime = Date.now();
    this._cusemoLoadedKey = null;
    this.activeChannelId = null; // 現在表示中のchannelId

    // kind:42（チャンネル投稿）の表示フラグ。
    // localStorage から復元することで、リロード後も設定が維持される。
    // view-state.js の _applyFilters にはオプションとして都度渡す。
    this.showKind42 = localStorage.getItem('showKind42') === 'true';

    // 改行表示（pre-wrap）設定。localStorageから復元する。
    // デフォルトはOFF（従来のkind:1投稿の表示に合わせる）。
    this.preWrapEnabled = localStorage.getItem('preWrapEnabled') === 'true';

    // ===== データ取得済みフラグ =====
    this.tabDataFetched = {
      global: false,
      following: false,
      myposts: false,
      likes: false
    };

    // ===== Baseline方式用 =====
    this.isInitializing = false;
    this.cursorSince = Math.floor(Date.now() / 1000) - 300; // 300秒（5分）× 1 = 300

    // ===== 再接続リカバリ用 =====
    // 初回接続（init の await connectRelay）と再接続を区別するフラグ
    this._initialConnectionDone = false;

    // ===== 購読フィルタ構築 =====
    // DataStoreはこの時点で window.dataStore として確定しているが、
    // init() 先頭で明示的に代入して依存を明確にする
    this.subscriptionBuilder = null;

    // ===== 未解決チャンネル（kind:40/41）解決用 =====
    // タイムライン上で遭遇した未解決チャンネルIDの多重購読を防ぐためのセット。
    // channelNameMap にキャッシュされるまでの間だけ保持する。
    this._pendingChannelResolutions = new Set();

    // ===== 見つけたチャンネル（タイムライン上で動的解決されたチャンネル）の土台 =====
    // 自分のチャンネルリスト（kind:10005由来。fetchMyChannels/_resolveChannelNamesが管理）とは別に、
    // ensureChannelResolved() が解決に成功したチャンネルをここに蓄積する。
    // channelId -> { name, about, picture }
    this.discoveredChannels = new Map();

    // プルダウン再描画用に、直近の「自分のチャンネル」配列を保持する。
    // discoveredChannels が更新されるたびに _renderChannelDropdown() から参照する。
    this._myChannelsCache = [];
  }

  // ========================================
  // 初期化
  // ========================================

  async init() {
    console.log('🚀 flowgazer起動中...');

    window.actionMenu = new NostrActionMenu({
      menuStyle: 'circular',
      clientTag: MyNostrUtils.clientTag(),
      getRelayUrl: () => {
        return window.relayManager?.url || MyNostrUtils.DEFAULT_RELAY;
      },
      publish: async (event) => {
        return await window.relayManager?.publish(event);
      }
    });

    // SubscriptionBuilder を初期化（DataStore が確定してから）
    this.subscriptionBuilder = new SubscriptionBuilder(this, window.dataStore);
    window.dataStore.onEventAdded = (ev) => window.referenceFetcher?.scan(ev);

    // ViewState に描画コールバックを注入する。
    // ViewState は timeline.js / app.js を直接知らないため、
    // 両者を知っている app.js がここで橋渡しする。
    window.viewState.setRenderCallbacks(
      // onScheduleRender: isAutoUpdate が ON のときだけ timeline.refresh() を呼ぶ
      () => {
        if (this.isAutoUpdate && window.timeline) {
          window.timeline.refresh();
        }
      },
      // onRenderNow: 常に即時 refresh（force=true で isAutoUpdate を無視）
      () => {
        if (window.timeline) {
          window.timeline.refresh(true);
        }
      }
    );

    // EventBusハンドラを最初に登録する（他の初期化より前に受け取れるようにするため）
    this._setupEventBusHandlers();

    // DOMが存在する状態でイベントリスナーを先に登録
    this.setupEventListeners();

    // サインインUI更新
    this.updateLoginUI();
    this.updateTabVisibility();

    // リレー接続
    const savedRelay = localStorage.getItem('relayUrl');
    const defaultRelay = MyNostrUtils.DEFAULT_RELAY;
    const relay = savedRelay || defaultRelay;
    await this.connectRelay(relay);

    this._loadMuteList();

    // キャッシュ済みチャンネルリストを復元（サインイン不要）
    const savedChannels = localStorage.getItem('myChannels');
    if (savedChannels) {
      try {
        this._updateChannelDropdown(JSON.parse(savedChannels));
        console.log('📁 保存されたチャンネルリストを復元しました');
      } catch (e) {
        console.error('❌ チャンネル復元失敗:', e);
      }
    }

    // 禁止ワードはキャッシュを即座に読み込み、最新取得は非ブロッキングで実行
    this.loadCachedForbiddenWords();
    void this.fetchForbiddenWords();

    // Baseline方式でタイムライン初期化（全員共通）
    await this.initializeTimelineBaseline();

    // サインイン済みならサインイン後処理を実行
    if (window.nostrAuth.isLoggedIn()) {
      await this.onLogin();
    }

    this._ensureCustomEmojisLoaded();
    MyNostrUtils.fetchMyRelaySuggestions(window.relayManager, window.nostrAuth.pubkey);

    console.log('✅ flowgazer起動完了');
  }

  // ========================================
  // EventBusハンドラ登録
  // ========================================

  /**
   * EventBus経由で受け取るイベントのハンドラを登録する。
   * init() の先頭で呼ぶ。
   *
   * 登録するイベント:
   *   AUTH_LOGIN_COMPLETED  - サインイン操作完了 → onAuthSuccessFromUI() を呼ぶ
   *   RELAY_CONNECTED       - リレー接続成功 → 現状はログのみ（将来の再接続リカバリ用）
   */
  _setupEventBusHandlers() {
    // ---- AUTH_LOGIN_COMPLETED ----
    // auth-ui.js が emit し、app.js が受け取る。
    // payload.onComplete を呼ぶことで auth-ui.js 側の await が解除され、モーダルが閉じる。
    window.eventBus.on(window.EVENTS.AUTH_LOGIN_COMPLETED, async ({ pubkey, onComplete }) => {
      console.log('📨 [EventBus] auth:login-completed 受信', pubkey.substring(0, 8) + '...');
      try {
        await this.onAuthSuccessFromUI();
      } finally {
        // 成功・失敗どちらでも必ず onComplete を呼び、モーダルのローディングを解除する
        onComplete();
      }
    });

    // ---- RELAY_CONNECTED ----
    // relay-manager.js が emit し、app.js が受け取る。
    // 初回接続は init() の await connectRelay() が制御するため、
    // 2回目以降（予期しない切断からの再接続）のみリカバリを実行する。
    window.eventBus.on(window.EVENTS.RELAY_CONNECTED, ({ url }) => {
      console.log('📨 [EventBus] relay:connected 受信', url);
      this._ensureCustomEmojisLoaded();
      window.referenceFetcher?.onRelayConnected(url);

      if (this._initialConnectionDone) {
        // 再接続検知 → Anchor Phase + Stream Phase を再起動してタイムラインを復元
        console.log('🔄 再接続検知 → タイムラインリカバリ開始');
        this.initializeTimelineBaseline();
      }

      // 初回接続フラグを立てる（次回から再接続として扱う）
      this._initialConnectionDone = true;
    });

    console.log('✅ EventBusハンドラ登録完了');
  }

  // ========================================
  // サインイン後初期化（リロード時）
  // ========================================

  /**
   * リロード時のサインイン後初期化。
   * init() から呼ばれる（サインイン操作後は EventBus 経由で onAuthSuccessFromUI が呼ばれる）。
   *
   * 【なぜ onAuthSuccessFromUI と2系統あるか】
   * - onLogin（リロード時）: kind:3 取得を非同期で裏側に走らせる設計。
   *   ページ表示を妨げないため fetchInitialData() 内で購読コールバックとして処理する。
   * - onAuthSuccessFromUI（サインイン操作後）: kind:3 取得の完了を await してからモーダルを閉じる設計。
   *   ユーザーがサインインボタンを押したあと、フォロータブが即座に表示されることを保証するため。
   *
   * 2系統を統合するには「表示を妨げない」要件と「完了を待つ」要件を
   * 同時に満たす仕組みが必要で、現時点では意図的に分けている。
   */
  async onLogin() {
    const myPubkey = window.nostrAuth.pubkey;
    if (!myPubkey) {
      console.warn('⚠️ onLogin: pubkey が未確定のため処理をスキップします');
      return;
    }

    console.log('🔑 onLogin: サインイン後初期化開始 (リロード)', myPubkey.substring(0, 8) + '...');

    this.updateLoginUI();

    // タブのデータ取得済みフラグをリセット
    this.tabDataFetched.following = false;
    this.tabDataFetched.myposts = false;
    this.tabDataFetched.likes = false;

    MyNostrUtils.fetchMyRelaySuggestions(window.relayManager, myPubkey);

    // フォローリスト取得 → 確定後に Stream Phase 再起動（fetchInitialData内で行う）
    this.fetchInitialData();

    this.fetchMyChannels();
  }

  // ========================================
  // サインイン操作後の初期化（auth-ui.js から呼ばれる）
  // ========================================

  /**
   * auth-ui.js の onAuthSuccess から呼ばれるサインイン後処理。
   *
   * 【onLogin との違い】
   * ・onLogin        → リロード時。kind:3取得はfetchInitialData内で非同期に行う。
   * ・onAuthSuccessFromUI → サインイン操作後。呼び出し元（auth-ui.js）が
   *   kind:3取得の完了を await してからこのメソッドを呼ぶため、
   *   フォローリストはすでにDataStoreに反映済みの状態で受け取る。
   *
   * このメソッドの責務:
   * - タブフラグのリセット
   * - StreamPhaseの再起動（フォローリスト反映済みの状態で）
   * - followingタブの初期表示構築
   * - チャンネルリスト取得
   * - UI更新
   *
   * @returns {Promise<void>}
   */
  async onAuthSuccessFromUI() {
    const myPubkey = window.nostrAuth.pubkey;
    if (!myPubkey) {
      console.warn('⚠️ onAuthSuccessFromUI: pubkey が未確定のためスキップ');
      return;
    }

    console.log('🔑 onAuthSuccessFromUI: サインイン後処理開始', myPubkey.substring(0, 8) + '...');

    this._ensureCustomEmojisLoaded();

    // ---- kind:3 取得 → DataStore に反映 ----
    // auth-ui.js はこのメソッドが完了するまで await するため、
    // kind:3 取得完了（またはタイムアウト）後にモーダルが閉じられる。
    await this._fetchAndApplyFollowList(myPubkey);
    this._loadMuteList();

    // タブのデータ取得済みフラグをリセット
    this.tabDataFetched.following = false;
    this.tabDataFetched.myposts = false;
    this.tabDataFetched.likes = false;

    // StreamPhase を フォローリスト反映済みの状態で再起動
    window.relayManager.unsubscribe('stream-phase');
    this.executeStreamPhase();

    // following タブ初期表示を構築（遡及登録 → 必要なら補完取得）
    await this.fetchFollowingInitial();

    // チャンネルリスト取得
    this.fetchMyChannels();

    // UI更新
    this.updateLoginUI();

    console.log('✅ onAuthSuccessFromUI: 完了');
  }

  /**
  * ミュートリストを取得し、更新があれば再描画する。
  * 取得条件の判定は listManager 側（秘密鍵/NIP-07 のみ）。
  * 失敗してもタイムラインは止めない。
  * @private
  */
  async _loadMuteList() {
    if (!window.listManager) return; // list-manager.js 未読み込みのページ
    try {
      const changed = await window.listManager.fetchMuteList();
      if (changed) window.viewState.renderNow();
    } catch (err) {
      console.warn('⚠️ ミュートリスト取得で予期せぬエラー:', err);
    }
  }

  /**
   * kind:3 を購読し、フォローリストを DataStore に反映する。
   * EVENT または EOSE（タイムアウト含む）で resolve する。
   *
   * サインイン操作後専用。リロード時は fetchInitialData() が担う。
   *
   * @param {string} myPubkey
   * @returns {Promise<void>}
   * @private
   */
  _fetchAndApplyFollowList(myPubkey) {
    const TIMEOUT_MS = 8000;
    let resolved = false;

    return new Promise((resolve) => {
      const done = (hasFollowing) => {
        if (resolved) return;
        resolved = true;
        window.relayManager.unsubscribe('auth-following-check');
        console.log(`👥 kind:3 取得完了 (フォロー: ${hasFollowing ? 'あり' : 'なし'})`);
        resolve();
      };

      const timeoutId = setTimeout(() => {
        console.warn('⏱️ kind:3 タイムアウト → グローバルタイムラインで続行');
        done(false);
      }, TIMEOUT_MS);

      window.relayManager.subscribe('auth-following-check', {
        kinds: [3],
        authors: [myPubkey],
        limit: 1
      }, (type, event) => {
        if (type === 'EVENT') {
          clearTimeout(timeoutId);
          const pubkeys = event.tags
            .filter(t => t[0] === 'p')
            .map(t => t[1]);
          window.dataStore.setFollowingList(pubkeys);
          window.profileFetcher.requestMultiple(pubkeys);
          done(pubkeys.length > 0);
        } else if (type === 'EOSE') {
          clearTimeout(timeoutId);
          done(false);
        }
      });
    });
  }

  // ========================================
  // following タブ初期表示構築
  // ========================================

  /**
   * kind:3 確定後に呼ぶ following タブの初期表示構築。
   *
   * Step 1: DataStore の既存イベントをフォローフィルタで遡及登録（追加リクエスト不要）
   * Step 2: 遡及登録が THRESHOLD 件未満の場合のみ、following 専用 anchor-phase で補完取得
   *
   * @returns {Promise<void>}
   */
  async fetchFollowingInitial() {
    const followingSet = window.dataStore.followingPubkeys;
    if (followingSet.size === 0) {
      console.log('📭 フォロー0人のため following 初期取得をスキップ');
      return;
    }

    // ---- Step 1: 遡及登録 ----
    // DataStore に取得済みの全イベントのうち、フォロー中 pubkey のものを
    // following タブに登録する（追加ネットワークリクエスト不要）
    let retroCount = 0;
    for (const event of window.dataStore.getAllEvents()) {
      if (event._referenceOnly) continue; // 引用先として取得しただけの古い投稿で時間範囲を伸ばさない
      if ([1, 6, 42, 1111].includes(event.kind) && followingSet.has(event.pubkey)) {
        window.viewState.addHistoryEventToTab(event, 'following');
        retroCount++;
      }
    }
    console.log(`📋 following 遡及登録: ${retroCount}件`);

    // 十分な件数があれば補完リクエスト不要
    const THRESHOLD = 10;
    if (retroCount >= THRESHOLD) {
      window.viewState.renderNow();
      return;
    }

    // ---- Step 2: following 専用 anchor-phase で補完 ----
    console.log(`📡 following-anchor-phase 開始（遡及 ${retroCount}件 < ${THRESHOLD}件のため補完）`);
    const authors = Array.from(followingSet);

    return new Promise((resolve) => {
      const events = [];
      let resolved = false;
      const TIMEOUT_MS = 10000;

      const done = () => {
        if (resolved) return;
        resolved = true;
        window.relayManager.unsubscribe('following-anchor-phase');
        console.log(`✅ following-anchor-phase 完了: ${events.length}件取得`);
        window.viewState.renderNow();
        resolve();
      };

      const timeoutId = setTimeout(() => {
        console.warn('⏱️ following-anchor-phase タイムアウト');
        done();
      }, TIMEOUT_MS);

      window.relayManager.subscribe('following-anchor-phase', {
        kinds: [1, 1111],
        authors,
        limit: 50
      }, (type, event) => {
        if (type === 'EVENT') {
          const added = window.dataStore.addEvent(event);
          if (added) {
            events.push(event);
            window.viewState.addHistoryEventToTab(event, 'following');
            window.profileFetcher.request(event.pubkey);
          }
        } else if (type === 'EOSE') {
          clearTimeout(timeoutId);
          done();
        }
      });
    });
  }

  // ========================================
  // DOMイベントリスナー登録
  // ========================================

  /**
   * null安全なイベントリスナー登録ヘルパー
   * @private
   */
  _addEvent(id, eventType, handler) {
    const el = document.getElementById(id);
    if (el) el.addEventListener(eventType, handler);
  }

  /**
   * すべてのDOMイベントリスナーを登録する
   * ※ init()の末尾から呼ばれる（DOM確定・非同期初期化完了後）
   */
  setupEventListeners() {

    // ----------------------------------------
    // 投稿
    // ----------------------------------------
    this._addEvent('send-new-post', 'click', () => {
      const content = document.getElementById('new-post-content')?.value;
      const kindEl = document.getElementById('post-kind-selector');
      const channelEl = document.getElementById('channel-list-selector');

      // 一時書き込み鍵（ROMモード時の #temp-nsec-input）。
      // lite.html等、要素が存在するページでのみ値を読み取る。
      // 存在しないページ（kit-ten.html等）では null のままとなり、
      // sendPost側の「tempNsecが無ければ無視する」既存ロジックがそのまま効く。
      const tempNsecEl = document.getElementById('temp-nsec-input');
      const tempNsec = tempNsecEl ? tempNsecEl.value.trim() || null : null;

      const kind = kindEl ? parseInt(kindEl.value) : 1;
      const channelId = channelEl ? channelEl.value : '';

      if (content) {
        if (kind === 42 && !channelId) {
          alert('送信先のチャンネルを選んでください！');
          return;
        }
        this.sendPost(content, kind, channelId, tempNsec);
      }
    });

    // Ctrl+Enter で送信
    this._addEvent('new-post-content', 'keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        document.getElementById('send-new-post')?.click();
      }
    });

    // ----------------------------------------
    // Kind切り替え
    // ----------------------------------------
    this._addEvent('post-kind-selector', 'change', (e) => {
      const channelSelector = document.getElementById('channel-list-selector');
      if (!channelSelector) return;

      if (e.target.value === '42') {
        channelSelector.style.display = 'inline';
        this.fetchMyChannels();
      } else {
        channelSelector.style.display = 'none';

        // 未サインイン時、チャンネルタブ等（グローバル以外）にいる場合は
        // 通常投稿モードに戻すタイミングでグローバルタイムラインに強制的に戻す。
        // サインイン中はタブ状態を維持し、何もしない。
        if (!window.nostrAuth.isLoggedIn() && this.currentTab !== 'global') {
          this.switchTab('global');
        }
      }
    });

    // ----------------------------------------
    // チャンネル選択 → 投稿先設定 & タブ切替を同時に行う
    // ----------------------------------------
    this._addEvent('channel-list-selector', 'change', (e) => {
      const channelId = e.target.value;

      if (!channelId) {
        // 「-- チャンネルを選択 --」に戻された場合。
        if (!window.nostrAuth.isLoggedIn()) {
          // 未サインイン時、チャンネルタブ等（グローバル以外）にいる場合は
          // post-kind-selectorが「通常」に戻ったときと同様に、グローバルタイムラインへ強制的に戻す。
          if (this.currentTab !== 'global') {
            this.switchTab('global');
          }
        } else {
          // サインイン中は「チャンネル」タブを隠し、「フォロー」タブへ切り替える。
          document.getElementById('tab-channel')?.classList.add('hidden');
          this.switchTab('following');
        }
        return;
      }

      // 選択されたチャンネルのタブを開く（投稿先も同じ値を参照するので追加処理不要）
      this.switchToChannelTab(channelId);
    });

    // ----------------------------------------
    // リレー接続
    // ----------------------------------------
    this._addEvent('subscribe-relay', 'click', async () => {
      const urlInput = document.getElementById('relay-url');
      const url = urlInput ? urlInput.value.trim() : '';

      if (url) {
        this.connectRelay(url);
      } else {
        // URLが空なら現在の接続でタイムラインをリフレッシュ
        console.log('🔄 タイムラインをリフレッシュします');

        const btn = document.getElementById('subscribe-relay');
        if (btn) {
          btn.disabled = true;
          btn.textContent = '接続中...';
        }

        await this.initializeTimelineBaseline();

        if (btn) {
          btn.disabled = false;
          btn.textContent = '接続';
        }
      }
    });

    // ----------------------------------------
    // タブ切り替え
    // ----------------------------------------
    document.querySelectorAll('.tab-button').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const tab = e.target.id.replace('tab-', '');

        // チャンネルタブは専用処理
        if (tab === 'channel') {
          if (this.activeChannelId) {
            this.switchToChannelTab(this.activeChannelId);
          }
          return;
        }

        this.switchTab(tab);
      });
    });

    // ----------------------------------------
    // フィルター適用・クリア
    // ----------------------------------------
    this._addEvent('apply-filter', 'click', () => {
      const inputEl = document.getElementById('hex-filter');
      if (!inputEl) return;
      const input = inputEl.value;
      const authors = input.split(/[ ,\n]/)
        .map(s => s.trim())
        .filter(s => s.length === 64 || s.startsWith('npub'))
        .map(s => {
          if (s.startsWith('npub')) {
            try { return NostrTools.nip19.decode(s).data; } catch (e) { return null; }
          }
          return s;
        })
        .filter(Boolean);

      this.applyFilter(authors);
      localStorage.setItem('hexFilterValue', input);
    });

    this._addEvent('clear-filter', 'click', () => {
      const inputEl = document.getElementById('hex-filter');
      if (inputEl) inputEl.value = '';
      this.applyFilter(null);
      localStorage.removeItem('hexFilterValue');
    });

    // ----------------------------------------
    // flowgazer絞り込みトグル
    // ----------------------------------------
    this._addEvent('filter-flowgazer-only', 'change', (e) => {
      this.toggleFlowgazerFilter(e.target.checked);
    });

    // ----------------------------------------
    // kind:42表示切り替え
    // ----------------------------------------
    const kind42Checkbox = document.getElementById('toggle-kind42');
    if (kind42Checkbox) {
      // コンストラクタで復元済みの this.showKind42 をチェックボックスに反映する
      kind42Checkbox.checked = this.showKind42;

      kind42Checkbox.addEventListener('change', (e) => {
        this.toggleKind42Display(e.target.checked);
      });
    }

    // ----------------------------------------
    // 改行表示（pre-wrap）トグル
    // ----------------------------------------
    const preWrapCheckbox = document.getElementById('pre-wrap-toggle');
    if (preWrapCheckbox) {
      // コンストラクタで復元済みの値をチェックボックスとタイムラインに反映
      preWrapCheckbox.checked = this.preWrapEnabled;
      this._applyPreWrapClass(this.preWrapEnabled);

      preWrapCheckbox.addEventListener('change', (e) => {
        this.togglePreWrap(e.target.checked);
      });
    } else {
      // チェックボックスが無くても保存済み設定はタイムラインへ反映しておく
      this._applyPreWrapClass(this.preWrapEnabled);
    }

    // ----------------------------------------
    // 自動更新トグル
    // ----------------------------------------
    this._addEvent('auto-update-toggle', 'change', (e) => {
      this.isAutoUpdate = e.target.checked;
      localStorage.setItem('autoUpdate', e.target.checked.toString());
      if (e.target.checked) window.viewState.renderNow();
    });

    // ----------------------------------------
    // もっと見る
    // ----------------------------------------
    this._addEvent('load-more', 'click', function () {
      // NOTE: thisはボタン要素になるよう通常関数で定義
      this.classList.add('loading');
      window.app.loadMore();
    });

    // ----------------------------------------
    // 詳細設定トグル
    // ----------------------------------------
    this._addEvent('show-settings', 'click', () => {
      document.getElementById('advanced-settings')?.classList.remove('hidden');
      document.getElementById('show-settings')?.classList.add('hidden');
      document.getElementById('hide-settings')?.classList.remove('hidden');
    });

    this._addEvent('hide-settings', 'click', () => {
      document.getElementById('advanced-settings')?.classList.add('hidden');
      document.getElementById('hide-settings')?.classList.add('hidden');
      document.getElementById('show-settings')?.classList.remove('hidden');
    });

    // ----------------------------------------
    // ふぁぼマーク
    // ----------------------------------------
    const favInput = document.getElementById('kind-7-content-input');
    if (favInput) {
      favInput.addEventListener('change', (e) => this.saveFavMark(e.target.value));
      this.loadFavMark();
    }

    // ----------------------------------------
    // kind:7モード（固定 ⇔ 選ぶ）トグル
    // ----------------------------------------
    const kind7FixedToggle = document.getElementById('kind-7-fixed-toggle');
    const kind7ContentWrapper = document.getElementById('kind-7-content-wrapper');
    if (kind7FixedToggle) {
      // customEmojiManager が無いページでは「選ぶ」に切り替えさせない
      const pickerAvailable = !!window.customEmojiManager?.openPicker;

      const saved = localStorage.getItem('kind7Mode') || 'fixed';
      // 保存値が picker でも機能が無ければ表示上も fixed に矯正
      const isFixed = (saved !== 'picker') || !pickerAvailable;

      kind7FixedToggle.checked = isFixed;
      if (kind7ContentWrapper) kind7ContentWrapper.style.display = isFixed ? '' : 'none';

      // ピッカーが使えないページでは常に固定モードに固定する
      if (!pickerAvailable) {
        kind7FixedToggle.disabled = true;
      }

      kind7FixedToggle.addEventListener('change', (e) => {
        const mode = e.target.checked ? 'fixed' : 'picker';
        localStorage.setItem('kind7Mode', mode);
        if (kind7ContentWrapper) kind7ContentWrapper.style.display = e.target.checked ? '' : 'none';
      });
    }

    // ----------------------------------------
    // localStorage復元
    // ----------------------------------------
    const savedFilter = localStorage.getItem('hexFilterValue');
    if (savedFilter) {
      const hexFilterEl = document.getElementById('hex-filter');
      if (hexFilterEl) hexFilterEl.value = savedFilter;
    }

    // ----------------------------------------
    // visibilitychange（復帰時リフレッシュ）
    // ----------------------------------------
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        const now = Date.now();
        const idleTime = (now - this.lastActiveTime) / 1000;

        console.log(`復帰: 離脱時間 ${idleTime}秒`);

        if (idleTime > 90) {
          this.initializeTimelineBaseline();
        }
      } else {
        this.lastActiveTime = Date.now();
      }
    });

    console.log('✅ イベントリスナー登録完了');
  }

  // ========================================
  // ふぁぼマーク管理
  // ========================================

  /**
   * ふぁぼマークを保存
   * @param {string} val
   */
  saveFavMark(val) {
    const chars = Array.from(val);
    const singleChar = chars.length > 0 ? chars[0] : '+';
    localStorage.setItem('favMark', singleChar);
    const input = document.getElementById('kind-7-content-input');
    if (input) input.value = singleChar;
  }

  /**
   * 保存済みふぁぼマークをUIに反映
   */
  loadFavMark() {
    const savedMark = localStorage.getItem('favMark');
    const input = document.getElementById('kind-7-content-input');
    if (savedMark && input) input.value = savedMark;
  }

  // ========================================
  // Baseline方式タイムライン初期化
  // ========================================

  /**
   * Baseline方式でタイムラインを初期化（2段階処理）
   */
  async initializeTimelineBaseline() {
    if (this.isInitializing) {
      console.warn('⚠️ すでに初期化中です');
      return;
    }

    this.isInitializing = true;
    console.log('📡 Baseline方式: Anchor Phase開始');

    // ===== 第1段階: Anchor Phase (現在の cursorSince を渡す) =====
    const anchorResult = await this.executeAnchorPhase(this.cursorSince);

    if (!anchorResult.success) {
      this.isInitializing = false;
      // 初回起動（cursorSinceがない）かつ 0件のときだけアラートを出す
      if (anchorResult.isEmpty && !this.cursorSince) {
        alert('投稿が見つかりませんでした');
      }
      return;
    }

    // 新しく取れた中で一番古い時刻、または以前の時刻を維持
    this.cursorSince = anchorResult.oldestTimestamp || this.cursorSince;
    console.log(`✅ Anchor Phase完了: cursor_since=${new Date(this.cursorSince * 1000).toLocaleString()}`);

    // ===== 第2段階: Stream Phase =====
    // すでに動いている場合は一度止めてから再開
    window.relayManager.unsubscribe('stream-phase');
    this.executeStreamPhase();

    this.isInitializing = false;
  }

  /**
     * Anchor Phase: kind:1を取得
     * @param {number|null} since - 指定された場合、その時刻以降のみ取得
     * @returns {Object} { success, oldestTimestamp, isEmpty }
     */
  async executeAnchorPhase(since = null) {
    return new Promise((resolve) => {
      const events = [];
      let resolved = false;
      const TIMEOUT_MS = 10000; // 10秒

      const resolveOnce = (result) => {
        if (resolved) return;
        resolved = true;
        window.relayManager.unsubscribe('anchor-phase');
        resolve(result);
      };

      // タイムアウト設定
      const timeoutId = setTimeout(() => {
        console.log('⏱️ Anchor Phase: タイムアウト');
        if (events.length === 0) {
          // since指定がある（復帰時）なら、0件でも「異常なし」として成功を返す
          resolveOnce({ success: since ? true : false, isEmpty: since ? false : true, oldestTimestamp: since });
        } else {
          const oldest = Math.min(...events.map(e => e.created_at));
          resolveOnce({ success: true, oldestTimestamp: oldest });
        }
      }, TIMEOUT_MS);

      // --- フィルタの構築 ---
      // showKind42 が true の場合、起動直後の一覧にもチャンネル投稿(kind:42)を含める。
      // これをしないと、Stream Phase（cursorSince以降の新着のみ対象）が動くまで
      // 過去のkind:42が一切表示されない状態になってしまう。
      const filter = {
        kinds: this.showKind42 ? [1, 1111, 42] : [1, 1111],
        limit: 150
      };

      // もし since があれば、その時刻 + 1秒 から取得を開始する
      if (since) {
        filter.since = since + 1;
        console.log(`📡 復帰リクエスト: ${new Date((since + 1) * 1000).toLocaleString()} 以降を取得`);
      }

      // 購読開始
      window.relayManager.subscribe('anchor-phase', filter, (type, event) => {
        if (type === 'EVENT') {
          const added = window.dataStore.addEvent(event);
          if (added) {
            events.push(event);
            window.viewState.onEventReceived(event);
            window.profileFetcher.request(event.pubkey);

            // 150件到達で一旦区切る
            if (events.length >= 150) {
              clearTimeout(timeoutId);
              const oldest = Math.min(...events.map(e => e.created_at));
              resolveOnce({ success: true, oldestTimestamp: oldest });
            }
          }
        } else if (type === 'EOSE') {
          clearTimeout(timeoutId);
          console.log(`📡 Anchor Phase EOSE: ${events.length}件取得`);

          // since指定がある復帰時は、0件でも「最新の状態」なので成功扱いにする
          if (events.length === 0) {
            resolveOnce({
              success: since ? true : false,
              isEmpty: since ? false : true,
              oldestTimestamp: since || Math.floor(Date.now() / 1000)
            });
          } else {
            const oldest = Math.min(...events.map(e => e.created_at));
            resolveOnce({ success: true, oldestTimestamp: oldest });
          }
        }
      });
    });
  }

  /**
   * Stream Phase: since指定でリアルタイム購読
   */
  executeStreamPhase() {
    console.log('📡 Stream Phase開始');
    console.log('Current cursorSince:', this.cursorSince);

    const myPubkey = window.nostrAuth.isLoggedIn() ? window.nostrAuth.pubkey : null;
    const filters = this.subscriptionBuilder.buildStreamPhaseFilters(myPubkey);

    window.relayManager.subscribe('stream-phase', filters, (type, event) => {
      if (type === 'EVENT') {
        const added = window.dataStore.addEvent(event);
        if (added) {
          this._notifyLikedByMe(event, myPubkey);
          window.viewState.onEventReceived(event);
          window.profileFetcher.request(event.pubkey);
        }
      } else if (type === 'EOSE') {
        console.log('📡 Stream Phase EOSE受信');
        window.profileFetcher.flushNow();
      }
    }, { persistent: true });
  }

  // ========================================
  // リレー接続管理
  // ========================================

  /**
   * リレーに接続
   * @param {string} url
   */
  async connectRelay(url) {
    try {
      document.getElementById('relay-url').value = url;
      await window.relayManager.connect(url);
      localStorage.setItem('relayUrl', url);
    } catch (err) {
      console.error('❌ リレー接続失敗:', err);
      alert('リレーに接続できませんでした: ' + url);
    }
  }

  // ========================================
  // 初期データ取得
  // ========================================

  /**
   * サインイン後の初期データ取得
   * フォローリストが確定したタイミングで Stream Phase を再起動し、
   * following タブをリロード不要で反映させる。
   */
  fetchInitialData() {
    const myPubkey = window.nostrAuth.pubkey;
    if (!myPubkey) {
      console.warn('⚠️ fetchInitialData: pubkey 未確定のためスキップ');
      return;
    }

    // 1. フォローリスト取得
    window.relayManager.subscribe('following-list', {
      kinds: [3],
      authors: [myPubkey],
      limit: 1
    }, (type, event) => {
      if (type === 'EVENT') {
        const pubkeys = event.tags.filter(t => t[0] === 'p').map(t => t[1]);
        window.dataStore.setFollowingList(pubkeys);
        window.profileFetcher.requestMultiple(pubkeys);

        // フォローリスト確定 → Stream Phase を following フィルタ込みで再起動
        console.log(`👥 フォローリスト確定 (${pubkeys.length}人) → Stream Phase 再起動`);
        window.relayManager.unsubscribe('stream-phase');
        this.executeStreamPhase();

        // following タブ初期表示を構築（遡及登録 → 必要なら補完取得）
        this.fetchFollowingInitial();
      }
    }, { persistent: true });

    // 2. 自分のふぁぼ取得
    window.relayManager.subscribe('my-likes', {
      kinds: [7],
      authors: [myPubkey],
      limit: 50
    }, (type, event) => {
      if (type === 'EVENT') {
        const added = window.dataStore.addEvent(event);
        if (added) {
          this._notifyLikedByMe(event, myPubkey);
          window.viewState.onEventReceived(event);
        }
      }
    }, { persistent: true });
  }

  /**
   * 自分の投稿履歴を取得 (mypostsタブ用)
   */
  fetchMyPostsHistory() {
    const myPubkey = window.nostrAuth.pubkey;
    console.log('📥 自分の投稿履歴を取得中...');

    window.relayManager.subscribe('my-posts-history', {
      kinds: [1, 6, 16, 42, 1111],
      authors: [myPubkey],
      limit: 100
    }, (type, event) => {
      if (type === 'EVENT') {
        // dataStoreへの新規追加可否に関わらず、
        // 「myposts タブに属するべきイベント」として必ず登録する。
        // すでにdataStoreにある投稿（Anchor/Stream Phase等で先に取得済み）でも、
        // ここで登録しないと timeRange が更新されず、直近の投稿が表示から漏れる。
        window.dataStore.addEvent(event);
        window.viewState.addHistoryEventToTab(event, 'myposts');
        window.profileFetcher.request(event.pubkey);
      } else if (type === 'EOSE') {
        console.log('✅ 自分の投稿履歴取得完了');
        window.relayManager.unsubscribe('my-posts-history'); // ついでに未解除だったのも解除
        window.viewState.renderNow();
      }
    });
  }

  /**
   * 受け取ったリアクション等を取得
   */
  fetchReceivedLikes() {
    const myPubkey = window.nostrAuth.pubkey;
    if (!myPubkey) return;

    console.log('📥 通知（likesタブ用）を独立取得中...');

    const filter = {
      kinds: [1, 1111, 6, 16, 7],
      '#p': [myPubkey],
      limit: 50
    };

    window.relayManager.subscribe('received-notifications-init', filter, (type, event) => {
      if (type === 'EVENT') {
        window.dataStore.addEvent(event);
        window.viewState.addHistoryEventToTab(event, 'likes');
        window.profileFetcher.request(event.pubkey);
      } else if (type === 'EOSE') {
        console.log('✅ 通知初期取得完了');
        window.relayManager.unsubscribe('received-notifications-init'); // ついでに購読解除も追加するとキレイ
        window.viewState.renderNow();
      }
    });
  }

  // ========================================
  // タブ切り替え
  // ========================================

  /**
   * タブ切り替え
   * @param {string} tab
   */
  switchTab(tab) {
    this.currentTab = tab;
    console.log('🔀 タブ切り替え:', tab);

    document.querySelectorAll('.tab-button').forEach(btn => {
      if (window.viewState.isChannelTab(tab)) {
        btn.classList.toggle('active', btn.id === 'tab-channel');
      } else {
        btn.classList.toggle('active', btn.id === `tab-${tab}`);
      }
    });

    // チャンネルタブはswitchToChannelTabで処理済みなのでスキップ
    if (!window.viewState.isChannelTab(tab)) {
      window.viewState.switchTab(tab);
    }

    this._ensureTabDataFetched(tab);

    if (window.timeline) {
      window.timeline.switchTab(tab);
    }
  }

  /**
   * タブの初回データ取得を保証する。
   * サインイン済みかつ未取得のタブに対してのみデータ取得を実行する。
   * @param {string} tab
   * @private
   */
  _ensureTabDataFetched(tab) {
    if (this.tabDataFetched[tab] || !window.nostrAuth.isLoggedIn()) return;

    const fetchers = {
      myposts: () => this.fetchMyPostsHistory(),
      likes: () => this.fetchReceivedLikes(),
    };

    if (fetchers[tab]) {
      fetchers[tab]();
      this.tabDataFetched[tab] = true;
    }
  }

  /**
   * kind:7 イベントが自分のふぁぼであれば DataStore に通知する。
   *
   * DataStore は認証状態を知らないため、「自分の投稿か」の判定を
   * app.js がここで一元的に行い、markAsLikedByMe() で結果だけを渡す。
   *
   * @param {Object} event - 追加済みの Nostr イベント
   * @param {string|null} myPubkey
   * @private
   */
  _notifyLikedByMe(event, myPubkey) {
    if (!myPubkey) return;
    if (event.kind !== 7) return;
    if (event.pubkey !== myPubkey) return;

    const targetEventId = event.tags.find(t => t[0] === 'e')?.[1];
    if (targetEventId) {
      window.dataStore.markAsLikedByMe(targetEventId);
    }
  }

  // ========================================
  // フィルタ管理
  // ========================================

  /**
   * 投稿者フィルタを適用
   * @param {string[]|null} authors
   */
  applyFilter(authors) {
    this.filterAuthors = authors;

    if (window.timeline) {
      window.timeline.setFilter({ authors });
    }

    // Stream Phaseを再開
    window.relayManager.unsubscribe('stream-phase');
    this.executeStreamPhase();
  }

  /**
   * flowgazerしぼりこみトグル
   * @param {boolean} enabled
   */
  toggleFlowgazerFilter(enabled) {
    this.flowgazerOnly = enabled;

    if (window.timeline) {
      window.timeline.setFilter({ flowgazerOnly: enabled });
    }
  }

  /**
   * kind:42表示切り替え
   * @param {boolean} enabled
   */
  toggleKind42Display(enabled) {
    this.showKind42 = enabled;
    localStorage.setItem('showKind42', enabled.toString());
    console.log(`📺 kind:42表示: ${enabled ? 'ON' : 'OFF'}`);

    if (window.timeline) {
      window.timeline.setFilter({ showKind42: enabled });
    }

    // Stream Phaseを再開
    window.relayManager.unsubscribe('stream-phase');
    this.executeStreamPhase();
  }

  /**
   * #timeline へ pre-wrap-enabled クラスを付け外しする
   * @private
   */
  _applyPreWrapClass(enabled) {
    document.getElementById('timeline')?.classList.toggle('pre-wrap-enabled', enabled);
  }

  /**
   * 改行表示（pre-wrap）のON/OFFを切り替える
   * @param {boolean} enabled
   */
  togglePreWrap(enabled) {
    this.preWrapEnabled = enabled;
    localStorage.setItem('preWrapEnabled', enabled.toString());
    this._applyPreWrapClass(enabled);
    console.log(`📝 改行表示(pre-wrap): ${enabled ? 'ON' : 'OFF'}`);

    // 既存表示にも即座に反映させる
    window.timeline?.refresh(true);
  }

  // ========================================
  // もっと見る (LoadMore - 連鎖リクエスト方式)
  // ========================================

  /**
   * もっと見るボタンの処理（連鎖リクエスト方式）
   */
  async loadMore() {
    if (this.isLoadingMore) {
      console.warn('ロード中のため、重複処理をスキップ');
      return;
    }
    this.isLoadingMore = true;

    const tab = this.currentTab;
    const oldestTimestamp = window.viewState.getOldestTimestamp(tab);

    console.log(`📥 もっと見る: ${tab}タブ, until=${new Date(oldestTimestamp * 1000).toLocaleString()}`);

    document.getElementById('load-more').classList.add('loading');

    try {
      // Step 1: kind:1を50件取得
      const step1Result = await this.loadMoreStep1(tab, oldestTimestamp);

      if (!step1Result.success) {
        alert('これ以上ありません');
        return;
      }

      const oldestKind1 = step1Result.oldestTimestamp;
      console.log(`✅ Step1完了: ${step1Result.count}件取得, oldest=${new Date(oldestKind1 * 1000).toLocaleString()}`);

      // Step 2: その期間のkind:6,42を全件取得
      await this.loadMoreStep2(tab, oldestTimestamp, oldestKind1);

      if (tab === 'likes' && step1Result.success) {
        const tabState = window.viewState.tabs.likes;
        const oldestInBatch = step1Result.oldestTimestamp;

        // 取得した最古データに合わせて、表示下限（baseline）を過去へ広げる
        if (tabState.baseline === null || oldestInBatch < tabState.baseline) {
          tabState.baseline = oldestInBatch;
          console.log(`📉 likesタブのBaselineを拡張（LoadMore）: ${new Date(oldestInBatch * 1000).toLocaleString()}`);
        }
      }

      // カーソル更新
      window.viewState.updateTabCursor(tab, oldestKind1);

      console.log('✅ もっと見る完了');
      window.viewState.renderNow();

    } catch (err) {
      console.error('❌ もっと見る失敗:', err);
      alert('データの取得に失敗しました');
    } finally {
      document.getElementById('load-more').classList.remove('loading');
      this.isLoadingMore = false;
    }
  }

  /**
   * LoadMore Step1: kind:1を50件取得
   * @private
   */
  async loadMoreStep1(tab, untilTimestamp) {
    return new Promise((resolve) => {
      const events = [];
      const myPubkey = window.nostrAuth?.pubkey;

      const filter = this.subscriptionBuilder.buildLoadMoreStep1Filter(tab, untilTimestamp, myPubkey);
      if (!filter) {
        resolve({ success: false });
        return;
      }

      window.relayManager.subscribe('load-more-step1', filter, (type, event) => {
        if (type === 'EVENT') {
          const added = window.dataStore.addEvent(event);

          // 配列の重複カウントを防ぐため、追加された場合だけプッシュする
          if (added) {
            events.push(event);
          }

          // タブへの登録とプロファイル取得は、重複していようがこのタブが必要としているなら必ず実行する
          window.viewState.addHistoryEventToTab(event, tab);
          window.profileFetcher.request(event.pubkey);

        } else if (type === 'EOSE') {
          window.relayManager.unsubscribe('load-more-step1');

          if (events.length === 0) {
            resolve({ success: false });
          } else {
            const oldest = Math.min(...events.map(e => e.created_at));
            resolve({ success: true, count: events.length, oldestTimestamp: oldest });
          }
        }
      });
    });
  }

  /**
   * LoadMore Step2: kind:6,42を期間指定で全件取得
   * @private
   */
  async loadMoreStep2(tab, untilTimestamp, sinceTimestamp) {
    return new Promise((resolve) => {
      const myPubkey = window.nostrAuth?.pubkey;
      const filter = this.subscriptionBuilder.buildLoadMoreStep2Filter(tab, untilTimestamp, sinceTimestamp, myPubkey);
      if (!filter) {
        resolve();
        return;
      }

      window.relayManager.subscribe('load-more-step2', filter, (type, event) => {
        if (type === 'EVENT') {
          window.dataStore.addEvent(event); // 登録自体は裏で勝手にやってくれる
          window.viewState.addHistoryEventToTab(event, tab); // どんなイベントであれこのタブの履歴に入れる
          window.profileFetcher.request(event.pubkey);
        } else if (type === 'EOSE') {
          window.relayManager.unsubscribe('load-more-step2');
          console.log('✅ Step2完了');
          resolve();
        }
      });
    });
  }

  // ========================================
  // ユーザーアクション
  // ========================================

  /**
   * 投稿を送信
   * @param {string} content
   */
  async sendPost(content, kind = 1, channelId = null, tempNsec = null) {
    // 1. セッション用nsecが入力された場合は、まずそれをセット
    if (tempNsec) {
      try {
        window.nostrAuth.setSessionNsec(tempNsec);
      } catch (e) {
        alert(e.message);
        return;
      }
    }

    // 2. 書き込み権限チェック（セッション鍵があればここを通る）
    if (!window.nostrAuth.canWrite()) {
      alert('投稿するには秘密鍵でのサインインが必要です。');
      showAuthUI();
      return;
    }

    try {
      const event = {
        kind: kind,
        content: content,
        created_at: Math.floor(Date.now() / 1000),
        tags: []
      };

      if (kind === 42) {
        if (!channelId) {
          alert('投稿先のチャンネルを選んでください！');
          return;
        }
        // root eタグの3番目（relay hint）は、以前は空文字列で送信していた。
        // チャンネル固有のホームリレーを別途調べたり追加ブロードキャストしたりはせず、
        // シンプルに「今接続しているリレー」をヒントとして書く。
        event.tags.push(['e', channelId, window.relayManager.url || '', 'root']);
      }

      event.tags.push(MyNostrUtils.clientTag());

      // 3. 署名
      const signed = await window.nostrAuth.signEvent(event, tempNsec);

      window.relayManager.publish(signed);
      window.dataStore.addEvent(signed);
      window.viewState.onEventReceived(signed);
      window.timeline.refresh();

      alert('送信完了！');
      document.getElementById('new-post-content').value = '';

      // 4. 送信成功後のUI更新
      this.updateLoginUI();

    } catch (err) {
      console.error('投稿失敗:', err);
      alert('投稿に失敗しました: ' + err.message);
    }
  }

  /**
   * ふぁぼを送信
   */
  async sendLike(targetEventId, targetPubkey) {
    if (!window.nostrAuth.canWrite()) {
      alert('ふぁぼるには秘密鍵でのサインインが必要です。');
      return;
    }

    try {
      const kind7Content = document.getElementById('kind-7-content-input').value.trim() || '+';

      const event = {
        kind: 7,
        content: kind7Content,
        created_at: Math.floor(Date.now() / 1000),
        tags: [
          ['e', targetEventId],
          ['p', targetPubkey]
        ]
      };

      const signed = await window.nostrAuth.signEvent(event);
      window.relayManager.publish(signed);
      window.dataStore.addEvent(signed);
      this._notifyLikedByMe(signed, window.nostrAuth.pubkey);
      window.viewState.onEventReceived(signed);
      window.viewState.renderNow();

      alert(`${kind7Content}：ふぁぼった！`);

    } catch (err) {
      console.error('失敗:', err);
      alert('ふぁぼれませんでした: ' + err.message);
    }
  }

  // ========================================
  // 禁止ワード管理
  // ========================================

  /**
   * 禁止ワードリストを取得
   */
  loadCachedForbiddenWords() {
    const cacheKey = 'flowgazer_nglist_cache';
    try {
      const cached = localStorage.getItem(cacheKey);
      if (!cached) {
        this.forbiddenWords = [];
        return;
      }
      const parsed = JSON.parse(cached);
      if (Array.isArray(parsed)) {
        this.forbiddenWords = parsed.filter(word => typeof word === 'string' && word.length > 0);
        console.log('⚡ キャッシュから禁止ワードリストを復元:', this.forbiddenWords.length, '件');
      } else {
        this.forbiddenWords = [];
      }
    } catch (err) {
      console.error('キャッシュからの禁止ワードリスト復元失敗:', err);
      this.forbiddenWords = [];
    }
  }

  async fetchForbiddenWords() {
    const cacheKey = 'flowgazer_nglist_cache';
    try {
      const response = await fetch('./nglist.xml');
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const xmlText = await response.text();
      const parser = new DOMParser();
      const xmlDoc = parser.parseFromString(xmlText, 'text/xml');
      const terms = xmlDoc.querySelectorAll('term');

      const nextWords = Array.from(terms)
        .filter(node => node.children.length === 0)
        .map(node => node.textContent.trim())
        .filter(word => word.length > 0);

      this.forbiddenWords = nextWords;

      try {
        localStorage.setItem(cacheKey, JSON.stringify(nextWords));
      } catch (storageErr) {
        console.warn('禁止ワードリストのキャッシュ保存に失敗:', storageErr);
      }

      console.log('📋 禁止ワードリスト読み込み完了:', this.forbiddenWords.length, '件');

      if (window.timeline && typeof window.timeline.refresh === 'function') {
        window.timeline.refresh();
      }
    } catch (err) {
      console.error('禁止ワードリスト読み込み失敗:', err);
      if (!Array.isArray(this.forbiddenWords)) {
        this.forbiddenWords = [];
      }
    }
  }

  // ========================================
  // UI更新
  // ========================================

  /**
   * サインインUI更新
   */
  updateLoginUI() {
    const notLoggedInSpan = document.getElementById('not-logged-in');
    const npubLink = document.getElementById('npub-link');
    const tempInput = document.getElementById('temp-nsec-input');
    const auth = window.nostrAuth;

    // 1. 基本的なサインイン状態の表示
    if (auth.isLoggedIn()) {
      const npub = window.NostrTools.nip19.npubEncode(auth.pubkey);
      npubLink.textContent = npub.substring(0, 20) + '...';
      npubLink.href = 'https://nostter.app/' + npub;
      npubLink.style.display = 'inline';
      notLoggedInSpan.style.display = 'none';
    } else {
      npubLink.style.display = 'none';
      notLoggedInSpan.style.display = 'inline';
    }

    // サインアウト/閲覧専用サインインになったら破棄（再描画は必要時のみ）
    if (!auth.isLoggedIn() || auth.readOnly) {
      if (window.listManager?.clear()) window.viewState?.renderNow();
      window.customEmojiManager?.emojis.clear();
      this._cusemoLoadedKey = null;
    }

    // 2. ROMモード時の「書き込み用鍵」の状態表示
    if (tempInput) {
      if (auth.readOnly) {
        if (auth.sessionPubkey) {
          const sNpub = window.NostrTools.nip19.npubEncode(auth.sessionPubkey);
          const shortSNpub = sNpub.substring(0, 8) + '...';

          tempInput.style.display = 'none';

          let statusBadge = document.getElementById('session-write-status');
          if (!statusBadge) {
            statusBadge = document.createElement('a');
            statusBadge.id = 'session-write-status';
            statusBadge.target = '_blank';
            tempInput.parentNode.insertBefore(statusBadge, tempInput);
          }
          statusBadge.textContent = `${shortSNpub}`;
          statusBadge.href = `https://nostter.app/${sNpub}`;
          statusBadge.title = `${sNpub}`;
          statusBadge.style.display = 'inline';
        } else {
          tempInput.style.display = 'inline-block';
          const statusBadge = document.getElementById('session-write-status');
          if (statusBadge) statusBadge.style.display = 'none';
        }
      } else {
        tempInput.style.display = 'none';
        const statusBadge = document.getElementById('session-write-status');
        if (statusBadge) statusBadge.style.display = 'none';
      }
    }
    this.updateTabVisibility();
  }

  updateTabVisibility() {
    const auth = window.nostrAuth;
    // サインインしているかどうかの判定結果をログに出す
    const isLoggedIn = auth && typeof auth.isLoggedIn === 'function' && auth.isLoggedIn();

    console.log("Checking Tabs - IsLoggedIn:", isLoggedIn);
    console.log("Current Pubkey:", auth?.pubkey);

    const tabButtons = document.getElementById('tab-buttons');
    if (!tabButtons) {
      console.error("Error: tab-buttons element not found!");
      return;
    }

    // 判定
    if (isLoggedIn) {
      tabButtons.style.display = 'flex';
      console.log("Tabs should be VISIBLE now.");
    } else {
      tabButtons.style.display = 'none';
      console.log("Tabs are HIDDEN because isLoggedIn is false.");
    }

    // 各タブボタンの個別制御
    const tabsToToggle = ['tab-following', 'tab-myposts', 'tab-likes'];
    tabsToToggle.forEach(id => {
      const el = document.getElementById(id);
      if (el) el.style.display = isLoggedIn ? '' : 'none';
    });
  }

  /**
   * チャンネルタブへ切り替え（初回は取得、2回目以降はキャッシュ利用）
   * @param {string} channelId
   */
  async switchToChannelTab(channelId) {
    const tabKey = `channel:${channelId}`;
    this.activeChannelId = channelId;
    this.currentTab = tabKey;

    // チャンネルタブボタンのラベルを更新
    const channelName = window.channelNameMap?.get(channelId) || channelId.substring(0, 8) + '...';
    this._updateChannelTabButton(channelName);

    // タブボタンのアクティブ状態を切り替え
    document.querySelectorAll('.tab-button').forEach(btn => {
      btn.classList.toggle('active', btn.id === 'tab-channel');
    });

    // ViewState にタブを生成させてから切り替え
    window.viewState.getOrCreateChannelTab(channelId);
    window.viewState.switchTab(tabKey);
    window.timeline?.switchTab(this.currentTab);

    // 初回のみリレーから取得
    if (!this.tabDataFetched[tabKey]) {
      this.tabDataFetched[tabKey] = true;
      await this.fetchChannelHistory(channelId);
    }

    // Stream Phase にチャンネルフィルタを追加（再購読）
    window.relayManager.unsubscribe('stream-channel');
    this.executeChannelStreamPhase(channelId);
  }

  /**
   * チャンネルの過去投稿を取得
   * @param {string} channelId
   */
  async fetchChannelHistory(channelId) {
    const tabKey = `channel:${channelId}`;
    console.log(`📥 チャンネル履歴取得: ${channelId}`);

    return new Promise((resolve) => {
      window.relayManager.subscribe(`channel-history-${channelId}`, {
        kinds: [42],
        '#e': [channelId],
        limit: 100
      }, (type, event) => {
        if (type === 'EVENT') {
          window.dataStore.addEvent(event);
          window.viewState.addHistoryEventToTab(event, tabKey);
          window.profileFetcher.request(event.pubkey);
        } else if (type === 'EOSE') {
          window.relayManager.unsubscribe(`channel-history-${channelId}`);
          console.log(`✅ チャンネル履歴取得完了: ${channelId}`);
          window.viewState.renderNow();
          resolve();
        }
      });
    });
  }

  /**
   * チャンネル専用リアルタイム購読
   * @param {string} channelId
   */
  executeChannelStreamPhase(channelId) {
    const since = window.viewState.tabs[`channel:${channelId}`]?.cursor?.since
      || Math.floor(Date.now() / 1000);

    window.relayManager.subscribe('stream-channel', {
      kinds: [42],
      '#e': [channelId],
      since
    }, (type, event) => {
      if (type === 'EVENT') {
        const tabKey = `channel:${channelId}`;
        const added = window.dataStore.addEvent(event);
        if (added) {
          window.viewState.addHistoryEventToTab(event, tabKey);
          window.profileFetcher.request(event.pubkey);
        }
      }
    }, { persistent: true });
  }

  /**
   * チャンネルタブボタンのラベルを更新
   * @param {string} name
   */
  _updateChannelTabButton(name) {
    const btn = document.getElementById('tab-channel');
    if (btn) {
      // 長い名前は切り詰める
      btn.textContent = name.length > 12 ? name.substring(0, 12) + '…' : name;

      // style.displayをいじるのではなく、クラスで制御する
      btn.classList.remove('hidden');
    }
  }

  // ========================================
  // チャンネル管理
  // ========================================

  /**
   * 自分のチャンネルリストを取得し、各チャンネルの名前を解決する
   */
  async fetchMyChannels() {
    const myPubkey = window.nostrAuth?.pubkey;
    if (!myPubkey) return;

    console.log('📡 チャンネルリスト取得開始...');

    const subId = 'my-channels-' + Date.now();

    window.relayManager.subscribe(subId, {
      kinds: [10005],
      authors: [myPubkey],
      limit: 1
    }, async (type, event) => {
      if (type === 'EVENT' && event.kind === 10005) {
        console.log('✅ kind:10005 受信:', event.tags);

        const channelIds = event.tags
          .filter(t => t[0] === 'e' && t[1])
          .map(t => t[1]);

        if (channelIds.length === 0) {
          console.warn('⚠️ チャンネルが見つかりませんでした');
          this._updateChannelDropdown([]);
          window.relayManager.unsubscribe(subId);
          return;
        }

        console.log(`📋 ${channelIds.length}個のチャンネルIDを取得`);

        await this._resolveChannelNames(channelIds);

        window.relayManager.unsubscribe(subId);
      }

      if (type === 'EOSE') {
        window.relayManager.unsubscribe(subId);
      }
    });
  }

  /**
   * チャンネルID配列から名前を解決してプルダウンを更新
   * @private
   */
  async _resolveChannelNames(channelIds) {
    return new Promise((resolve) => {
      const channels = [];
      const resolved = new Set();
      const subId41 = 'channel-meta-41-' + Date.now();

      console.log('🔍 チャンネル名解決開始（kind:41 優先）');

      window.relayManager.subscribe(
        subId41,
        { kinds: [41], '#e': channelIds },
        (type, event) => {
          if (type === 'EVENT') {
            const channelId = event.tags.find(t => t[0] === 'e')?.[1];
            if (!channelId || !channelIds.includes(channelId)) return;

            try {
              const metadata = JSON.parse(event.content);
              const name = metadata.name || `Channel ${channelId.substring(0, 8)}`;
              window.channelNameMap.set(channelId, name);

              const existing = channels.find(c => c.id === channelId);
              if (!existing || event.created_at > existing.created_at) {
                if (existing) {
                  existing.name = name;
                  existing.created_at = event.created_at;
                  existing.source = '41';
                } else {
                  channels.push({ id: channelId, name, created_at: event.created_at, source: '41' });
                }
                resolved.add(channelId);
                console.log(`✅ kind:41 から解決: ${name}`);
              }
            } catch (err) {
              console.error('❌ kind:41 パース失敗:', err);
            }
          }

          if (type === 'EOSE') {
            window.relayManager.unsubscribe(subId41);
            fetchKind40Fallback();
          }
        }
      );

      const fetchKind40Fallback = () => {
        const unresolvedIds = channelIds.filter(id => !resolved.has(id));

        if (unresolvedIds.length === 0) {
          finish();
          return;
        }

        console.log(`🔁 kind:40 で補完 (${unresolvedIds.length} 件)`);

        const subId40 = 'channel-meta-40-' + Date.now();

        window.relayManager.subscribe(
          subId40,
          { kinds: [40], ids: unresolvedIds },
          (type, event) => {
            if (type === 'EVENT' && unresolvedIds.includes(event.id)) {
              try {
                const metadata = JSON.parse(event.content);
                const name = metadata.name || `Channel ${event.id.substring(0, 8)}`;
                window.channelNameMap.set(event.id, name);

                channels.push({ id: event.id, name, created_at: event.created_at, source: '40' });
                resolved.add(event.id);
                console.log(`✅ kind:40 から解決: ${name}`);
              } catch (err) {
                console.error('❌ kind:40 パース失敗:', err);
              }
            }

            if (type === 'EOSE') {
              window.relayManager.unsubscribe(subId40);
              finish();
            }
          }
        );
      };

      const finish = () => {
        channelIds.forEach(id => {
          if (!resolved.has(id)) {
            channels.push({ id, name: `Channel ${id.substring(0, 8)}...`, created_at: 0, source: 'default' });
          }
        });

        localStorage.setItem('myChannels', JSON.stringify(channels));
        this._updateChannelDropdown(channels);
        resolve();
      };

      setTimeout(() => {
        console.log('⏱️ チャンネル名解決タイムアウト');
        finish();
      }, 5000);
    });
  }

  /**
    * チャンネル情報（自分のチャンネル）をプルダウンに反映する。
    * 実際の描画は _renderChannelDropdown() に委譲し、ここでは
    * 「自分のチャンネル」配列をキャッシュして再描画をトリガーするだけに徹する。
    * こうすることで、discoveredChannels が後から増えた際にも
    * fetchMyChannels 側を再実行せず同じキャッシュで再描画できる。
    * @private
    * @param {Array} channels - 自分のチャンネル（kind:10005由来）
    */
  _updateChannelDropdown(channels) {
    this._myChannelsCache = channels || [];
    this._renderChannelDropdown();
  }

  /**
   * 「自分のチャンネル」と「見つけたチャンネル（discoveredChannels）」を合成し、
   * optgroupで分けてプルダウンに描画する。
   *
   * 【優先順位】
   * 同じchannelIdが両方に存在する場合、自分のチャンネル側を優先し、
   * 見つけたチャンネル側からは除外する（重複表示を避けるため）。
   *
   * @private
   */
  _renderChannelDropdown() {
    const channelSelect = document.getElementById('channel-list-selector');
    if (!channelSelect) return;

    const currentValue = channelSelect.value;
    const myChannels = this._myChannelsCache || [];
    const myChannelIds = new Set(myChannels.map(c => c.id));

    // discoveredChannels のうち、自分のチャンネルと重複しないものだけ抽出
    const discovered = Array.from(this.discoveredChannels.entries())
      .filter(([id]) => !myChannelIds.has(id))
      .map(([id, meta]) => ({
        id,
        name: meta.name || `Channel ${id.substring(0, 8)}`
      }));

    channelSelect.innerHTML = '';

    // プレースホルダー
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = '-- チャンネルを選択 --';
    channelSelect.appendChild(placeholder);

    if (myChannels.length === 0 && discovered.length === 0) {
      const option = document.createElement('option');
      option.value = '';
      option.textContent = 'チャンネルが見つかりませんでした';
      option.disabled = true;
      channelSelect.appendChild(option);
      console.log('⚠️ 表示可能なチャンネルがありません');
      return;
    }

    // ===== 自分のチャンネル =====
    if (myChannels.length > 0) {
      const ownGroup = document.createElement('optgroup');
      ownGroup.label = '自分のチャンネル';

      [...myChannels]
        .sort((a, b) => a.name.localeCompare(b.name, 'ja'))
        .forEach(channel => {
          const option = document.createElement('option');
          option.value = channel.id;
          option.textContent = channel.name;
          if (channel.id === currentValue) option.selected = true;
          ownGroup.appendChild(option);
        });

      channelSelect.appendChild(ownGroup);
    }

    // ===== 見つけたチャンネル =====
    if (discovered.length > 0) {
      const discoveredGroup = document.createElement('optgroup');
      discoveredGroup.label = '見つけたチャンネル';

      discovered
        .sort((a, b) => a.name.localeCompare(b.name, 'ja'))
        .forEach(channel => {
          const option = document.createElement('option');
          option.value = channel.id;
          option.textContent = channel.name;
          if (channel.id === currentValue) option.selected = true;
          discoveredGroup.appendChild(option);
        });

      channelSelect.appendChild(discoveredGroup);
    }

    console.log(`✅ プルダウン再描画: 自分=${myChannels.length}件 / 見つけた=${discovered.length}件`);
  }

  // ========================================
  // 未解決チャンネル（kind:40/41）の動的解決
  // ========================================

  /**
   * タイムライン上で遭遇した未解決のチャンネルIDについて、
   * kind:41（優先）→ kind:40（フォールバック）の順でメタデータを解決する。
   *
   * 【重複防止】
   * - channelNameMap にすでにキャッシュ済みなら即return（成功・失敗問わず一度解決したら再取得しない）
   * - _pendingChannelResolutions に含まれる（解決中）なら即return
   * これにより、同じタブに同一チャンネルの投稿が複数流れてきても購読は1回だけになる。
   *
   * @param {string} channelId
   * @param {string|null} relayHint - eタグ3番目の要素（relay hint）。将来のマルチリレー対応用に保持するのみで、
   *                                  現状の購読先は接続中の単一リレーに限る。
   */
  ensureChannelResolved(channelId, relayHint = null) {
    if (!channelId) return;
    if (window.channelNameMap.has(channelId)) return;
    if (this._pendingChannelResolutions.has(channelId)) return;

    this._pendingChannelResolutions.add(channelId);
    console.log(`🔍 未解決チャンネルを解決中: ${channelId.substring(0, 8)}...`);

    const TIMEOUT_MS = 5000;
    const uniq = `${channelId.substring(0, 8)}-${Date.now()}`;
    let best = null; // { name, about, picture, created_at }

    const finish = () => {
      this._pendingChannelResolutions.delete(channelId);

      const finalName = best?.name || `Channel ${channelId.substring(0, 8)}`;
      window.channelNameMap.set(channelId, finalName);
      window.channelMetaMap.set(channelId, {
        name: finalName,
        about: best?.about || null,
        picture: best?.picture || null,
        relayHint: relayHint || null
      });

      // 「見つけたチャンネル」リストにも登録する（プルダウン反映用）
      this.discoveredChannels.set(channelId, {
        name: finalName,
        about: best?.about || null,
        picture: best?.picture || null
      });

      // プルダウンに即座に反映する
      this._renderChannelDropdown();

      // すでにDOMに存在するバッジがあれば全体再描画せずテキストだけ更新
      window.timeline?.updateChannelBadge(channelId, finalName);
      console.log(`✅ チャンネル解決完了: ${finalName}`);
    };

    // ---- kind:41（チャンネル更新イベント）優先 ----
    const subId41 = `channel-resolve-41-${uniq}`;
    const timeout41 = setTimeout(() => {
      window.relayManager.unsubscribe(subId41);
      fetchKind40Fallback();
    }, TIMEOUT_MS);

    window.relayManager.subscribe(subId41, { kinds: [41], '#e': [channelId] }, (type, event) => {
      if (type === 'EVENT') {
        try {
          const metadata = JSON.parse(event.content);
          if (!best || event.created_at > best.created_at) {
            best = {
              name: metadata.name || `Channel ${channelId.substring(0, 8)}`,
              about: metadata.about || null,
              picture: metadata.picture || null,
              created_at: event.created_at
            };
          }
        } catch (e) {
          console.error('❌ kind:41 パース失敗:', e);
        }
      } else if (type === 'EOSE') {
        clearTimeout(timeout41);
        window.relayManager.unsubscribe(subId41);
        if (best) {
          finish();
        } else {
          fetchKind40Fallback();
        }
      }
    });

    // ---- kind:40（チャンネル作成イベント）フォールバック ----
    const fetchKind40Fallback = () => {
      const subId40 = `channel-resolve-40-${uniq}`;
      const timeout40 = setTimeout(() => {
        window.relayManager.unsubscribe(subId40);
        finish();
      }, TIMEOUT_MS);

      window.relayManager.subscribe(subId40, { kinds: [40], ids: [channelId] }, (type, event) => {
        if (type === 'EVENT' && event.id === channelId) {
          try {
            const metadata = JSON.parse(event.content);
            best = {
              name: metadata.name || `Channel ${channelId.substring(0, 8)}`,
              about: metadata.about || null,
              picture: metadata.picture || null,
              created_at: event.created_at
            };
          } catch (e) {
            console.error('❌ kind:40 パース失敗:', e);
          }
        } else if (type === 'EOSE') {
          clearTimeout(timeout40);
          window.relayManager.unsubscribe(subId40);
          finish();
        }
      });
    };
  }

  /**
   * タイムラインのチャンネルバッジがクリックされたときの入口。
   * eHagakiManager（kit-ten.html側で定義）に処理を委譲する。
   * app.js は eHagaki 側のpostMessage仕様を直接知らず、ehagakiManagerが仲介する。
   *
   * @param {string} channelId
   * @param {string|null} relayHint
   */
  openChannelInEhagaki(channelId, relayHint = null) {
    if (!channelId) return;
    window.ehagakiManager?.openChannelContext?.(channelId, relayHint);
  }
  _ensureCustomEmojisLoaded() {
    const mgr = window.customEmojiManager;   // index.html/index2.html は cusemo.js 未読込なので無害
    const auth = window.nostrAuth;
    if (!mgr || !auth?.pubkey || !auth.canWrite()) return;
    if (!window.relayManager.isConnected()) return;

    const key = `${auth.pubkey}@${window.relayManager.url}`;
    if (this._cusemoLoadedKey === key) return;   // 同一ユーザー＋同一リレーなら再取得しない
    if (this._cusemoLoadedKey && !this._cusemoLoadedKey.startsWith(`${auth.pubkey}@`)) {
      mgr.emojis.clear();                        // 別ユーザーの絵文字を引き継がない
    }
    this._cusemoLoadedKey = key;
    mgr.fetchMyEmojis(auth.pubkey);
  }
}

// ========================================
// グローバル初期化
// ========================================

window.channelNameMap = new Map();
window.channelMetaMap = new Map(); // チャンネルの about / picture / relayHint 等の補助情報

window.app = new FlowgazerApp();
console.log('✅ FlowgazerApp初期化完了');

window.sendLikeEvent = (eventId, pubkey) => window.app.sendLike(eventId, pubkey);

window.addEventListener('beforeunload', () => {
  if (window.timeline) {
    window.timeline.destroy();
  }
  if (window.relayManager) {
    window.relayManager.disconnect();
  }
  console.log('🗑️ アプリケーションクリーンアップ完了');
});