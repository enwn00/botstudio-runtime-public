// 대화 API 의 계약 문서(OpenAPI 3.1). 챗봇 페이지처럼 이 API 를 부르는 쪽이 보는 모양이다.
// 서비스가 GET /v1/openapi.json 으로 직접 내주고, test/openapi.test.ts 가 실제 응답을 이 문서의 스키마로 검사한다 —
// 응답 모양을 바꾸면 여기도 고쳐야 테스트가 통과하므로, 문서가 코드와 따로 놀지 않는다.
// 고객용 응답에 없어야 하는 것(실행 기록 · 어디서 나온 답인지 · 변수)은 스키마가 받지 않는다(additionalProperties: false).

const text = { type: 'string' } as const;
const index = { type: 'integer', minimum: 0, description: '대화 안에서의 순번. 메시지를 가리킬 때 쓴다' } as const;
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema: object, description: string) => ({ description, content: { 'application/json': { schema } } });
const error = (description: string) => json(ref('Error'), description);

const tooMany = {
  description: '요청이 너무 잦다. 고객 주소마다 1분에 받는 횟수(RATE_LIMIT_PER_MINUTE)를 넘었다',
  headers: { 'Retry-After': { description: '다시 시도할 수 있을 때까지의 초', schema: { type: 'string' } } },
  content: { 'application/json': { schema: ref('Error') } },
};

export const openapi = {
  openapi: '3.1.0',
  info: {
    title: '봇 스튜디오 — 대화 API',
    version: '1',
    description: [
      '고객이 챗봇과 대화할 때 쓰는 API. 로그인 없이 열려 있고, 고객 주소마다 호출 수를 제한한다.',
      '챗봇 페이지는 자기 주소의 `/runtime/v1/*` 로 부르고, 그 앱이 이 서비스의 `/v1/*` 로 넘긴다.',
      '대화는 시작할 때의 릴리스로 끝까지 간다. 응답에는 그래프 · 실행 기록 · 변수가 들어가지 않는다.',
    ].join('\n'),
  },
  paths: {
    '/v1/bots': {
      get: {
        summary: '대화할 수 있는 봇',
        description: '지금 릴리스에 흐름이 하나라도 있는 봇만 나온다.',
        responses: { 200: json({ type: 'array', items: ref('BotCard') }, '봇 목록'), 429: tooMany },
      },
    },
    '/v1/bots/{botId}': {
      get: {
        summary: '채팅창을 그리는 데 필요한 것',
        parameters: [{ name: 'botId', in: 'path', required: true, schema: text }],
        responses: { 200: json(ref('BotInfo'), '이름 · 릴리스 · 스킨 · 인트로'), 404: error('이 주소의 챗봇이 없다'), 429: tooMany },
      },
    },
    '/v1/bots/{botId}/sessions': {
      post: {
        summary: '대화 시작',
        description: '인트로를 쓰는 봇은 빈 대화로 시작하고, 아니면 「시작 인사」 흐름이 먼저 돈다.',
        parameters: [{ name: 'botId', in: 'path', required: true, schema: text }],
        responses: { 201: json(ref('Started'), '새 대화'), 404: error('이 주소의 챗봇이 없다'), 429: tooMany },
      },
    },
    '/v1/sessions/{sessionId}/input': {
      post: {
        summary: '고객의 입력 한 번',
        description: '말 · 보기 고르기 · 입력 폼 내기 · 인증번호 받기와 확인 · 목록에서 고르기. 응답은 지금까지의 메시지 전체다.',
        parameters: [{ name: 'sessionId', in: 'path', required: true, schema: text }],
        requestBody: { required: true, content: { 'application/json': { schema: ref('Input') } } },
        responses: {
          200: json(ref('View'), '입력을 처리한 뒤의 대화'),
          400: error('본문이 올바른 JSON 이 아니다'),
          404: error('대화가 없다(끝났거나 정리됐다)'),
          409: error('지금은 받을 수 없는 입력이다(기다리는 폼이 없는데 폼을 냈다, 보기에 없는 것을 골랐다, 같은 대화에 입력이 겹쳤다)'),
          422: error('입력의 모양이 틀렸다 — errors 에 이유가 하나씩 들어 있다'),
          429: tooMany,
        },
      },
    },
    '/v1/openapi.json': {
      get: { summary: '이 문서', responses: { 200: json({ type: 'object' }, 'OpenAPI 3.1 문서'), 429: tooMany } },
    },
    '/health': {
      get: {
        summary: '상태',
        description: '지식 검색이 어떤 방식으로 도는지(임베딩 · 답), 근거 기준, 오늘 쓴 언어 모델 · 임베딩 호출 수와 상한.',
        responses: { 200: json(ref('Health'), '서비스 상태') },
      },
    },
  },
  components: {
    schemas: {
      Error: {
        type: 'object',
        required: ['message'],
        additionalProperties: false,
        properties: { message: { ...text, description: '사람이 읽을 문장. 화면은 이 문장을 그대로 보여 준다' }, errors: { type: 'array', items: text } },
      },
      BotCard: {
        type: 'object',
        required: ['id', 'name', 'channels'],
        additionalProperties: false,
        properties: { id: text, name: text, channels: { type: 'array', items: text } },
      },
      BotInfo: {
        type: 'object',
        required: ['id', 'name', 'release', 'skin', 'intro'],
        additionalProperties: false,
        properties: {
          id: text,
          name: text,
          release: { type: 'integer', description: '지금 고객에게 나가는 릴리스 번호' },
          skin: { type: 'object', description: '채팅창의 색 · 둥글기 · 글자 크기' },
          intro: ref('Intro'),
          notice: { ...text, description: '화면 맨 위에 띄울 안내(공개 데모용). 설정했을 때만 있다' },
        },
      },
      Intro: {
        type: 'object',
        required: ['use', 'greeting', 'highlight', 'sub', 'menus'],
        properties: {
          use: { type: 'boolean' },
          greeting: text,
          highlight: text,
          sub: text,
          menus: { type: 'array', items: { type: 'object', required: ['label', 'say'], properties: { icon: text, label: text, say: { ...text, description: '이 메뉴를 누르면 고객이 한 말로 보낼 문장' } } } },
        },
      },
      Input: {
        description: 'type 으로 종류를 가른다',
        oneOf: [
          { type: 'object', required: ['type', 'text'], properties: { type: { const: 'text' }, text: { ...text, maxLength: 500 } } },
          { type: 'object', required: ['type', 'label'], properties: { type: { const: 'choice' }, label: text } },
          { type: 'object', required: ['type', 'values'], properties: { type: { const: 'form' }, values: { type: 'object', additionalProperties: text } } },
          { type: 'object', required: ['type'], properties: { type: { const: 'form_exit' } } },
          { type: 'object', required: ['type', 'field', 'phone'], properties: { type: { const: 'send_code' }, field: text, phone: text } },
          { type: 'object', required: ['type', 'field', 'code'], properties: { type: { const: 'check_code' }, field: text, code: text } },
          { type: 'object', required: ['type', 'index'], properties: { type: { const: 'pick' }, index: { type: 'integer', minimum: 0 } } },
        ],
      },
      View: {
        type: 'object',
        required: ['messages', 'wait', 'ended', 'closed', 'handoff'],
        additionalProperties: false,
        properties: {
          messages: { type: 'array', items: ref('Message') },
          wait: {
            description: '고객의 답을 기다리는 메시지. 없으면 null. 기다리는 중에도 글은 언제든 칠 수 있다',
            oneOf: [{ type: 'null' }, { type: 'object', required: ['type', 'index'], additionalProperties: false, properties: { type: { enum: ['choice', 'confirm', 'form', 'list'] }, index } }],
          },
          ended: { type: 'boolean', description: '진행 중인 흐름이 없다' },
          closed: { type: 'boolean', description: '시나리오(또는 상담사 연결)를 끝까지 마쳤다. 문서 답처럼 한 번 답하고 만 것은 아니다' },
          handoff: { type: 'boolean', description: '상담사에게 넘기며 끝났다(시나리오 안의 상담사 연결도). 화면은 「대화를 마쳤어요」 대신 넘겼다고 알린다' },
        },
      },
      Started: {
        type: 'object',
        required: ['sessionId', 'release', 'messages', 'wait', 'ended', 'closed', 'handoff'],
        additionalProperties: false,
        properties: {
          sessionId: { type: 'string', pattern: '^[0-9a-f]{32}$' },
          release: { type: 'integer', description: '이 대화가 끝까지 쓰는 릴리스' },
          messages: { type: 'array', items: ref('Message') },
          wait: { $ref: '#/components/schemas/View/properties/wait' },
          ended: { type: 'boolean' },
          closed: { type: 'boolean' },
          handoff: { type: 'boolean' },
        },
      },
      Message: {
        description: 'type 으로 종류를 가른다',
        oneOf: [ref('UserMessage'), ref('BotMessage'), ref('NoticeMessage'), ref('FormMessage'), ref('ListMessage')],
      },
      UserMessage: {
        type: 'object', required: ['index', 'type', 'text'], additionalProperties: false,
        properties: { index, type: { const: 'user' }, text: { ...text, description: '고객이 한 말. 폼 · 목록에서는 낸 값을 가려서 요약한 문장' } },
      },
      BotMessage: {
        type: 'object', required: ['index', 'type', 'text'], additionalProperties: false,
        properties: {
          index,
          type: { const: 'bot' },
          text,
          source: { ...text, description: '문서로 답했을 때의 대표 근거(「문서 제목 › 소제목」)' },
          sources: { type: 'array', items: text, description: '답이 인용한 근거 전부' },
          replies: { type: 'array', items: text, description: '고를 보기. 이 메시지가 답을 기다리는 동안에만 있다' },
          links: {
            type: 'array', description: '링크 버튼(예: 상품 페이지로 이동). 주소는 http(s) 만',
            items: { type: 'object', required: ['label', 'url'], additionalProperties: false, properties: { label: text, url: { type: 'string', format: 'uri' } } },
          },
        },
      },
      NoticeMessage: {
        type: 'object', required: ['index', 'type', 'text'], additionalProperties: false,
        properties: { index, type: { const: 'notice' }, text: { ...text, description: '문제가 생겼다는 고객용 안내' } },
      },
      FormMessage: {
        type: 'object', required: ['index', 'type', 'title', 'desc', 'fields', 'values', 'errors', 'verify', 'done', 'abandoned'], additionalProperties: false,
        properties: {
          index,
          type: { const: 'form' },
          title: text,
          desc: text,
          fields: {
            type: 'array',
            items: {
              type: 'object', required: ['key', 'label', 'type'],
              properties: {
                key: text, label: text, type: { ...text, description: 'text · number · radio · select · date · time · phone_verify · bizno. date · time 은 고객이 말로 적으면(「내일」 · 「오후 2시」) 서버가 읽어 「11/29(일)」 · 「14:00」으로 남긴다' }, required: { type: 'boolean' },
                options: { type: 'array', items: text },
                visible: { description: '다른 항목의 값에 따라 보일 때의 조건', oneOf: [{ type: 'null' }, { type: 'object', required: ['target', 'op', 'value'], properties: { target: text, op: text, value: text } }] },
              },
            },
          },
          values: { type: 'object', additionalProperties: text, description: '낸 값. 휴대폰 번호 · 사업자등록번호는 가린 값이다. 아직 내지 않은 폼이면 대화에서 이미 받은 값이 미리 채워져 있을 수 있다 — 화면은 이것을 처음 값으로 쓴다' },
          errors: { type: 'object', additionalProperties: text, description: '항목마다의 오류 문장' },
          verify: {
            type: 'object', description: '휴대폰 인증 상태(항목마다)',
            additionalProperties: {
              type: 'object', required: ['sent', 'ok'], additionalProperties: false,
              properties: {
                sent: { type: 'boolean' }, ok: { type: 'boolean' },
                testCode: { type: 'string', pattern: '^[0-9]{6}$', description: '문자를 보내지 않는 시험 방식에서만 — 화면에 보여 줄 인증번호. 인증을 마쳤거나 만료되면 없다. 실제 발송기를 붙이면 내려가지 않는다' },
              },
            },
          },
          done: { type: 'boolean' },
          abandoned: { type: 'boolean', description: '다른 문의로 넘어가 닫혔다' },
        },
      },
      ListMessage: {
        type: 'object', required: ['index', 'type', 'title', 'columns', 'items', 'chosen', 'done'], additionalProperties: false,
        properties: {
          index,
          type: { const: 'list' },
          title: text,
          columns: { type: 'array', items: { type: 'object', required: ['key', 'label'], additionalProperties: false, properties: { key: text, label: text } } },
          items: { type: 'array', items: { type: 'object', additionalProperties: text } },
          chosen: { oneOf: [{ type: 'null' }, { type: 'integer', minimum: 0 }], description: '고른 항목의 순번' },
          done: { type: 'boolean' },
        },
      },
      Health: {
        type: 'object',
        required: ['ok', 'service', 'node', 'knowledge'],
        properties: {
          ok: { type: 'boolean' },
          service: text,
          node: text,
          knowledge: {
            type: 'object',
            required: ['embedding', 'answer', 'fake', 'minScore', 'minCoverage'],
            properties: {
              embedding: { ...text, description: '임베딩 방식. keyword 면 임베딩 없이 낱말로만 찾는다' },
              answer: { ...text, description: '답을 만드는 곳. extractive 면 찾은 조각을 그대로 옮긴다' },
              fake: { type: 'boolean', description: '바깥 모델 없이 도는 부분이 있다' },
              minScore: { type: 'number' },
              minCoverage: { type: 'number' },
              usage: { description: '오늘 쓴 양과 상한(상한을 두지 않았으면 null)' },
            },
          },
        },
      },
    },
  },
} as const;
