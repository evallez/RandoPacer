// Saved plans in the browser (IndexedDB): courses, versions, and the plan being worked on.
// The main page and its beta copy share this database, so that saved plans survive the switch.

const DB_NAME = 'randopacer';
const DB_VERSION = 1;
let dbPromise = null;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      if (!globalThis.indexedDB) { reject(new Error('noIndexedDB')); return; }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        db.createObjectStore('courses', { keyPath: 'id' }).createIndex('hash', 'hash');
        db.createObjectStore('versions', { keyPath: 'id' }).createIndex('courseId', 'courseId');
        db.createObjectStore('state');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('blocked'));
    });
    dbPromise.catch(() => { dbPromise = null; });
  }
  return dbPromise;
}

function done(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('abort'));
  });
}

function result(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function readAll(store) {
  const db = await open();
  return result(db.transaction(store).objectStore(store).getAll());
}

export const allCourses = () => readAll('courses');
export const allVersions = () => readAll('versions');

export async function get(store, key) {
  const db = await open();
  return result(db.transaction(store).objectStore(store).get(key));
}

/** Writes courses and versions in one go. */
export async function put({ courses = [], versions = [] }) {
  const db = await open();
  const tx = db.transaction(['courses', 'versions'], 'readwrite');
  for (const c of courses) tx.objectStore('courses').put(c);
  for (const v of versions) tx.objectStore('versions').put(v);
  return done(tx);
}

export async function deleteVersion(id) {
  const db = await open();
  const tx = db.transaction('versions', 'readwrite');
  tx.objectStore('versions').delete(id);
  return done(tx);
}

/** Deletes a course and all its versions. */
export async function deleteCourse(id) {
  const db = await open();
  const tx = db.transaction(['courses', 'versions'], 'readwrite');
  tx.objectStore('courses').delete(id);
  const versions = tx.objectStore('versions');
  const keys = await result(versions.index('courseId').getAllKeys(id));
  for (const k of keys) versions.delete(k);
  return done(tx);
}

export async function getState(key) {
  return get('state', key);
}

export async function setState(key, value) {
  const db = await open();
  const tx = db.transaction('state', 'readwrite');
  tx.objectStore('state').put(value, key);
  return done(tx);
}

/** Asks the browser not to clear saved plans when space runs low (it may say no). */
export function keep() {
  try { navigator.storage?.persist?.(); } catch { /* ignore */ }
}
