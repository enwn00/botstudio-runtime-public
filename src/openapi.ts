// 대화 API 의 계약 문서(OpenAPI 3.1). 챗봇 페이지처럼 이 API 를 부르는 쪽이 보는 모양이다.
// 서비스가 GET /v1/openapi.json 으로 직접 내주고, test/openapi.test.ts 가 실제 응답을 이 문서의 스키마로 검사한다 —
// 응답 모양을 바꾸면 여기도 고쳐야 테스트가 통과하므로, 문서가 코드와 따로 놀지 않는다.
// 고객용 응답에 없어야 하는 것(실행 기록 · 어디서 나온 답인지 · 변수)은 스키마가 받지 않는다(additionalProperties: false).

const text = { type: 'string' } as const;
const index = { type: 'integer', minimum: 0, description: '대화 안에서의 순번. 메시지를 가리킬 때 쓴다' } as const;
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema: object, description: string) => ({ description, content: { 'application/json': { schema } } });
const error = (description: string) => json(ref('Error'), description);

const sessionParam = { name: 'sessionId', in: 'path', required: true, schema: text } as const;
const browserHeader = { name: 'X-Browser-Token', in: 'header', required: true, schema: text, description: '대화를 시작할 때 받은 browserToken(봇이 「이 브라우저에서 이어 보기」일 때만 준다)' } as const;
const customerHeader = { name: 'X-Customer-Token', in: 'header', required: false, schema: text, description: '고객 식별 토큰(주소의 #ct). 대화를 시작할 때 고객 식별값이 있었으면 같은 고객의 토큰이어야 이어 본다' } as const;
const browserUntil = { type: 'string', format: 'date-time', description: '이 브라우저에서 이어 볼 수 있는 마지막 시각(마지막 입력 + 봇의 N시간, 서버 상한 24시간). 화면은 localStorage 의 기록을 이 값으로 바꾼다' } as const;
const busy = error('같은 대화에 입력이 겹쳤다. 잠시 뒤 다시');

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
    '/v1/bots/{botId}/logo': {
      get: {
        summary: '봇 로고 그림',
        description: 'png · jpg · webp 그대로. ?v= 가 지금 로고의 해시와 같으면 1년 동안 두고 쓴다(immutable). nosniff · sandbox CSP',
        parameters: [{ name: 'botId', in: 'path', required: true, schema: text }, { name: 'v', in: 'query', required: false, schema: text }],
        responses: { 200: { description: '그림', content: { 'image/png': {}, 'image/jpeg': {}, 'image/webp': {} } }, 404: error('봇이 없거나 로고가 없다'), 429: tooMany },
      },
    },
    '/v1/bots/{botId}/sessions': {
      post: {
        summary: '대화 시작',
        description: '인트로를 쓰는 봇은 빈 대화로 시작하고, 아니면 「시작 인사」 흐름이 먼저 돈다. 시작 코드(startCode, 챗봇 주소의 ?start=)가 켜 둔 시나리오의 시작 코드와 맞으면 그 시나리오로 시작한다(모양이 틀리거나 맞는 것이 없으면 무시). 봇이 「이 브라우저에서 이어 보기」(스킨 resume.scope = browser)면 browserToken · browserUntil 을 더 싣는다.',
        parameters: [{ name: 'botId', in: 'path', required: true, schema: text }],
        requestBody: { required: false, content: { 'application/json': { schema: { type: 'object', properties: { startCode: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,40}$' } } } } } },
        responses: { 201: json(ref('Started'), '새 대화'), 404: error('이 주소의 챗봇이 없다'), 429: tooMany },
      },
    },
    '/v1/idv/mock/{tx}': {
      get: {
        summary: '흉내 본인인증 창(HTML)',
        description: '시험용 본인확인 페이지. 「시험용 본인확인」 띠와 가상 사람 셋. IDV_PROVIDER 가 mock 이 아니면 404. 응답은 HTML(nonce CSP · no-store · no-referrer)이고 오류도 같은 화면에 문장으로 보인다',
        parameters: [{ name: 'tx', in: 'path', required: true, schema: text }, { name: 't', in: 'query', required: true, schema: text }],
        responses: { 200: { description: '고르기 화면', content: { 'text/html': { schema: text } } }, 404: { description: '거래 · 창 주소 값이 맞지 않음', content: { 'text/html': { schema: text } } }, 409: { description: '이미 끝난 거래', content: { 'text/html': { schema: text } } }, 410: { description: '10분이 지남', content: { 'text/html': { schema: text } } } },
      },
      post: {
        summary: '흉내 본인인증 결과',
        description: '거래 하나에 한 번. 가상 사람을 고르면(pick) 서버가 가린 이름 · 번호 · 생년월일만 대화 상태에 두고 완료, fail 이면 실패. 화면에는 결과 값을 돌려주지 않는다',
        parameters: [{ name: 'tx', in: 'path', required: true, schema: text }],
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['t'], properties: { t: text, pick: { type: 'integer', minimum: 0, maximum: 2 }, fail: { const: true } } } } } },
        responses: { 200: json({ type: 'object', required: ['ok'], properties: { ok: { const: true } } }, '받음'), 404: error('거래 · 창 주소 값이 맞지 않음'), 409: error('이미 끝난 거래'), 410: error('10분이 지남'), 422: error('본문 모양이 틀림'), 429: tooMany },
      },
    },
    '/v1/sessions/{sessionId}': {
      get: {
        summary: '대화 이어 보기(새로 고친 뒤 · 새 탭)',
        description: [
          '탭 토큰(X-Resume-Token): 대화를 시작할 때 받은 resumeToken(또는 브라우저로 이어 받으며 받은 resumeToken)이 맞을 때만 지난 말을 돌려준다. 토큰이 틀림 · 없음, 대화 없음, 마지막 입력 뒤 오래됨(SESSION_IDLE_HOURS, 꺼져 있으면 24시간)은 모두 같은 404.',
          '브라우저 토큰(X-Resume-Token 없이 X-Browser-Token): 토큰이 맞고, 봇의 지금 릴리스가 아직 「이 브라우저에서 이어 보기」이고, 마지막 입력 뒤 N시간 안이고, 끝난 대화(상담사 연결 · 끝 노드)가 아니고, 고객 식별값이 같을 때만. 하나라도 어긋나면 같은 404.',
          '맞으면 지난 말 + 이 탭의 새 resumeToken(그 뒤 새로 고침은 탭 토큰으로) + browserUntil. 휴대폰 인증 · 본인인증을 한 대화면 지난 말 대신 reauth(다시 인증 요청) — POST .../reauth 로 다시 인증한다.',
        ].join('\n'),
        parameters: [sessionParam, { name: 'X-Resume-Token', in: 'header', required: false, schema: text }, { ...browserHeader, required: false }, customerHeader],
        responses: { 200: json({ oneOf: [ref('Resumed'), ref('ReauthNeeded')] }, '지난 말, 또는 다시 인증 요청'), 404: error('대화가 없거나 토큰이 맞지 않거나 오래됨'), 409: busy, 429: tooMany },
      },
    },
    '/v1/sessions/{sessionId}/reauth': {
      post: {
        summary: '다시 인증(브라우저 토큰으로 연 인증한 대화)',
        description: [
          '휴대폰: send 로 처음 인증한 번호에 인증번호를 보내고(고객이 번호를 치지 않음), check 로 확인한다. 3번 틀리면 브라우저 토큰이 지워진다(410, 그 뒤 404). 인증번호는 3분, 받기는 5번까지.',
          '본인인증(흉내): idv 로 창 주소를 받아 열고, 창을 닫은 뒤 idv_status(창이 신호 없이 닫혔으면 closed: true)로 결과를 본다. 처음 인증한 사람이 아니면 한 번 틀린 것.',
          '통과하면 GET 이어 보기와 같은 모양(지난 말 + 새 resumeToken + browserUntil).',
        ].join('\n'),
        parameters: [sessionParam, browserHeader, customerHeader],
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['type'], properties: { type: { enum: ['send', 'check', 'idv', 'idv_status'] }, code: { type: 'string', maxLength: 10 }, closed: { type: 'boolean' } } } } } },
        responses: {
          200: json({ oneOf: [ref('Resumed'), ref('ReauthStep')] }, '통과(지난 말), 또는 다시 인증 진행 상태'),
          404: error('브라우저 토큰으로 열 수 없는 대화(GET 이어 보기의 404 와 같다)'),
          409: error('다시 인증할 대화가 아니거나(인증하지 않음 · 다른 종류) 입력이 겹쳤다'),
          410: json(ref('ReauthError'), '정한 횟수만큼 틀려 브라우저 토큰이 지워졌다 — 새 대화로'),
          422: json(ref('ReauthError'), '인증번호가 틀림(left 남은 횟수) · 만료 · 받기 전 · 받기 횟수 넘음 · 본문 모양이 틀림'),
          429: tooMany,
        },
      },
    },
    '/v1/sessions/{sessionId}/browser': {
      delete: {
        summary: '이 브라우저 이어 보기 끊기',
        description: '「새 대화 시작」 · 「처음으로」로 떠날 때 옛 대화의 브라우저 토큰을 지운다. 대화 자체는 지우지 않는다(대화 기록 · 통계에 남음). 이미 없어도 204',
        parameters: [sessionParam, { name: 'X-Resume-Token', in: 'header', required: true, schema: text }],
        responses: { 204: { description: '지움' }, 404: error('대화가 없거나 탭 토큰이 맞지 않음'), 409: busy, 429: tooMany },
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
        required: ['id', 'name', 'channels', 'public'],
        additionalProperties: false,
        properties: { id: text, name: text, channels: { type: 'array', items: text }, public: { type: 'boolean', description: '고객에게 내놓은 봇(「웹 채팅」 채널이 있음). false 면 사내용이라 고객 목록에서 뺀다' } },
      },
      BotInfo: {
        type: 'object',
        required: ['id', 'name', 'release', 'skin', 'logo', 'intro', 'docs', 'handoffMock'],
        additionalProperties: false,
        properties: {
          id: text,
          name: text,
          release: { type: 'integer', description: '지금 고객에게 나가는 릴리스 번호' },
          skin: { type: 'object', description: '채팅창의 색 · 둥글기 · 글자 크기(로고 그림은 빠져 있다)' },
          logo: {
            description: '봇 로고. 없으면 null — 화면은 봇 얼굴 + 봇 이름을 보인다',
            oneOf: [
              { type: 'null' },
              { type: 'object', required: ['url', 'width', 'height'], additionalProperties: false, properties: { url: { ...text, description: '그림 주소(/runtime/v1/bots/{botId}/logo?v=해시). 로고가 바뀌면 주소도 바뀐다' }, width: { type: 'integer', minimum: 1 }, height: { type: 'integer', minimum: 1 } } },
            ],
          },
          intro: ref('Intro'),
          notice: { ...text, description: '화면 맨 위에 띄울 안내(공개 데모용). 설정했을 때만 있다' },
          docs: { type: 'integer', minimum: 0, description: '공개된 지식 문서 수. 0 이면 「문서에서 찾아 답해요」 안내를 뺀다' },
          handoffMock: { type: 'boolean', description: '상담사 연결이 흉내(시연)인지. true 면 연결 요청 뒤 「실제 상담사는 연결되지 않아요」를 보인다' },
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
          guide: {
            type: 'object',
            description: '첫 화면 안내 카드. 비운 줄은 숨기고, use 가 거짓이면 카드를 숨긴다. 이 칸이 없는 옛 릴리스는 화면의 기본 문구를 쓴다',
            required: ['use', 'title', 'flow', 'ask', 'resume'],
            properties: {
              use: { type: 'boolean' },
              title: { ...text, maxLength: 30 },
              flow: { ...text, maxLength: 60, description: '메뉴로 시작하기 줄' },
              ask: { ...text, maxLength: 60, description: '그냥 물어보기 줄' },
              resume: { ...text, maxLength: 60, description: '입력하다가 딴 질문하기 줄' },
            },
          },
        },
      },
      Input: {
        description: 'type 으로 종류를 가른다',
        oneOf: [
          { type: 'object', required: ['type', 'text'], properties: { type: { const: 'text' }, text: { ...text, maxLength: 500 }, values: { type: 'object', additionalProperties: text, description: '열린 폼 칸에 친 지금 값(form 입력과 같은 모양). 「말로 보내기」가 켜진 폼을 「네 보내 주세요」 같은 말로 낼 때만 [확인]처럼 이 값으로 검사 · 제출하고, 그 밖에는 버린다. 없으면 서버가 아는 값으로 낸다' } } },
          { type: 'object', required: ['type', 'label'], properties: { type: { const: 'choice' }, label: text } },
          { type: 'object', required: ['type', 'values'], properties: { type: { const: 'form' }, values: { type: 'object', additionalProperties: text } } },
          { type: 'object', required: ['type'], properties: { type: { const: 'form_exit' } } },
          { type: 'object', required: ['type', 'step', 'values'], description: '단계형 시트의 [다음] — 그 단계(step, 0부터)의 보이는 항목만 검사하고 단계 검증을 부른다. 통과하면 폼 메시지의 step 이 보이는 항목이 있는 다음 단계가 된다. 변수는 저장하지 않는다. 단계가 없는 폼 · 범위 밖 · 서버가 아는 단계보다 뒤면 409', properties: { type: { const: 'form_step' }, step: { type: 'integer', minimum: 0, maximum: 4 }, values: { type: 'object', additionalProperties: text } } },
          { type: 'object', required: ['type', 'field', 'values'], description: 'API 선택지 조회 — 보기를 API 로 불러오는 항목(field)의 보기를 지금 폼 값(values — 그 항목의 remoteInputs 만 읽는다)으로 불러 폼 메시지의 remote 에 담는다. 폼 값은 저장하지 않는다. 같은 대화에는 한 번에 하나만 보낸다(늦은 쪽은 409)', properties: { type: { const: 'form_options' }, field: { ...text, pattern: '^[a-z][a-z0-9_]{0,40}$' }, values: { type: 'object', additionalProperties: text } } },
          { type: 'object', required: ['type', 'field', 'query'], description: '주소 찾기 — 주소 찾기 도구가 있는 주소 항목(field)에서 검색어(query, 2~60자)로 주소를 찾아 폼 메시지의 address 에 담는다. 폼 값은 저장하지 않고 검색어는 남기지 않는다. 선택지 조회와 같은 30번 한도를 함께 센다', properties: { type: { const: 'form_address' }, field: { ...text, pattern: '^[a-z][a-z0-9_]{0,40}$' }, query: { ...text, maxLength: 60 } } },
          { type: 'object', required: ['type', 'field', 'phone'], properties: { type: { const: 'send_code' }, field: text, phone: text } },
          { type: 'object', required: ['type', 'field', 'code'], properties: { type: { const: 'check_code' }, field: text, code: text } },
          { type: 'object', required: ['type', 'index'], properties: { type: { const: 'pick' }, index: { type: 'integer', minimum: 0 } } },
          { type: 'object', required: ['type', 'field', 'index'], description: '폼 안 목록의 줄 고르기 — 목록 항목(field)의 그린 줄 순번(index, 0부터)과 지금 폼 값(values). 항목 동작이 submit 이면 바로 제출, next 면 그 단계 [다음]과 같다. 그린 줄 밖 · 숨겨진 항목 · 낡은 API 목록이면 409', properties: { type: { const: 'form_pick' }, field: { ...text, pattern: '^[a-z][a-z0-9_]{0,40}$' }, index: { type: 'integer', minimum: 0 }, values: { type: 'object', additionalProperties: text } } },
          { type: 'object', required: ['type', 'field'], description: '흉내 본인인증 시작 — 새 거래를 만들고 폼 메시지 idv[field].url 에 창 주소를 싣는다. 이미 완료 · 한 폼 5번 넘음 · IDV_PROVIDER 가 mock 이 아니면 409', properties: { type: { const: 'idv_start' }, field: { ...text, pattern: '^[a-z][a-z0-9_]{0,40}$' }, values: { type: 'object', additionalProperties: text, description: '지금 폼 값 — 보이는 조건을 이 값으로 본다(없으면 서버가 아는 값)' } } },
          { type: 'object', required: ['type', 'field'], description: '흉내 본인인증 상태 확인 — 창의 신호를 받았거나, 창이 신호 없이 닫혔을 때(closed: true → 취소). 10분이 지났으면 만료', properties: { type: { const: 'idv_status' }, field: { ...text, pattern: '^[a-z][a-z0-9_]{0,40}$' }, closed: { type: 'boolean' } } },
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
          browserUntil: { ...browserUntil, description: '입력 응답에서 — 브라우저 토큰이 있는 대화이고 봇이 아직 「이 브라우저에서 이어 보기」이며 끝나지 않았을 때만. 없으면 화면은 localStorage 기록을 지운다' },
        },
      },
      Started: {
        type: 'object',
        required: ['sessionId', 'release', 'resumeToken', 'messages', 'wait', 'ended', 'closed', 'handoff'],
        additionalProperties: false,
        properties: {
          sessionId: { type: 'string', pattern: '^[0-9a-f]{32}$' },
          release: { type: 'integer', description: '이 대화가 끝까지 쓰는 릴리스' },
          resumeToken: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$', description: '이 대화만의 이어 보기 토큰. 새로 고친 뒤 GET /v1/sessions/{sessionId} 의 X-Resume-Token 헤더로 보낸다. 서버는 원문을 저장하지 않는다(다시 받을 수 없음)' },
          browserToken: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$', description: '봇이 「이 브라우저에서 이어 보기」일 때만. 새 탭 · 브라우저를 다시 켠 뒤 GET /v1/sessions/{sessionId} 의 X-Browser-Token 헤더로 보낸다(localStorage 에 sessionId · browserToken · browserUntil 만)' },
          browserUntil,
          messages: { type: 'array', items: ref('Message') },
          wait: { $ref: '#/components/schemas/View/properties/wait' },
          ended: { type: 'boolean' },
          closed: { type: 'boolean' },
          handoff: { type: 'boolean' },
        },
      },
      Resumed: {
        type: 'object', description: '새로 고친 화면이 다시 그릴 대화 — 지난 보기 버튼도 replies(stale)로 온다',
        required: ['sessionId', 'release', 'messages', 'wait', 'ended', 'closed', 'handoff'],
        additionalProperties: false,
        properties: {
          sessionId: { type: 'string', pattern: '^[0-9a-f]{32}$' },
          release: { type: 'integer' },
          resumeToken: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$', description: '브라우저 토큰으로 이어 받았을 때만 — 이 탭의 새 탭 토큰. 그 뒤 새로 고침은 이것으로(sessionStorage)' },
          browserUntil,
          messages: { type: 'array', items: ref('Message') },
          wait: { $ref: '#/components/schemas/View/properties/wait' },
          ended: { type: 'boolean' },
          closed: { type: 'boolean' },
          handoff: { type: 'boolean' },
        },
      },
      ReauthNeeded: {
        type: 'object', description: '인증한 대화라 지난 말 대신 다시 인증을 청한다. hint 는 휴대폰 인증일 때 가운데를 가린 번호',
        required: ['sessionId', 'reauth'], additionalProperties: false,
        properties: {
          sessionId: { type: 'string', pattern: '^[0-9a-f]{32}$' },
          reauth: { type: 'object', required: ['kind'], additionalProperties: false, properties: { kind: { enum: ['phone', 'idv'] }, hint: { type: 'string', pattern: '^010-\\*{4}-\\d{4}$' } } },
        },
      },
      ReauthStep: {
        type: 'object', description: '다시 인증 진행 — send 뒤(sent · until · testCode), idv 뒤(state open · url), idv_status 가 아직 끝나지 않음(open · cancel · expired). left 는 남은 횟수',
        required: ['sessionId', 'reauth'], additionalProperties: false,
        properties: {
          sessionId: { type: 'string', pattern: '^[0-9a-f]{32}$' },
          reauth: {
            type: 'object', required: ['kind', 'left'], additionalProperties: false,
            properties: {
              kind: { enum: ['phone', 'idv'] },
              hint: { type: 'string', pattern: '^010-\\*{4}-\\d{4}$' },
              sent: { const: true },
              until: { type: 'string', format: 'date-time', description: '인증번호 만료 시각' },
              testCode: { type: 'string', pattern: '^\\d{6}$', description: '문자 발송기가 없는 동안 화면에 보여 줄 인증번호' },
              state: { enum: ['open', 'cancel', 'expired'] },
              url: { type: 'string', description: '흉내 본인인증 창 주소(open 일 때)' },
              left: { type: 'integer', minimum: 0 },
            },
          },
        },
      },
      ReauthError: {
        type: 'object', required: ['message'], additionalProperties: false,
        properties: { message: text, left: { type: 'integer', minimum: 0, description: '남은 횟수(틀렸을 때)' } },
      },
      Message: {
        description: 'type 으로 종류를 가른다',
        oneOf: [ref('UserMessage'), ref('BotMessage'), ref('NoticeMessage'), ref('FormMessage'), ref('ListMessage'), ref('WebMessage'), ref('ChartMessage')],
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
          replies: { type: 'array', items: text, description: '고를 보기. 이 메시지가 답을 기다리는 동안에만 있다(이어 보기 GET 에서는 지난 보기도 stale 과 함께 온다)' },
          stale: { const: true, description: '이어 보기 GET 에서만 — 지난 보기라 누를 수 없음(회색)' },
          suggest: { const: true, description: '이어 보기 GET 에서만 — 「제안만」 버튼 노드의 말' },
          miss: { const: true, description: '답하지 못한 말(문서 근거 없음 · 폴백 시나리오 · 되묻기 실패) — 화면이 봇 얼굴을 「못 찾음」 표정으로 그린다' },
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
          submitLabel: { ...text, description: '확인 버튼 문구(없으면 화면의 기본 문구)' },
          display: { type: 'string', enum: ['sheet'], description: '전체 화면 시트로 보인다(없으면 채팅 안 카드)' },
          steps: { type: 'array', description: '단계형 시트의 단계(단계가 있을 때만). keys 는 그 단계 항목의 저장 이름', items: { type: 'object', properties: { title: text, desc: text, keys: { type: 'array', items: text } } } },
          step: { type: 'integer', description: '서버가 아는 지금 단계(0부터). 제출 오류면 오류 항목 가운데 가장 앞 단계. 끝나지 않은 단계형 폼에만 있다' },
          adjusted: { type: 'array', items: text, description: '단계 검증이 값을 고쳐 넣은 항목 — 화면은 그 항목 아래 「확인 후 바뀌었어요」를 보인다' },
          open: { type: 'string', enum: ['auto'], description: '시트를 처음 보일 때 한 번 자동으로 연다(없으면 입구 카드의 버튼으로 연다)' },
          fixed: { type: 'object', additionalProperties: { type: 'boolean' }, description: '폼 밖 대화 변수를 보는 보이는 조건을 서버가 판정한 값(항목 열쇠 → 보임). 화면은 이 항목들을 이 값대로, 나머지는 cond.ts visibleOf 로 판정한다' },
          formError: { type: 'object', required: ['kind', 'text'], properties: { kind: { type: 'string', enum: ['check', 'system'] }, text }, description: '제출 시 검증의 실패 문구 — check 는 업무 실패(입력을 고쳐 다시), system 은 시스템 오류(잠시 뒤 다시). 실패 문구를 보일 항목을 정했으면 errors 에 들어간다' },
          checking: { type: 'boolean', description: '확인 버튼이 바깥 API 로 확인한다 — 화면은 보내는 동안 「확인하는 중」을 보인다' },
          remote: {
            type: 'object', description: 'API 선택지(항목 열쇠 → 지금 상태). 끝나지 않은 폼에만 있다. 항목에 결과가 없거나 for 가 지금 값과 다르면 화면은 「불러오는 중」으로 보고 form_options 를 보낸다',
            additionalProperties: {
              type: 'object', required: ['state', 'for'], additionalProperties: false,
              properties: {
                state: { type: 'string', enum: ['wait', 'ok', 'empty', 'error'], description: 'wait 이 폼 입력 · 상위 항목이 먼저 · ok 보기 · empty 0건 · error 불러오지 못함' },
                choices: { type: 'array', items: { type: 'object', required: ['value', 'label'], additionalProperties: false, properties: { value: text, label: text } }, description: 'state 가 ok 일 때만' },
                text: { ...text, description: 'wait · empty · error 일 때 보일 문구' },
                for: { type: 'object', additionalProperties: text, description: '이 결과를 만든 이 폼 항목 값(remoteInputs 만)' },
                retry: { const: false, description: '조회 한도(폼 하나 30번)에 걸린 오류 — [다시 시도]를 보이지 않는다' },
              },
            },
          },
          address: {
            type: 'object', description: '주소 찾기 결과(항목 열쇠 → 지금 상태). 끝나지 않은 폼에만, 찾아 본 항목에만 있다',
            additionalProperties: {
              type: 'object', required: ['state'], additionalProperties: false,
              properties: {
                state: { type: 'string', enum: ['wait', 'ok', 'empty', 'error'], description: 'wait 검색어가 짧음 · ok 결과 · empty 0건 · error 찾지 못함' },
                rows: { type: 'array', items: { type: 'object', required: ['road', 'zip', 'sub'], additionalProperties: false, properties: { road: text, zip: text, sub: text } }, description: 'state 가 ok 일 때만, 20개까지 — 기본주소(도로명) · 우편번호 · 보조 표시(지번)' },
                text: { ...text, description: 'wait · empty · error 일 때 보일 문구' },
                retry: { const: false, description: '조회 한도(폼 하나 30번)에 걸린 오류 — 다시 찾기를 막는다' },
              },
            },
          },
          lists: {
            type: 'object', description: '폼 안 목록(항목 열쇠 → 그린 줄). 끝나지 않은 폼에만 있다. API 목록은 for 가 지금 값과 다르면 화면이 form_options 를 보낸다',
            additionalProperties: {
              type: 'object', required: ['state', 'layout', 'cols', 'fold', 'scope', 'css', 'cards', 'names', 'chosen'], additionalProperties: false,
              properties: {
                state: { type: 'string', enum: ['wait', 'ok', 'empty', 'error'] },
                layout: text, cols: { type: 'integer' }, fold: { type: 'integer' }, scope: text,
                css: { ...text, description: '범위를 묶은 CSS(목록 노드와 같은 규칙)' },
                cards: { type: 'array', items: { type: 'array', items: ref('Rich') }, description: '줄마다 정리된 카드' },
                names: { type: 'array', items: text, description: '줄마다 읽히는 이름(표시값)' },
                chosen: { oneOf: [{ type: 'integer' }, { type: 'null' }], description: '고른 줄 순번' },
                text: { ...text, description: 'wait · empty · error 일 때 보일 문구' },
                for: { type: 'object', additionalProperties: text, description: 'API 목록 — 이 결과를 만든 폼 값(remoteInputs 만)' },
                retry: { const: false, description: '조회 한도에 걸린 오류' },
              },
            },
          },
          idv: {
            type: 'object', description: '흉내 본인인증(항목 열쇠 → 지금 상태). 본인인증 항목이 있는 끝나지 않은 폼에만 있다',
            additionalProperties: {
              type: 'object', required: ['state'], additionalProperties: false,
              properties: {
                state: { type: 'string', enum: ['ready', 'open', 'cancel', 'fail', 'done', 'expired'] },
                url: { ...text, description: 'open 일 때만 — /v1/idv/mock/{tx}?t={token}. 화면은 앞에 /runtime 을 붙여 연다' },
                shown: { type: 'object', required: ['name', 'phone'], additionalProperties: false, properties: { name: text, phone: text }, description: 'done 일 때만 — 가린 이름 · 번호' },
                text: { ...text, description: 'cancel · fail · expired 문구' },
              },
            },
          },
          closedBy: { type: 'string', enum: ['done', 'exit', 'check_fail', 'verify_fail', 'abandoned'], description: '닫힌 폼의 까닭 — 완료 · 나가기 · 검증 실패 · 인증 실패 · 다른 문의로 넘어감. 예전 대화에는 없다' },
          title: text,
          desc: text,
          fields: {
            type: 'array',
            items: {
              type: 'object', required: ['key', 'label', 'type'],
              properties: {
                key: text, label: text, type: { ...text, description: 'text · number · radio · select · date · time · phone_verify · bizno · consent · address · list · idv. date · time 은 고객이 말로 적으면(「내일」 · 「오후 2시」) 서버가 읽어 「11/29(일)」 · 「14:00」으로 남긴다. consent 는 동의하면 「예」, address 는 {key} · {key}_detail · {key}_zip 세 칸' }, required: { type: 'boolean' },
                options: { type: 'array', items: text, description: '보기의 저장값(옛 화면용). 새 화면은 choices' },
                choices: { type: 'array', items: { type: 'object', required: ['value', 'label'], properties: { value: text, label: text, parent: text, wide: { type: 'boolean' } } }, description: '보기 — 표시명 · 저장값 · 상위값(parent 항목의 저장값) · 한 줄 전체' },
                parent: { ...text, description: '상위 선택 항목 — 고른 상위값의 보기만 보여 주고 받는다' },
                hint: text,
                maxLength: { type: 'integer', description: '글자 항목의 최대 글자 수' },
                digits: { type: 'object', properties: { min: { type: 'integer' }, max: { type: 'integer' } }, description: '숫자 항목의 자릿수' },
                range: { const: 'any', description: '날짜 항목이 지난 날도 받으면' },
                columns: { type: 'integer', description: '선택 버튼을 한 줄에 몇 개(없으면 자동)' },
                min: { type: 'integer', description: '여러 개 고르기(checkbox): 최소 개수(필수면 1 이상). 값은 고른 저장값들을 쉼표로 이은 글로 낸다(예: "red,blue")' },
                max: { type: 'integer', description: '여러 개 고르기(checkbox): 최대 개수(없으면 제한 없음)' },
                remote: { const: true, description: '보기를 API 로 불러오는 항목 — choices · options 가 없고 보기는 폼 메시지의 remote 에 온다' },
                remoteInputs: { type: 'array', items: text, description: '조회에 쓰는 이 폼 항목 — 모두 값이 있어야(상위 항목은 골라야) 조회할 수 있다' },
                emptyText: { ...text, description: '0건 문구(없으면 서버 기본 문구가 remote.text 로 온다)' },
                list: { type: 'object', required: ['tap'], properties: { tap: { type: 'string', enum: ['select', 'submit', 'next'] }, remote: { const: true }, remoteInputs: { type: 'array', items: text } }, description: '목록 항목(type list) — 누르면 동작 · API 목록이면 remote. 그린 줄은 폼 메시지의 lists[key]' },
                idv: { type: 'object', required: ['button'], properties: { button: text, unavailable: { const: true } }, description: '흉내 본인인증 항목(type idv) — 버튼 문구, unavailable 이면 「사용할 수 없음」. 상태는 폼 메시지의 idv[key]' },
                search: { const: true, description: '주소 항목에 주소 찾기 도구가 있다 — 화면은 [주소 찾기]를 보이고 form_address 를 보낸다(날짜 항목의 remote 는 고를 수 있는 날을 remote.choices 에 YYYY-MM-DD 로 받는다)' },
                visible: { description: '다른 항목의 값에 따라 보일 때의 조건(op in 이면 values 중 하나)', oneOf: [{ type: 'null' }, { type: 'object', required: ['target', 'op', 'value'], properties: { target: text, op: text, value: text, values: { type: 'array', items: text } } }] },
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
                until: { type: 'integer', description: '받은 인증번호의 유효 시각(밀리초). 남은 시간 표시용' },
                left: { type: 'integer', description: '남은 확인 횟수' },
                wait: { type: 'integer', description: '다시 받기까지 남은 초' },
              },
            },
          },
          done: { type: 'boolean' },
          abandoned: { type: 'boolean', description: '다른 문의로 넘어가 닫혔다' },
        },
      },
      ListMessage: {
        type: 'object', required: ['index', 'type', 'title', 'layout', 'cols', 'fold', 'pick', 'scope', 'css', 'cards', 'names', 'chosen', 'done'], additionalProperties: false,
        description: '목록. 관리자가 정한 항목 틀로 그린 카드(정리된 나무)와 범위를 묶은 CSS 를 싣는다 — 원래 항목 값은 싣지 않는다(틀에 쓴 것만 보인다)',
        properties: {
          index,
          type: { const: 'list' },
          title: { ...text, description: '목록 위 안내 문구' },
          layout: { enum: ['vertical', 'carousel', 'grid'], description: '세로 목록 · 가로로 넘기기(휴대전화는 밀어서, PC 는 좌우 버튼) · 바둑판' },
          cols: { type: 'integer', minimum: 2, maximum: 4, description: '바둑판의 한 줄 칸 수' },
          fold: { type: 'integer', minimum: 0, description: '처음에 보일 개수이자 「더보기」로 더 펼칠 개수. 0 이면 접지 않는다' },
          pick: { enum: ['next', 'none', 'link'], description: 'next 는 한 번 골라 다음 단계로(입력 pick), link 는 항목의 링크를 새 창으로(여러 번), none 은 보여 주기만' },
          scope: { type: 'string', pattern: '^l[0-9]+$', description: '목록 상자의 data-lst 값 — css 의 선택자가 모두 이 상자 안으로 묶여 있다' },
          css: { ...text, description: '범위를 묶은 CSS(<style> 의 글자로 넣는다). url() 은 모두 /runtime/v1/media 다' },
          cards: { type: 'array', maxItems: 20, items: { type: 'array', items: ref('Rich') }, description: '항목마다 그린 카드' },
          names: { type: 'array', items: text, description: '항목마다 읽히는 이름(누르는 곳의 이름)' },
          links: { type: 'array', items: text, description: 'pick 이 link 일 때 항목마다 열 주소(http(s)). 열 수 없는 항목은 빈 값' },
          chosen: { oneOf: [{ type: 'null' }, { type: 'integer', minimum: 0 }], description: '고른 항목의 순번' },
          done: { type: 'boolean' },
          compacted: { type: 'boolean', description: '대화가 길어 지난 목록의 카드를 줄여 두었다(고른 항목은 말풍선으로 남아 있다)' },
        },
      },
      WebMessage: {
        type: 'object', required: ['index', 'type', 'ok', 'title', 'body', 'truncated', 'fold', 'display', 'open', 'lead'], additionalProperties: false,
        description: '웹 콘텐츠. 노드가 실행될 때 한 번 가져와 정리한 본문(정리된 나무 — 원문 HTML 은 싣지 않는다). ok 가 거짓이면 「불러오지 못했어요」 카드',
        properties: {
          index,
          type: { const: 'web' },
          ok: { type: 'boolean' },
          title: text,
          desc: text,
          site: { ...text, description: '출처(호스트). 출처 표시를 켰을 때만' },
          url: { ...text, description: '[원문 보기] 주소(http(s)). 출처 표시를 켰고 주소로 가져왔을 때만' },
          body: { type: 'array', items: ref('Rich'), description: '정리된 본문(이미지는 /runtime/v1/media, 유튜브는 { t: "yt" })' },
          truncated: { type: 'boolean', description: '길이 상한으로 일부만 담았다' },
          fold: { type: 'boolean', description: '대화창 카드에서 긴 글을 접고 [더보기]' },
          display: { enum: ['card', 'sheet'], description: '대화창 카드 / 전체 화면 시트(채팅에는 입구 카드가 남는다)' },
          open: { enum: ['button', 'auto'], description: '시트를 [자세히 보기]로 / 도착하면 자동으로(새로 온 것만)' },
          cover: { ...text, description: '입구 카드의 섬네일(/runtime/v1/media)' },
          lead: { ...text, description: '본문 앞부분(160자)' },
          failText: { ...text, description: 'ok 가 거짓일 때의 안내' },
          compacted: { type: 'boolean', description: '대화가 길어 지난 본문을 줄여 두었다(입구만 남음)' },
        },
      },
      ChartMessage: {
        type: 'object', required: ['index', 'type', 'kind', 'title', 'desc', 'unit', 'labels', 'series', 'summary'], additionalProperties: false,
        description: '차트. 그린 결과를 HTML 이 아니라 데이터로 보낸다 — 화면이 SVG 로 그리고 같은 값의 표를 늘 함께 둔다(화면 읽기 도구는 summary 와 표를 읽는다)',
        properties: {
          index,
          type: { const: 'chart' },
          kind: { enum: ['line', 'bar'] },
          title: text,
          desc: text,
          unit: { ...text, description: '값 뒤에 붙일 글(「건」 · 「원」)' },
          labels: { type: 'array', items: text, maxItems: 60, description: '가로축 이름(휴대폰 · 사업자번호 꼴은 가린 값)' },
          series: {
            type: 'array', maxItems: 3, items: {
              type: 'object', required: ['label', 'color', 'values'], additionalProperties: false,
              properties: {
                label: text,
                color: { enum: ['blue', 'orange', 'green', 'purple', 'red'], description: '정해 둔 다섯 색의 이름 — 실제 색(밝은 · 어두운 바탕)은 화면이 정한다' },
                values: { type: 'array', items: { oneOf: [{ type: 'number' }, { type: 'null' }] }, description: 'labels 와 같은 차례. null 은 읽지 못한 값(선은 끊고 막대는 비우고, 표에는 「—」)' },
              },
            },
          },
          summary: { ...text, description: '한 줄 요약(계열마다 가장 많은 · 가장 적은 값과 그 가로축) — 차트의 aria-label 과 말풍선 아래 글' },
          compacted: { type: 'boolean', description: '대화가 길어 지난 차트를 줄여 두었다(labels · series 가 비고 요약만 남음)' },
        },
      },
      Rich: {
        description: '정리된 나무 — 글자이거나 요소. 화면은 React 요소로만 그린다(innerHTML 을 쓰지 않는다). 이미지 src 는 모두 /runtime/v1/media',
        oneOf: [
          { type: 'string' },
          {
            type: 'object', required: ['t'], additionalProperties: false,
            properties: {
              t: { type: 'string', pattern: '^[a-z][a-z0-9]*$', description: '태그(남기는 태그만). yt 는 유튜브 섬네일 — 누르면 youtube-nocookie 로 재생' },
              a: { type: 'object', additionalProperties: { type: 'string' }, description: '속성(class · src · alt · href 등 남기는 것만)' },
              c: { type: 'array', items: { $ref: '#/components/schemas/Rich' } },
            },
          },
        ],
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
