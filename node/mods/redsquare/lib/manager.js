const ManagerTemplate = require('./manager.template');
const ManagerHeaderTemplate = require('./manager-header.template');
const ManagerScrollFooterTemplate = require('./manager-scroll-footer.template');
const FeedNavTemplate = require('./feed-nav.template');
const FeedComposerTemplate = require('./composer.template');
const ManagerLoadMore = require('./manager-load-more');
const TweetTemplate = require('./tweet.template');
const SaitoImageOverlay = require('../../../lib/saito/ui/saito-image-overlay/saito-image-overlay');

const SCROLL_THRESHOLD_PX = 240;

class Manager {
  constructor(app, mod, container = '') {
    this.app = app;
    this.mod = mod;
    this.container = container;

    this.mode = 'timeline';
    this.feed = 'foryou';
    this.active_signature = '';
    this.active_thread_id = '';
    this.active_profile_key = '';

    this.timeline_rendered = false;
    this.notifications_rendered = false;
    this.scroll_positions = {
      timeline: 0,
      notifications: 0,
      thread: 0,
      posts: 0,
      replies: 0,
      likes: 0
    };

    this.pagination = this.createPaginationState();
    this.pending_newer_tweets = [];
    this._timeline_bootstrapping = false;
    this._peer_history_pending = false;
    this._peer_timeline_refreshes = 0;
    this._load_more_timer = null;
    this._notifications_bootstrapping = false;
    this.pending_route_signature = '';
    this.permalink_state = null;
    this._route_load_signature = '';
    this._route_load = null;
    this._route_refresh_pending = false;
    this._browser_history_bound = false;
    this.image_overlay = null;
    this.profile_cache = {};
    this._read_observer = null;
    this._read_observer_root = null;
    this._read_save_timer = null;
    this._last_scroll_top = 0;
    this._scroll_container = null;
    this._scroll_handler = null;
    this.scroll_raf = null;

    // Per-view Manager chrome. Header is navigation only (back + title).
    // Home / notifications / user-content (posts/replies/likes) omit sticky chrome.
    // Thread keeps the pinned header for back navigation.
    this.viewChrome = {
      timeline: { header: false },
      notifications: { header: false },
      thread: { header: true },
      posts: { header: false },
      replies: { header: false },
      likes: { header: false },
      settings: { header: false }
    };
  }

  createPaginationState() {
    return {
      timeline: {
        batchSize: 5,
        loading: false,
        exhausted: false,
        error: null,
        mockPage: 0
      },
      notifications: {
        cursor: 0,
        batchSize: 2,
        loading: false,
        exhausted: false,
        mockPage: 0
      },
      thread: {
        cursor: 0,
        batchSize: 2,
        loading: false,
        exhausted: false,
        mockPage: 0,
        chain: []
      },
      posts: {
        cursor: 0,
        batchSize: 20,
        loading: false,
        exhausted: false,
        error: null
      },
      replies: {
        cursor: 0,
        batchSize: 20,
        loading: false,
        exhausted: false,
        error: null
      },
      likes: {
        cursor: 0,
        batchSize: 20,
        loading: false,
        exhausted: false,
        error: null
      }
    };
  }

  renderTimeline({ updateHistory = true, scrollToTop = false } = {}) {
    const previousMode = this.mode;

    this.clearPermalinkState();
    this.saveScrollPosition(previousMode);
    if (scrollToTop) {
      this.scroll_positions.timeline = 0;
    }
    this.mode = 'timeline';
    this.active_signature = '';
    this.active_thread_id = '';
    this.active_profile_key = '';

    if (updateHistory) {
      this.replaceTweetLocation();
    }

    this.mod.main?.showProfile?.(this.mod.publicKey);

    this.render();

    if (previousMode !== 'timeline') {
      this.resetMenuToHome();
    }

    this.restoreScrollPosition('timeline');
    this.syncScrollFooter();
    this.syncPendingNewerTweets();
  }

  renderHome() {
    const scrollToTop = this.mode === 'timeline';

    this.pending_route_signature = '';
    this.replaceTweetLocation({ force: true });
    this.renderTimeline({ updateHistory: false, scrollToTop });
  }

  renderSettings() {
    this.clearPermalinkState();
    this.saveScrollPosition();
    this.mod.settings_overlay?.close();
    this.mode = 'settings';
    this.active_signature = '';
    this.active_thread_id = '';
    this.active_profile_key = '';
    this.mod.main?.showProfile?.(this.mod.publicKey);
    this.replaceTweetLocation();
    this.render();
    this.restoreScrollPosition('settings');
    this.syncScrollFooter();
  }

  ensureSettingsPanel() {
    const body = document.querySelector(this.container)?.querySelector(':scope > .body');

    if (!body || body.querySelector(':scope > .settings-page')) {
      return;
    }

    body.insertAdjacentHTML(
      'beforeend',
      '<div class="settings-page" data-panel="settings" hidden></div>'
    );
  }

  mountSettingsPage() {
    this.ensureSettingsPanel();
    const selector = `${this.container} .settings-page`;

    if (!document.querySelector(selector)) {
      return;
    }

    this.mod.settings_overlay?.renderInto(selector);
  }

  activateSettingsNavigation() {
    const item = document.querySelector('.sidebar-left .menu [data-nav="settings"]');

    if (item && this.mod.main?.menu) {
      this.mod.main.menu.setActiveMenuItem(item);
    }
  }

  renderNotifications() {
    this.clearPermalinkState();
    this.saveScrollPosition();
    this.mod.markNotificationsViewed?.();
    this.mode = 'notifications';
    this.active_signature = '';
    this.active_thread_id = '';
    this.active_profile_key = '';
    this.mod.main?.showProfile?.(this.mod.publicKey);
    this.replaceTweetLocation();
    this.render();
    this.restoreScrollPosition('notifications');
    this.syncScrollFooter();
  }

  renderThread(signature, { updateHistory = true } = {}) {
    const previousMode = this.mode;

    this.clearPermalinkState();
    this.saveScrollPosition();

    const tweet = this.mod.getTweet(signature);

    this.mode = 'thread';
    this.active_signature = signature || '';
    this.active_thread_id = tweet ? tweet.thread_id || tweet.signature : '';
    this.active_profile_key = '';
    this.mod.main?.showProfile?.(this.mod.publicKey);
    this.scroll_positions.thread = 0;

    if (updateHistory && signature && typeof window !== 'undefined') {
      const url = this.mod.returnTweetUrl(signature);
      const state = { redsquareView: 'thread', signature };

      if (previousMode === 'thread') {
        window.history.replaceState(state, '', url);
      } else {
        window.history.pushState(state, '', url);
      }
    }

    this.resetThreadPagination(signature);
    this.render();
    this.restoreScrollPosition('thread');
    this.syncScrollFooter();
  }

  renderPosts(publicKey = '', options = {}) {
    this.renderProfileView('posts', publicKey, options);
  }

  renderReplies(publicKey = '', options = {}) {
    this.renderProfileView('replies', publicKey, options);
  }

  renderLikes(publicKey = '', options = {}) {
    this.renderProfileView('likes', publicKey, options);
  }

  renderProfileView(mode, publicKey = '', { updateHistory = true } = {}) {
    const previousMode = this.mode;
    const previousProfileKey = this.active_profile_key;

    this.clearPermalinkState();
    this.saveScrollPosition();
    this.mode = mode;
    this.active_signature = '';
    this.active_thread_id = '';
    this.active_profile_key = publicKey || this.mod.publicKey || '';
    this.scroll_positions[mode] = 0;

    if (updateHistory && typeof window !== 'undefined') {
      const state = {
        redsquareView: 'profile',
        publicKey: this.active_profile_key,
        tab: mode
      };
      const url = this.mod.returnUserUrl(this.active_profile_key);

      if (this.isProfileViewMode(previousMode) && previousProfileKey === this.active_profile_key) {
        window.history.replaceState(state, '', url);
      } else {
        window.history.pushState(state, '', url);
      }
    }

    this.pagination[mode] = {
      cursor: 0,
      batchSize: 20,
      loading: false,
      exhausted: false,
      error: null
    };

    this.mod.main?.showProfile?.(this.active_profile_key);
    this.clearPrimaryNavigation();
    this.render();
    this.restoreScrollPosition(mode);
    this.syncFeedStatus();
  }

  isProfileViewMode(mode = this.mode) {
    return mode === 'posts' || mode === 'replies' || mode === 'likes';
  }

  render(container = '') {
    if (container) {
      this.container = container;
    }

    this.ensureShell();
    this.ensureFeedChrome();
    this.updateModeVisibility();

    switch (this.mode) {
      case 'thread':
        this.paintThread();
        break;
      case 'notifications':
        this.paintNotifications();
        break;
      case 'posts':
      case 'replies':
      case 'likes':
        this.paintProfileView();
        break;
      case 'settings':
        this.mountSettingsPage();
        break;
      case 'timeline':
      default:
        this.paintTimeline();
        break;
    }

    this.syncFeedHeader();
    this.attachEvents();
    this.syncScrollFooter();
    this.syncProfileNav();

    // Remounts (e.g. main.render → menu.render) restore Home as active by default;
    // re-clear so user-content views never leave primary nav highlighted.
    if (this.isProfileMode()) {
      this.clearPrimaryNavigation();
    } else if (this.mode === 'settings') {
      this.activateSettingsNavigation();
    }
  }

  ensureShell() {
    const root = document.querySelector(this.container);

    if (
      root &&
      root.querySelector('.body') &&
      root.querySelector('.list[data-panel="timeline"]') &&
      root.querySelector('.list[data-panel="profile"]')
    ) {
      this.ensureSettingsPanel();
      return;
    }

    this.app.browser.replaceElementContentBySelector(ManagerTemplate(), this.container);
    this.timeline_rendered = false;
    this.notifications_rendered = false;
    this.pagination = this.createPaginationState();
    this.pending_newer_tweets = [];
    this._timeline_bootstrapping = false;
    this._notifications_bootstrapping = false;
    this._last_scroll_top = 0;
  }

  updateModeVisibility() {
    const root = document.querySelector(this.container);

    if (!root) {
      return;
    }

    const timeline = root.querySelector('.list[data-panel="timeline"]');
    const thread = root.querySelector('.list[data-panel="thread"]');
    const notifications = root.querySelector('.list[data-panel="notifications"]');
    const profile = root.querySelector('.list[data-panel="profile"]');
    const profileModes = this.mode === 'posts' || this.mode === 'replies' || this.mode === 'likes';

    if (timeline) {
      timeline.hidden = this.mode !== 'timeline';
    }

    if (thread) {
      thread.hidden = this.mode !== 'thread';
    }

    if (notifications) {
      notifications.hidden = this.mode !== 'notifications';
    }

    if (profile) {
      profile.hidden = !profileModes;
    }

    const settings = root.querySelector('.settings-page[data-panel="settings"]');

    if (settings) {
      settings.hidden = this.mode !== 'settings';
    }

    if (this.mode !== 'timeline') {
      this.hideNewPostsBanner();
    } else if (this.pending_newer_tweets.length) {
      this.showNewPostsBanner();
    }

    this.syncFeedHeader();
    this.syncFeedChrome();
  }

  /**
   * Feed-header chrome — mounted only when the active view needs navigation.
   * Creation lives in the sidebar Create component, not here.
   */
  syncFeedHeader() {
    const root = document.querySelector(this.container);

    if (!root) {
      return;
    }

    const showHeader = this.requiresHeader();
    let header = root.querySelector(':scope > .header');

    if (showHeader) {
      if (!header) {
        const body = root.querySelector(':scope > .body');

        if (body) {
          body.insertAdjacentHTML('beforebegin', ManagerHeaderTemplate());
        } else {
          root.insertAdjacentHTML('afterbegin', ManagerHeaderTemplate());
        }

        header = root.querySelector(':scope > .header');
      }

      const title = header?.querySelector('.title');
      const back = header?.querySelector('.back');

      // Only views with viewChrome.header === true reach here (currently: thread).
      const labels = {
        timeline: 'Home',
        notifications: 'Notifications',
        thread: 'Tweet'
      };

      if (title) {
        title.textContent = labels[this.mode] || 'Home';
        title.hidden = false;
      }

      const isDetail = this.isDetailHeaderMode();
      const showBack = this.mode !== 'timeline';

      if (back) {
        back.hidden = !showBack;
        back.setAttribute('aria-hidden', showBack ? 'false' : 'true');
      }

      root.classList.toggle('has-back', showBack);
      root.classList.toggle('detail', isDetail);
      root.classList.toggle('timeline', !isDetail);
    } else if (header) {
      header.remove();
      root.classList.remove('has-back', 'detail');
      root.classList.add('timeline');
    }

    root.classList.toggle('has-header', showHeader);
  }

  headerCenter() {
    return document.querySelector('#saito-header.redsquare > .redsquare-header-center');
  }

  feedNav() {
    return (
      this.headerCenter()?.querySelector(':scope > .feed-nav') ||
      document.querySelector(`${this.container} > .feed-nav`)
    );
  }

  ensureFeedChrome() {
    const root = document.querySelector(this.container);
    const body = root?.querySelector(':scope > .body');

    if (!root || !body) {
      return;
    }

    const slot = this.headerCenter();
    const legacy = root.querySelector(':scope > .feed-nav');

    if (slot && legacy) {
      legacy.remove();
    }

    if (!this.feedNav()) {
      const html = FeedNavTemplate(this.feed);

      if (slot) {
        slot.insertAdjacentHTML('beforeend', html);
      } else if (!legacy) {
        body.insertAdjacentHTML('beforebegin', html);
      }

      this.bindFeedNav();
    }

    if (!body.querySelector(':scope > .feed-composer')) {
      const profile = this.mod.profile || {};
      body.insertAdjacentHTML(
        'afterbegin',
        FeedComposerTemplate({
          avatar: profile.avatar,
          name: profile.name
        })
      );
      this.bindFeedComposer();
    }
  }

  bindFeedNav() {
    const nav = this.feedNav();

    if (!nav || nav.dataset.feedNavBound === '1') {
      return;
    }

    nav.dataset.feedNavBound = '1';

    nav.addEventListener('click', (e) => {
      const tab = e.target.closest('[data-feed]');

      if (!tab || !nav.contains(tab)) {
        return;
      }

      e.preventDefault();
      this.setFeed(tab.getAttribute('data-feed'));
    });

    nav.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') {
        return;
      }

      const tabs = [...nav.querySelectorAll('[data-feed]')];
      const current = tabs.findIndex((tab) => tab.getAttribute('data-feed') === this.feed);
      if (current < 0) {
        return;
      }

      e.preventDefault();
      const next =
        e.key === 'ArrowRight'
          ? tabs[(current + 1) % tabs.length]
          : tabs[(current - 1 + tabs.length) % tabs.length];
      next.focus();
      this.setFeed(next.getAttribute('data-feed'));
    });
  }

  bindFeedComposer() {
    const composer = document.querySelector(`${this.container} .feed-composer`);
    const draft = composer?.querySelector('.draft');
    const post = composer?.querySelector('.post');
    const attachments = composer?.querySelector('.attachments');
    const fileInput = composer?.querySelector('.file-input');

    if (!composer || !draft || !post || composer.dataset.feedComposerBound === '1') {
      return;
    }

    composer.dataset.feedComposerBound = '1';

    const images = [];
    const maxImages = 4;

    const maxDraftHeight = () => {
      const root = parseFloat(getComputedStyle(document.documentElement).fontSize) || 12;
      return root * 16;
    };

    const resizeDraft = () => {
      // A hidden composer reports scrollHeight 0. Writing that locks the
      // field shut, so the placeholder never appears after the row is shown.
      if (composer.hidden) {
        draft.style.height = '';
        return;
      }

      const max = maxDraftHeight();
      draft.style.height = 'auto';
      const next = Math.min(draft.scrollHeight, max);

      if (next > 0) {
        draft.style.height = `${next}px`;
      } else {
        draft.style.height = '';
      }

      draft.style.overflowY = draft.scrollHeight > max ? 'auto' : 'hidden';
    };

    this.resizeFeedDraft = resizeDraft;

    const renderAttachments = () => {
      if (!attachments) {
        return;
      }

      attachments.replaceChildren(
        ...images.map((src, index) => {
          const item = document.createElement('figure');
          item.className = 'image-item';
          item.dataset.index = String(index);

          const img = document.createElement('img');
          img.src = src;
          img.alt = '';

          const remove = document.createElement('button');
          remove.type = 'button';
          remove.className = 'image-remove';
          remove.dataset.index = String(index);
          remove.setAttribute('aria-label', 'Remove image');
          remove.title = 'Remove image';
          remove.innerHTML = '<i class="fa-solid fa-xmark" aria-hidden="true"></i>';

          item.append(img, remove);
          return item;
        })
      );
    };

    const syncPost = () => {
      const hasText = draft.value.trim().length > 0;
      post.disabled = draft.disabled || (!hasText && images.length === 0);
    };

    const overlay = () => this.mod.compose_overlay;

    const publish = async () => {
      const compose = overlay();
      const text = draft.value;

      if (!compose || post.disabled || (text.trim().length === 0 && images.length === 0)) {
        return;
      }

      draft.disabled = true;
      post.disabled = true;

      try {
        const tx = await compose.submitExternal(text, images.slice());

        if (tx) {
          draft.value = '';
          images.length = 0;
          renderAttachments();
          resizeDraft();
        }
      } finally {
        draft.disabled = false;
        syncPost();
      }
    };

    const readFile = (file) =>
      new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });

    const addImageFile = async (file) => {
      const compose = overlay();

      if (!compose || !file || draft.disabled) {
        return;
      }

      if (images.length >= maxImages) {
        salert('Maximum 4 images allowed per tweet.');
        return;
      }

      try {
        const dataUrl = await readFile(file);
        const src = await compose.prepareImageSource(dataUrl);

        if (!src || images.length >= maxImages) {
          return;
        }

        images.push(src);
        renderAttachments();
        syncPost();
      } catch (err) {
        console.error('RedSquare image attach failed:', err);
        salert(`Could not attach ${file.name || 'that image'}.`);
      }
    };

    const acceptedImageTypes = () => {
      const configured = overlay()?.mod?.allowed_upload_types;
      const types =
        configured && configured.length
          ? configured
          : ['image/png', 'image/jpg', 'image/jpeg', 'image/gif', 'image/webp'];

      return new Set(types.map((type) => String(type).toLowerCase()));
    };

    const addImageFiles = async (fileList) => {
      const allowed = acceptedImageTypes();
      const incoming = [...(fileList || [])];
      const rejected = [];
      const accepted = [];

      incoming.forEach((file) => {
        const type = String(file?.type || '').toLowerCase();

        if (!file || !allowed.has(type)) {
          rejected.push(file?.name || 'an unsupported file');
        } else {
          accepted.push(file);
        }
      });

      const room = Math.max(0, maxImages - images.length);
      const queued = accepted.slice(0, room);
      const overflow = accepted.slice(room);
      const notes = [];

      if (rejected.length > 0) {
        notes.push(
          `Cannot attach ${rejected.join(', ')}. Use PNG, JPG, GIF, or WebP.`
        );
      }

      if (overflow.length > 0) {
        notes.push('Maximum 4 images allowed per tweet.');
      }

      if (notes.length > 0) {
        salert(notes.join(' '));
      }

      for (const file of queued) {
        await addImageFile(file);
      }
    };

    const isFileDrag = (event) => {
      const types = event.dataTransfer?.types;

      if (!types) {
        return false;
      }

      return [...types].includes('Files');
    };

    let dragDepth = 0;

    const setDropReady = (ready) => {
      composer.classList.toggle('drag-over', ready);
    };

    composer.addEventListener('dragenter', (e) => {
      if (!isFileDrag(e) || draft.disabled) {
        return;
      }

      e.preventDefault();
      dragDepth += 1;
      setDropReady(true);
    });

    composer.addEventListener('dragover', (e) => {
      if (!isFileDrag(e) || draft.disabled) {
        return;
      }

      e.preventDefault();

      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'copy';
      }
    });

    composer.addEventListener('dragleave', (e) => {
      if (!isFileDrag(e)) {
        return;
      }

      dragDepth = Math.max(0, dragDepth - 1);

      if (dragDepth === 0) {
        setDropReady(false);
      }
    });

    composer.addEventListener('drop', (e) => {
      if (!isFileDrag(e)) {
        return;
      }

      e.preventDefault();
      dragDepth = 0;
      setDropReady(false);

      if (!draft.disabled) {
        addImageFiles(e.dataTransfer?.files);
      }
    });

    document.addEventListener('dragend', () => {
      dragDepth = 0;
      setDropReady(false);
    });

    const openTool = (tool) => {
      const compose = overlay();

      if (!compose || draft.disabled) {
        return;
      }

      if (tool === 'image') {
        fileInput?.click();
        return;
      }

      compose.open({
        text: draft.value,
        images: images.slice(),
        onComplete: (result) => {
          if (result) {
            draft.value = '';
            images.length = 0;
          } else {
            draft.value = compose.getText();
            images.splice(0, images.length, ...compose.images);
          }

          renderAttachments();
          resizeDraft();
          syncPost();
        }
      });

      if (tool === 'emoji') {
        compose.showPicker('emoji');
      } else if (tool === 'gif') {
        compose.openGifPicker();
      }
    };

    draft.addEventListener('input', () => {
      resizeDraft();
      syncPost();
    });

    draft.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        publish();
      }
    });

    post.addEventListener('click', (e) => {
      e.preventDefault();
      publish();
    });

    fileInput?.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';

      if (file) {
        await addImageFile(file);
      }
    });

    attachments?.addEventListener('click', (e) => {
      const remove = e.target.closest('.image-remove');

      if (!remove || !attachments.contains(remove)) {
        return;
      }

      e.preventDefault();
      const index = Number(remove.dataset.index);

      if (Number.isInteger(index)) {
        images.splice(index, 1);
        renderAttachments();
        syncPost();
      }
    });

    composer.addEventListener('click', (e) => {
      const control = e.target.closest('[data-compose]');

      if (control && composer.contains(control) && !control.disabled) {
        e.preventDefault();
        openTool(control.getAttribute('data-compose'));
        return;
      }

      if (e.target.closest('button, a, input, label, .image-remove, .attachments')) {
        return;
      }

      if (e.target === draft) {
        return;
      }

      draft.focus();
      const end = draft.value.length;
      draft.setSelectionRange(end, end);
    });

    resizeDraft();
    syncPost();
  }

  syncFeedChrome() {
    const root = document.querySelector(this.container);
    const show = this.mode === 'timeline';
    const nav = this.feedNav();
    const composer = root?.querySelector(':scope > .body > .feed-composer');

    if (nav) {
      nav.hidden = !show;
      nav.querySelectorAll('[data-feed]').forEach((tab) => {
        const selected = tab.getAttribute('data-feed') === this.feed;
        tab.classList.toggle('active', selected);
        tab.setAttribute('aria-selected', selected ? 'true' : 'false');
        tab.tabIndex = selected ? 0 : -1;
      });
    }

    if (composer) {
      composer.hidden = !show;
      if (show) {
        this.resizeFeedDraft?.();
      }
      const profile = this.mod.profile || {};
      const avatar = composer.querySelector('.avatar');

      if (avatar && profile.avatar) {
        avatar.src = profile.avatar;
        avatar.alt = profile.name || 'You';
      }
    }
  }

  setFeed(feed) {
    if (feed !== 'foryou' && feed !== 'following' && feed !== 'media') {
      return;
    }

    const scroller = this.getScrollContainer();

    if (this.feed === feed) {
      if (scroller) {
        scroller.scrollTop = 0;
      }
      return;
    }

    this.feed = feed;
    this.syncFeedChrome();

    const panel = document.querySelector(this.getActivePanelSelector('timeline'));
    panel?.querySelectorAll(':scope > article.tweet').forEach((node) => node.remove());

    if (scroller) {
      scroller.scrollTop = 0;
    }

    this.fillTimelineToViewport();

    if (this.mode === 'timeline' && this.isNearBottom()) {
      this.loadMoreIfNeeded();
    }
  }

  /**
   * Whether the active view requires Manager header chrome (back + title).
   * Driven by `viewChrome.header` on all viewports.
   */
  requiresHeader(mode = this.mode) {
    const chrome = this.viewChrome[mode];

    if (chrome && typeof chrome.header === 'boolean') {
      return chrome.header;
    }

    // Unknown views keep the header (navigation/context by default).
    return true;
  }

  isCompactViewport() {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }

    return window.matchMedia('(max-width: 600px)').matches;
  }

  /**
   * Detail views show Back; thread is the primary detail case.
   */
  isDetailHeaderMode() {
    return this.mode === 'thread';
  }

  syncProfileNav() {
    this.mod.main?.profile?.syncActiveNav(this.mode);
    this.mod.main?.mobile_profile?.syncActiveNav(this.mode);
  }

  navigateBackToTimeline() {
    if (
      typeof window !== 'undefined' &&
      (window.history.state?.redsquareView === 'thread' ||
        window.history.state?.redsquareView === 'profile')
    ) {
      window.history.back();
      return;
    }

    this.replaceTweetLocation();
    this.renderTimeline({ updateHistory: false });
  }

  replaceTweetLocation({ force = false } = {}) {
    if (
      typeof window === 'undefined' ||
      (!force &&
        !this.mod.returnTweetSignatureFromLocation() &&
        !this.mod.returnUserPublicKeyFromLocation())
    ) {
      return;
    }

    window.history.replaceState(
      { redsquareView: 'timeline' },
      '',
      `/${encodeURI(this.mod.returnSlug())}/`
    );
  }

  attachBrowserHistory() {
    if (typeof window === 'undefined' || this._browser_history_bound) {
      return;
    }

    this._browser_history_bound = true;
    window.addEventListener('popstate', () => {
      this.applyLocationRoute();
    });
  }

  async applyLocationRoute({ refresh = false } = {}) {
    const signature = this.mod.returnTweetSignatureFromLocation();
    const publicKey = this.mod.returnUserPublicKeyFromLocation();

    if (publicKey && !signature) {
      this.clearPermalinkState();

      if (this.app.crypto?.isPublicKey && !this.app.crypto.isPublicKey(publicKey)) {
        this.renderTimeline({ updateHistory: false });
        return null;
      }

      const canonicalPath = `/${encodeURI(this.mod.returnSlug())}/user/${encodeURIComponent(
        publicKey
      )}`;
      const historyTab = typeof window !== 'undefined' ? window.history?.state?.tab : '';
      const requestedTab = ['posts', 'replies', 'likes'].includes(historyTab)
        ? historyTab
        : this.isProfileMode() && this.active_profile_key === publicKey
          ? this.mode
          : 'posts';

      if (typeof window !== 'undefined' && window.location.pathname !== canonicalPath) {
        window.history.replaceState(
          { redsquareView: 'profile', publicKey, tab: requestedTab },
          '',
          this.mod.returnUserUrl(publicKey)
        );
      }

      if (!refresh && this.isProfileMode() && this.active_profile_key === publicKey) {
        return publicKey;
      }

      this.renderProfileView(requestedTab, publicKey, { updateHistory: false });
      return publicKey;
    }

    if (!signature) {
      this.clearPermalinkState();

      if (this.mode === 'thread' || this.isProfileMode()) {
        this.renderTimeline({ updateHistory: false });
      }

      return null;
    }

    if (!refresh && this.mode === 'thread' && this.active_signature === signature) {
      return this.mod.getTweet(signature);
    }

    if (this._route_load && this._route_load_signature === signature) {
      if (refresh) {
        this._route_refresh_pending = true;
      }

      return this._route_load;
    }

    this.pending_route_signature = signature;
    this._route_load_signature = signature;

    if (!this.mod.getTweet(signature)) {
      this.renderPermalinkState(signature, 'loading');
    }

    this._route_load = this.mod
      .loadTweetThread(signature)
      .then((result) => {
        if (this.mod.returnTweetSignatureFromLocation() !== signature) {
          return result;
        }

        if (result?.status === 'loaded' && result.tweet) {
          this.pending_route_signature = '';
          this.renderThread(signature, { updateHistory: false });
        } else {
          const status = result?.status === 'unavailable' ? 'unavailable' : 'error';
          this.renderPermalinkState(signature, status, result?.reason);
        }

        return result;
      })
      .catch((err) => {
        console.error('RedSquare shared tweet lookup failed:', err);

        if (this.mod.returnTweetSignatureFromLocation() === signature) {
          this.renderPermalinkState(signature, 'error', 'lookup-failed');
        }

        return { status: 'error', reason: 'lookup-failed', tweet: null };
      })
      .finally(() => {
        if (this._route_load_signature === signature) {
          const refreshPending = this._route_refresh_pending;

          this._route_load_signature = '';
          this._route_load = null;
          this._route_refresh_pending = false;

          if (refreshPending && this.mod.returnTweetSignatureFromLocation() === signature) {
            setTimeout(() => {
              if (!this._route_load && this.mod.returnTweetSignatureFromLocation() === signature) {
                this.applyLocationRoute({ refresh: true });
              }
            }, 0);
          }
        }
      });

    return this._route_load;
  }

  clearPermalinkState() {
    this.pending_route_signature = '';
    this.permalink_state = null;
    this._route_refresh_pending = false;
  }

  renderPermalinkState(signature, status, reason = '') {
    this.mode = 'thread';
    this.active_signature = signature || '';
    this.active_thread_id = '';
    this.active_profile_key = '';
    this.pending_route_signature = signature || '';
    this.permalink_state = { signature, status, reason };
    this.pagination.thread = {
      ...this.createPaginationState().thread,
      loading: status === 'loading',
      exhausted: status !== 'loading',
      chain: []
    };
    this.render();
  }

  getScrollContainer() {
    return (
      document.querySelector(`${this.container} .body`) ||
      document.querySelector('.manager .body') ||
      document.querySelector(this.container) ||
      document.querySelector('#saito-container') ||
      document.querySelector('.saito-container')
    );
  }

  saveScrollPosition(mode = this.mode) {
    const scroller = this.getScrollContainer();

    if (!scroller || !mode || !this.scroll_positions) {
      return;
    }

    this.scroll_positions[mode] = scroller.scrollTop;
  }

  restoreScrollPosition(mode = this.mode) {
    const scroller = this.getScrollContainer();

    if (!scroller || !mode || !this.scroll_positions) {
      return;
    }

    const scrollTop = this.scroll_positions[mode] || 0;

    requestAnimationFrame(() => {
      scroller.scrollTop = scrollTop;
    });
  }

  resetMenuToHome() {
    const homeItem = document.querySelector('.sidebar-left .menu [data-nav="home"]');

    if (homeItem && this.mod.main?.menu) {
      this.mod.main.menu.setActiveMenuItem(homeItem);
    }
  }

  /**
   * User-content views are not primary navigation destinations.
   * Clear Home / Notifications / etc. selection while posts/replies/likes are shown.
   */
  clearPrimaryNavigation() {
    this.mod.main?.menu?.clearActiveMenuItem?.();
  }

  getPaginationState() {
    return this.pagination[this.mode] || this.pagination.timeline;
  }

  getEndMessage() {
    return this.getFeedStatusMessage('end');
  }

  getFeedStatusMessage(status) {
    if (this.mode === 'thread' && this.permalink_state?.status === status) {
      if (status === 'unavailable' && this.permalink_state.reason === 'rejected') {
        return 'This tweet was found but could not be displayed.';
      }

      if (status === 'unavailable') {
        return 'This tweet is not available from your local archive or connected RedSquare peers.';
      }

      if (status === 'error') {
        return 'RedSquare could not check every available archive for this tweet.';
      }
    }

    const messages = {
      timeline: {
        loading: 'Loading tweets...',
        error: 'All peer tweets displayed.',
        empty: this.getTimelineEmptyMessage(),
        end: 'Peers have no more tweets.'
      },
      notifications: {
        loading: 'Loading notifications...',
        empty: "You're all caught up",
        end: 'Peers have no more notifications.'
      },
      thread: {
        loading: 'Loading replies...',
        empty: 'No replies.',
        end: 'Peers have no more replies.'
      },
      posts: {
        loading: 'Loading tweets...',
        error: 'All peer tweets displayed.',
        empty: 'Peers have not returned any tweets',
        end: 'Peers have no more tweets.'
      },
      replies: {
        loading: 'Loading replies...',
        error: 'All peer tweets displayed.',
        empty: 'No replies.',
        end: 'Peers have no more replies.'
      },
      likes: {
        loading: 'Loading likes...',
        error: 'All peer tweets displayed.',
        empty: 'No liked tweets.',
        end: 'Peers have no more liked tweets.'
      }
    };

    return messages[this.mode]?.[status] || '';
  }

  isProfileMode() {
    return this.mode === 'posts' || this.mode === 'replies' || this.mode === 'likes';
  }

  getActivePanelElement(mode = this.mode) {
    const root = document.querySelector(this.container);

    if (!root) {
      return null;
    }

    switch (mode) {
      case 'thread':
        return root.querySelector('.list[data-panel="thread"]');
      case 'notifications':
        return root.querySelector('.list[data-panel="notifications"]');
      case 'posts':
      case 'replies':
      case 'likes':
        return root.querySelector('.list[data-panel="profile"]');
      case 'timeline':
      default:
        return root.querySelector('.list[data-panel="timeline"]');
    }
  }

  getActivePanelSelector(mode = this.mode) {
    switch (mode) {
      case 'thread':
        return `${this.container} .list[data-panel="thread"]`;
      case 'notifications':
        return `${this.container} .list[data-panel="notifications"]`;
      case 'posts':
      case 'replies':
      case 'likes':
        return `${this.container} .list[data-panel="profile"]`;
      case 'timeline':
      default:
        return `${this.container} .list[data-panel="timeline"]`;
    }
  }

  clearPanel(selector) {
    const panel = document.querySelector(selector);

    if (panel) {
      panel.innerHTML = '';
    }
  }

  paintTimeline() {
    if (this._timeline_bootstrapping) {
      this.syncFeedStatus();
      return;
    }

    if (this.timeline_rendered) {
      // Home may have completed an empty local load before a permalink's
      // remote peer arrived. Its first remote page is still needed on return.
      const needsRemoteBootstrap = !this.pagination.timeline.error &&
        this.getRenderedTimelineSignatures().size === 0 &&
        (this.mod.peers || []).some(source =>
          source.peer !== 'localhost' && !source.tweets_hydrated);

      if (!needsRemoteBootstrap) {
        // Thread/profile lookups can have populated the cache while away.
        this.fillTimelineToViewport();
        this.syncFeedStatus();
        return;
      }

      this.timeline_rendered = false;
    }

    this.bootstrapTimeline();
  }

  async bootstrapTimeline() {
    if (this.timeline_rendered || this._timeline_bootstrapping) {
      return;
    }

    this._timeline_bootstrapping = true;
    const state = this.pagination.timeline;
    this.syncFeedStatus();

    const result = await this.requestTweetLoad('newer');

    if (this.pagination.timeline !== state) {
      return;
    }
    this.mod.resortTimeline();
    this.clearPanel(this.getActivePanelSelector('timeline'));
    this.pagination.timeline.exhausted = false;
    this.pagination.timeline.error = result.failed ? { direction: 'newer' } : null;
    // A coalesced poll can queue this same page before bootstrap resumes.
    // All cached roots belong to the initial render, including those queued.
    this.pending_newer_tweets = [];
    this.hideNewPostsBanner();
    this.fillTimelineToViewport();
    this.timeline_rendered = true;
    this._timeline_bootstrapping = false;

    this.syncFeedStatus();

    if (result.failed) {
      this.resumePeerHistory();
      return;
    }

    const unhydratedRemote = (this.mod.peers || []).some(
      (peer_obj) => peer_obj.peer !== 'localhost' && !peer_obj.tweets_hydrated
    );

    if (unhydratedRemote) {
      this._peer_timeline_refreshes++;
      try {
        const followup = await this.requestTweetLoad('newer');
        if (this.pagination.timeline !== state) {
          return;
        }
        this.onNewerContentLoaded(followup, { announce: !this.isNearTop() });
      } finally {
        this._peer_timeline_refreshes--;
      }
    }

    this.resumePeerHistory();
    if (this.mode === 'timeline' && this.isNearBottom()) {
      this.loadMoreIfNeeded();
    }
  }

  paintThread() {
    const container = `${this.container} .list[data-panel="thread"]`;

    this.clearPanel(container);
    this.renderThreadContextLink(container);
    this.appendThreadBatch();
    this.syncFeedStatus();
  }

  renderThreadContextLink(container) {
    const focused = this.mod.getTweet(this.active_signature);

    if (!focused?.parent_id) {
      return;
    }

    const root = this.getThreadRoot(this.active_signature);
    const html = `
      <div class="thread-context" role="button" tabindex="0" data-root="${root}">
        View entire thread
      </div>
    `;

    this.app.browser.addElementToSelector(html, container);
  }

  paintNotifications() {
    if (this.notifications_rendered || this._notifications_bootstrapping) {
      this.renderModerateQueue();
      this.syncFeedStatus();
      return;
    }

    this.bootstrapNotifications();
  }

  renderModerateQueue() {
    if (!this.mod.moderator_mode || !this.mod.moderate) {
      return;
    }

    this.mod.moderate.render(this.getActivePanelSelector());
  }

  async bootstrapNotifications() {
    if (this.notifications_rendered || this._notifications_bootstrapping) {
      return;
    }

    this._notifications_bootstrapping = true;
    const state = this.pagination.notifications;
    this.syncFeedStatus();

    this.renderModerateQueue();
    this.appendNotificationsBatch();

    await this.loadNotificationDirection('newer');

    if (this.pagination.notifications !== state) {
      return;
    }
    if (this.getRenderedItemCount('notifications') === 0) {
      await this.loadNotificationDirection('older');
    }

    if (this.pagination.notifications !== state) {
      return;
    }
    this.notifications_rendered = true;
    this._notifications_bootstrapping = false;

    if (this.getRenderedItemCount('notifications') === 0) {
      state.loading = false;
      state.exhausted = true;
    }

    this.syncFeedStatus();
  }

  loadNotificationDirection(direction) {
    const state = this.pagination.notifications;
    return new Promise((resolve) => {
      let settled = false;

      const finish = (result) => {
        if (settled) {
          return;
        }

        settled = true;

        if (this.pagination.notifications !== state) {
          resolve();
          return;
        }
        if (direction === 'newer') {
          this.handleNewerNotifications(
            result || {
              type: 'notifications',
              direction: 'newer',
              added: [],
              updated: [],
              ignored: [],
              exhausted: true
            }
          );
        } else {
          this.applyOlderLoadResult(
            result || {
              type: 'notifications',
              direction: 'older',
              added: [],
              updated: [],
              ignored: [],
              exhausted: true
            },
            'notifications'
          );
        }

        resolve();
      };

      const timer = setTimeout(() => {
        finish({
          type: 'notifications',
          direction,
          added: [],
          updated: [],
          ignored: [],
          exhausted: true
        });
      }, 12000);

      try {
        this.mod.loadTransactions('notifications', direction, (result) => {
          clearTimeout(timer);
          finish(result);
        });
      } catch (err) {
        clearTimeout(timer);
        finish({
          type: 'notifications',
          direction,
          added: [],
          updated: [],
          ignored: [],
          exhausted: true
        });
      }
    });
  }

  paintProfileView() {
    const container = this.getActivePanelSelector();

    this.clearPanel(container);

    if (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(max-width: 820px)').matches
    ) {
      this.app.browser.addElementToSelector(
        '<section class="redsquare-profile mobile"></section>',
        container
      );
      this.mod.main?.showMobileProfile?.(this.active_profile_key);
    }

    this.appendProfileBatch();

    const state = this.getPaginationState();
    const source = this.getActiveProfileSource();
    state.error = source.error;
    state.exhausted = Boolean(
      source?.exhausted && state.cursor >= this.collectProfileTweets().length
    );
    this.syncFeedStatus();

    if (!state.exhausted && this.isNearBottom()) {
      this.loadMore();
    }
  }

  createProfileSourceState() {
    return {
      loading: false,
      exhausted: false,
      error: null,
      peers: {}
    };
  }

  getProfileCache(publicKey = this.active_profile_key) {
    const key = publicKey || '';

    if (!this.profile_cache[key]) {
      const cache = {
        posts: [],
        replies: [],
        likes: [],
        postSet: new Set(),
        replySet: new Set(),
        likeSet: new Set(),
        author: this.createProfileSourceState(),
        likesSource: this.createProfileSourceState()
      };

      for (const tweet of Object.values(this.mod.tweets || {})) {
        if (tweet?.publicKey === key) {
          this.addTweetToProfileCache(cache, tweet, tweet.parent_id ? 'replies' : 'posts');
        }

        if (Array.isArray(tweet?.likers) && tweet.likers.includes(key)) {
          this.addTweetToProfileCache(cache, tweet, 'likes');
        }
      }

      this.profile_cache[key] = cache;
    }

    return this.profile_cache[key];
  }

  addTweetToProfileCache(cache, tweet, mode) {
    const signature = tweet?.signature || '';
    const setName = mode === 'posts' ? 'postSet' : mode === 'replies' ? 'replySet' : 'likeSet';

    if (!signature || cache[setName].has(signature)) {
      return false;
    }

    cache[setName].add(signature);
    cache[mode].push(signature);
    cache[mode].sort((a, b) => {
      const first = this.mod.getTweet(a);
      const second = this.mod.getTweet(b);
      return (Number(second?.created_at) || 0) - (Number(first?.created_at) || 0);
    });
    return true;
  }

  getActiveProfileSource() {
    const cache = this.getProfileCache();
    return this.mode === 'likes' ? cache.likesSource : cache.author;
  }

  returnProfilePeerKey(peer, index) {
    if (peer === 'localhost') {
      return 'localhost';
    }

    return peer?.publicKey || `peer-${index}`;
  }

  async loadProfileArchivePage() {
    const publicKey = this.active_profile_key || '';
    const mode = this.mode;
    const cache = this.getProfileCache(publicKey);
    const source = mode === 'likes' ? cache.likesSource : cache.author;

    if (!publicKey || source.loading || source.exhausted) {
      return 0;
    }

    if (this.app.modules?.moderateAddress?.(publicKey) === -1) {
      source.exhausted = true;
      return 0;
    }

    source.loading = true;
    const limit = 20;
    const peers = this.mod.returnTweetArchivePeers();

    let failed = false;
    const likedLookups = new Map();

    try {
      const counts = await Promise.all(peers.map(async (peer, index) => {
        const peerKey = this.returnProfilePeerKey(peer, index);
        const peerState = source.peers[peerKey] || {
          cursor: Date.now() + 1,
          exhausted: false
        };
        source.peers[peerKey] = peerState;

        if (peerState.exhausted) {
          return 0;
        }

        try {
          const query = {
            field1: mode === 'likes' ? 'RedSquareLike' : 'RedSquare',
            field2: publicKey,
            created_earlier_than: peerState.cursor,
            limit
          };
          if (mode !== 'likes') {
            query.flagged_ne = 1;
          }

          const result = await this.mod.loadArchiveTransactionsWithStatus(query, peer);
          if (result.status !== 'loaded') {
            failed = true;
            return 0;
          }

          const txs = result.transactions;
          let tweetTransactions = txs;
          let targetsFailed = false;
          if (mode === 'likes') {
            const signatures = new Set();
            for (const tx of txs) {
              if (typeof tx?.decryptMessage === 'function') {
                await tx.decryptMessage(this.app);
              }
              if (this.app.modules?.moderate?.(tx, this.mod.name) === -1) {
                continue;
              }
              const message = tx?.returnMessage?.() || tx?.msg || {};
              const signature = message.data?.signature;
              if (signature != null && String(signature)) {
                signatures.add(String(signature));
              }
            }

            const targets = await Promise.all(Array.from(signatures, async (signature) => {
              if (!likedLookups.has(signature)) {
                likedLookups.set(signature, Promise.all(peers.map((targetPeer) =>
                  this.mod.loadArchiveTransactionsWithStatus(
                    { sig: signature, field1: 'RedSquare', flagged_ne: 1 },
                    targetPeer
                  )
                )));
              }
              const results = await likedLookups.get(signature);
              const transactions = results.flatMap((entry) =>
                entry.status === 'loaded' ? entry.transactions : []
              );
              const found = transactions.some((tx) => String(tx?.signature || '') === signature);
              if (!found && results.some((entry) => entry.status !== 'loaded')) {
                targetsFailed = true;
              }
              return transactions;
            }));
            tweetTransactions = targets.flat();
          }

          const tweets = await this.mod.cacheProfileTweetTransactions(tweetTransactions);
          let added = 0;
          for (const tweet of tweets) {
            if (mode !== 'likes' && tweet.publicKey !== publicKey) {
              continue;
            }
            const targetMode = mode === 'likes' ? 'likes' : tweet.parent_id ? 'replies' : 'posts';
            if (this.addTweetToProfileCache(cache, tweet, targetMode)) {
              added++;
            }
          }

          if (targetsFailed) {
            // Keep this likes page available for retrying its missing targets.
            failed = true;
            return added;
          }

          const timestamps = txs.map((tx) => Number(tx?.timestamp) || 0).filter(Boolean);
          if (timestamps.length) {
            peerState.cursor = Math.min(...timestamps);
          }
          peerState.exhausted = txs.length < limit;
          return added;
        } catch (err) {
          failed = true;
          return 0;
        }
      }));

      source.error = failed ? { direction: 'older' } : null;
      source.exhausted = !failed && Object.values(source.peers).every((peerState) => peerState.exhausted);
      return counts.reduce((total, count) => total + count, 0);
    } finally {
      source.loading = false;
    }
  }

  appendProfileBatch() {
    const state = this.getPaginationState();
    const tweets = this.collectProfileTweets();
    const batch = tweets.slice(state.cursor, state.cursor + state.batchSize);
    const container = this.getActivePanelSelector();

    for (const tweet of batch) {
      tweet.render(container);
    }

    state.cursor += batch.length;
    this.syncFeedStatus();
    return batch.length;
  }

  collectProfileTweets() {
    if (this.app.modules?.moderateAddress?.(this.active_profile_key) === -1) {
      return [];
    }

    const cache = this.getProfileCache();
    return (cache[this.mode] || [])
      .map((signature) => this.mod.getTweet(signature))
      .filter(Boolean);
  }

  getTimelineEmptyMessage() {
    if (this.feed === 'following') {
      return 'No posts from people in your contacts yet.';
    }

    if (this.feed === 'media') {
      return 'No posts with images yet.';
    }

    return 'Peers have not returned any tweets';
  }

  /**
   * Home, Following, and Media are views of the loaded timeline.
   * Following uses wallet contacts. Media uses posts that already carry images
   * or a YouTube id. Neither view fetches a separate feed.
   */
  tweetMatchesFeed(tweet) {
    if (!tweet) {
      return false;
    }

    if (this.feed === 'media') {
      const images = Array.isArray(tweet.images) ? tweet.images.filter(Boolean) : [];
      return images.length > 0 || Boolean(tweet.youtube_id);
    }

    if (this.feed === 'following') {
      return this.isKnownContact(tweet.publicKey);
    }

    return true;
  }

  isKnownContact(publicKey) {
    const key = String(publicKey || '');

    if (!key || key === this.mod.publicKey) {
      return false;
    }

    const keys = this.app.keychain?.returnKeys?.() || [];
    return keys.some((entry) => entry?.publicKey === key);
  }

  getUnrenderedTimelineSignatures() {
    const rendered = this.getRenderedTimelineSignatures();
    const pending = new Set(this.pending_newer_tweets);

    return (this.mod.tweets_timeline || []).filter((signature) => {
      const tweet = this.mod.getTweet(signature);
      return tweet && !tweet.parent_id && !tweet.ephemeral &&
        this.tweetMatchesFeed(tweet) &&
        !rendered.has(signature) && !pending.has(signature);
    });
  }

  appendTimelineBatch() {
    const state = this.pagination.timeline;
    const signatures = this.getUnrenderedTimelineSignatures().slice(0, state.batchSize);
    const container = this.getActivePanelSelector('timeline');

    if (signatures.length === 0) {
      this.syncFeedStatus();
      return 0;
    }

    const panel = document.querySelector(container);
    if (!panel) {
      return 0;
    }

    for (const signature of signatures) {
      const tweet = this.mod.getTweet(signature);

      if (tweet && !panel?.querySelector(`article.tweet[data-id="${signature}"]`)) {
        this.renderTweetWithCriticalChild(tweet, container);
      }
    }

    const rendered = this.getRenderedTimelineSignatures();
    this.syncFeedStatus();
    this.observeVisibleTweets();

    return signatures.filter((signature) => rendered.has(signature)).length;
  }

  fillTimelineToViewport() {
    let painted = 0;
    let batch;

    do {
      batch = this.appendTimelineBatch();
      painted += batch;
    } while (batch > 0 && this.mode === 'timeline' && this.isNearBottom());

    return painted;
  }

  oldestRenderedTweetTs() {
    let oldest = 0;
    for (const signature of this.getRenderedTimelineSignatures()) {
      const tweet = this.mod.getTweet(signature);
      const timestamp = Number(tweet?.created_at) || 0;
      if (tweet && !tweet.parent_id && !tweet.ephemeral && timestamp > 0 &&
          (!oldest || timestamp < oldest)) {
        oldest = timestamp;
      }
    }
    return oldest || Date.now();
  }

  appendNotificationsBatch() {
    const state = this.pagination.notifications;
    const signatures = this.mod.notifications_timeline.slice(
      state.cursor,
      state.cursor + state.batchSize
    );
    const container = this.getActivePanelSelector('notifications');

    if (signatures.length === 0) {
      this.syncFeedStatus();
      return 0;
    }

    for (const signature of signatures) {
      const notification = this.mod.getNotification(signature);

      if (notification) {
        notification.render(container);
      }
    }

    state.cursor += signatures.length;

    this.syncFeedStatus();

    return signatures.length;
  }

  appendThreadBatch() {
    const state = this.pagination.thread;
    const signatures = state.chain.slice(state.cursor, state.cursor + state.batchSize);
    const container = this.getActivePanelSelector();

    if (signatures.length === 0) {
      if (state.cursor >= state.chain.length) {
        state.exhausted = true;
      }

      this.syncFeedStatus();
      return 0;
    }

    for (let i = 0; i < signatures.length; i++) {
      const signature = signatures[i];
      const tweet = this.mod.getTweet(signature);
      const globalIndex = state.cursor + i;

      if (!tweet) {
        continue;
      }

      const options = this.buildThreadRenderOptions(globalIndex, state.chain);
      tweet.render(container, options);
    }

    state.cursor += signatures.length;

    if (state.cursor >= state.chain.length) {
      state.exhausted = true;
    }

    this.syncFeedStatus();

    return signatures.length;
  }

  buildThreadRenderOptions(globalIndex, chain = []) {
    const signatures = Array.isArray(chain) ? chain : [];
    const signature = signatures[globalIndex] || '';
    const tweet = signature ? this.mod.getTweet(signature) : null;
    const previousSignature = globalIndex > 0 ? signatures[globalIndex - 1] : '';
    const nextSignature =
      globalIndex < signatures.length - 1 ? signatures[globalIndex + 1] : '';
    const next = nextSignature ? this.mod.getTweet(nextSignature) : null;
    const options = {};

    const rootSignature = signatures[0] || '';

    if (globalIndex === 0) {
      options.focused = true;
      options.presentation = 'focused';
      return options;
    }

    options.reply = true;
    options.presentation = 'reply';

    // The focused tweet is the page root. Its direct replies are separate
    // responses, so they do not inherit a connector. A line is only for a
    // reply that answers another reply.
    const previous = previousSignature ? this.mod.getTweet(previousSignature) : null;
    const nestedParent = (parentSignature) =>
      Boolean(parentSignature) && parentSignature !== rootSignature;
    const continuesParent =
      nestedParent(tweet?.parent_id) && tweet.parent_id === previousSignature;
    const continuesSibling =
      nestedParent(tweet?.parent_id) && previous?.parent_id === tweet.parent_id;

    if (continuesParent || continuesSibling) {
      options.chainPrev = true;
    }

    const nextIsChild = nestedParent(signature) && next?.parent_id === signature;
    const nextIsSibling = nestedParent(tweet?.parent_id) && next?.parent_id === tweet.parent_id;

    if (nextIsChild || nextIsSibling) {
      options.chainNext = true;
      options.chainContinue = true;
    }

    return options;
  }

  appendLoadedItems(result, mode = this.mode) {
    const container = this.getActivePanelSelector(mode);
    const state = this.pagination[mode];
    const signatures = result.added || [];

    if (mode === 'notifications') {
      for (const signature of signatures) {
        const notification = this.mod.getNotification(signature);

        if (notification) {
          notification.render(container);
        }
      }

      state.cursor += signatures.length;
      return;
    }

    if (mode === 'thread') {
      const startIndex = state.cursor;

      for (let i = 0; i < signatures.length; i++) {
        const signature = signatures[i];
        const tweet = this.mod.getTweet(signature);
        const globalIndex = startIndex + i;

        if (!tweet) {
          continue;
        }

        tweet.render(container, this.buildThreadRenderOptions(globalIndex, state.chain));
      }

      state.cursor += signatures.length;
    }
  }

  resetThreadPagination(signature) {
    const chain = this.buildThreadView(signature);

    this.pagination.thread = {
      ...this.createPaginationState().thread,
      batchSize: Math.max(this.createPaginationState().thread.batchSize, chain.length),
      chain
    };
  }

  buildThreadView(signature) {
    if (!signature) {
      return [];
    }

    const chain = [];
    const visited = new Set();

    const visit = (currentSignature) => {
      if (visited.has(currentSignature)) {
        return;
      }

      visited.add(currentSignature);

      if (!this.mod.getTweet(currentSignature)) {
        return;
      }

      chain.push(currentSignature);

      for (const childSignature of this.getDirectReplies(currentSignature)) {
        visit(childSignature);
      }
    };

    visit(signature);
    return chain;
  }

  getDirectReplies(parentSignature) {
    const children = new Set(this.mod.tweets_children?.[parentSignature] || []);

    // Reconstruct missing index entries from the tweets themselves. Archive
    // batches can arrive in any order, but a loaded reply must never disappear
    // when switching from a focused reply to the complete thread.
    for (const tweet of Object.values(this.mod.tweets || {})) {
      if (tweet?.parent_id === parentSignature && tweet.signature) {
        children.add(tweet.signature);
      }
    }

    return [...children]
      .map((sig) => this.mod.getTweet(sig))
      .filter(Boolean)
      .sort((a, b) => {
        const timestampDifference = (a.created_at || 0) - (b.created_at || 0);

        return timestampDifference || a.signature.localeCompare(b.signature);
      })
      .map((tweet) => tweet.signature);
  }

  getThreadRoot(signature) {
    let root = signature;
    const visited = new Set([root]);

    while (this.mod.tweets_parents?.[root]) {
      const parent = this.mod.tweets_parents[root];

      if (visited.has(parent) || !this.mod.getTweet(parent)) {
        break;
      }

      visited.add(parent);
      root = parent;
    }

    if (root !== signature) {
      return root;
    }

    const tweet = this.mod.getTweet(signature);

    if (tweet?.thread_id && tweet.thread_id !== tweet.signature) {
      return tweet.thread_id;
    }

    return tweet?.parent_id || root;
  }

  //
  // Compose integration — Manager owns all post-submit rendering
  //

  onTweetPosted(tweet) {
    if (!tweet) {
      return;
    }

    const isReply = Boolean(tweet.parent_id);

    if (this.mode === 'thread' && isReply && tweet.parent_id === this.active_signature) {
      this.insertThreadReply(tweet);
      return;
    }

    if (this.mode !== 'timeline') {
      if (isReply) {
        this.openThreadForPostedReply(tweet);
        return;
      }

      this.renderTimelineForNewPost();
    }

    if (!isReply) {
      this.insertTimelineTweet(tweet);
    }
  }

  onTweetDeleted(signature) {
    if (!signature) {
      return;
    }

    document.querySelectorAll(`article.tweet[data-id="${signature}"]`).forEach((el) => el.remove());

    if (this.mode === 'thread' && this.active_signature === signature) {
      this.renderTimelineForNewPost();
    }
  }

  renderTimelineForNewPost() {
    this.saveScrollPosition();
    this.mode = 'timeline';
    this.active_signature = '';
    this.active_thread_id = '';
    this.active_profile_key = '';
    this.replaceTweetLocation();
    this.scroll_positions.timeline = 0;
    this.updateModeVisibility();
    this.syncFeedHeader();
    this.resetMenuToHome();
    this.syncProfileNav();

    if (!this.timeline_rendered) {
      this.paintTimeline();
    }

    this.syncScrollFooter();

    requestAnimationFrame(() => {
      const scroller = this.getScrollContainer();

      if (scroller) {
        scroller.scrollTop = 0;
      }
    });
  }

  openThreadForPostedReply(tweet) {
    if (!tweet) {
      return;
    }

    this.openEntireThread(tweet.signature);
  }

  insertTimelineTweet(tweet) {
    if (!tweet || tweet.parent_id || !this.tweetMatchesFeed(tweet)) {
      return;
    }

    const container = `${this.container} .list[data-panel="timeline"]`;
    const panel = document.querySelector(container);

    if (!panel) {
      return;
    }

    const child = tweet.critical_child ? this.mod.getTweet(tweet.critical_child) : null;
    const options = {};

    if (child) {
      options.chainNext = true;
      options.chainContinue = true;
      options.presentation = 'root';
      options.root = true;
    }

    const html = TweetTemplate(tweet, tweet.buildClassName(options), options);
    this.app.browser.prependElementToSelector(html, container);

    this.timeline_rendered = true;

    if (child) {
      const childOptions = { chainPrev: true, presentation: 'reply', reply: true };
      const childHtml = TweetTemplate(child, child.buildClassName(childOptions), childOptions);
      const parentEl = panel.querySelector(`article.tweet[data-id="${tweet.signature}"]`);

      if (parentEl) {
        parentEl.insertAdjacentHTML('afterend', childHtml);
      }
    }

    const element = panel.querySelector(`article.tweet[data-id="${tweet.signature}"]`);
    this.animateTweetInsertion(element);
    this.observeVisibleTweets();
  }

  insertThreadReply(tweet) {
    if (!tweet || tweet.parent_id !== this.active_signature) {
      return;
    }

    const container = `${this.container} .list[data-panel="thread"]`;
    const panel = document.querySelector(container);

    if (!panel) {
      return;
    }

    const focusedEl = panel.querySelector(`article.tweet[data-id="${this.active_signature}"]`);
    const replies = panel.querySelectorAll(
      `article.tweet:not([data-id="${this.active_signature}"])`
    );
    const lastReply = replies.length ? replies[replies.length - 1] : null;
    const anchor = lastReply || focusedEl;
    const options = { presentation: 'reply', reply: true };
    const html = TweetTemplate(tweet, tweet.buildClassName(options), options);

    if (anchor) {
      anchor.insertAdjacentHTML('afterend', html);
    } else {
      this.app.browser.addElementToSelector(html, container);
    }

    if (!this.pagination.thread.chain.includes(tweet.signature)) {
      this.pagination.thread.chain.push(tweet.signature);
    }

    this.pagination.thread.cursor += 1;

    const element = panel.querySelector(`article.tweet[data-id="${tweet.signature}"]`);
    this.animateTweetInsertion(element);
  }

  animateTweetInsertion(element) {
    if (!element) {
      return;
    }

    element.classList.add('enter');

    const onEnd = () => {
      element.classList.remove('enter');
      element.removeEventListener('animationend', onEnd);
    };

    element.addEventListener('animationend', onEnd);
  }

  renderTweetWithCriticalChild(tweet, container, options = {}) {
    this.renderTweetChain(tweet, container, options, false);
  }

  renderCriticalChildChain(tweet, container, options = {}) {
    this.renderTweetChain(tweet, container, options, true);
  }

  renderTweetChain(tweet, container, options = {}, followFullChain = false) {
    if (!tweet) {
      return;
    }

    const child = tweet.critical_child ? this.mod.getTweet(tweet.critical_child) : null;
    const renderOptions = { ...options };

    if (child) {
      renderOptions.chainNext = true;
      renderOptions.chainContinue = true;
      // Parent of a critical-child stub reads as conversation root.
      if (!renderOptions.presentation && !renderOptions.focused) {
        renderOptions.presentation = 'root';
        renderOptions.root = true;
      }
    }

    tweet.render(container, renderOptions);

    if (!child) {
      return;
    }

    const childOptions = {
      chainPrev: true,
      presentation: 'reply',
      reply: true
    };

    if (followFullChain) {
      this.renderTweetChain(child, container, childOptions, true);
      return;
    }

    child.render(container, childOptions);
  }

  attachEvents() {
    const root = document.querySelector(this.container);

    if (!root) {
      return;
    }

    this.attachTweetNavigation(root);
    this.attachTweetImageViewer(root);
    this.attachThreadContext(root);
    this.attachTweetMenu(root);
    this.attachTweetReply(root);
    this.attachTweetLike(root);
    this.attachTweetRetweet(root);
    this.attachTweetShare(root);
    this.attachFeedHeaderBack(root);
    this.attachPermalinkRetry(root);
    this.attachScrollEvents();
    this.attachViewportChrome();
    this.attachBrowserHistory();
    this.observeVisibleTweets();
  }

  attachViewportChrome() {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }

    if (this._viewportChromeBound) {
      return;
    }

    this._viewportChromeBound = true;
    this._compactViewportQuery = window.matchMedia('(max-width: 600px)');

    const onChange = () => {
      this.syncFeedHeader();
    };

    if (typeof this._compactViewportQuery.addEventListener === 'function') {
      this._compactViewportQuery.addEventListener('change', onChange);
    } else if (typeof this._compactViewportQuery.addListener === 'function') {
      this._compactViewportQuery.addListener(onChange);
    }
  }

  attachFeedHeaderBack(root) {
    if (!root || root.dataset.feedHeaderBackBound === '1') {
      return;
    }

    root.dataset.feedHeaderBackBound = '1';

    root.addEventListener('click', (e) => {
      const btn = e.target.closest('.back');

      if (!btn || !root.contains(btn) || btn.hidden) {
        return;
      }

      e.preventDefault();
      this.navigateBackToTimeline();
    });
  }

  attachPermalinkRetry(root) {
    if (!root || root.dataset.permalinkRetryBound === '1') {
      return;
    }

    root.dataset.permalinkRetryBound = '1';

    root.addEventListener('click', (e) => {
      const retry = e.target.closest('.feed-status .retry, .feed-status .check-again');

      if (!retry || !root.contains(retry) || retry.hidden) {
        return;
      }

      e.preventDefault();
      if (this.mode === 'timeline') {
        const state = this.pagination.timeline;
        if (!state.error || state.loading || this._timeline_bootstrapping) {
          return;
        }
        const direction = state.error.direction;
        state.error = null;
        if (direction === 'newer') {
          this.timeline_rendered = false;
          this.bootstrapTimeline();
        } else {
          this.loadMoreIfNeeded();
        }
      } else if (this.isProfileMode()) {
        const state = this.getPaginationState();
        const source = this.getActiveProfileSource();
        if (!state.error || state.loading || source.loading) {
          return;
        }
        state.error = null;
        source.error = null;
        this.loadMoreIfNeeded();
      } else if (this.pending_route_signature) {
        this.applyLocationRoute({ refresh: true });
      }
    });
  }

  attachThreadContext(root) {
    if (!root || root.dataset.threadContextBound === '1') {
      return;
    }

    root.dataset.threadContextBound = '1';

    root.addEventListener('click', (e) => {
      const link = e.target.closest('.thread-context');

      if (!link) {
        return;
      }

      e.preventDefault();
      e.stopPropagation();

      const rootSignature = link.getAttribute('data-root') || '';

      if (rootSignature) {
        this.openEntireThread(rootSignature);
      }
    });
  }

  async openEntireThread(rootSignature) {
    if (!rootSignature) {
      return null;
    }

    // Paint anything already in memory, then load the archive thread. The
    // tweet does not need to be cached first — permalink and click-through
    // share this path.
    this.renderThread(rootSignature);

    try {
      const result = await this.mod.loadTweetThread(rootSignature);

      if (this.mode !== 'thread' || this.active_signature !== rootSignature) {
        return result;
      }

      if (result?.status === 'loaded' && result.tweet) {
        this.renderThread(rootSignature, { updateHistory: false });
      } else if (!this.mod.getTweet(rootSignature)) {
        const status = result?.status === 'unavailable' ? 'unavailable' : 'error';
        this.renderPermalinkState(rootSignature, status, result?.reason);
      }

      return result;
    } catch (err) {
      console.error('RedSquare complete thread lookup failed:', err);

      if (
        this.mode === 'thread' &&
        this.active_signature === rootSignature &&
        !this.mod.getTweet(rootSignature)
      ) {
        this.renderPermalinkState(rootSignature, 'error', 'lookup-failed');
      }

      return { status: 'error', reason: 'lookup-failed', tweet: null };
    }
  }

  attachTweetReply(root) {
    if (!root || root.dataset.tweetReplyBound === '1') {
      return;
    }

    root.dataset.tweetReplyBound = '1';

    root.addEventListener('click', (e) => {
      const replyButton = e.target.closest('.tool.comment');

      if (!replyButton) {
        return;
      }

      e.preventDefault();
      e.stopPropagation();

      const tweetArticle = replyButton.closest('article.tweet');
      const signature = tweetArticle?.getAttribute('data-id') || '';
      const tweet = this.mod.getTweet(signature);

      if (tweet) {
        this.mod.compose_overlay?.open({ reply_to: tweet, mode: 'reply' });
      }
    });
  }

  attachTweetLike(root) {
    if (!root || root.dataset.tweetLikeBound === '1') {
      return;
    }

    root.dataset.tweetLikeBound = '1';

    root.addEventListener('click', async (e) => {
      const likeButton = e.target.closest('.tool.like');

      if (!likeButton) {
        return;
      }

      e.preventDefault();
      e.stopPropagation();

      const tweetArticle = likeButton.closest('article.tweet');
      const signature = tweetArticle?.getAttribute('data-id') || '';
      const tweet = this.mod.getTweet(signature);

      if (!tweet?.signature) {
        return;
      }

      const keys = [];

      if (tweet.publicKey) {
        keys.push(tweet.publicKey);
      }

      if (tweet.tx?.to) {
        for (const slip of tweet.tx.to) {
          const publicKey = slip?.publicKey;

          if (publicKey && !keys.includes(publicKey)) {
            keys.push(publicKey);
          }
        }
      }

      const wasLiked = likeButton.classList.contains('liked');
      const heart = likeButton.querySelector('.heart');
      likeButton.classList.add('liked');

      if (heart) {
        heart.classList.remove('animating');
        // Restart the animation for successive likes without moving the count.
        void heart.offsetWidth;
        heart.classList.add('animating');
        heart.onanimationend = (event) => {
          if (event.animationName === 'redsquare-heart-pulse') {
            heart.classList.remove('animating');
            heart.onanimationend = null;
          }
        };
      }

      try {
        const unsigned = await this.mod.createLikeTweetTransaction(
          { signature: tweet.signature },
          keys
        );
        await unsigned.sign();
        await this.app.network.propagateTransaction(unsigned);
        await this.mod.receiveLikeTweetTransaction(unsigned);
      } catch (err) {
        likeButton.classList.toggle('liked', wasLiked);
        heart?.classList.remove('animating');
        if (heart) heart.onanimationend = null;
        console.error('RedSquare like failed:', err);
        siteMessage('Unable to like tweet', 2500);
      }
    });
  }

  attachTweetRetweet(root) {
    if (!root || root.dataset.tweetRetweetBound === '1') {
      return;
    }

    root.dataset.tweetRetweetBound = '1';

    root.addEventListener('click', (e) => {
      const retweetButton = e.target.closest('.tool.retweet');

      if (!retweetButton) {
        return;
      }

      e.preventDefault();
      e.stopPropagation();

      const tweetArticle = retweetButton.closest('article.tweet');
      const signature = tweetArticle?.getAttribute('data-id') || '';
      const tweet = this.mod.getTweet(signature);

      if (tweet) {
        this.mod.compose_overlay?.open({ mode: 'retweet', retweet_of: tweet });
      }
    });
  }

  attachTweetShare(root) {
    if (!root || root.dataset.tweetShareBound === '1') {
      return;
    }

    root.dataset.tweetShareBound = '1';

    root.addEventListener('click', async (e) => {
      const shareButton = e.target.closest('.tool.share');

      if (!shareButton) {
        return;
      }

      e.preventDefault();
      e.stopPropagation();

      const tweetArticle = shareButton.closest('article.tweet');
      const signature = tweetArticle?.getAttribute('data-id') || '';

      if (!signature) {
        return;
      }

      const longUrl = this.mod.returnTweetUrl(signature);

      try {
        const url = await this.mod.createShortLink(longUrl);
        this.app.browser.handleShare({ title: 'Saito RedSquare Tweet', url });
      } catch (err) {
        console.error('RedSquare share failed:', err);
        this.app.browser.handleShare({ title: 'Saito RedSquare Tweet', url: longUrl });
      }
    });
  }

  attachTweetMenu(root) {
    if (!root || root.dataset.tweetMenuBound === '1') {
      return;
    }

    root.dataset.tweetMenuBound = '1';

    root.addEventListener('click', (e) => {
      const moreButton = e.target.closest('.tool.more');

      if (!moreButton) {
        return;
      }

      e.preventDefault();
      e.stopPropagation();

      const tweetArticle = moreButton.closest('article.tweet');

      if (!tweetArticle) {
        return;
      }

      const signature = tweetArticle.getAttribute('data-id') || '';

      if (!signature) {
        return;
      }

      const tweet = this.mod.getTweet(signature);

      if (!tweet) {
        return;
      }

      this.mod.tweet_menu?.toggle({ anchor: moreButton, tweet });
    });
  }

  attachTweetNavigation(root) {
    if (!root || root.dataset.tweetNavigationBound === '1') {
      return;
    }

    root.dataset.tweetNavigationBound = '1';

    root.addEventListener('click', (e) => {
      if (window.getSelection && !window.getSelection().isCollapsed) {
        return;
      }

      const signature = Manager.resolveClickedSignature(e.target);

      if (!signature) {
        return;
      }

      const tweet = this.mod.getTweet(signature);

      if (tweet?.ephemeral) {
        const href = String(tweet.href || '').trim();

        if (!href) {
          return;
        }

        e.preventDefault();
        e.stopPropagation();

        if (typeof navigateWindow === 'function') {
          navigateWindow(href);
        } else if (typeof window !== 'undefined') {
          window.location.assign(href);
        }

        return;
      }

      this.openEntireThread(signature);
    });
  }

  attachTweetImageViewer(root) {
    if (!root || root.dataset.tweetImageViewerBound === '1') {
      return;
    }

    root.dataset.tweetImageViewerBound = '1';

    const openImage = (image) => {
      const gallery = image.closest('.gallery');
      const galleryImages = gallery ? Array.from(gallery.querySelectorAll('.grid img')) : [];
      const imageIndex = galleryImages.indexOf(image);
      const images = galleryImages
        .map((galleryImage) => galleryImage.getAttribute('src') || '')
        .filter(Boolean);

      if (imageIndex < 0 || images.length === 0) {
        return;
      }

      this.image_overlay = new SaitoImageOverlay(this.app, this.mod, images);
      this.image_overlay.render(imageIndex);
    };

    root.addEventListener('click', (e) => {
      const image = e.target.closest('.gallery img');

      if (!image || !root.contains(image)) {
        return;
      }

      e.preventDefault();
      e.stopPropagation();
      openImage(image);
    });

    root.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') {
        return;
      }

      const image = e.target.closest('.gallery img');

      if (!image || !root.contains(image)) {
        return;
      }

      e.preventDefault();
      e.stopPropagation();
      openImage(image);
    });
  }

  attachScrollEvents() {
    const scroller = this.getScrollContainer();
    if (scroller === this._scroll_container) {
      return;
    }

    if (this._scroll_container && this._scroll_handler) {
      this._scroll_container.removeEventListener('scroll', this._scroll_handler);
    }
    if (this.scroll_raf !== null) {
      cancelAnimationFrame(this.scroll_raf);
      this.scroll_raf = null;
    }

    this._scroll_container = scroller;
    this._scroll_handler = null;
    if (!scroller) {
      return;
    }

    this._scroll_handler = () => {
      if (this.getScrollContainer() !== scroller || this.scroll_raf !== null) {
        return;
      }
      this.scroll_raf = requestAnimationFrame(() => {
        if (this._scroll_container !== scroller) {
          return;
        }
        this.scroll_raf = null;
        if (this.getScrollContainer() === scroller) {
          this.onScroll();
        }
      });
    };
    scroller.addEventListener('scroll', this._scroll_handler, { passive: true });
  }

  ensureReadObserver() {
    if (typeof IntersectionObserver === 'undefined') {
      return;
    }

    const scroller = this.getScrollContainer();

    if (!scroller) {
      return;
    }

    if (this._read_observer && this._read_observer_root === scroller) {
      return;
    }

    this._read_observer?.disconnect();
    this._read_observer_root = scroller;
    this._read_observer = new IntersectionObserver((entries) => this.onTweetIntersection(entries), {
      root: scroller,
      threshold: 0.5
    });
  }

  observeVisibleTweets() {
    if (this.mode !== 'timeline') {
      return;
    }

    this.ensureReadObserver();

    if (!this._read_observer) {
      return;
    }

    const panel = document.querySelector(`${this.container} .list[data-panel="timeline"]`);

    for (const element of panel?.querySelectorAll('article.tweet[data-id]') || []) {
      this._read_observer.observe(element);
    }
  }

  onTweetIntersection(entries) {
    if (this.mode !== 'timeline') {
      return;
    }

    let newestSeen = Number(this.mod.tweets_last_viewed_ts) || 0;

    for (const entry of entries) {
      if (!entry.isIntersecting) {
        continue;
      }

      const signature = entry.target.getAttribute('data-id') || '';
      const tweet = this.mod.getTweet(signature);

      if (!tweet || tweet.parent_id) {
        continue;
      }

      newestSeen = Math.max(newestSeen, Number(tweet.created_at) || 0);
    }

    if (newestSeen <= (Number(this.mod.tweets_last_viewed_ts) || 0)) {
      return;
    }

    this.mod.tweets_last_viewed_ts = newestSeen;
    this.scheduleSaveReadCursor();
  }

  scheduleSaveReadCursor() {
    if (this._read_save_timer) {
      clearTimeout(this._read_save_timer);
    }

    this._read_save_timer = setTimeout(() => {
      this._read_save_timer = null;
      this.mod.saveOptions();
    }, 750);
  }

  onScroll() {
    const scroller = this.getScrollContainer();
    this._last_scroll_top = scroller ? scroller.scrollTop : 0;

    if (this.mode === 'timeline') {
      this.observeVisibleTweets();
    }

    if (!this.isNearBottom()) {
      return;
    }

    this.loadMoreIfNeeded();
  }

  isNearBottom() {
    const scroller = this.getScrollContainer();

    if (!scroller) {
      return false;
    }

    const remaining = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;

    return remaining <= Math.max(SCROLL_THRESHOLD_PX, scroller.clientHeight);
  }

  isNearTop() {
    const scroller = this.getScrollContainer();

    if (!scroller) {
      return true;
    }

    return scroller.scrollTop <= SCROLL_THRESHOLD_PX;
  }

  getRenderedTimelineSignatures() {
    const rendered = new Set();
    const panel = document.querySelector(`${this.container} .list[data-panel="timeline"]`);

    for (const element of panel?.querySelectorAll('article.tweet[data-id]') || []) {
      const signature = element.getAttribute('data-id') || '';

      if (signature) {
        rendered.add(signature);
      }
    }

    return rendered;
  }

  captureScrollAnchor() {
    const scroller = this.getScrollContainer();
    const panel = document.querySelector(`${this.container} .list[data-panel="timeline"]`);

    if (!scroller || !panel) {
      return null;
    }

    const scrollerTop = scroller.getBoundingClientRect().top;

    for (const element of panel.querySelectorAll('article.tweet[data-id]')) {
      const signature = element.getAttribute('data-id') || '';
      const tweet = this.mod.getTweet(signature);

      if (!tweet || tweet.parent_id) {
        continue;
      }

      const rect = element.getBoundingClientRect();

      if (rect.bottom > scrollerTop + 8) {
        return { signature, offset: rect.top - scrollerTop };
      }
    }

    return null;
  }

  restoreScrollAnchor(anchor) {
    if (!anchor?.signature) {
      return;
    }

    const scroller = this.getScrollContainer();
    const element = document.querySelector(
      `${this.container} article.tweet[data-id="${anchor.signature}"]`
    );

    if (!scroller || !element) {
      return;
    }

    const scrollerTop = scroller.getBoundingClientRect().top;
    const rect = element.getBoundingClientRect();
    scroller.scrollTop += rect.top - scrollerTop - (anchor.offset || 0);
  }

  requestTweetLoad(direction, extra = {}) {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (result) => {
        if (settled) {
          return;
        }

        settled = true;
        resolve(
          result || {
            type: 'tweets',
            direction,
            added: [],
            new_tweets: [],
            updated: [],
            ignored: [],
            failed: true,
            exhausted: false
          }
        );
      };

      try {
        this.mod.loadTransactions(
          'tweets',
          direction,
          (result) => {
            finish(result);
          },
          extra
        );
      } catch (err) {
        finish(null);
      }
    });
  }

  async onPeersUpdated() {
    // A service consumer may discover peers before Main mounts this manager.
    // The first render will bootstrap from those registered sources.
    if (!this.container) {
      return;
    }

    this.pagination.timeline.exhausted = false;
    this._peer_history_pending = true;
    if (this.pending_route_signature || this.mod.returnTweetSignatureFromLocation()) {
      this.applyLocationRoute({ refresh: true });
    }

    if (this.isProfileMode()) {
      const source = this.getActiveProfileSource();
      source.exhausted = false;
      this.getPaginationState().exhausted = false;
      this.loadMoreIfNeeded();
    }

    if (this.mode !== 'timeline') {
      this.resumePeerHistory();
      return;
    }

    if (this._timeline_bootstrapping) {
      return;
    }

    if (!this.timeline_rendered) {
      this.paintTimeline();
      return;
    }

    this._peer_timeline_refreshes++;
    try {
      const result = await this.requestTweetLoad('newer');
      this.onNewerContentLoaded(result, { announce: !this.isNearTop() });
    } finally {
      this._peer_timeline_refreshes--;
      this.resumePeerHistory();
    }
  }

  resumePeerHistory() {
    if (!this._peer_history_pending || this._timeline_bootstrapping ||
        this.pagination.timeline.loading || this._peer_timeline_refreshes) {
      return;
    }
    this._peer_history_pending = false;
    this.onTweetHistoryAvailable();
  }

  onNewerContentLoaded(result, { announce = false } = {}) {
    if (!result) {
      return;
    }

    if (result.type === 'tweets') {
      this.handleNewerTweets(result, { announce });
      if (result.history_reopened) {
        this.onTweetHistoryAvailable();
      }
      return;
    }

    if (result.type === 'notifications' && this.mode === 'notifications') {
      this.handleNewerNotifications(result);
    }
  }

  onTweetHistoryAvailable() {
    this.pagination.timeline.exhausted = false;
    if (this.mode === 'timeline') {
      this.syncFeedStatus();
      if (this.isNearBottom() && !this._peer_timeline_refreshes) {
        this.loadMoreIfNeeded();
      }
    }
  }

  handleNewerTweets(result, { announce = false } = {}) {
    this.syncConfirmedTweetRenders(result);

    const rendered = this.getRenderedTimelineSignatures();
    if (this.mode === 'timeline' && !this._timeline_bootstrapping &&
        this.timeline_rendered && rendered.size === 0) {
      // An empty feed has no reading position to protect with a banner.
      // Include historical roots as well as newly announced tweets.
      this.pending_newer_tweets = [];
      this.hideNewPostsBanner();
      if (this.fillTimelineToViewport() > 0) {
        this.pagination.timeline.exhausted = false;
      }
      this.syncFeedStatus();
      return;
    }

    const signatures = Array.from(
      new Set(
        announce
          ? Array.isArray(result?.new_tweets)
            ? result.new_tweets
            : []
          : Array.isArray(result?.added)
            ? result.added
            : []
      )
    );
    const unrenderedRoots = signatures.filter((signature) => {
      const tweet = this.mod.getTweet(signature);
      return Boolean(tweet && !tweet.parent_id && !rendered.has(signature));
    });

    if (!unrenderedRoots.length) {
      return;
    }

    if (this.mode !== 'timeline' || this._timeline_bootstrapping || !this.timeline_rendered) {
      for (const signature of unrenderedRoots) {
        if (!this.pending_newer_tweets.includes(signature)) {
          this.pending_newer_tweets.push(signature);
        }
      }
      return;
    }

    if (announce || !this.isNearTop()) {
      for (const signature of unrenderedRoots) {
        if (!this.pending_newer_tweets.includes(signature)) {
          this.pending_newer_tweets.push(signature);
        }
      }

      this.showNewPostsBanner();
      return;
    }

    this.prependTimelineTweets(unrenderedRoots);
  }

  syncConfirmedTweetRenders(result) {
    const signatures = [].concat(result?.added || [], result?.new_tweets || [], result?.updated || []);
    const seen = new Set();

    for (const signature of signatures) {
      if (!signature || seen.has(signature)) {
        continue;
      }

      seen.add(signature);
      const tweet = this.mod.getTweet(signature);

      if (!tweet?.parent_id) {
        continue;
      }

      const parent = this.mod.getTweet(tweet.parent_id);

      if (parent) {
        this.refreshParentCriticalChild(parent);
      }
    }
  }

  refreshParentCriticalChild(parent) {
    if (!parent || this.mode !== 'timeline') {
      return;
    }

    const panel = document.querySelector(`${this.container} .list[data-panel="timeline"]`);
    const parentEl = panel?.querySelector(`article.tweet[data-id="${parent.signature}"]`);

    if (!parentEl) {
      return;
    }

    const child = parent.critical_child ? this.mod.getTweet(parent.critical_child) : null;

    parent.refresh();

    if (!child) {
      return;
    }

    const panelAfter = document.querySelector(`${this.container} .list[data-panel="timeline"]`);
    const existingChild = panelAfter?.querySelector(`article.tweet[data-id="${child.signature}"]`);

    if (existingChild) {
      child.refresh();
      return;
    }

    const parentNode = panelAfter?.querySelector(`article.tweet[data-id="${parent.signature}"]`);

    if (!parentNode) {
      return;
    }

    parentNode.classList.add('chain-next', 'chain-continue');
    const childOptions = { chainPrev: true, presentation: 'reply', reply: true };
    parentNode.insertAdjacentHTML(
      'afterend',
      TweetTemplate(child, child.buildClassName(childOptions), childOptions)
    );
  }

  syncPendingNewerTweets() {
    if (!this.pending_newer_tweets.length) {
      this.hideNewPostsBanner();
      return;
    }

    if (this.mode === 'timeline') {
      this.showNewPostsBanner();
    }
  }

  handleNewerNotifications(result) {
    if (!result?.added?.length) {
      return;
    }

    this.prependNotifications(result.added);
    this.pagination.notifications.exhausted = false;
    this.syncFeedStatus();
  }

  prependTimelineTweets(signatures) {
    const container = `${this.container} .list[data-panel="timeline"]`;
    const panel = document.querySelector(container);

    if (!panel || !signatures?.length) {
      return;
    }

    const tweets = signatures
      .map((signature) => this.mod.getTweet(signature))
      .filter((tweet) => tweet && !tweet.parent_id)
      .sort((a, b) => (a.created_at || 0) - (b.created_at || 0));

    for (const tweet of tweets) {
      const child = tweet.critical_child ? this.mod.getTweet(tweet.critical_child) : null;
      const options = {};

      if (child) {
        options.chainNext = true;
        options.chainContinue = true;
        options.presentation = 'root';
        options.root = true;
      }

      const html = TweetTemplate(tweet, tweet.buildClassName(options), options);
      this.app.browser.prependElementToSelector(html, container);

      if (child) {
        const childOptions = { chainPrev: true, presentation: 'reply', reply: true };
        const childHtml = TweetTemplate(child, child.buildClassName(childOptions), childOptions);
        const parentEl = panel.querySelector(`article.tweet[data-id="${tweet.signature}"]`);

        if (parentEl) {
          parentEl.insertAdjacentHTML('afterend', childHtml);
        }
      }
    }

    this.timeline_rendered = true;
    this.observeVisibleTweets();
  }

  prependNotifications(signatures) {
    const container = `${this.container} .list[data-panel="notifications"]`;
    const panel = document.querySelector(container);

    if (!panel || !signatures?.length) {
      return;
    }

    const notifications = signatures
      .map((signature) => this.mod.getNotification(signature))
      .filter(Boolean)
      .sort((a, b) => (a.created_at || 0) - (b.created_at || 0));

    for (const notification of notifications) {
      const html = notification.renderHTML();

      if (html) {
        this.app.browser.prependElementToSelector(html, container);
      }
    }

    this.pagination.notifications.cursor += signatures.length;
    this.notifications_rendered = true;
    this.mod.moderate?.ensureTop?.();
  }

  showNewPostsBanner() {
    if (!this.pending_newer_tweets.length || this.mode !== 'timeline') {
      return;
    }

    const root = document.querySelector(this.container);

    if (!root) {
      return;
    }

    let banner = root.querySelector('.new-posts-banner');

    if (!banner) {
      const body = root.querySelector('.body');
      const host = body?.parentElement || root;

      banner = document.createElement('button');
      banner.className = 'new-posts-banner';
      banner.type = 'button';
      banner.textContent = 'New tweets available';
      banner.addEventListener('click', () => {
        this.revealPendingNewerTweets();
      });

      if (body && host) {
        host.insertBefore(banner, body);
      } else {
        host.prepend(banner);
      }
    }

    banner.hidden = false;
  }

  hideNewPostsBanner() {
    const banner = document.querySelector(`${this.container} .new-posts-banner`);

    if (!banner) {
      return;
    }

    banner.hidden = true;
  }

  revealPendingNewerTweets() {
    this.flushPendingNewerTweets({ scrollToTop: true });
  }

  flushPendingNewerTweets({ scrollToTop = false } = {}) {
    const rendered = this.getRenderedTimelineSignatures();
    const signatures = this.pending_newer_tweets.filter((signature) => !rendered.has(signature));
    this.pending_newer_tweets = [];
    this.hideNewPostsBanner();

    if (signatures.length) {
      this.prependTimelineTweets(signatures);
      this.pagination.timeline.exhausted = false;
      this.syncFeedStatus();
    }

    if (scrollToTop) {
      requestAnimationFrame(() => {
        const scroller = this.getScrollContainer();

        if (scroller) {
          scroller.scrollTop = 0;
        }
      });
    }
  }

  sliceUnrendered(signatures, cursor, batchSize) {
    if (cursor >= signatures.length) {
      return [];
    }

    return signatures.slice(cursor, cursor + batchSize);
  }

  loadMoreIfNeeded() {
    if (this.mode === 'settings') {
      return;
    }

    const state = this.getPaginationState();

    if (
      state.loading ||
      state.exhausted ||
      state.error ||
      (this.mode === 'notifications' && this._notifications_bootstrapping) ||
      (this.mode === 'timeline' && this._timeline_bootstrapping)
    ) {
      return;
    }

    this.loadMore();
  }

  getOlderLoadCursors(mode) {
    if (mode === 'timeline') {
      return new Map((this.mod.peers || []).map((source) =>
        [source, Number(source.tweets_earliest_ts) || 0]
      ));
    }

    if (this.isProfileViewMode(mode)) {
      return new Map(Object.entries(this.getActiveProfileSource().peers).map(
        ([key, source]) => [key, Number(source.cursor) || 0]
      ));
    }

    if (mode === 'notifications') {
      return new Map([
        ['likes', Number(this.mod.notifications_earliest_like_ts) || 0],
        ['retweets', Number(this.mod.notifications_earliest_retweet_ts) || 0],
        ...Object.entries(this.mod.notifications_contact_earliest_ts || {}).map(
          ([key, cursor]) => [`contact:${key}`, Number(cursor) || 0]
        )
      ]);
    }

    return new Map();
  }

  scheduleLoadMore(mode, state) {
    if (this._load_more_timer !== null) {
      clearTimeout(this._load_more_timer);
    }
    this._load_more_timer = setTimeout(() => {
      this._load_more_timer = null;
      if (this.mode !== mode || this.getPaginationState() !== state || !this.isNearBottom()) {
        return;
      }
      // Recheck loading, exhaustion, bootstrap, and manual-retry guards.
      this.loadMoreIfNeeded();
    }, 0);
  }

  async loadMore() {
    const mode = this.mode;
    const state = this.getPaginationState();

    if (
      state.loading ||
      state.exhausted ||
      state.error ||
      (mode === 'notifications' && this._notifications_bootstrapping) ||
      (mode === 'timeline' && this._timeline_bootstrapping)
    ) {
      return;
    }

    // A scroll or peer-arrival load supersedes any queued continuation.
    if (this._load_more_timer !== null) {
      clearTimeout(this._load_more_timer);
      this._load_more_timer = null;
    }
    const cursorsBefore = this.getOlderLoadCursors(mode);
    const renderedBefore = this.getRenderedItemCount(mode);
    const cursorBefore = state.cursor;

    state.loading = true;
    this.syncFeedStatus();

    let continueLoading = false;

    try {
      if (this.isProfileMode()) {
        const mode = this.mode;
        const publicKey = this.active_profile_key;
        const source = this.getActiveProfileSource();
        const rendered = this.appendProfileBatch();

        if (!rendered) {
          await this.loadProfileArchivePage();
          if (this.mode !== mode || this.active_profile_key !== publicKey || this.getPaginationState() !== state) {
            return;
          }
          this.appendProfileBatch();
        }

        const available = this.collectProfileTweets().length;
        state.error = source.error;
        state.exhausted = Boolean(source.exhausted && state.cursor >= available);
        continueLoading = !state.error && !state.exhausted && this.isNearBottom();
        return;
      }

      if (this.mode === 'thread') {
        const result = await ManagerLoadMore.loadMore({
          mode: this.mode,
          mod: this.mod,
          pagination: this.pagination,
          active_thread_id: this.active_thread_id,
          active_signature: this.active_signature
        });

        if (this.mode !== mode || this.pagination.thread !== state) {
          return;
        }
        continueLoading = this.applyOlderLoadResult(result);
        return;
      }

      if (this.mode === 'timeline') {
        this.fillTimelineToViewport();

        if (!this.isNearBottom()) {
          return;
        }

        if (this.getUnrenderedTimelineSignatures().length > 0) {
          continueLoading = true;
          return;
        }

        const result = await this.requestTweetLoad('older', {
          demand_ts: this.oldestRenderedTweetTs()
        });

        if (this.pagination.timeline !== state) {
          return;
        }
        this.mod.resortTimeline();
        const painted = this.fillTimelineToViewport();

        if (result.failed) {
          state.error = { direction: 'older' };
          state.exhausted = false;
          return;
        }
        state.error = null;

        if (!painted && result.exhausted && this.getUnrenderedTimelineSignatures().length === 0) {
          state.exhausted = true;
        } else if (!result.exhausted) {
          state.exhausted = false;
        }

        continueLoading = !state.exhausted && this.isNearBottom();
        return;
      }

      const pending = this.sliceUnrendered(
        this.mod.notifications_timeline,
        state.cursor,
        state.batchSize
      );

      if (pending.length > 0) {
        continueLoading = this.applyOlderLoadResult({
          type: 'notifications',
          direction: 'older',
          added: pending.slice(),
          updated: [],
          ignored: [],
          exhausted: false
        });
        return;
      }

      await new Promise((resolve) => {
        let settled = false;

        const finish = (result) => {
          if (settled) {
            return;
          }

          settled = true;
          if (this.pagination.notifications !== state) {
            resolve();
            return;
          }
          continueLoading = this.applyOlderLoadResult(
            result || {
              type: 'notifications',
              direction: 'older',
              added: [],
              updated: [],
              ignored: [],
              exhausted: true
            },
            'notifications'
          );
          resolve();
        };

        const timer = setTimeout(() => {
          finish({
            type: 'notifications',
            direction: 'older',
            added: [],
            updated: [],
            ignored: [],
            exhausted: true
          });
        }, 12000);

        try {
          this.mod.loadTransactions('notifications', 'older', (result) => {
            clearTimeout(timer);
            finish(result);
          });
        } catch (err) {
          clearTimeout(timer);
          finish({
            type: 'notifications',
            direction: 'older',
            added: [],
            updated: [],
            ignored: [],
            exhausted: true
          });
        }
      });
    } finally {
      state.loading = false;
      // A request started before a peer arrived cannot close the reopened feed.
      if (state === this.pagination.timeline && this._peer_history_pending) {
        state.exhausted = false;
      }
      this.syncFeedStatus();
      this.resumePeerHistory();

      // Branches return from try; continuation must be scheduled from finally.
      // Keep thread auto-loading disabled while its helper generates mock replies.
      if (continueLoading && mode !== 'thread' && this.mode === mode &&
          this.getPaginationState() === state && !state.loading &&
          !state.exhausted && !state.error && this.isNearBottom()) {
        const cursorAdvanced = Array.from(this.getOlderLoadCursors(mode)).some(
          ([key, cursor]) => cursorsBefore.has(key)
            ? cursor < cursorsBefore.get(key)
            : cursor > 0
        );
        const renderedMore = this.getRenderedItemCount(mode) > renderedBefore;
        const consumedCachedItems = mode !== 'timeline' && state.cursor > cursorBefore;
        if (renderedMore || consumedCachedItems || cursorAdvanced) {
          this.scheduleLoadMore(mode, state);
        }
      }
    }
  }

  applyOlderLoadResult(result, mode = this.mode) {
    const state = this.pagination[mode];

    if (result.added?.length) {
      this.appendLoadedItems(result, mode);
      this.syncFeedStatus();
      return this.mode === mode && this.isNearBottom();
    }

    // A non-empty archive page may contain only transactions already cached
    // locally. Its cursor still advanced, so keep paging until the archive says
    // it is actually exhausted or a visible tweet is found.
    state.exhausted = Boolean(result.exhausted);
    this.syncFeedStatus();
    return this.mode === mode && !state.exhausted && this.isNearBottom();
  }

  ensureScrollFooter() {
    return this.ensureFeedStatus();
  }

  ensureFeedStatus() {
    const panel = this.getActivePanelElement();

    if (!panel) {
      return null;
    }

    let footer = panel.querySelector('.feed-status');

    // Upgrade leftover terminators from earlier builds.
    if (!footer) {
      panel.querySelectorAll('.feed-end, .scroll-footer').forEach((node) => node.remove());

      this.app.browser.addElementToElement(ManagerScrollFooterTemplate(), panel);
      footer = panel.querySelector('.feed-status');
    }

    if (footer && footer.parentNode === panel) {
      panel.appendChild(footer);
    }

    return footer;
  }

  getRenderedItemCount(mode = this.mode) {
    const panel = this.getActivePanelElement(mode);

    if (!panel) {
      return 0;
    }

    return [...panel.querySelectorAll('article.tweet, article.notification')].filter(
      (el) => !el.closest('.moderate')
    ).length;
  }

  hasCompletedInitialLoad() {
    if (this.isProfileMode()) {
      return true;
    }

    if (this.mode === 'timeline') {
      return this.timeline_rendered && !this._timeline_bootstrapping;
    }

    if (this.mode === 'notifications') {
      return this.notifications_rendered && !this._notifications_bootstrapping;
    }

    if (this.mode === 'thread') {
      return true;
    }

    return true;
  }

  /**
   * Mutually exclusive feed UI status:
   * loading | content | empty | end | error
   */
  resolveFeedStatus() {
    const state = this.getPaginationState();

    if (this.mode === 'thread' && this.permalink_state) {
      return this.permalink_state.status;
    }

    if (state.loading || (this.mode === 'timeline' && this._timeline_bootstrapping) ||
        (this.mode === 'notifications' && this._notifications_bootstrapping)) {
      return 'loading';
    }

    if (state.error) {
      return 'error';
    }

    const count = this.getRenderedItemCount();

    if (count === 0) {
      if (!this.hasCompletedInitialLoad()) {
        return 'loading';
      }

      return 'empty';
    }

    if (state.exhausted) {
      return 'end';
    }

    return 'content';
  }

  syncFeedStatus() {
    const footer = this.ensureFeedStatus();

    if (!footer) {
      return;
    }

    const status = this.resolveFeedStatus();
    footer.dataset.status = status;

    const message = footer.querySelector('.message');
    const retry = footer.querySelector('.retry');
    const checkAgain = footer.querySelector('.check-again');

    if (message) {
      // Loading is spinner-only — never keep empty/end copy under the loader.
      message.textContent =
        status === 'loading' || status === 'content' ? '' : this.getFeedStatusMessage(status);
    }

    if (retry) {
      retry.hidden = this.mode === 'timeline' || this.isProfileMode() || (status !== 'unavailable' && status !== 'error');
    }
    if (checkAgain) {
      checkAgain.hidden = (this.mode !== 'timeline' && !this.isProfileMode()) || status !== 'error';
    }
  }

  showScrollFooter() {
    this.syncFeedStatus();
  }

  hideScrollFooter() {
    this.syncFeedStatus();
  }

  syncScrollFooter() {
    this.syncFeedStatus();
  }

  static isTweetActionTarget(element) {
    if (!element || typeof element.closest !== 'function') {
      return false;
    }

    return Boolean(element.closest('.controls, .show-more, .tool, .gallery'));
  }

  static resolveClickedSignature(element) {
    if (!element || typeof element.closest !== 'function') {
      return '';
    }

    if (Manager.isTweetActionTarget(element)) {
      return '';
    }

    const tweet = element.closest('article.tweet');

    if (tweet) {
      return tweet.getAttribute('data-id') || '';
    }

    const notification = element.closest('article.notification');

    if (notification) {
      return notification.getAttribute('data-tweet-id') || '';
    }

    return '';
  }
}

module.exports = Manager;
