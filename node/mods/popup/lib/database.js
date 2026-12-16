const DATABASE_NAME = 'popup';
const MAX_CATALOG_ROWS = 2000;
const MAX_LESSON_ROWS = 1000;

const CATALOG_SQL = `
  SELECT id, title, content, slug, photo, username, userslug, pubdate
    FROM lessons
   ORDER BY pubdate DESC
   LIMIT ${MAX_CATALOG_ROWS}
`;

class PopupDatabase {
  constructor(app) {
    this.app = app;
  }

  async connection() {
    const storage = this.app?.storage;
    const filesystem = storage?.returnFileSystem?.();
    const path = storage?.returnPath?.();
    const dataDir = storage?.database_dir ?? storage?.data_dir;

    if (!filesystem || !path || !dataDir || typeof storage.returnDatabaseByName !== 'function') {
      throw new Error('Popup database storage is unavailable');
    }

    const filename = path.join(dataDir, `${DATABASE_NAME}.sq3`);
    try {
      if (!filesystem.existsSync(filename) || !filesystem.statSync(filename).isFile()) {
        throw new Error('Popup database file is unavailable');
      }
    } catch (err) {
      throw new Error('Popup database file is unavailable');
    }

    const db = await storage.returnDatabaseByName(DATABASE_NAME);
    if (!db) {
      throw new Error('Popup database is unavailable');
    }

    // The supplied Popup database is read-only application data. Keep the
    // cached connection in query-only mode so future code cannot write to it.
    await db.exec('PRAGMA query_only = ON');
    return db;
  }

  async fetchCatalog() {
    const db = await this.connection();
    return db.all(CATALOG_SQL, {});
  }

  async fetchLessonSentences(lessonId) {
    this.validateLessonId(lessonId);
    const db = await this.connection();
    return db.all(
      `SELECT id, speaker_text, sentence_text, sentence_translation
         FROM sentences
        WHERE lesson_id = $lesson_id
        ORDER BY display_order ASC
        LIMIT ${MAX_LESSON_ROWS}`,
      { $lesson_id: lessonId }
    );
  }

  async fetchLessonWords(lessonId) {
    this.validateLessonId(lessonId);
    const db = await this.connection();
    return db.all(
      `SELECT id, field1, field2, field3, field4, field5, audio_source
         FROM words
        WHERE lesson_id = $lesson_id
        ORDER BY display_order ASC
        LIMIT ${MAX_LESSON_ROWS}`,
      { $lesson_id: lessonId }
    );
  }

  async fetchLessonQuestions(lessonId) {
    this.validateLessonId(lessonId);
    const db = await this.connection();
    return db.all(
      `SELECT id, question, answer1, answer2, answer3, answer4, correct,
              audio, audio_transcript, explanation
         FROM questions
        WHERE lesson_id = $lesson_id
        ORDER BY display_order ASC
        LIMIT ${MAX_LESSON_ROWS}`,
      { $lesson_id: lessonId }
    );
  }

  validateLessonId(lessonId) {
    if (typeof lessonId !== 'number' || !Number.isSafeInteger(lessonId) || lessonId < 1) {
      throw new TypeError('Invalid lesson identifier');
    }
  }
}

PopupDatabase.DATABASE_NAME = DATABASE_NAME;
PopupDatabase.MAX_CATALOG_ROWS = MAX_CATALOG_ROWS;
PopupDatabase.MAX_LESSON_ROWS = MAX_LESSON_ROWS;

module.exports = PopupDatabase;
