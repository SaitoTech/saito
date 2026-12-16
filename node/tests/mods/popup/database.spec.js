const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const sqlite3 = require('sqlite3');
const { open } = require('sqlite');
const Module = require('node:module');

const PopupDatabase = require('../../../mods/popup/lib/database');

const popupPath = require.resolve('../../../mods/popup/popup');
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (parent?.filename === popupPath && request !== '../../lib/templates/modtemplate') {
    if (request === './lib/database') return PopupDatabase;
    if (request === './lib/catalog') return class PopupCatalog {};
    if (request === './lib/hsk-archive') return { isHskCategory: () => false };
    return class PopupDependencyStub {};
  }
  return originalLoad.call(this, request, parent, isMain);
};
const Popup = require(popupPath);
Module._load = originalLoad;

async function createFixture() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'saito-popup-db-'));
  const filename = path.join(dataDir, 'popup.sq3');
  const db = await open({ filename, driver: sqlite3.Database });
  await db.exec(`
    CREATE TABLE lessons (
      id INTEGER PRIMARY KEY, title TEXT, content TEXT, slug TEXT, photo TEXT,
      username TEXT, userslug TEXT, pubdate INTEGER
    );
    CREATE TABLE sentences (
      id INTEGER PRIMARY KEY, lesson_id INTEGER, display_order INTEGER,
      speaker_text TEXT, sentence_text TEXT, sentence_translation TEXT
    );
    CREATE TABLE words (
      id INTEGER PRIMARY KEY, lesson_id INTEGER, display_order INTEGER,
      field1 TEXT, field2 TEXT, field3 TEXT, field4 TEXT, field5 TEXT,
      audio_source TEXT
    );
    CREATE TABLE questions (
      id INTEGER PRIMARY KEY, lesson_id INTEGER, display_order INTEGER,
      question TEXT, answer1 TEXT, answer2 TEXT, answer3 TEXT, answer4 TEXT,
      correct INTEGER, audio TEXT, audio_transcript TEXT, explanation TEXT
    );
    INSERT INTO lessons VALUES (1, 'Lesson', 'Content', 'lesson', '', 'teacher', 'beginner', 1);
    INSERT INTO sentences VALUES (1, 1, 1, 'speaker', 'sentence', 'translation');
    INSERT INTO words VALUES (1, 1, 1, 'one', '二', 'èr', 'two', 'noun', 'word.mp3');
    INSERT INTO questions VALUES (1, 1, 1, 'Question?', 'A', 'B', '', '', 2, '', '', '');
  `);

  const storage = {
    data_dir: dataDir,
    returnFileSystem: () => fs,
    returnPath: () => path,
    returnDatabaseByName: async (dbname) => {
      assert.equal(dbname, 'popup');
      return db;
    }
  };

  return {
    dataDir,
    db,
    storage,
    app: { BROWSER: 0, storage },
    async close() {
      await db.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  };
}

test('Popup database reads fixed catalog and lesson projections', async () => {
  const fixture = await createFixture();
  try {
    const database = new PopupDatabase(fixture.app);
    assert.deepEqual(await database.fetchCatalog(), [
      {
        id: 1,
        title: 'Lesson',
        content: 'Content',
        slug: 'lesson',
        photo: '',
        username: 'teacher',
        userslug: 'beginner',
        pubdate: 1
      }
    ]);
    assert.deepEqual(await database.fetchLessonSentences(1), [
      { id: 1, speaker_text: 'speaker', sentence_text: 'sentence', sentence_translation: 'translation' }
    ]);
    assert.deepEqual(await database.fetchLessonWords(1), [
      {
        id: 1,
        field1: 'one',
        field2: '二',
        field3: 'èr',
        field4: 'two',
        field5: 'noun',
        audio_source: 'word.mp3'
      }
    ]);
    assert.deepEqual(await database.fetchLessonQuestions(1), [
      {
        id: 1,
        question: 'Question?',
        answer1: 'A',
        answer2: 'B',
        answer3: '',
        answer4: '',
        correct: 2,
        audio: '',
        audio_transcript: '',
        explanation: ''
      }
    ]);

    await assert.rejects(fixture.db.run("INSERT INTO lessons (id) VALUES (2)"));
  } finally {
    await fixture.close();
  }
});

test('Popup database rejects invalid IDs and never opens a missing database', async () => {
  const fixture = await createFixture();
  try {
    const database = new PopupDatabase(fixture.app);
    for (const invalid of ['1 OR 1=1', '1', 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, [], {}]) {
      await assert.rejects(database.fetchLessonSentences(invalid));
    }
  } finally {
    await fixture.close();
  }

  const missingDir = fs.mkdtempSync(path.join(os.tmpdir(), 'saito-popup-missing-'));
  let opened = false;
  const database = new PopupDatabase({
    storage: {
      data_dir: missingDir,
      returnFileSystem: () => fs,
      returnPath: () => path,
      returnDatabaseByName: async () => {
        opened = true;
        throw new Error('must not open missing file');
      }
    }
  });
  try {
    await assert.rejects(database.fetchCatalog(), /unavailable/);
    assert.equal(opened, false);
    assert.deepEqual(fs.readdirSync(missingDir), []);
  } finally {
    fs.rmSync(missingDir, { recursive: true, force: true });
  }
});

test('Popup peer handler accepts only its named, validated read operations', async () => {
  const popup = new Popup({ BROWSER: 0, storage: {}, network: {} });
  popup.database = {
    fetchCatalog: async () => [{ id: 1 }],
    fetchLessonSentences: async (id) => [{ lesson_id: id, sentence_text: 'ok' }],
    fetchLessonWords: async (id) => [{ lesson_id: id, field1: 'ok' }],
    fetchLessonQuestions: async (id) => [{ lesson_id: id, question: 'ok' }]
  };

  const call = async (request, data) => {
    let response;
    const handled = await popup.handlePeerTransaction(
      popup.app,
      { returnMessage: () => ({ request, data }) },
      { publicKey: 'peer' },
      (value) => {
        response = value;
      }
    );
    return { handled, response };
  };

  const validRequests = [
    ['popup: fetch catalog', {}, [{ id: 1 }]],
    ['popup: fetch lesson sentences', { lessonId: 1 }, [{ lesson_id: 1, sentence_text: 'ok' }]],
    ['popup: fetch lesson words', { lessonId: 1 }, [{ lesson_id: 1, field1: 'ok' }]],
    ['popup: fetch lesson questions', { lessonId: 1 }, [{ lesson_id: 1, question: 'ok' }]]
  ];
  for (const [request, data, rows] of validRequests) {
    assert.deepEqual(await call(request, data), {
      handled: 1,
      response: { err: '', rows }
    });
  }
  for (const data of [
    {},
    { lessonId: '1' },
    { lessonId: 1, dbname: '../other' },
    { lessonId: 1, table: 'lessons' },
    { lessonId: 1, sql: 'ATTACH DATABASE' },
    { lessonId: [] }
  ]) {
    assert.deepEqual(await call('popup: fetch lesson questions', data), {
      handled: 1,
      response: { err: 'Invalid Popup request' }
    });
  }
  assert.deepEqual(await call('popup: fetch random SQL', { sql: 'SELECT * FROM lessons' }), {
    handled: 1,
    response: { err: 'Invalid Popup request' }
  });
  assert.equal((await call('rawSQL', { sql: 'SELECT * FROM lessons', dbname: 'popup' })).handled, 0);
});
