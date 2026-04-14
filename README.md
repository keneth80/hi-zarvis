# 🛡️ HI-ZARVIS

> 확장 가능한 MCP 하네스 — 스킬 플러그인 + 컨텍스트 엔진 + 실시간 대시보드  
> 의존성 2개 · 소스 2,000줄 · 메모리 안전

---

## 뭘 하는 건가?

Claude Code에서 MCP 도구를 호출하면, 그 **응답 전체**가 Claude의 컨텍스트 윈도우에 들어갑니다. 도구 응답이 길면 컨텍스트가 빠르게 차고, API Key가 섞여 있으면 AI에 노출됩니다.

HI-ZARVIS는 **모든 도구 응답이 Claude에 도달하기 전에** 가로채서 정제합니다:

```
도구 호출 요청
    │
    ▼
① Cache Check ─── 히트 → "이전 결과와 동일" 한 줄만 반환 (토큰 0)
    │ miss
    ▼
② Execute ─────── 실제 핸들러 실행
    │
    ▼
③ Sanitize ────── API Key 자동 마스킹 (sk-ant-... → [MASKED])
    │
    ▼
④ Refine ──────── 긴 응답 자동 압축 (코드 보존, 중복 제거, 핵심 추출)
    │
    ▼
⑤ Store ───────── 히스토리에 요약 저장 + 캐시에 결과 저장
    │
    ▼
⑥ RAG Inject ──── 관련 히스토리 검색 → "이전에 이런 결과가 있었음" 주입
    │
    ▼
Claude에 반환 (최소한의 토큰)
```

## 모니터링

하네스가 실제로 일하고 있다는 걸 두 가지로 확인할 수 있습니다:

### 1. 도구 응답 내 상태 라인

도구 결과 끝에 자동으로 추가됩니다:

```
[✂️ summarize: ~340 토큰 절감]

[📚 관련 히스토리]
• analyze (3분 전): function hello() 분석 결과...
• review (5분 전): test.ts 이슈 없음

⚡ 캐시 히트 (2분 전 결과 재사용, 토큰 절감)
```

### 2. 실시간 대시보드

MCP 서버 시작과 동시에 `http://localhost:3800`에서 대시보드가 열립니다.

```
┌─────────────────────────────────────────────────────┐
│ 🛡️ HI-ZARVIS                           uptime: 12m │
├──────────┬──────────┬───────────────────────────────┤
│ 🔐 Vault │ 📊 절감   │ 🔧 Skills                     │
│ 3개      │ ~4.2K    │ [harness(10)] [time(1)]       │
├──────────┴──────────┴───────────────────────────────┤
│ 💾 Cache: 7 hits    🔍 RAG: 23건    ✂️ Refine: 8건  │
├─────────────────────────────────────────────────────┤
│ 📡 Pipeline Events                                  │
│ 3초 전  cache_hit  vault_status  캐시 재사용  -120  │
│ 15초 전 refine     analyze       summarize    -340  │
│ 22초 전 sanitize   find_symbol   API Key 마스킹     │
│ 30초 전 execute    list_memories 45ms                │
│ 31초 전 rag        list_memories 관련 히스토리 주입   │
└─────────────────────────────────────────────────────┘
```

- SSE(Server-Sent Events)로 실시간 업데이트
- 외부 의존성 없이 Node.js http 모듈만 사용
- 브라우저 탭 하나 열어두면 코딩 중 모니터링

---

## Context Engine — 3가지 전략

`.hi-zarvis/` 폴더에 JSON으로 영속 저장. 세션이 끝나도 히스토리와 통계가 유지됩니다.

```
.hi-zarvis/
├── history.json   ← RAG 히스토리 (도구 호출 기록, 7일 보관)
├── cache.json     ← 결과 캐시 (5분 TTL, 자동 정리)
└── stats.json     ← 누적 통계 (세션 횟수, 총 절감량)
```

I/O 최적화: 쓰기는 5초 디바운스로 묶어서 flush. 200건 × 300자 = ~80KB.

### 1. RAG for History (의미론적 검색)

모든 도구 결과를 키워드 추출 + 요약(300자)으로 인덱싱합니다. 다음 도구 호출 시 TF-IDF로 관련 히스토리를 찾아 응답에 주입합니다. **이전 세션의 히스토리도 검색** 가능합니다.

**효과**: Claude가 "아까 이미 분석한 파일"을 다시 호출하지 않음. 외부 벡터 DB 없이 순수 키워드 매칭.

### 2. Prompt Caching (결과 캐싱)

도구명 + 입력 해시를 키로 5분간 캐싱. 같은 요청이 오면 `⚡ 캐시 히트` 한 줄만 반환.

**효과**: 반복 호출 시 토큰 소비 0. LRU 50건, 부작용 도구는 자동 제외.

### 3. Pre-Send Refinement (응답 정제)

2000자 이상의 긴 응답을 Claude에 보내기 전 자동 압축:
- **코드 포함** → 코드 블록 보존, 설명만 압축, 50줄 초과 시 앞뒤만
- **목록 형태** → 처음 7개 + ... + 마지막 3개
- **일반 텍스트** → 중요 문장 추출 (코드 용어, 숫자, 핵심 키워드 우선)

**효과**: 도구 응답 자체가 짧아져서 Claude 컨텍스트 소비 직접 감소.

---

## hi-ai 메모리 문제 vs HI-ZARVIS

| hi-ai | HI-ZARVIS |
|---|---|
| `static instances: Map` 무한 증가 | static 없음, 함수 스코프 관리 |
| ts-morph 200MB 캐시 | ts-morph 제거 (스킬로 lazy-load) |
| SQLite 커넥션 누수 | better-sqlite3 제거 |
| 종료 시 cleanup 불완전 | `dispose()` + SIGINT 핸들링 |
| 의존성 8개 | **의존성 2개** (`@modelcontextprotocol/sdk`, `dotenv`) |

---

## 설치

```bash
git clone https://github.com/keneth80/hi-zarvis.git
cd hi-zarvis
npm install
npm run build
```

`.claude/settings.json`:
```json
{
  "mcpServers": {
    "hi-zarvis": {
      "command": "node",
      "args": ["/path/to/hi-zarvis/dist/index.js"]
    }
  }
}
```

Hooks (외부 MCP 이중 방어):
```bash
npm run hooks:install
```

---

## 스킬 추가

```ts
// src/skills/mySkill.ts
import type { Skill } from '../types/index.js';

export function createMySkill(): Skill {
  return {
    id: 'my-skill',
    name: '내 스킬',
    description: '설명',
    tools: [{
      name: 'my_tool',
      description: '내 도구',
      inputSchema: { type: 'object', properties: { input: { type: 'string' } } },
    }],
    handlers: {
      async my_tool(args) {
        return { content: [{ type: 'text', text: `결과: ${args.input}` }] };
      },
    },
    dispose() { /* 리소스 정리 */ },
  };
}
```

`src/index.ts`에서:
```ts
import { createMySkill } from './skills/mySkill.js';
registry.register(createMySkill());
```

빌드하면 자동으로 MCP 도구로 노출 + 파이프라인 적용.

---

## 빌트인 도구 (12개)

| 도구 | 기능 |
|------|------|
| `harness_init` | 🛡️ 초기화 |
| `harness_status` | 🛡️ 전체 상태 |
| `vault_status` | 🔐 API Key 인벤토리 |
| `vault_register_key` | 🔐 키 등록 |
| `context_status` | 📊 Context Engine 통계 |
| `context_search` | 🔍 RAG 히스토리 검색 |
| `claudeignore_status` | 📋 .claudeignore 상태 |
| `claudeignore_check` | 📋 파일 무시 확인 |
| `proxy_config` | 🌐 프록시 설정 |
| `proxy_check` | 🌐 프록시 확인 |
| `get_current_time` | 🕐 현재 시간 |

---

## 구조

```
hi-zarvis/
├── package.json                          # 의존성 2개 (MCP SDK, dotenv)
├── tsconfig.json                         # TypeScript 설정
├── vitest.config.ts                      # 테스트 설정
│
├── src/
│   ├── index.ts                          # MCP 서버 진입점 + 파이프라인 (217줄)
│   │                                     # Cache → Execute → Sanitize → Refine → RAG
│   │
│   ├── core/                             # 핵심 모듈 (변경 드묾)
│   │   ├── ContextEngine.ts              # RAG + Cache + Refine + JSON 영속 (611줄)
│   │   ├── Dashboard.ts                  # 실시간 웹 대시보드 :3800 (286줄)
│   │   ├── ApiKeyVault.ts                # API Key 보호 + 새니타이즈 (187줄)
│   │   ├── SkillRegistry.ts              # 스킬 플러그인 시스템 (164줄)
│   │   ├── ClaudeignoreManager.ts        # .claudeignore 자동 생성 (164줄)
│   │   └── ProxyConfigurator.ts          # 프록시 설정/감지 (122줄)
│   │
│   ├── skills/                           # 스킬 플러그인 (← 여기에 추가)
│   │   ├── harnessSkill.ts               # 빌트인: Vault/Context/Ignore/Proxy 10개 도구
│   │   └── _example.ts                   # 스킬 작성 가이드 + 시간 도구 예제
│   │
│   ├── hooks/                            # Claude Code Hooks (방법 A 이중 방어)
│   │   ├── hooks.ts                      # PostToolUse/PreToolUse 구현
│   │   └── installer.ts                  # .claude/settings.json 자동 등록
│   │
│   └── types/
│       └── index.ts                      # Skill, ToolDef, HarnessConfig 타입
│
├── templates/
│   ├── .claudeignore.template            # .claudeignore 기본 템플릿
│   └── .env.example                      # 환경변수 템플릿
│
├── tests/
│   └── harness.test.ts                   # SkillRegistry + ContextEngine 테스트
│
└── .hi-zarvis/                           # (런타임 생성, Git 제외)
    ├── history.json                      # RAG 히스토리 (7일 보관)
    ├── cache.json                        # 결과 캐시 (5분 TTL)
    └── stats.json                        # 누적 통계
```

총 **2,123줄**, 의존성 **2개**, 소스 파일 **12개**.

## 라이선스

MIT
