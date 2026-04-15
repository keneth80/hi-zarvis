/**
 * ContextEngine — .hi-zarvis/ 폴더 기반 JSON 영속 컨텍스트 엔진
 *
 * 저장소:
 *   .hi-zarvis/
 *   ├── history.json   ← RAG 히스토리 (세션 간 유지)
 *   ├── cache.json     ← 결과 캐시 (TTL 만료 시 정리)
 *   └── stats.json     ← 누적 통계
 *
 * 3가지 전략:
 *   1. RAG for History  — TF-IDF 키워드 검색 + JSON 영속
 *   2. Prompt Caching   — 도구+입력 해시 기반 TTL 캐시
 *   3. Pre-Send Refine  — 긴 응답 자동 압축
 *
 * I/O 최적화:
 *   - 쓰기는 디바운스 (5초 간격으로 묶어서 flush)
 *   - 읽기는 초기화 시 1회만
 *   - 200건 × 300자 ≈ ~80KB → 성능 문제 없음
 */
export interface ContextStats {
    historySize: number;
    historySaved: string;
    cacheSize: number;
    cacheHits: number;
    cacheSaved: number;
    totalRefined: number;
    totalTokensSaved: number;
}
export declare class ContextEngine {
    private history;
    private cache;
    private refiner;
    private statsStore;
    private sessionTokensSaved;
    private sessionRefined;
    private dataDir;
    private git;
    constructor(projectRoot?: string);
    /** GitProvider 주입 (index.ts에서 codeIntelSkill 초기화 후 연결) */
    setGitProvider(git: import('./GitProvider.js').GitProvider): void;
    /** SkillRegistry 연결 → 정제 정책을 스킬 선언에서 조회 */
    setRegistry(registry: import('./SkillRegistry.js').SkillRegistry): void;
    /** 도구 호출 전 — 캐시 체크 */
    checkCache(tool: string, args: Record<string, unknown>): {
        hit: true;
        result: string;
        message: string;
    } | {
        hit: false;
    };
    /** 도구 호출 전 — 관련 컨텍스트 파이프라인 조립 */
    getRelevantContext(tool: string, args: Record<string, unknown>): string | null;
    /** 도구 호출 후 — 정제 + 캐시 + 히스토리 */
    processResponse(tool: string, args: Record<string, unknown>, rawOutput: string): {
        output: string;
        context?: string;
        stats: {
            saved: number;
            strategy: string;
            reason?: string;
        };
    };
    /** 상태 보고 */
    getStatus(): string;
    /** 통계 (대시보드용) */
    getStats(): ContextStats;
    /** 즉시 저장 (셧다운 시) */
    flush(): void;
    dispose(): void;
    private ensureDir;
    private extractKeywords;
    private tokenize;
    private fmtAge;
    private fmtNum;
}
