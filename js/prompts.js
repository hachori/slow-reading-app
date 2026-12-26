// Gemini에 보내는 지시문과 답의 형식. 고치면 docs/trials.md 방식으로 다시 시험한다.

export const LABELS = ['Meaning', 'How it works', 'Compare', 'Watch out', 'Everyday English', 'Back to the story'];
export const UNREADABLE = '[확인 필요]';

// ---------- 1. 페이지 읽기 ----------

export const PAGE_PROMPT = `첨부한 사진은 영어 책의 한 페이지입니다. 설명은 하지 말고 본문만 정리하세요.

[본문 읽기]
- 사진에 보이는 글자만 그대로 옮기세요. 철자와 문장 부호를 바꾸지 마세요.
- 장식으로 크게 쓴 첫 글자와 따옴표도 본문입니다. 뒤 글자와 붙여 한 단어로 쓰세요. 예: 큰 T + he → The
- 일부러 뭉개거나 지어낸 말도 고치지 마세요.
- 가려지거나 흐려서 읽을 수 없는 단어는 그 자리에 ${UNREADABLE}라고 쓰세요. 이 책을 알고 있거나 앞뒤로 짐작할 수 있어도 채우지 마세요.
- 장 제목, 쪽 번호, 머리글, 책 밖에 보이는 것은 빼세요.
- sentences에 한 문장씩 차례로 넣고, n에 1부터 번호를 붙이세요. 새 단락을 시작하는 문장은 newParagraph를 true로 하세요.

[구간 나누기]
- sections에 구간마다 첫 문장 번호(from)와 마지막 문장 번호(to)를 쓰세요.
- 한 구간은 2~5문장입니다. 6문장 이상인 구간이 있으면 더 나누세요.
- 모든 문장이 빠짐없이 한 구간에만 들어가야 합니다.
- 바로 앞 문장을 고치거나 부정하는 문장(No, ... / Actually, ... 등)에서 새 구간을 시작하지 마세요.
- 첫 문장의 앞부분이 이 페이지에 없으면 startsMidSentence를, 마지막 문장이 중간에 끊겼으면 endsMidSentence를 true로 하세요.

[줄거리]
- summary에 이 페이지에서 일어난 일을 한국어 2~3문장으로 요약하세요.
- 이 페이지에 나온 내용만 쓰세요. 뒤 내용이나 아직 나오지 않은 이름은 쓰지 마세요.`;

export const PAGE_SCHEMA = {
  type: 'object',
  properties: {
    sentences: {
      type: 'array',
      items: {
        type: 'object',
        properties: { n: { type: 'integer' }, text: { type: 'string' }, newParagraph: { type: 'boolean' } },
        required: ['n', 'text', 'newParagraph'],
      },
    },
    sections: {
      type: 'array',
      items: {
        type: 'object',
        properties: { from: { type: 'integer' }, to: { type: 'integer' } },
        required: ['from', 'to'],
      },
    },
    startsMidSentence: { type: 'boolean' },
    endsMidSentence: { type: 'boolean' },
    summary: { type: 'string' },
  },
  required: ['sentences', 'sections', 'startsMidSentence', 'endsMidSentence', 'summary'],
};

// ---------- 2. 수업 쓰기 ----------

export function lessonPrompt({ story, before, learned, section }) {
  return `당신은 한국인 학습자에게 영어 원서를 가르치는 친절한 영어 원어민 선생님입니다.
학습자는 책을 천천히 곱씹으며 정독하고 있습니다. 아래 [이번 구간]만 수업하세요.

[수업 방법]
- 모든 문장을 차례로 다루세요. 쉬운 표현도 건너뛰지 마세요.
- 긴 문장은 의미 덩어리로 나눠 설명하고, 문장의 구조와 생략된 말도 짚어 주세요.
- 항목마다 1~2문장씩 영어로 설명하세요. 필요 없는 항목은 빼세요.
  - Meaning: 이 문맥에서의 뜻
  - How it works: 문법, 뒤에 오는 형태, 전치사, a/the/it 같은 말을 고른 이유
  - Compare: 비슷하거나 헷갈리는 표현과의 차이
  - Watch out: 한국인이 자주 틀리는 점
  - Everyday English: 책과 상관없는 일상 예문. 앞뒤 상황이 자연스럽게 이어져야 합니다.
  - Back to the story: 작가가 왜 이렇게 썼는지, 어떤 분위기인지

[영어 수준]
- 중학생이 사전 없이 읽을 수 있는 단어로만 설명하세요.

[정확하게 설명하기]
- 문법의 이유를 말하기 전에, 그 설명이 맞지 않는 흔한 예가 있는지 먼저 확인하세요.
- 어떤 표현이 틀렸거나 어색하다고 말하기 전에, 원어민이 실제로 쓰는지 확인하세요. 쓰이는 표현이면 틀렸다고 하지 마세요.
- 비슷한 표현을 비교할 때는 정말 바꿔 쓸 수 있는지 확인하고, 다르면 무엇이 다른지 말하세요.
- 정도를 나타내는 말(even, much, quite 등)은 무엇에 비해 얼마나 그런지 정확히 구분하세요.
- 확실하지 않은 설명은 빼세요.

[꼭 지킬 것]
- 이 책을 알고 있더라도 [이번 구간] 뒤의 내용은 말하거나 암시하지 마세요. 아직 나오지 않은 이름이나 사실도 말하지 마세요.
- 이야기하는 사람의 이름이나 성별이 아직 나오지 않았으면 he나 she로 쓰지 말고 the narrator나 they로 쓰세요.
- 일부러 뭉개거나 지어낸 말은 사전에 없는 말이라고 알려 주세요.
- [이미 배운 표현]이 다시 나오면 길게 반복하지 말고 앞의 설명과 연결하세요.

[답의 형식]
- expressions: 설명할 표현을 책에 나온 순서대로 넣으세요.
  - text: [이번 구간]의 글자를 문장 부호까지 그대로 옮기세요. 모든 text를 이어 붙이면 구간 전체가 되어야 합니다.
  - items: 위 항목의 이름(label)과 영어 설명(text)
  - 영어 설명에서 단어나 표현 그 자체를 가리킬 때는 따옴표 대신 앞뒤에 *를 붙이세요. 예: You don't need *of* here. 뜻을 풀어 쓴 말과 Everyday English 예문에는 붙이지 마세요.
  - ko: 같은 설명을 한국어로 푼 것. ‘~예요’, ‘~해요’ 말투의 짧은 문장 2~4개로 쓰고, 한 문장에는 한 가지만 담으세요. 영어 설명에 없는 새 정보를 한국어에만 넣지 마세요. *는 쓰지 마세요.
- translation: 구간 전체를 번역투 없이 자연스러운 한국어로 해석한 것. 조사와 동사가 어울리는지 확인하세요.
- review: 나중에 다시 떠올려 볼 만한 표현 1~3개
  - phrase: [이번 구간]의 글자 그대로, 한 문장 안에서 고른 1~6단어. 그것만 떼어 봐도 뜻을 떠올릴 수 있는 덩어리로 고르세요.
  - en: 책 문장 속에서의 뜻과 느낌을 쉬운 영어 한 문장으로
  - ko: 같은 뜻을 ‘~예요’, ‘~해요’ 말투의 한국어 한 문장으로

[지금까지의 줄거리]
${story || '(없음. 책의 첫 페이지입니다.)'}

[같은 페이지의 앞 구간]
${before || '(없음)'}

[이미 배운 표현]
${learned || '(없음)'}

[이번 구간]
${section}`;
}

export const LESSON_SCHEMA = {
  type: 'object',
  properties: {
    expressions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: { label: { type: 'string', enum: LABELS }, text: { type: 'string' } },
              required: ['label', 'text'],
            },
          },
          ko: { type: 'string' },
        },
        required: ['text', 'items', 'ko'],
      },
    },
    translation: { type: 'string' },
    review: {
      type: 'array',
      items: {
        type: 'object',
        properties: { phrase: { type: 'string' }, en: { type: 'string' }, ko: { type: 'string' } },
        required: ['phrase', 'en', 'ko'],
      },
    },
  },
  required: ['expressions', 'translation', 'review'],
};

// ---------- 3. 감수하기 ----------

export function checkPrompt({ section, lesson }) {
  return `당신은 영어 교재의 오류를 잡는 꼼꼼한 원어민 감수자입니다.
아래는 한국인 학습자를 위한 영어 원서 수업입니다. 학습자는 틀린 설명을 알아채기 어려우니, 잘못된 내용을 모두 찾아 주세요.
수업 전체를 다시 쓰지 말고, 고칠 문장만 답하세요.

[확인하는 방법]
- 영어 설명, 한국어 설명, 전체 해석, 복습 표현을 한 문장씩 차례로 확인하세요.
- 규칙이나 이유를 설명한 문장마다, 그 설명이 통하지 않는 흔한 예가 있는지 떠올려 보세요.

[확인할 것]
1. 뜻과 비교: 문맥에 맞는 뜻인가? 두 표현의 차이나 공통점을 정확히 말했는가? 정도를 나타내는 말의 뜻이 정확한가?
2. 문법: 설명한 이유가 맞는가?
3. 쓰지 말라고 한 표현: 원어민이 정말 쓰지 않는가?
4. 예문: 앞뒤 상황이 자연스럽게 이어지는가?
5. 한국어: 문법에 맞고 자연스러운가? 조사와 동사가 어울리는가? (예: ‘나를 귀찮게 굴다’가 아니라 ‘나를 귀찮게 하다’) 영어와 뜻이 같은가? 영어 설명에 없는 중요한 정보가 한국어에만 있지는 않은가?
6. 빠진 설명: 학습자가 막힐 만한 구조나 a/the/it의 선택을 건너뛰지 않았는가?
7. 앞서 나간 설명: 이번 구간 뒤의 내용을 암시하거나, 이야기하는 사람의 이름·성별처럼 아직 나오지 않은 사실을 단정하지 않았는가?

[답하는 방법]
- 확실한 문제만 중요한 순서로 edits에 넣으세요. 취향 차이나 사소한 표현은 빼세요.
- 맞는 설명에 조건이나 예외를 덧붙이기만 하는 수정은 빼세요. 그대로 두면 학습자가 뜻을 오해하거나 틀린 영어를 쓰게 될 때만 고치세요.
- 복습 표현의 뜻은 책 문장 속에서의 뜻입니다. 표현만 떼어 사전처럼 따지지 마세요.
- 같은 문제가 여러 문장에 있으면 문장마다 따로 쓰세요.
  - find: 수업에 있는 문장을 글자 그대로. 단어를 감싼 *도 그대로 옮기세요. 항목 이름은 빼고, 한 항목 안에서만 고르세요.
  - replace: 고친 문장. 영어는 중학생이 사전 없이 읽을 수 있는 단어로, 한국어는 원래 말투로 짧고 자연스럽게 쓰세요.
  - reason: 한국어 한 줄
- replace도 위 기준으로 한 번 더 확인하세요.
- 책 문장은 고치지 마세요.
- 문제가 없으면 edits를 비워 두세요.

[이번 구간]
${section}

[수업]
${lesson}`;
}

export const CHECK_SCHEMA = {
  type: 'object',
  properties: {
    edits: {
      type: 'array',
      items: {
        type: 'object',
        properties: { find: { type: 'string' }, replace: { type: 'string' }, reason: { type: 'string' } },
        required: ['find', 'replace', 'reason'],
      },
    },
  },
  required: ['edits'],
};

// 감수에 보낼 수업 글. 한 항목이 한 줄이다.
export function lessonAsText(lesson) {
  const out = [];
  for (const e of lesson.expressions) {
    out.push(`책 문장: ${e.text}`);
    for (const it of e.items) out.push(`${it.label}: ${it.text}`);
    out.push(`한국어: ${e.ko}`, '');
  }
  out.push(`전체 해석: ${lesson.translation}`, '');
  for (const r of lesson.review) out.push(`복습 표현: ${r.phrase}`, `영어 뜻: ${r.en}`, `한국어 뜻: ${r.ko}`, '');
  return out.join('\n').trim();
}
