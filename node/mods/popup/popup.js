const ModTemplate = require('../../lib/templates/modtemplate');
const PopupHeader = require('./lib/ui/popup-header');
const PopupHome = require('./index.js');
const PopupLesson = require('./lib/lesson');
const PopupVocab = require('./lib/vocab');
const PopupReview = require('./lib/review');
const PopupMain = require('./lib/main');
const PopupLessonManager = require('./lib/manager');
const PopupCatalog = require('./lib/catalog');
const PopupDatabase = require('./lib/database');
const HskTests = require('./lib/ui/hsk-tests/hsk-tests');
const { isHskCategory } = require('./lib/hsk-archive');
const PeerService = require('saito-js/lib/peer_service').default;
const JsStore = require('jsstore');

class Popup extends ModTemplate {
  constructor(app) {
    super(app);
    this.appname = 'Popup Chinese';
    this.name = 'Popup';
    this.slug = 'popup';
    this.description = 'Chinese Language Education on the Saito Network';
    this.categories = 'Social Entertainment';
    this.status = 'beta';
    this.class = 'app';
    this.icon_fa = 'fa-solid fa-language';

    this.lesson = {}; // if being studied
    this.show_vocab = false;

    this.styles = ['/popup/style.css', '/popup/css/saito-light.css'];
    this.peers = [];

    // in browser db
    this.localDB = null;

    this.social = {
      twitter_card: 'summary',
      twitter_site: '@SaitoOfficial',
      twitter_creator: '@SaitoOfficial',
      twitter_title: 'Popup Chinese',
      twitter_url: 'https://popupchinese.com/',
      twitter_description: 'Popup Chinese - Learn Chinese',
      twitter_image: 'https://saito.tech/wp-content/uploads/2022/04/saito_card_horizontal.png',
      og_title: 'Popup Chinese',
      og_url: 'https://popupchinese.com',
      og_type: 'website',
      og_description: 'Popup Chinese - Learn Chinese',
      og_site_name: 'Popup Chinese',
      og_image: 'https://popupchinese.com',
      og_image_url: 'https://popupchinese.com',
      og_image_secure_url: 'https://popupchinese.com'
    };

    // define database and version
    this.dbName = 'popup';
    this.dbVersion = 1;

    this.catalog = new PopupCatalog(app, this);
    this.database = new PopupDatabase(app);
    this.offset = 0;

    return this;
  }

  returnServices() {
    let services = [];
    services.push(new PeerService(null, 'popup', 'Popup Language Archive'));
    return services;
  }

  ////////////////////
  // initialization //
  ////////////////////
  async initializeDatabase() {
    if (!this.browser_active) {
      return;
    }

    return new Promise((resolve, reject) => {
      // Open (or create) the database
      const request = indexedDB.open(this.dbName, this.dbVersion);

      request.onerror = (event) => {
        console.error('Database error:', event.target.errorCode);
        reject(new Error('Failed to open database'));
      };

      request.onsuccess = async (event) => {
        this.localDB = event.target.result;
        console.log('Database opened successfully:', this.localDB.name);

        // Wait for the database initialization logic to complete
        try {
          let x = await this.returnVocab();
          if (x.length > 0) {
            this.show_vocab = true;
          }

          // Resolve the Promise after all initialization is done
          resolve(this.localDB);
        } catch (error) {
          reject(error); // If something goes wrong during the vocab check
        }
      };

      request.onupgradeneeded = (event) => {
        this.localDB = event.target.result;
        console.log('Database upgrade needed. Creating object stores...');

        // Create an object store (table) if it doesn't exist
        if (!this.localDB.objectStoreNames.contains('vocabulary')) {
          const objectStore = this.localDB.createObjectStore('vocabulary', {
            keyPath: 'id',
            autoIncrement: true
          });

          // Create an index if needed
          objectStore.createIndex('field3', 'field3', { unique: true });
          objectStore.createIndex('field4', 'field4', { unique: true });
          objectStore.createIndex('lesson_id', 'lesson_id', { unique: false });
          objectStore.createIndex('label', 'label', { unique: false });
          objectStore.createIndex('last_studied', 'last_studied', { unique: false });
          objectStore.createIndex('srs_rank', 'srs_rank', { unique: false });

          console.log('Object store "vocabulary" created');
        }
      };
    });
  }

  async initialize(app) {
    //
    // database setup etc.
    //
    await super.initialize(app);

    if (!this.app.BROWSER) {
      return;
    }

    await this.initializeDatabase();
    this.show_vocab = await this.doesVocabExist();

    //
    // urlpath check for subpages
    //
    for (let i = 0; i < this.urlpath.length; i++) {
      if (this.urlpath[i] === '') {
        this.urlpath.splice(i, 1);
        i--;
      }
      if (this.urlpath[i] === 'popup') {
        this.browser_active = 1;
      }
      if (this.urlpath[i] === 'lessons') {
        if (this.urlpath.length > i + 1) {
          this.app.connection.emit('popup-lessons-render-request');
        } else {
          this.app.connection.emit('popup-lessons-render-request');
        }
      }
    }
  }

  ////////////
  // render //
  ////////////
  async render() {
    if (!this.app.options.popup) {
      this.load();
    }
    if (this.app.BROWSER && document.body) {
      document.body.classList.add('popup-app');
    }

    //
    // create and render components
    //
    if (this.main == null) {
      // initialize components
      this.header = new PopupHeader(this.app, this);
      await this.header.initialize(this.app);
      this.main = new PopupMain(this.app, this);
      this.manager = new PopupLessonManager(this.app, this);
      this.lessonui = new PopupLesson(this.app, this);
      this.review = new PopupReview(this.app, this);
      this.vocab = new PopupVocab(this.app, this);
      this.hsk = new HskTests(this.app, this);

      this.addComponent(this.header);
      this.addComponent(this.main);

      //
      // chat manager can insert itself into left-sidebar if exists
      //
      this.main.ensureShell();
      for (const mod of this.app.modules.returnModulesRespondingTo('chat-manager')) {
        let cm = mod.respondTo('chat-manager');
        cm.container = '.popup-chat-host';
        cm.chat_popup_container = '.popup-chat-dock';
        cm.render_manager_to_screen = 1;
        this.addComponent(cm);
      }
    }

    await super.render();

    if (this.app.BROWSER && !this.history_bound) {
      this.history_bound = true;
      window.addEventListener('popstate', () => {
        this.urlpath = window.location.pathname.split('/').filter((part) => part !== '');
        this.routeFromLocation();
      });
    }

    this.routeFromLocation();
  }

  routeFromLocation() {
    if (this.urlpath.length >= 2) {
      if (this.urlpath[1] == 'review' || this.urlpath[1] == 'vocab') {
        this.app.connection.emit('popup-vocab-render-request');
        return;
      }
      if (this.urlpath[1] == 'testimonials') {
        this.app.connection.emit('popup-testimonials-render-request');
        return;
      }
      if (this.urlpath[1] == 'hsk') {
        this.app.connection.emit('popup-hsk-render-request');
        return;
      }
      if (this.urlpath[1] == 'lessons') {
        if (this.urlpath.length >= 4 && this.urlpath[2] && this.urlpath[3]) {
          this.openLessonPath(decodeURIComponent(this.urlpath[2]), decodeURIComponent(this.urlpath[3]));
          return;
        }
        if (this.urlpath.length > 2 && isHskCategory(decodeURIComponent(this.urlpath[2]))) {
          this.app.connection.emit('popup-hsk-render-request');
          return;
        }
        if (this.urlpath.length > 2 && this.urlpath[2]) {
          this.app.connection.emit('popup-lessons-render-request', decodeURIComponent(this.urlpath[2]));
          return;
        }
        this.app.connection.emit('popup-lessons-render-request', 'all');
        return;
      }
    }

    this.app.connection.emit('popup-home-render-request');
    if (this.header && this.header.syncNavigation) {
      this.header.syncNavigation();
    }
  }

  openLessonPath(userslug, slug) {
    let lesson = this.catalog.getBySlug(userslug, slug);
    if (lesson) {
      this.pending_lesson = null;
      this.app.connection.emit('popup-lesson-render-request', lesson.id);
      return;
    }
    this.pending_lesson = { userslug, slug };
    this.app.connection.emit('popup-lessons-render-request', userslug);
  }

  ////////////////////////////
  // fetch language content //
  ////////////////////////////
  async onPeerServiceUp(app, peer, service = {}) {
    let popup_self = this;

    //
    // override functions called by non-Saito JS
    //
    if (this.app.BROWSER == 1) {
      //
      // browser should be able to access Saito
      //
      saito_app = app;
      saito_mod = this;

      if (!this.app.options.popup) {
        this.load();
      }

      save_display_mode = function (mode = '') {
        if (mode === 'simplified') {
          if (popup_self.app.options.popup.display.simplified == 1) {
            popup_self.app.options.popup.display.simplified = 0;
            popup_self.app.options.popup.display.traditional = 1;
          } else {
            popup_self.app.options.popup.display.simplified = 1;
            popup_self.app.options.popup.display.traditional = 0;
          }
        }
        if (mode === 'traditional') {
          if (popup_self.app.options.popup.display.traditional == 1) {
            popup_self.app.options.popup.display.traditional = 0;
            popup_self.app.options.popup.display.simplified = 1;
          } else {
            popup_self.app.options.popup.display.traditional = 1;
            popup_self.app.options.popup.display.simplified = 0;
          }
        }
        if (mode === 'pinyin') {
          if (popup_self.app.options.popup.display.pinyin == 1) {
            popup_self.app.options.popup.display.pinyin = 0;
          } else {
            popup_self.app.options.popup.display.pinyin = 1;
          }
        }
        if (mode === 'english') {
          if (popup_self.app.options.popup.display.english == 1) {
            popup_self.app.options.popup.display.english = 0;
          } else {
            popup_self.app.options.popup.display.english = 1;
          }
        }

        popup_self.save();
      };

      save_vocab_mode = function (mode = '') {
        if (mode === 'field1') {
          if (popup_self.app.options.popup.vocab.field1 == 1) {
            popup_self.app.options.popup.vocab.field1 = 0;
          } else {
            popup_self.app.options.popup.vocab.field1 = 1;
          }
        }
        if (mode === 'field2') {
          if (popup_self.app.options.popup.vocab.field2 == 1) {
            popup_self.app.options.popup.vocab.field2 = 0;
          } else {
            popup_self.app.options.popup.vocab.field2 = 1;
          }
        }
        if (mode === 'field3') {
          if (popup_self.app.options.popup.vocab.field3 == 1) {
            popup_self.app.options.popup.vocab.field3 = 0;
          } else {
            popup_self.app.options.popup.vocab.field3 = 1;
          }
        }
        if (mode === 'field4') {
          if (popup_self.app.options.popup.vocab.field4 == 1) {
            popup_self.app.options.popup.vocab.field4 = 0;
          } else {
            popup_self.app.options.popup.vocab.field4 = 1;
          }
        }
        if (mode === 'field5') {
          if (popup_self.app.options.popup.vocab.field5 == 1) {
            popup_self.app.options.popup.vocab.field5 = 0;
          } else {
            popup_self.app.options.popup.vocab.field5 = 1;
          }
        }
        popup_self.save();
      };

      add_to_vocab = function (
        field1 = '',
        field2 = '',
        field3 = '',
        field4 = '',
        field5 = '',
        label = '',
        lessonId = ''
      ) {
        if (field1 === 'unknown') {
          field1 = '';
        }
        if (field2 === 'unknown') {
          field2 = '';
        }
        if (field3 === 'unknown') {
          field3 = '';
        }
        if (field4 === 'unknown') {
          field4 = '';
        }
        if (field5 === 'unknown') {
          field5 = '';
        }

        let lessonTitle = label;
        let savedLessonId = lessonId;
        if (popup_self.lesson) {
          if (!lessonTitle && popup_self.lesson.title) {
            lessonTitle = popup_self.lesson.title;
          }
          if (!savedLessonId && popup_self.lesson.id) {
            savedLessonId = popup_self.lesson.id;
          }
        }

        return popup_self.addVocab(
          field1,
          field2,
          field3,
          field4,
          field5,
          lessonTitle,
          savedLessonId
        );
      };
    }

    //
    // avoid network overhead if in other apps
    //
    if (!this.browser_active) {
      return;
    }

    //
    // load available lessons / media
    //
    if (service.service === 'popup') {
      let should_push = true;
      for (let i = 0; i < this.peers.length; i++) {
        if (this.peers[i].publicKey == peer.publicKey) {
          // refresh / overwrite reference to peer
          this.peers[i] = peer;
          should_push = false;
        }
      }
      if (should_push) {
        this.peers.push(peer);
      }

      this.catalog.load(peer, () => {
        let opened_pending = false;
        if (this.pending_lesson) {
          let pending = this.catalog.getBySlug(
            this.pending_lesson.userslug,
            this.pending_lesson.slug
          );
          if (pending) {
            this.pending_lesson = null;
            opened_pending = true;
            this.app.connection.emit('popup-lesson-render-request', pending.id);
          }
        }
        const lessonCount = document.querySelector('.popup-home-lesson-count');
        if (lessonCount) {
          lessonCount.textContent = String(this.catalog.getAll().length);
        }
        if (!opened_pending && this.manager && this.manager.waiting_to_display == true) {
          this.manager.render(this.manager.level);
        }
        if (this.hsk && this.hsk.waiting) {
          this.hsk.render();
        }
      });
    }
  }

  async handlePeerTransaction(app, tx = null, peer, mycallback = null) {
    if (!tx) {
      return 0;
    }

    let message;
    try {
      message = tx.returnMessage();
    } catch (err) {
      return 0;
    }

    const request = message?.request;
    if (typeof request !== 'string' || !request.startsWith('popup:')) {
      return 0;
    }

    const respond = (result) => {
      if (typeof mycallback === 'function') {
        mycallback(result);
      }
      return 1;
    };
    const invalid = () => respond({ err: 'Invalid Popup request' });

    if (
      request !== 'popup: fetch catalog' &&
      request !== 'popup: fetch lesson sentences' &&
      request !== 'popup: fetch lesson words' &&
      request !== 'popup: fetch lesson questions'
    ) {
      return invalid();
    }

    if (this.app.BROWSER) {
      return respond({ err: 'Popup data is unavailable' });
    }

    const data = message.data;
    const hasExactFields = (fields) =>
      data &&
      typeof data === 'object' &&
      !Array.isArray(data) &&
      Object.keys(data).length === fields.length &&
      fields.every((field) => Object.prototype.hasOwnProperty.call(data, field));

    if (request === 'popup: fetch catalog') {
      if (!hasExactFields([])) {
        return invalid();
      }
    } else if (!hasExactFields(['lessonId']) ||
      typeof data.lessonId !== 'number' ||
      !Number.isSafeInteger(data.lessonId) ||
      data.lessonId < 1) {
      return invalid();
    }

    try {
      let rows;
      if (request === 'popup: fetch catalog') {
        rows = await this.database.fetchCatalog();
      } else if (request === 'popup: fetch lesson sentences') {
        rows = await this.database.fetchLessonSentences(data.lessonId);
      } else if (request === 'popup: fetch lesson words') {
        rows = await this.database.fetchLessonWords(data.lessonId);
      } else {
        rows = await this.database.fetchLessonQuestions(data.lessonId);
      }
      return respond({ err: '', rows });
    } catch (err) {
      console.error('Popup database request failed');
      return respond({ err: 'Popup data is unavailable' });
    }
  }

  //////////////////////
  // Lesson Functions //
  //////////////////////
  loadLessonSentences(lesson, mycallback) {
    if (!lesson) {
      return;
    }
    if (this.peers.length == 0) {
      return;
    }
    let peer = this.peers[0];

    //
    // sentences
    //
    this.app.network.sendRequestAsTransaction(
      'popup: fetch lesson sentences',
      { lessonId: lesson.id },
      async (res) => {
        if (Array.isArray(res?.rows)) {
          this.lesson.sentences = res.rows;
          mycallback();
        }
      },
      peer.publicKey
    );
  }
  loadLessonWords(lesson, mycallback) {
    if (!lesson) {
      return;
    }
    if (this.peers.length == 0) {
      return;
    }
    let peer = this.peers[0];

    //
    // words
    //
    this.app.network.sendRequestAsTransaction(
      'popup: fetch lesson words',
      { lessonId: lesson.id },
      async (res2) => {
        if (Array.isArray(res2?.rows)) {
          this.lesson.words = res2.rows;
          mycallback();
        }
      },
      peer.publicKey
    );
  }

  loadLessonQuestions(lesson, mycallback) {
    if (!lesson) {
      return;
    }
    if (this.peers.length == 0) {
      return;
    }
    let peer = this.peers[0];

    //
    // questions
    //
    this.app.network.sendRequestAsTransaction(
      'popup: fetch lesson questions',
      { lessonId: lesson.id },
      async (res3) => {
        if (Array.isArray(res3?.rows)) {
          this.lesson.questions = res3.rows;
          mycallback();
        }
      },
      peer.publicKey
    );
  }

  loadQuestions(lessonId) {
    const id = Number(lessonId);
    if (!Number.isFinite(id) || this.peers.length === 0) {
      return Promise.resolve([]);
    }
    const peer = this.peers[0];
    return new Promise((resolve) => {
      this.app.network.sendRequestAsTransaction(
        'popup: fetch lesson questions',
        { lessonId: id },
        (res) => {
          resolve(Array.isArray(res?.rows) ? res.rows : []);
        },
        peer.publicKey
      );
    });
  }

  ///////////////////////
  // network functions //
  ///////////////////////
  async onConfirmation(blk, tx, conf) {
    let txmsg = tx.returnMessage();

    if (conf == 0) {
      console.log('%%');
      console.log('NEW TRANSACTION RECEIVED!');
      console.log('txmsg: ' + JSON.stringify(txmsg));
    }
  }

  load() {
    if (!this.app.BROWSER) {
      return;
    }

    if (!this.app.options.popup) {
      this.app.options.popup = {};
    }
    if (!this.app.options.popup.vocab) {
      this.app.options.popup.vocab = {};
      this.app.options.popup.vocab.field1 = 1;
      this.app.options.popup.vocab.field2 = 1;
      this.app.options.popup.vocab.field3 = 1;
      this.app.options.popup.vocab.field4 = 1;
      this.app.options.popup.vocab.field5 = 0;
    }
    if (!this.app.options.popup.display) {
      this.app.options.popup.display = {};
      this.app.options.popup.display.simplified = 1;
      this.app.options.popup.display.traditional = 0;
      this.app.options.popup.display.pinyin = 1;
      this.app.options.popup.display.english = 1;
      this.app.options.popup.display.part_of_speech = 0;
    }
    if (!this.app.options.popup.review) {
      this.app.options.popup.review = {};
      this.app.options.popup.review.enable = 1;
    }
    if (!this.app.options.popup.vocab_list) {
      this.app.options.popup.vocab_list = {
        simplified: 1,
        traditional: 0,
        pinyin: 1,
        english: 1,
        pos: 0,
        srs_rank: 0,
        times_correct: 0,
        times_incorrect: 0,
        last_studied: 0
      };
    }
  }

  updatePreference(field1, value1) {
    if (!this.app.options.popup) {
      this.load();
    }

    if (field1 == 'display') {
      if (value1 == 'simplified') {
        this.app.options.popup.display.simplified = 1;
      }
      if (value1 == 'traditional') {
        this.app.options.popup.display.traditional = 1;
      }
      if (value1 == 'pinyin') {
        this.app.options.popup.display.pinyin = 1;
      }
      if (value1 == 'english') {
        this.app.options.popup.display.english = 1;
      }
      if (value1 == 'part-of-speech') {
        this.app.options.popup.display.part_of_speech = 1;
      }
    }

    return 1;
  }

  save() {
    if (!this.app.options?.popup) {
      this.app.options.popup = {};
      this.app.options.popup.display = {};
      this.app.options.popup.display.simplified = 1;
      this.app.options.popup.display.traditional = 1;
      this.app.options.popup.display.pinyin = 1;
      this.app.options.popup.display.english = 1;
      this.app.options.popup.display.part_of_speech = 1;
      this.app.options.popup.review = {};
      this.app.options.popup.review.enable = 1;
    }

    this.app.storage.saveOptions();
  }

  async doesVocabExist() {
    try {
      const transaction = this.localDB.transaction(['vocabulary'], 'readonly');
      const objectStore = transaction.objectStore('vocabulary');
      const request = objectStore.count();

      const count = await new Promise((resolve, reject) => {
        request.onsuccess = (event) => resolve(event.target.result);
        request.onerror = (event) => reject(event.target.error);
      });

      return count > 0; // Return true or false based on the count
    } catch (err) {
      return false;
    }

    return false;
  }

  async ensureIntroductoryVocabulary() {
    if (!this.app.options.popup) {
      this.app.options.popup = {};
    }
    const records = (await this.returnAllVocabulary()) || [];
    if (records.length > 0) {
      if (!this.app.options.popup.vocab_intro_seeded) {
        this.app.options.popup.vocab_intro_seeded = 1;
        this.save();
      }
      return false;
    }
    if (this.app.options.popup.vocab_intro_seeded) {
      return false;
    }
    await this.addVocab('你好', '你好', 'nǐ hǎo', 'hello', '', '', 0);
    this.app.options.popup.vocab_intro_seeded = 1;
    this.save();
    return true;
  }

  async addVocab(
    field1 = '',
    field2 = '',
    field3 = '',
    field4 = '',
    field5 = '',
    label = '',
    lesson_id = ''
  ) {
    let obj = {};
    obj.field1 = field1 || '';
    obj.field2 = field2 || '';
    obj.field3 = field3 || '';
    obj.field4 = field4 || '';
    obj.field5 = field5 || '';
    obj.lesson_id = lesson_id || 0;
    obj.label = label || '';
    obj.audio_source = '';
    obj.audio_translation = '';
    obj.display_order = 0;
    obj.created_at = new Date().getTime();
    obj.updated_at = new Date().getTime();
    obj.last_correct = 0;
    obj.times_studied = 0;
    obj.times_correct = 0;
    obj.times_incorrect = 0;
    obj.srs_rank = 0;
    obj.last_studied = 0;

    const transaction = this.localDB.transaction(['vocabulary'], 'readwrite');
    const objectStore = transaction.objectStore('vocabulary');

    return new Promise((resolve, reject) => {
      const request = objectStore.add(obj);

      request.onsuccess = () => {
        resolve(request.result);
      };

      request.onerror = (event) => {
        const error = event.target.error;
        if (error && error.name === 'ConstraintError') {
          reject(new Error('That pinyin or English translation is already saved'));
        } else {
          reject(error || new Error('Could not add vocabulary'));
        }
      };
    });
  }

  async deleteVocabulary(ids) {
    const keys = (ids || []).map((id) => Number(id)).filter((id) => Number.isFinite(id));
    if (!keys.length || !this.localDB) {
      return 0;
    }

    return new Promise((resolve, reject) => {
      const transaction = this.localDB.transaction(['vocabulary'], 'readwrite');
      const objectStore = transaction.objectStore('vocabulary');
      keys.forEach((id) => {
        objectStore.delete(id);
      });
      transaction.oncomplete = () => resolve(keys.length);
      transaction.onerror = (event) => reject(event.target.error);
      transaction.onabort = (event) => reject(event.target.error);
    });
  }

  async returnVocab(offset = 0, limit = 10) {
    if (!this.browser_active) {
      return;
    }
    if (!this.app.BROWSER) {
      return [];
    }

    return new Promise((resolve, reject) => {
      const transaction = this.localDB.transaction(['vocabulary'], 'readonly');
      const objectStore = transaction.objectStore('vocabulary');

      const request = objectStore.openCursor();
      const allEntries = [];
      let index = 0;

      request.onsuccess = (event) => {
        const cursor = event.target.result;

        if (cursor) {
          if (index >= offset && allEntries.length < limit) {
            allEntries.push(cursor.value);
          }
          index++;
          cursor.continue();
        } else {
          console.log('Fetched vocabulary entries:', allEntries);
          resolve(allEntries);
        }
      };

      request.onerror = (event) => {
        console.error('Error fetching vocabulary entries:', event.target.error);
        reject(event.target.error);
      };
    });
  }

  async returnAllVocabulary() {
    if (!this.app.BROWSER || !this.localDB) {
      return [];
    }

    return new Promise((resolve, reject) => {
      const transaction = this.localDB.transaction(['vocabulary'], 'readonly');
      const objectStore = transaction.objectStore('vocabulary');
      const request = objectStore.openCursor();
      const allEntries = [];

      request.onsuccess = (event) => {
        const cursor = event.target.result;
        if (cursor) {
          allEntries.push(cursor.value);
          cursor.continue();
        } else {
          resolve(allEntries);
        }
      };

      request.onerror = (event) => {
        reject(event.target.error);
      };
    });
  }

  async loadQuestion() {
    const ReviewSession = require('./lib/review-session');
    const session = new ReviewSession(this.app, this);
    await session.prepare();
    const next = session.selectQuestion();
    if (!next) {
      return null;
    }
    const choices = next.model.choices;
    return {
      lesson_id: next.word.lessonId,
      word_id: next.word.id,
      question_type: next.format.id,
      question: next.model.prompt,
      english: next.word.english,
      pinyin: next.word.pinyin,
      language: 'chinese',
      option1: choices[0] || '',
      option2: choices[1] || '',
      option3: choices[2] || '',
      option4: choices[3] || '',
      correct: 'option' + (next.model.correctIndex + 1),
      answer: choices[next.model.correctIndex] || '',
      hint: '',
      source_audio_url: ''
    };
  }

  async saveAnswer(obj) {
    return new Promise((resolve, reject) => {
      // Open a transaction to the 'vocabulary' object store in readwrite mode
      const transaction = this.localDB.transaction(['vocabulary'], 'readwrite');
      const objectStore = transaction.objectStore('vocabulary');

      if (!obj) {
        return;
      }
      if (!obj.wid) {
        return;
      }

      //	{
      //                wid: wid,
      //                lid: lid,
      //                last_question_data: last_question_data,
      //                requested_wid: requested_wid,
      //                source: source,
      //                correct: answered_correctly
      //	}

      const request = objectStore.get(obj.wid);

      request.onsuccess = (event) => {
        const word = event.target.result;

        if (word) {
          word.updated_at = new Date().getTime(); // Update the timestamp

          if (Number(obj.correct) === 1) {
            word.last_studied = new Date().getTime();
            word.last_correct = word.last_studied;
            word.times_studied++;
            word.times_correct++;
            word.srs_rank++;
          } else {
            word.last_studied = new Date().getTime();
            word.times_studied++;
            word.times_incorrect++;
            word.srs_rank = 0;
          }

          // Put the updated word back into the database
          const updateRequest = objectStore.put(word);

          updateRequest.onsuccess = () => {
            console.log('Vocabulary updated successfully:', word);
            resolve(word); // Resolve with the updated word
          };

          updateRequest.onerror = (updateError) => {
            console.error('Error updating vocabulary:', updateError.target.error);
            reject(updateError.target.error); // Reject if there's an error updating
          };
        } else {
          console.error('No word found with the provided ID');
          reject(new Error('No word found with the provided ID')); // Reject if the word doesn't exist
        }
      };

      request.onerror = (event) => {
        console.error('Error retrieving word:', event.target.error);
        reject(event.target.error); // Reject if there's an error retrieving the word
      };
    });
  }

  webServer(app, expressapp, express) {
    let webdir = `${__dirname}/../../mods/${this.dirname}/web`;
    let popup_self = this;

    expressapp.get('/' + encodeURI(this.returnSlug() + '/review'), async function (req, res) {
      let html = PopupHome(app, popup_self, app.build_number);
      if (!res.finished) {
        res.setHeader('Content-type', 'text/html');
        res.charset = 'UTF-8';
        return res.send(html);
      }
      return;
    });

    expressapp.get('/' + encodeURI(this.returnSlug() + '/review/*'), async function (req, res) {
      let html = PopupHome(app, popup_self, app.build_number);
      if (!res.finished) {
        res.setHeader('Content-type', 'text/html');
        res.charset = 'UTF-8';
        return res.send(html);
      }
      return;
    });

    expressapp.get('/' + encodeURI(this.returnSlug() + '/testimonials'), async function (req, res) {
      let html = PopupHome(app, popup_self, app.build_number);
      if (!res.finished) {
        res.setHeader('Content-type', 'text/html');
        res.charset = 'UTF-8';
        return res.send(html);
      }
      return;
    });

    expressapp.get('/' + encodeURI(this.returnSlug() + '/hsk'), async function (req, res) {
      let html = PopupHome(app, popup_self, app.build_number);
      if (!res.finished) {
        res.setHeader('Content-type', 'text/html');
        res.charset = 'UTF-8';
        return res.send(html);
      }
      return;
    });

    expressapp.get('/' + encodeURI(this.returnSlug() + '/lessons'), async function (req, res) {
      let html = PopupHome(app, popup_self, app.build_number);
      if (!res.finished) {
        res.setHeader('Content-type', 'text/html');
        res.charset = 'UTF-8';
        return res.send(html);
      }
      return;
    });

    expressapp.get('/' + encodeURI(this.returnSlug() + '/lessons/*'), async function (req, res) {
      let html = PopupHome(app, popup_self, app.build_number);
      if (!res.finished) {
        res.setHeader('Content-type', 'text/html');
        res.charset = 'UTF-8';
        return res.send(html);
      }
      return;
    });

    expressapp.use('/' + encodeURI(this.returnSlug()), express.static(webdir));
  }

  /*

        webServer(app, expressapp, express) {

                let webdir = `${__dirname}/../../mods/${this.dirname}/web`;
                let popup_self = this;

                expressapp.get('/' + encodeURI(this.returnSlug() + '/lessons'), async function (req, res) {
                        let html = PopupHome(app, popup_self, app.build_number);
                        if (!res.finished) {
                                res.setHeader('Content-type', 'text/html');
                                res.charset = 'UTF-8';
                                return res.send(html);
                        }
                        return;
                });

                expressapp.get('/' + encodeURI(this.returnSlug() + '/lessons/*'), async function (req, res) {
                        let html = PopupHome(app, popup_self, app.build_number);
                        if (!res.finished) {
                                res.setHeader('Content-type', 'text/html');
                                res.charset = 'UTF-8';
                                return res.send(html);
                        }
                        return;
                });

    		expressapp.use('/' + encodeURI(this.returnSlug()), express.static(webdir));
	}

*/
}

module.exports = Popup;
