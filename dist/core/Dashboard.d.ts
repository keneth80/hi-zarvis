/**
 * Dashboard — 경량 실시간 모니터링 UI
 *
 * MCP 서버와 같은 프로세스에서 별도 포트(기본 3800)로 서빙.
 * 외부 의존성 없이 Node.js 내장 http 모듈만 사용.
 *
 * 기능:
 * - 실시간 파이프라인 이벤트 (SSE 스트림)
 * - Vault / ContextEngine / Skills 상태
 * - 절감 통계 차트
 */
import type { ApiKeyVault } from './ApiKeyVault.js';
import type { ContextEngine } from './ContextEngine.js';
import type { SkillRegistry } from './SkillRegistry.js';
import type { ProxyConfigurator } from './ProxyConfigurator.js';
export interface DashboardRefs {
    vault: ApiKeyVault;
    context: ContextEngine;
    registry: SkillRegistry;
    proxy: ProxyConfigurator;
}
interface PipelineEvent {
    timestamp: number;
    tool: string;
    phase: 'cache_hit' | 'execute' | 'sanitize' | 'refine' | 'rag';
    detail: string;
    tokensSaved: number;
}
export declare class Dashboard {
    private refs;
    private port;
    private httpServer;
    private events;
    private sseClients;
    private readonly MAX_EVENTS;
    constructor(refs: DashboardRefs, port?: number);
    /** 파이프라인 이벤트 기록 (index.ts에서 호출) */
    pushEvent(event: PipelineEvent): void;
    /** 대시보드 서버 시작 */
    start(): void;
    stop(): void;
    private handleRequest;
}
export {};
