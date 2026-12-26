// 화면이나 네트워크를 쓰지 않는 계산만 모은다. tests/core.test.js가 검사한다.
import { UNREADABLE } from './prompts.js';

export const DAILY_LIMIT = 20;      // Gemini Helium 무료 등급의 하루 요청 수
export const PER_SECTION = 2;       // 구간 하나: 수업 1번 + 감수 1번
const MAX_SECTION = 5;

// ---------- 본문 ----------

// 문장들을 이어 글로 만든다. 새 단락은 줄을 바꾼다.
export function joinSentences(sentences) {
  return sentences.map((s, i) => (i === 0 ? '' : s.newParagraph ? '\n' : ' ') + s.text).join('');
}

export function sectionText(page, i) {
  const s = page.sections[i];
  return joinSentences(page.sentences.slice(s.from, s.to + 1));
}

// AI가 읽은 결과를 앱에서 쓰는 모양으로 바꾼다. 구간이 어긋나면 직접 다시 나눈다.
// 문장 번호는 여기서부터 0에서 시작한다.
export function normalizePage(raw) {
  const sentences = (raw.sentences || [])
    .map((s) => ({ text: String(s.text || '').replace(/\s+/g, ' ').trim(), newParagraph: !!s.newParagraph }))
    .filter((s) => s.text);
  if (!sentences.length) return null;
  sentences[0].newParagraph = true;

  let sections = (raw.sections || []).map((s) => ({ from: s.from - 1, to: s.to - 1 }));
  const total = (raw.sentences || []).length;
  let next = 0;
  const ok = total === sentences.length && sections.length > 0
    && sections.every((s) => { const good = s.from === next && s.to >= s.from; next = s.to + 1; return good; })
    && next === sentences.length;
  if (!ok) sections = splitEvenly(0, sentences.length - 1);
  else sections = sections.flatMap((s) => (s.to - s.from + 1 > MAX_SECTION ? splitEvenly(s.from, s.to) : [s]));

  keepQuotes(sentences, sections);

  return {
    sentences,
    sections,
    startsMid: !!raw.startsMidSentence,
    endsMid: !!raw.endsMidSentence,
    summary: String(raw.summary || '').trim(),
  };
}

// 한 사람의 말이 따옴표 중간에서 두 구간으로 갈라지면 경계를 옮긴다.
// 앞 구간에 붙이거나, 안 되면 뒤 구간으로 넘긴다. 둘 다 너무 길어지면 그대로 둔다.
function keepQuotes(sentences, sections) {
  const openAfter = []; // 문장이 끝났을 때 따옴표가 열려 있는가
  let open = false;
  for (const s of sentences) {
    if (s.newParagraph) open = false;
    for (const ch of s.text) open = ch === '“' ? true : ch === '”' ? false : ch === '"' ? !open : open;
    openAfter.push(open);
  }
  const inside = (i) => !sentences[i].newParagraph && openAfter[i - 1];
  for (let i = 1; i < sections.length; i++) {
    const [a, b] = [sections[i - 1], sections[i]];
    if (!inside(b.from)) continue;
    let end = b.from;
    while (end < b.to && inside(end + 1)) end += 1;
    let start = b.from - 1;
    while (start > a.from && inside(start)) start -= 1;
    if (end < b.to && end - a.from < MAX_SECTION) { a.to = end; b.from = end + 1; }
    else if (start > a.from && b.to - start < MAX_SECTION) { a.to = start - 1; b.from = start; }
  }
}

function splitEvenly(from, to) {
  const count = to - from + 1;
  const parts = Math.ceil(count / 4);
  const out = [];
  for (let i = 0, at = from; i < parts; i++) {
    const size = Math.floor(count / parts) + (i < count % parts ? 1 : 0);
    out.push({ from: at, to: at + size - 1 });
    at += size;
  }
  return out;
}

// 페이지 끝에서 끊긴 문장은 떼어 두었다가 다음 페이지의 첫 문장 앞에 붙인다.
export function cutTail(page) {
  if (!page.endsMid || page.sentences.length < 2) return page;
  const last = page.sentences.length - 1;
  const sections = page.sections
    .map((s) => (s.to === last ? { ...s, to: last - 1 } : s))
    .filter((s) => s.to >= s.from);
  return { ...page, sentences: page.sentences.slice(0, last), sections, tail: page.sentences[last] };
}

export function joinTail(tail, page) {
  if (!tail) return page;
  const [first, ...rest] = page.sentences;
  const text = tail.text.endsWith('-') ? tail.text.slice(0, -1) + first.text : `${tail.text} ${first.text}`;
  return { ...page, sentences: [{ text, newParagraph: tail.newParagraph }, ...rest] };
}

// 못 읽은 곳의 수
export function countUnreadable(sentences) {
  return sentences.reduce((n, s) => n + s.text.split(UNREADABLE).length - 1, 0);
}

// 빈칸에 적은 단어를 차례로 채운다.
export function fillUnreadable(sentences, words) {
  let i = 0;
  return sentences.map((s) => ({
    ...s,
    text: s.text.split(UNREADABLE).reduce((a, b) => a + (words[i++] || UNREADABLE) + b),
  }));
}

// ---------- 표시 ----------

// 글자 수를 바꾸지 않고 따옴표와 빈칸 모양만 맞춘다.
const flat = (s) => s.replace(/[‘’ʼ`]/g, "'").replace(/[“”]/g, '"').replace(/[\u00a0\n\t]/g, ' ').replace(/[–—]/g, '-');

// 본문을 표현별 조각으로 나눈다. 찾지 못한 표현은 건너뛰고 본문은 그대로 둔다.
export function splitByExpressions(text, expressions) {
  const hay = flat(text);
  const out = [];
  let at = 0;
  expressions.forEach((e, index) => {
    const needle = flat(e.text.trim());
    const found = needle ? hay.indexOf(needle, at) : -1;
    if (found < 0) return;
    if (found > at) out.push({ text: text.slice(at, found), index: null });
    out.push({ text: text.slice(found, found + needle.length), index });
    at = found + needle.length;
  });
  if (at < text.length) out.push({ text: text.slice(at), index: null });
  return out;
}

// *단어* 표시를 조각으로 나눈다. 짝이 맞지 않으면 표시만 지운다.
export function parseMarks(text) {
  const parts = text.split('*');
  if (parts.length % 2 === 0) return [{ text: parts.join(''), word: false }];
  return parts.map((t, i) => ({ text: t, word: i % 2 === 1 })).filter((p) => p.text);
}

export function findPhrase(sentences, phrase) {
  const needle = flat(phrase.trim()).toLowerCase();
  if (!needle) return null;
  for (const s of sentences) {
    const at = flat(s.text).toLowerCase().indexOf(needle);
    if (at >= 0) {
      return { before: s.text.slice(0, at), mark: s.text.slice(at, at + needle.length), after: s.text.slice(at + needle.length) };
    }
  }
  return null;
}

// ---------- 수업 ----------

export function checkLesson(raw) {
  if (!raw || !Array.isArray(raw.expressions)) return null;
  const expressions = raw.expressions
    .map((e) => ({
      text: String(e.text || '').trim(),
      items: (e.items || []).filter((it) => it.label && it.text).map((it) => ({ label: it.label, text: it.text.trim() })),
      ko: String(e.ko || '').replaceAll('*', '').trim(),
    }))
    .filter((e) => e.text && e.items.length);
  if (!expressions.length || !raw.translation) return null;
  return {
    expressions,
    translation: String(raw.translation).trim(),
    review: (raw.review || []).filter((r) => r.phrase && r.en && r.ko).slice(0, 3),
  };
}

// 감수에서 받은 고칠 문장을 넣는다. 같은 문장이 여러 곳에 있으면 모두 바꾼다.
// 짧은 말은 엉뚱한 곳까지 바꿀 수 있어서 한 번만 나올 때 바꾼다.
const LONG = 15;

export function applyEdits(lesson, edits) {
  const next = structuredClone(lesson);
  const slots = [];
  for (const e of next.expressions) {
    for (const it of e.items) slots.push([it, 'text']);
    slots.push([e, 'ko']);
  }
  slots.push([next, 'translation']);
  for (const r of next.review) slots.push([r, 'en'], [r, 'ko']);

  const applied = [];
  const skipped = [];
  for (const edit of edits || []) {
    const find = String(edit.find || '').trim();
    const hits = find ? slots.filter(([o, k]) => o[k].includes(find)) : [];
    const count = hits.reduce((n, [o, k]) => n + o[k].split(find).length - 1, 0);
    if (!count || !edit.replace || (count > 1 && find.length < LONG)) { skipped.push(edit); continue; }
    for (const [o, k] of hits) o[k] = o[k].replaceAll(find, () => String(edit.replace).trim());
    applied.push(edit);
  }
  return { lesson: next, applied, skipped };
}

// ---------- 하루 한도 (태평양 시간 자정에 초기화) ----------

const PT = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' });
export const quotaDay = (now = new Date()) => PT.format(now);

export function nextReset(now = new Date()) {
  const today = quotaDay(now);
  const t = new Date(now);
  t.setMinutes(0, 0, 0);
  for (let i = 0; i < 26; i++) {
    t.setTime(t.getTime() + 3600e3);
    if (quotaDay(t) !== today) return t;
  }
  return t;
}

export const usedToday = (usage, now = new Date()) => (usage && usage.day === quotaDay(now) ? usage.count : 0);
export const sectionsLeft = (usage, now = new Date()) => Math.max(0, Math.floor((DAILY_LIMIT - usedToday(usage, now)) / PER_SECTION));

// ---------- 복습 ----------

// 다시 보기로 한 표현 > 한국어를 열어 본 새 표현 > 다른 새 표현 > 오래전에 본 표현
export function pickCards(cards, count = 3) {
  const rank = (c) => (c.again ? 0 : c.seen ? 3 : c.koOpened ? 1 : 2);
  return cards
    .filter((c) => c.again || c.seen < 2)
    .sort((a, b) => rank(a) - rank(b) || (a.lastAt || 0) - (b.lastAt || 0) || a.createdAt - b.createdAt)
    .slice(0, count);
}
