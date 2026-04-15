# 🛡️ HI-ZARVIS

> 확장 가능한 MCP 하네스 — 컨텍스트 엔진 · Git 통합 · 심볼 인덱싱 · 실시간 대시보드  
> 의존성 2개 · 소스 3,547줄 · 메모리 안전 · 17개 MCP 도구

---

## 뭘 하는 건가?

Claude Code에서 MCP 도구를 호출하면 응답 전체가 컨텍스트 윈도우에 쌓입니다. HI-ZARVIS는 **모든 도구 응답이 Claude에 도달하기 전에** 파이프라인을 거칩니다:

```
도구 호출
    │
    ▼
① Cache Check ─── 히트 → 한 줄 반환 (토큰 0)
    │ miss
    ▼
② Execute ─────── 핸들러 실행
    │
    ▼
③ Sanitize ────── API Key 마스킹
    │
    ▼
④ Refine ──────── 안전한 도구만, 긴 응답 압축
    │
    ▼
⑤ Store ───────── .hi-zarvis/ JSON 영속 + 캐시 저장
    │
    ▼
⑥ RAG + Git ───── 히스토리 검색 + Git 브랜치/diff 주입
    │
    ▼
Claude에 반환
```

추가로 프로젝트의 **구조적 문맥**(함수/클래스 심볼맵)과 **시간적 문맥**(Git 커밋/diff)을 AI에게 제공하여, "이 함수 어디서 호출돼?", "어제 뭘 작업했지?" 같은 질문에 즉시 답할 수 있습니다.

---

## 모니터링

### 1. 도구 응답 내 상태 라인

```
[✂️ safe_trim: ~280 토큰 절감]

[📚 관련 히스토리]
• analyze (3분 전): function hello() 분석 결과...

[🌿 Git]
🌿 feature/login (2 modified, 1 new)

[📝 현재 변경 중]
src/auth.ts: async function handleLogin(
src/middleware.ts: export function authMiddleware(

⚡ 캐시 히트 (2분 전 결과 재사용)
```

### 2. 실시간 대시보드 `http://localhost:3800`

MCP 서버와 같은 프로세스에서 SSE 스트림으로 실시간 파이프라인 이벤트를 표시합니다. 브라우저 탭 하나 열어두면 코딩 중 모니터링.

---

## Context Engine — 3가지 전략

`.hi-zarvis/` 폴더에 JSON 영속. 세션 간 히스토리 유지.

```
.hi-zarvis/
├── history.json    ← RAG 히스토리 (7일 보관, Atomic Write)
├── cache.json      ← 결과 캐시 (5분 TTL)
├── symbols.json    ← 심볼 인덱스 (파일 해시 증분)
└── stats.json      ← 누적 통계 (세션 횟수, 총 절감량)
```

I/O 안전: 쓰기는 5초 디바운스 + `tmp → rename` 원자적 쓰기. `Ctrl+C`에도 파일 깨짐 없음. 깨진 JSON 자동 백업 복구.

### 1. RAG for History

도구 결과를 키워드 추출 + 요약(300자)으로 인덱싱. 저장 시 `searchTokens` 사전 계산으로 검색 시 재토큰화 없음. TF-IDF 기반 유사도 검색. 이전 세션 히스토리도 검색 가능.

### 2. Prompt Caching

도구명 + 입력의 deep stable stringify 해시로 5분 캐싱. 중첩 객체도 키 순서 무관 동일 해시. 캐시 히트 시 한 줄만 반환. 부작용 도구 자동 제외.

### 3. Pre-Send Refinement (화이트리스트)

`SAFE_TO_REFINE`에 등록된 상태 보고 도구만 정제. 코드/JSON/에러/미등록 도구는 절대 건드리지 않음 (6단계 안전 체크). 히스토리에는 원본 기준으로 저장.

---

## Git 통합

Null Object Pattern으로 `.git` 없으면 에러 없이 스킵. 있으면 자동 활성화.

- `child_process.execSync`로 git CLI 직접 호출 (의존성 0)
- 브랜치 상태, 최근 커밋, `git diff --stat`, 함수 단위 diff 요약
- `.env`, `.pem` 등 민감 파일 자동 필터링 (diff/log에서 제외)
- 5초 타임아웃 + 512KB 버퍼 제한 (큰 레포 행 방지)
- 코드 관련 도구 호출 시에만 diff 주입 (토큰 절약)

---

## 심볼 인덱싱 (경량 AST)

ts-morph 없이 정규식으로 심볼 추출. hi-ai 메모리 문제(200MB) 해결.

- TypeScript/JavaScript + Python 지원
- 함수, 클래스, 인터페이스, 타입, 메서드, import 관계 추출
- 파일 MD5 해시 기반 증분 업데이트 (변경된 파일만 재분석)
- `.hi-zarvis/symbols.json`에 atomic write 영속
- 파일 500개, 100KB 이상 스킵 제한 (메모리 보호)
- 심볼 검색, 참조 검색, 의존성 그래프, 프로젝트 지형도

---

## hi-ai 메모리 문제 vs HI-ZARVIS

| hi-ai | HI-ZARVIS |
|---|---|
| `static instances: Map` 무한 증가 | static 없음, 함수 스코프 관리 |
| ts-morph 200MB AST 캐시 | 정규식 심볼 추출 (~1MB) |
| SQLite 커넥션 누수 | JSON 파일 + atomic write |
| `Ctrl+C` 시 데이터 손실 | tmp→rename 원자적 쓰기 + 깨진 파일 복구 |
| 검색 시 매번 토큰화 | `searchTokens` 사전 계산 |
| 1뎁스 캐시 키 직렬화 | deep stable stringify |
| 종료 시 cleanup 불완전 | `disposeAll()` + SIGINT 핸들링 |
| 의존성 8개 | **의존성 2개** |

---

## 설치

```bash
git clone https://github.com/keneth80/hi-zarvis.git
cd hi-zarvis
npm install
npm run build
npm run test:smoke   # 전체 검증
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

## MCP 도구 (17개)

### Harness (10개)

| 도구 | 기능 |
|------|------|
| `harness_init` | 🛡️ 초기화 (Vault + Claudeignore + 프록시 + Context Engine) |
| `harness_status` | 🛡️ 전체 상태 종합 |
| `vault_status` | 🔐 API Key 인벤토리 (마스킹) |
| `vault_register_key` | 🔐 키 수동 등록 |
| `context_status` | 📊 Context Engine 통계 (RAG + Cache + Refine) |
| `context_search` | 🔍 RAG 히스토리 검색 |
| `claudeignore_status` | 📋 .claudeignore 상태 |
| `claudeignore_check` | 📋 파일 무시 확인 |
| `proxy_config` | 🌐 프록시 설정 |
| `proxy_check` | 🌐 프록시 확인 |

### Code Intelligence (6개)

| 도구 | 기능 |
|------|------|
| `context_scan` | 📐 프로젝트 심볼 스캔 (증분, 변경 파일만) |
| `context_symbol` | 🔍 심볼 검색 (함수/클래스 정의 위치) |
| `context_refs` | 🔗 참조 검색 (어디서 사용되는지) |
| `context_deps` | 📦 의존성 그래프 (import/importedBy) |
| `context_git` | 🌿 Git 상태 (브랜치 + 커밋 + diff 요약) |
| `context_map` | 🗺️ 프로젝트 지형도 (심볼맵 + Git 종합) |

### Utility (1개)

| 도구 | 기능 |
|------|------|
| `get_current_time` | 🕐 현재 시간 |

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

`src/index.ts`에서 `registry.register(createMySkill())` 한 줄 추가.

---

## 구조

```
hi-zarvis/
├── package.json                          # 의존성 2개 (MCP SDK, dotenv)
├── tsconfig.json
├── vitest.config.ts
│
├── src/
│   ├── index.ts                          # MCP 서버 + 6단계 파이프라인 (229줄)
│   ├── test-smoke.ts                     # Smoke Test (290줄)
│   │
│   ├── core/                             # 핵심 모듈
│   │   ├── ContextEngine.ts              # RAG + Cache + Refine + JSON 영속 (732줄)
│   │   ├── SymbolIndex.ts                # 경량 심볼 인덱서, 증분 해시 캐싱 (482줄)
│   │   ├── GitProvider.ts                # Git CLI 래퍼, Null Object Pattern (304줄)
│   │   ├── Dashboard.ts                  # 실시간 웹 대시보드 :3800 (286줄)
│   │   ├── ApiKeyVault.ts                # API Key 보호 + 새니타이즈 (187줄)
│   │   ├── SkillRegistry.ts              # 스킬 플러그인 시스템 (164줄)
│   │   ├── ClaudeignoreManager.ts        # .claudeignore 자동 생성 (164줄)
│   │   └── ProxyConfigurator.ts          # 프록시 설정/감지 (122줄)
│   │
│   ├── skills/                           # 스킬 플러그인 (← 여기에 추가)
│   │   ├── harnessSkill.ts               # Vault/Context/Ignore/Proxy 10개 도구 (114줄)
│   │   ├── codeIntelSkill.ts             # Git + 심볼 6개 도구 (215줄)
│   │   └── _example.ts                   # 스킬 작성 가이드 (77줄)
│   │
│   ├── hooks/                            # Claude Code Hooks (이중 방어)
│   │   ├── hooks.ts                      # PostToolUse/PreToolUse (90줄)
│   │   └── installer.ts                  # .claude/settings.json 등록 (3줄)
│   │
│   └── types/
│       └── index.ts                      # Skill, ToolDef, HarnessConfig (88줄)
│
├── templates/
│   ├── claudeignore.template             # .claudeignore 기본 템플릿
│   └── env.example                       # 환경변수 템플릿
│
├── tests/
│   └── harness.test.ts                   # SkillRegistry + ContextEngine 테스트
│
└── .hi-zarvis/                           # (런타임 생성, Git 제외)
    ├── history.json                      # RAG 히스토리 (7일, atomic write)
    ├── cache.json                        # 결과 캐시 (5분 TTL)
    ├── symbols.json                      # 심볼 인덱스 (해시 증분)
    └── stats.json                        # 누적 통계
```

총 **3,547줄**, 의존성 **2개**, 소스 파일 **16개**, MCP 도구 **17개**.

---

## 라이선스

MIT
