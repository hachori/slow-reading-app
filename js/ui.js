import * as eng from './engine.js';
import { ERROR_TEXT, testKey } from './api.js';
import { UNREADABLE } from './prompts.js';
import { joinSentences, sectionText, splitByExpressions, parseMarks, countUnreadable, pickCards, nextReset } from './core.js';

const root = document.getElementById('app');
const { state } = eng;

// ---------- 도구 ----------

function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter((x) => x !== null && x !== undefined && x !== false));
  return el;
}

const PATHS = {
  back: 'M15 5l-7 7 7 7',
  down: 'M6 9l6 6 6-6',
  camera: 'M4 8h3l2-3h6l2 3h3v11H4zM12 9.5a3.5 3.5 0 100 7 3.5 3.5 0 000-7z',
  gear: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5',
};
function icon(name) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', class: 'icon', 'aria-hidden': 'true' })) svg.setAttribute(k, v);
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', PATHS[name]);
  svg.append(path);
  return svg;
}

const go = (hash) => { location.hash = hash; };
const at = (pos) => `${pos.page}/${pos.sec}`;
const pageName = (p) => `${p.order}번째 페이지`;
const clock = (d) => d.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
const retryText = (r) => (r ? ` ${{ offline: '연결이 끊겨서', minute: '요청이 몰려서 조금 기다렸다가' }[r] || '구글 서버가 붐벼서'} 다시 시도하고 있어요.` : '');
const errorText = (kind) => (kind === 'day' ? `${ERROR_TEXT.day} ${clock(nextReset())}부터 다시 준비할 수 있어요.` : ERROR_TEXT[kind] || ERROR_TEXT.bad);

function topBar(href, label, right) {
  return h('div', { class: 'bar' },
    h('a', { class: 'iconbtn', href, 'aria-label': label }, icon('back')),
    h('span', { class: 'where' }, right));
}

function fold(closed, opened, open, body, onopen) {
  const btn = h('button', { type: 'button', class: 'fold-btn' });
  const box = h('div', { class: 'fold' }, btn);
  const draw = () => {
    btn.setAttribute('aria-expanded', String(open));
    btn.replaceChildren(open ? opened : closed, icon('down'));
    box.classList.toggle('open', open);
    if (open) box.append(body); else body.remove();
  };
  btn.onclick = () => { open = !open; draw(); if (open) onopen?.(); };
  draw();
  return box;
}

function pickPhoto(onerror) {
  const input = h('input', { type: 'file', accept: 'image/*', hidden: true });
  input.onchange = async () => {
    const file = input.files[0];
    input.remove();
    if (!file) return;
    try { go(`#check/${await eng.addPage(await eng.shrink(file))}`); }
    catch (e) { console.error(e); onerror('이 사진을 열 수 없어요. 다른 사진을 골라 주세요.'); }
  };
  document.body.append(input);
  input.click();
}

// ---------- 화면 ----------
// 화면 함수는 { el, update } 를 돌려준다. update는 작업 상태가 바뀔 때 불린다.

const views = {
  home() {
    const el = h('main', { class: 'screen' });
    const draw = () => {
      const top = el.querySelector('.scroll')?.scrollTop || 0;
      el.replaceChildren(...home());
      const box = el.querySelector('.scroll');
      if (box) box.scrollTop = top;
    };
    draw();
    return { el, update: draw };
  },

  check(id) {
    const p = eng.page(id);
    if (!p || p.status === 'ready') return null;
    const el = h('main', { class: 'screen' });
    const url = p.photo ? URL.createObjectURL(p.photo) : null;
    let shown = '';
    const draw = () => {
      const j = eng.job(id);
      const now = p.status + JSON.stringify(j);
      if (now === shown) return;
      shown = now;
      el.replaceChildren(
        h('div', { class: 'paper' }, topBar('#home', '책 화면으로', '사진 확인'),
          url && h('img', { class: 'photo', src: url, alt: '올린 책 사진' })),
        ...(p.status === 'draft' ? checkText(p) : reading(p, j)),
      );
    };
    draw();
    return { el, update: draw, leave: () => url && URL.revokeObjectURL(url) };
  },

  read(id, n) {
    const p = eng.page(id);
    const s = p?.sections[n];
    if (!s) return null;
    eng.prepare(id, n);
    const foot = h('div', { class: 'foot stack' });
    const draw = () => {
      const j = eng.job(id, n);
      if (s.lesson) foot.replaceChildren(h('a', { class: 'btn', href: `#lesson/${id}/${n}` }, '수업 시작'));
      else if (j?.error) {
        foot.replaceChildren(h('p', { class: 'note', role: 'alert' }, errorText(j.error)),
          j.error === 'key'
            ? h('a', { class: 'btn', href: '#settings' }, '설정 열기')
            : h('button', { type: 'button', class: 'btn', onclick: () => eng.prepare(id, n, true) }, '다시 시도'));
      } else {
        foot.replaceChildren(
          h('p', { class: 'note', role: 'status' },
            { write: '수업을 쓰고 있어요. 보통 2~4분 걸려요.', check: '수업을 다 쓰고 틀린 곳이 없는지 살피고 있어요.' }[j?.step] || '수업 준비를 기다리고 있어요.', retryText(j?.retry)),
          h('button', { type: 'button', class: 'btn', disabled: true }, '수업 준비 중'));
      }
    };
    draw();
    return {
      el: h('main', { class: 'screen paper-all' }, topBar('#home', '책 화면으로', `${pageName(p)}, ${p.sections.length}구간 중 ${n + 1}구간`),
        h('div', { class: 'scroll middle' },
          h('p', { class: 'big', lang: 'en' }, sectionText(p, n)),
          h('p', { class: 'note' }, '모르는 말이 있어도 끝까지 읽어 보세요. 설명은 다음 화면에 있어요.')),
        foot),
      update: draw,
    };
  },

  lesson(id, n) {
    const p = eng.page(id);
    const s = p?.sections[n];
    if (!s) return null;
    if (!s.lesson) { location.replace(`#read/${id}/${n}`); return null; }
    const list = s.lesson.expressions;
    const text = h('p', { class: 'text', lang: 'en' });
    const body = h('div', { class: 'scroll items', tabindex: '0', 'aria-label': '영어 설명' });
    const foot = h('div', { class: 'foot stack' });
    let i = 0;
    const show = (to) => {
      i = to;
      text.replaceChildren(...splitByExpressions(sectionText(p, n), list).map((part) => (part.index === null ? part.text
        : h('a', {
          href: location.hash, class: part.index === i ? 'on' : '', 'aria-current': part.index === i ? 'true' : null,
          onclick: (e) => { e.preventDefault(); show(part.index); },
        }, part.text))));
      body.replaceChildren(...list[i].items.map((it) => h('section', { lang: 'en' }, h('h2', null, it.label),
        it.label === 'Everyday English' ? h('p', { class: 'example' }, it.text.replaceAll('*', ''))
          : h('p', null, parseMarks(it.text).map((m) => (m.word ? h('b', { class: m.text.length < 10 ? 'short' : '' }, m.text) : m.text))))));
      body.scrollTop = 0;
      text.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
      foot.replaceChildren(
        fold('한국어로 보기', '한국어 닫기', false, h('p', { class: 'ko' }, list[i].ko), () => eng.openedKorean(id, n, i)),
        h('div', { class: 'row' },
          h('button', { type: 'button', class: 'btn square', 'aria-label': '이전 표현', disabled: i === 0, onclick: () => show(i - 1) }, icon('back')),
          i < list.length - 1
            ? h('button', { type: 'button', class: 'btn', onclick: () => show(i + 1) }, `다음 표현 (${i + 1}/${list.length})`)
            : h('a', { class: 'btn', href: `#reread/${id}/${n}` }, '다시 읽기')));
    };
    show(0);
    return {
      el: h('main', { class: 'screen' },
        h('div', { class: 'paper lesson-top' }, topBar('#home', '책 화면으로', `${pageName(p)}, ${p.sections.length}구간 중 ${n + 1}구간`), text),
        body, foot),
    };
  },

  reread(id, n) {
    const p = eng.page(id);
    const s = p?.sections[n];
    if (!s?.lesson) return null;
    const done = async () => { await eng.finish(id, n); go(`#review/${id}/${n}`); };
    return {
      el: h('main', { class: 'screen paper-all' }, topBar(`#lesson/${id}/${n}`, '수업으로 돌아가기', `${n + 1}구간 다시 읽기`),
        h('div', { class: 'scroll reread' },
          h('p', { class: 'big', lang: 'en' }, sectionText(p, n)),
          fold('전체 해석 보기', '전체 해석 닫기', false, h('p', { class: 'ko' }, s.lesson.translation))),
        h('div', { class: 'foot' }, s.done
          ? h('a', { class: 'btn', href: '#home' }, '책 화면으로')
          : h('button', { type: 'button', class: 'btn', onclick: done }, `${n + 1}구간 마치기`))),
    };
  },

  review() {
    const el = h('main', { class: 'screen' });
    const cards = pickCards(state.cards);
    let i = 0;
    const draw = () => (i < cards.length ? ask(cards[i]) : finished());
    const bar = (right) => topBar('#home', '책 화면으로', right);
    const ask = (c) => {
      const body = h('div', { class: 'scroll review' },
        h('h1', null, '이 표현, 무슨 뜻이었죠?'),
        h('p', { class: 'big', lang: 'en' }, c.before, h('mark', null, c.mark), c.after));
      const foot = h('div', { class: 'foot' }, h('button', {
        type: 'button', class: 'btn', onclick: () => {
          body.append(h('p', { class: 'answer', lang: 'en' }, c.en.replaceAll('*', '')), h('p', { class: 'ko box' }, c.ko));
          const answer = (again) => async () => { await eng.answerCard(c, again); i += 1; draw(); };
          foot.replaceChildren(h('div', { class: 'row' },
            h('button', { type: 'button', class: 'btn line', onclick: answer(true) }, '다음에 또 볼래요'),
            h('button', { type: 'button', class: 'btn', onclick: answer(false) }, '기억나요')));
        },
      }, '뜻 확인하기'));
      el.replaceChildren(bar(`짧은 복습 ${i + 1}/${cards.length}`), body, foot);
    };
    const finished = () => {
      const next = eng.nextUp();
      el.replaceChildren(bar('복습 끝'),
        h('div', { class: 'scroll middle' },
          h('h1', { class: 'done' }, cards.length ? '복습을 마쳤어요' : '이 구간을 마쳤어요'),
          h('p', { class: 'note' }, next ? '오늘은 여기까지 읽어도 괜찮아요.' : '올린 페이지를 모두 읽었어요. 다음 페이지 사진을 올려 주세요.')),
        h('div', { class: 'foot stack' },
          next && h('a', { class: 'btn', href: `#read/${at(next)}` }, `${next.sec + 1}구간 읽기`),
          h('a', { class: next ? 'btn line' : 'btn', href: '#home' }, '책 화면으로')));
    };
    draw();
    return { el };
  },

  settings() { return { el: settings() }; },
};

// ---------- 책 화면 ----------

function home() {
  const b = eng.book();
  if (!state.settings.key) return [welcome()];
  if (!b) return [bookForm()];
  const next = eng.nextUp();
  const waiting = state.pages.find((p) => p.status !== 'ready');
  const ready = state.pages.filter((p) => p.status === 'ready');
  const msg = h('p', { class: 'note', role: 'alert' });
  const hero = next && eng.page(next.page);
  const openAt = next?.page || ready.at(-1)?.id;
  return [
    h('div', { class: 'paper hero' },
      h('div', { class: 'title' },
        h('div', null, h('h1', { lang: 'en' }, b.title), b.author && h('p', { class: 'author', lang: 'en' }, b.author)),
        h('a', { class: 'iconbtn', href: '#settings', 'aria-label': '설정' }, icon('gear'))),
      hero && h('p', { class: 'preview', lang: 'en' }, sectionText(hero, next.sec)),
      hero && h('a', { class: 'btn', href: `#read/${at(next)}` }, `${next.sec + 1}구간 이어 읽기`)),
    h('div', { class: 'scroll list' },
      ready.length ? [
        h('p', { class: 'note left' }, eng.left() ? `오늘 최대 ${eng.left()}구간 더 준비할 수 있어요` : `오늘 준비할 수 있는 구간을 다 썼어요. ${clock(nextReset())}부터 다시 돼요.`),
        [...ready].reverse().map((p) => h('details', { open: p.id === openAt }, h('summary', null, pageName(p), icon('down')),
          h('ol', null, p.sections.map((s, i) => sectionRow(p, s, i, next))))),
      ] : h('div', { class: 'empty' }, h('h2', null, '첫 페이지를 올려 주세요'),
        h('p', { class: 'note' }, '책 한 페이지가 다 나오게 찍으면 본문을 읽고 2~5문장씩 나눠 수업을 준비해요.'))),
    h('div', { class: 'foot stack' }, msg, waiting
      ? h('a', { class: 'btn line', href: `#check/${waiting.id}` }, waiting.status === 'draft' ? '올린 페이지 확인하기' : '올린 사진 읽는 중')
      : h('button', { type: 'button', class: ready.length ? 'btn line' : 'btn', onclick: () => pickPhoto((t) => { msg.textContent = t; }) }, icon('camera'), ready.length ? '다음 페이지 사진 올리기' : '페이지 사진 올리기')),
  ];
}

function sectionRow(p, s, i, next) {
  const isNext = next && next.page === p.id && next.sec === i;
  const j = eng.job(p.id, i);
  const status = s.done ? '읽음' : isNext ? '읽을 차례' : s.lesson ? '준비됨' : j?.busy ? '준비 중' : j?.error ? '준비 못 함' : '';
  return h('li', { class: isNext ? 'next' : s.lesson && !s.done ? 'ready' : '' },
    h('a', { href: s.done ? `#lesson/${p.id}/${i}` : `#read/${p.id}/${i}` },
      h('span', { class: 'n' }, String(i + 1)), h('span', { class: 't', lang: 'en' }, joinSentences(p.sentences.slice(s.from, s.from + 1))), h('span', { class: 's' }, status)));
}

// ---------- 처음 설정 ----------

const isIOS = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone;

function keyForm(label, onsaved) {
  const msg = h('p', { class: 'note', role: 'alert' });
  const input = h('input', { type: 'password', id: 'key', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', required: true });
  const btn = h('button', { class: 'btn' }, label);
  return h('form', {
    class: 'form', onsubmit: async (e) => {
      e.preventDefault();
      const key = input.value.trim();
      if (!key) return;
      btn.disabled = true;
      msg.textContent = '키를 확인하고 있어요.';
      try {
        await testKey(key);
        input.value = '';
        msg.textContent = '';
        await eng.saveSettings({ key });
        eng.resume();
        onsaved?.(msg);
      } catch (err) {
        msg.textContent = err.kind === 'key' || err.kind === 'bad' ? '이 키로는 연결되지 않아요. 키를 처음부터 끝까지 복사했는지 확인해 주세요.' : errorText(err.kind);
      }
      btn.disabled = false;
    },
  }, h('label', { for: 'key' }, 'Gemini API 키'), input, msg, btn);
}

function welcome() {
  return h('div', { class: 'scroll welcome' },
    h('h1', null, '천천히 읽는 영어 원서'),
    h('p', { class: 'note' }, '책 한 페이지를 사진으로 올리면, 원어민 선생님처럼 쉬운 영어로 한 문장씩 설명해요.'),
    isIOS && !installed && h('p', { class: 'tip' }, h('strong', null, '먼저 홈 화면에 추가해 주세요.'), ' 사파리 공유 버튼에서 ‘홈 화면에 추가’를 누르고, 새로 생긴 아이콘으로 열어 키를 넣으면 돼요. 사파리에 넣은 키와 기록은 홈 화면 앱으로 옮겨지지 않아요.'),
    keyForm('키 저장하기'),
    h('p', { class: 'note' }, '키는 ', h('a', { href: 'https://aistudio.google.com/api-keys', target: '_blank', rel: 'noopener' }, 'Google AI Studio'), '에서 복사할 수 있어요. 키와 책 내용은 이 기기에만 저장하고, 수업을 만들 때만 구글로 보내요.'));
}

function bookForm(onsaved) {
  const title = h('input', { type: 'text', id: 'title', autocomplete: 'off', required: true, lang: 'en' });
  const author = h('input', { type: 'text', id: 'author', autocomplete: 'off', lang: 'en' });
  return h('div', { class: onsaved ? '' : 'scroll welcome' }, !onsaved && h('h1', null, '어떤 책을 읽을까요?'),
    h('form', {
      class: 'form', onsubmit: async (e) => {
        e.preventDefault();
        if (!title.value.trim()) return;
        await eng.addBook(title.value.trim(), author.value.trim());
        onsaved?.();
      },
    }, h('label', { for: 'title' }, '책 제목'), title, h('label', { for: 'author' }, '지은이 (선택)'), author, h('button', { class: 'btn' }, '책 추가하기')),
    !onsaved && h('a', { class: 'textbtn', href: '#settings' }, '백업 파일에서 불러오기'));
}

// ---------- 사진 확인 ----------

function reading(p, j) {
  if (j?.error) {
    return [h('div', { class: 'scroll' }, h('h1', { class: 'h' }, '본문을 읽지 못했어요'), h('p', { class: 'note', role: 'alert' }, errorText(j.error))),
      h('div', { class: 'foot stack' },
        j.error === 'key' ? h('a', { class: 'btn', href: '#settings' }, '설정 열기') : h('button', { type: 'button', class: 'btn', onclick: () => eng.readPage(p.id) }, '다시 시도'),
        dropButton(p))];
  }
  return [h('div', { class: 'scroll' }, h('h1', { class: 'h' }, '본문을 읽고 있어요'), h('p', { class: 'note', role: 'status' }, '보통 20초쯤 걸려요.', retryText(j?.retry))),
    h('div', { class: 'foot' }, dropButton(p))];
}

const dropButton = (p) => h('button', { type: 'button', class: 'btn line', onclick: async () => { await eng.removePage(p.id); go('#home'); } }, '이 사진 지우기');

function checkText(p) {
  const total = countUnreadable(p.sentences);
  const inputs = [];
  const start = h('button', { type: 'button', class: 'btn' });
  const body = h('div', { class: 'scroll' });
  let areas = null;
  const refresh = () => {
    const blank = inputs.filter((x) => !x.value.trim()).length;
    start.disabled = blank > 0;
    start.textContent = blank ? `빈칸 ${blank}개 남음` : '이 본문으로 시작';
    inputs.forEach((x) => x.classList.toggle('filled', !!x.value.trim()));
  };
  const paragraphs = () => {
    const out = [];
    for (const s of p.sentences) {
      if (s.newParagraph || !out.length) out.push(h('p', { lang: 'en' }));
      const bits = s.text.split(UNREADABLE);
      out.at(-1).append(out.at(-1).childNodes.length ? ' ' : '');
      bits.forEach((bit, i) => {
        out.at(-1).append(bit);
        if (i === bits.length - 1) return;
        const input = h('input', { type: 'text', class: 'blank', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-label': `${inputs.length + 1}번째 빈칸`, oninput: refresh });
        inputs.push(input);
        out.at(-1).append(input);
      });
    }
    return h('div', { class: 'booktext' }, out);
  };
  const editAll = () => {
    const words = inputs.map((x) => x.value.trim());
    let k = 0;
    areas = p.sentences.map((s, i) => h('textarea', { rows: Math.ceil(s.text.length / 34) + 1, lang: 'en', 'aria-label': `${i + 1}번째 문장`, spellcheck: 'false' },
      s.text.split(UNREADABLE).reduce((a, b) => a + (words[k++] || UNREADABLE) + b)));
    inputs.length = 0;
    const check = () => {
      const bad = areas.some((a) => !a.value.trim() || a.value.includes(UNREADABLE));
      start.disabled = bad;
      start.textContent = bad ? '빈 곳을 채워 주세요' : '이 본문으로 시작';
    };
    areas.forEach((a) => a.addEventListener('input', check));
    body.replaceChildren(h('h1', { class: 'h' }, '틀린 글자를 고쳐 주세요'), h('p', { class: 'note' }, '한 칸에 한 문장이에요.'), h('div', { class: 'booktext edit' }, areas));
    check();
  };
  body.append(...[
    h('h1', { class: 'h' }, total ? `${total}곳이 잘 안 보여요` : '본문을 확인해 주세요'),
    h('p', { class: 'note' }, total ? '책을 보고 빈칸을 채워 주세요.' : '책과 같으면 바로 시작하세요.'),
    paragraphs(),
    p.endsMid && p.sentences.length > 1 && h('p', { class: 'note tail' }, '끝에서 끊긴 문장은 다음 페이지를 올리면 이어서 배워요.'),
    h('button', { type: 'button', class: 'textbtn', onclick: editAll }, '다른 글자도 고치기'),
    dropButton(p),
  ].filter(Boolean));
  start.onclick = async () => {
    start.disabled = true;
    const sentences = areas && p.sentences.map((s, i) => ({ ...s, text: areas[i].value.replace(/\s+/g, ' ').trim() }));
    await eng.confirmPage(p.id, inputs.map((x) => x.value.trim()), sentences);
    const next = eng.nextUp();
    go(next?.page === p.id ? `#read/${at(next)}` : '#home');
  };
  refresh();
  return [body, h('div', { class: 'foot' }, start)];
}

// ---------- 설정 ----------

function settings() {
  const b = eng.book();
  const msg = h('p', { class: 'note', role: 'alert' });
  const file = h('input', { type: 'file', accept: 'application/json,.json', hidden: true });
  file.onchange = async () => {
    try { await eng.restore(await file.files[0].text()); msg.textContent = '백업을 불러왔어요.'; }
    catch (e) { msg.textContent = e.message; }
    file.value = '';
  };
  const save = async () => {
    const f = new File([await eng.backup()], `slow-reading-${new Date().toISOString().slice(0, 10)}.json`, { type: 'application/json' });
    if (isIOS && navigator.canShare?.({ files: [f] })) { try { await navigator.share({ files: [f] }); } catch { /* 취소함 */ } return; }
    const a = h('a', { href: URL.createObjectURL(f), download: f.name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1e4);
  };
  return h('main', { class: 'screen' }, topBar('#home', '책 화면으로', '설정'),
    h('div', { class: 'scroll settings' },
      state.books.length > 0 && h('section', null, h('h2', null, '책'),
        state.books.map((x) => h('button', { type: 'button', class: 'choice', 'aria-pressed': String(x === b), onclick: async () => { await eng.selectBook(x.id); go('#home'); } }, h('span', { lang: 'en' }, x.title), x === b && h('span', { class: 's' }, '읽는 중'))),
        h('details', null, h('summary', null, '다른 책 추가', icon('down')), bookForm(() => go('#home')))),
      h('section', null, h('h2', null, '백업'),
        h('p', { class: 'note' }, '기록은 이 기기에만 있어요. 가끔 파일로 저장해 두면 기기를 바꿔도 이어서 읽을 수 있어요. API 키는 파일에 들어가지 않아요.'),
        h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn line', onclick: save }, '파일로 저장'), h('button', { type: 'button', class: 'btn line', onclick: () => file.click() }, '불러오기')), file, msg),
      h('section', null, h('h2', null, 'Gemini 연결'),
        h('p', { class: 'note' }, state.settings.key ? '키가 저장되어 있어요. 바꾸려면 새 키를 넣어 주세요.' : '아직 키가 없어요.'),
        keyForm(state.settings.key ? '키 바꾸기' : '키 저장하기', (m) => { m.textContent = '키를 저장했어요.'; }))));
}

// ---------- 화면 바꾸기 ----------

let current = null;

function route() {
  current?.leave?.();
  const [name, id, n] = location.hash.slice(1).split('/');
  const view = views[name] || views.home;
  const made = view(id, n === undefined ? undefined : Number(n));
  if (!made) { if (!location.hash.startsWith('#home')) location.replace('#home'); return; }
  current = made;
  root.replaceChildren(made.el);
}

export function start() {
  addEventListener('hashchange', route);
  eng.onChange(() => current?.update?.());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') eng.resume(); });
  addEventListener('online', () => eng.resume());
  route();
  eng.resume();
}
