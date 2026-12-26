// 책, 페이지, 수업의 상태를 들고 있고 Gemini 작업을 한 번에 하나씩 한다.
import * as store from './store.js';
import { askJson, ApiError, READER, TEACHER } from './api.js';
import { PAGE_PROMPT, PAGE_SCHEMA, lessonPrompt, LESSON_SCHEMA, checkPrompt, CHECK_SCHEMA, lessonAsText } from './prompts.js';
import {
  normalizePage, cutTail, joinTail, fillUnreadable, sectionText, checkLesson, applyEdits, findPhrase,
  quotaDay, usedToday, sectionsLeft, DAILY_LIMIT, PER_SECTION,
} from './core.js';

export const state = { settings: {}, books: [], pages: [], cards: [], jobs: {} };
const listeners = new Set();
export const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const changed = () => listeners.forEach((fn) => fn());
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// ---------- 불러오기와 저장 ----------

export async function load() {
  await store.open();
  state.settings = (await store.get('settings')) || {};
  state.books = await store.list('book:');
  await loadBook();
  navigator.storage?.persist?.().catch(() => {});
}

async function loadBook() {
  const id = book()?.id;
  state.pages = id ? (await store.list(`page:${id}:`)).sort((a, b) => a.order - b.order) : [];
  state.cards = id ? await store.list(`card:${id}:`) : [];
  state.jobs = {};
}

export const book = () => state.books.find((b) => b.id === state.settings.bookId) || state.books[0] || null;
export const page = (id) => state.pages.find((p) => p.id === id) || null;

export async function saveSettings(patch) {
  state.settings = { ...state.settings, ...patch };
  await store.put('settings', state.settings);
  changed();
}

export async function addBook(title, author) {
  const b = { id: uid(), title, author, createdAt: Date.now(), current: null };
  state.books.push(b);
  await store.put(`book:${b.id}`, b);
  await selectBook(b.id);
}

export async function selectBook(id) {
  await saveSettings({ bookId: id });
  await loadBook();
  changed();
}

export async function saveBook(patch) {
  const b = book();
  Object.assign(b, patch);
  await store.put(`book:${b.id}`, b);
  changed();
}

const savePage = (p) => store.put(`page:${p.bookId}:${p.id}`, p);
const saveCard = (c) => store.put(`card:${c.bookId}:${c.id}`, c);

// ---------- 하루 요청 수 ----------

const used = () => usedToday(state.settings.usage);
export const left = () => sectionsLeft(state.settings.usage);
const setUsed = (count) => saveSettings({ usage: { day: quotaDay(), count } });

async function askTeacher(parts, schema, onRetry) {
  try {
    return await askJson({
      key: state.settings.key,
      model: TEACHER,
      parts,
      schema,
      onSent: () => setUsed(used() + 1),
      onRetry: (kind) => {
        if (used() >= DAILY_LIMIT) throw new ApiError('day');
        onRetry(kind);
      },
    });
  } catch (e) {
    if (e.kind === 'day') await setUsed(DAILY_LIMIT);
    throw e;
  }
}

// ---------- 페이지 ----------

export async function addPage(photo) {
  const b = book();
  const order = state.pages.length ? state.pages.at(-1).order + 1 : 1;
  const p = { id: uid(), bookId: b.id, order, status: 'new', photo, sentences: [], sections: [], createdAt: Date.now() };
  state.pages.push(p);
  await savePage(p);
  readPage(p.id);
  return p.id;
}

export async function removePage(id) {
  const p = page(id);
  state.pages = state.pages.filter((x) => x.id !== id);
  await store.del(`page:${p.bookId}:${id}`);
  changed();
}

export async function readPage(id) {
  const p = page(id);
  if (!p || p.status !== 'new' || state.jobs[id]?.busy) return;
  state.jobs[id] = { busy: true };
  changed();
  try {
    await awake(async () => {
      const raw = await askJson({
        key: state.settings.key,
        model: READER,
        schema: PAGE_SCHEMA,
        parts: [{ inlineData: { mimeType: p.photo.type || 'image/jpeg', data: await base64(p.photo) } }, { text: PAGE_PROMPT }],
        onRetry: (kind) => { state.jobs[id] = { busy: true, retry: kind }; changed(); },
      });
      const n = normalizePage(raw);
      if (!n) throw new ApiError('bad', '본문이 없음');
      Object.assign(p, n, { status: 'draft' });
      await savePage(p);
    });
    delete state.jobs[id];
  } catch (e) {
    state.jobs[id] = { error: e.kind || 'bad' };
    if (!e.kind) console.error(e);
  }
  changed();
}

// 확인을 마친 본문을 확정한다. 이때부터 문장과 구간은 바뀌지 않는다.
export async function confirmPage(id, words, sentences) {
  const p = page(id);
  const prev = state.pages[state.pages.indexOf(p) - 1];
  let next = { ...p, sentences: fillUnreadable(sentences || p.sentences, words) };
  next = cutTail(joinTail(prev?.tail, next));
  delete next.photo; // 사진은 본문을 확정하면 지운다.
  next.sections = next.sections.map((s) => ({ from: s.from, to: s.to, done: false }));
  next.status = 'ready';
  Object.assign(p, next);
  delete p.photo;
  await savePage(p);
  if (!book().current || !nextUp()) await saveBook({ current: { page: p.id, sec: 0 } });
  changed();
  prepareAhead();
}

// ---------- 위치 ----------

export function after(pageId, sec) {
  const p = page(pageId);
  if (p && sec + 1 < p.sections.length) return { page: pageId, sec: sec + 1 };
  const q = state.pages.slice(state.pages.indexOf(p) + 1).find((x) => x.status === 'ready');
  return q ? { page: q.id, sec: 0 } : null;
}

// 지금 읽을 구간. 모두 읽었으면 null.
export function nextUp() {
  let at = book()?.current;
  while (at && page(at.page)?.sections[at.sec]?.done) at = after(at.page, at.sec);
  return at && page(at.page)?.sections[at.sec] ? at : null;
}

const sectionKey = (pageId, sec) => `${pageId}/${sec}`;
export const job = (pageId, sec) => state.jobs[sec === undefined ? pageId : sectionKey(pageId, sec)] || null;

// ---------- 수업 준비 ----------

const queue = [];
let working = false;

// 지금 구간과 다음 구간만 만든다. retry면 전에 실패한 구간도 다시 만든다.
export function prepareAhead(retry = false) {
  const now = nextUp();
  if (!now) return;
  const soon = after(now.page, now.sec);
  for (const at of [now, soon]) if (at) prepare(at.page, at.sec, retry);
}

export function prepare(pageId, sec, retry = false) {
  const s = page(pageId)?.sections[sec];
  const k = sectionKey(pageId, sec);
  if (!s || s.lesson || !state.settings.key) return;
  if (state.jobs[k]?.busy || (state.jobs[k]?.error && !retry)) return;
  state.jobs[k] = { busy: true, step: 'wait' };
  queue.push([pageId, sec]);
  changed();
  work();
}

async function work() {
  if (working) return;
  working = true;
  await awake(async () => {
    while (queue.length) await makeLesson(...queue.shift());
  });
  working = false;
}

async function makeLesson(pageId, sec) {
  const p = page(pageId);
  const k = sectionKey(pageId, sec);
  if (!p) return;
  const s = p.sections[sec];
  const step = (name, retry) => { state.jobs[k] = { busy: true, step: name, retry }; changed(); };
  try {
    const needed = s.draft ? 1 : PER_SECTION;
    if (used() + needed > DAILY_LIMIT) throw new ApiError('day');
    const section = sectionText(p, sec);
    if (!s.draft) {
      step('write');
      const raw = await askTeacher([{ text: lessonPrompt({ ...context(p, sec), section }) }], LESSON_SCHEMA, (r) => step('write', r));
      const lesson = checkLesson(raw);
      if (!lesson) throw new ApiError('bad', '수업 형식이 다름');
      s.draft = lesson;
      await savePage(p);
    }
    step('check');
    const { edits } = await askTeacher([{ text: checkPrompt({ section, lesson: lessonAsText(s.draft) }) }], CHECK_SCHEMA, (r) => step('check', r));
    const out = applyEdits(s.draft, edits);
    s.lesson = out.lesson;
    s.edits = { applied: out.applied, skipped: out.skipped };
    delete s.draft;
    await savePage(p);
    delete state.jobs[k];
  } catch (e) {
    state.jobs[k] = { error: e.kind || 'bad' };
    if (!e.kind) console.error(e);
  }
  changed();
}

// 이 페이지의 줄거리는 넣지 않는다. 아직 읽지 않은 뒤 내용이 들어 있기 때문이다.
function context(p, sec) {
  const at = state.pages.indexOf(p);
  const story = state.pages.slice(Math.max(0, at - 5), at).map((x) => x.summary).filter(Boolean).join('\n');
  const before = p.sections.slice(0, sec).map((_, i) => sectionText(p, i)).join('\n');
  const learned = [];
  for (const q of state.pages.slice(0, at + 1)) {
    q.sections.forEach((s, i) => { if (q !== p || i < sec) for (const r of s.lesson?.review || []) learned.push(r.phrase); });
  }
  return { story, before, learned: learned.slice(-40).join(', ') };
}

// 화면으로 돌아왔을 때 끊긴 작업을 잇는다.
export function resume() {
  for (const [k, j] of Object.entries(state.jobs)) {
    if (j.error === 'offline' || (j.error === 'day' && left() > 0)) delete state.jobs[k];
  }
  for (const p of state.pages) if (p.status === 'new') readPage(p.id);
  prepareAhead();
}

// ---------- 배운 기록 ----------

export async function openedKorean(pageId, sec, index) {
  const p = page(pageId);
  const s = p.sections[sec];
  if (s.opened?.includes(index)) return;
  s.opened = [...(s.opened || []), index];
  await savePage(p);
}

export async function finish(pageId, sec) {
  const p = page(pageId);
  const s = p.sections[sec];
  if (!s.done) {
    s.done = true;
    await savePage(p);
    const sentences = p.sentences.slice(s.from, s.to + 1);
    for (const r of s.lesson.review) {
      const where = findPhrase(sentences, r.phrase);
      if (!where) continue;
      const index = s.lesson.expressions.findIndex((e) => findPhrase([{ text: e.text }], r.phrase));
      const c = {
        id: uid(), bookId: p.bookId, page: pageId, sec, ...where, en: r.en, ko: r.ko,
        koOpened: (s.opened || []).includes(index), again: false, seen: 0, lastAt: 0, createdAt: Date.now(),
      };
      state.cards.push(c);
      await saveCard(c);
    }
    const next = nextUp();
    if (next) await saveBook({ current: next });
  }
  prepareAhead(true);
  changed();
}

export async function answerCard(card, again) {
  Object.assign(card, { again, seen: card.seen + 1, lastAt: Date.now() });
  await saveCard(card);
}

// ---------- 백업 ----------

export async function backup() {
  const all = [...state.books.map((b) => [`book:${b.id}`, b])];
  for (const v of await store.list('page:')) { const { photo, ...rest } = v; if (v.status !== 'new') all.push([`page:${v.bookId}:${v.id}`, rest]); }
  for (const v of await store.list('card:')) all.push([`card:${v.bookId}:${v.id}`, v]);
  return JSON.stringify({ app: 'slow-reading', version: 1, savedAt: new Date().toISOString(), entries: all });
}

export async function restore(text) {
  let data;
  try { data = JSON.parse(text); } catch { data = null; }
  const ok = data?.app === 'slow-reading' && Array.isArray(data.entries)
    && data.entries.every((e) => Array.isArray(e) && /^(book|page|card):/.test(e[0]) && e[1] && typeof e[1] === 'object');
  if (!ok) throw new Error('slow-reading 백업 파일이 아니에요.');
  await store.putAll(data.entries);
  state.books = await store.list('book:');
  await loadBook();
  changed();
}

// ---------- 도구 ----------

async function awake(fn) {
  let lock;
  try { lock = await navigator.wakeLock?.request('screen'); } catch { /* 지원하지 않거나 거절됨 */ }
  try { return await fn(); } finally { lock?.release().catch(() => {}); }
}

function base64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result.slice(r.result.indexOf(',') + 1));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

// 휴대폰 사진은 크므로 긴 변을 줄여 보낸다.
export async function shrink(file, max = 2200) {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  try { await img.decode(); } catch (e) { URL.revokeObjectURL(url); throw e; }
  const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * k);
  c.height = Math.round(img.naturalHeight * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  URL.revokeObjectURL(url);
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('사진을 바꾸지 못함'))), 'image/jpeg', 0.88));
}
