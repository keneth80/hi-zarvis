#!/usr/bin/env node
/**
 * HI-ZARVIS — Extensible MCP Harness
 *
 * 파이프라인:
 *   ① Cache → ② Execute → ③ Sanitize → ④ Refine → ⑤ Store → ⑥ RAG
 *
 * 모니터링:
 *   - 도구 응답에 상태 라인 삽입 (Claude가 자연스럽게 표시)
 *   - http://localhost:3800 대시보드 (실시간 SSE 스트림)
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
export { SkillRegistry } from './core/SkillRegistry.js';
export { ApiKeyVault } from './core/ApiKeyVault.js';
export { ContextEngine } from './core/ContextEngine.js';
export { ClaudeignoreManager } from './core/ClaudeignoreManager.js';
export { ProxyConfigurator } from './core/ProxyConfigurator.js';
export { Dashboard } from './core/Dashboard.js';
export { createGitProvider } from './core/GitProvider.js';
export { SymbolIndex } from './core/SymbolIndex.js';
export type { Skill, ToolDef, ToolHandler, HarnessConfig } from './types/index.js';
export default function ({ sessionId, config }: {
    sessionId: string;
    config: any;
}): Server<{
    method: string;
    params?: {
        [x: string]: unknown;
        _meta?: {
            [x: string]: unknown;
            progressToken?: string | number | undefined;
            "io.modelcontextprotocol/related-task"?: {
                taskId: string;
            } | undefined;
        } | undefined;
    } | undefined;
}, {
    method: string;
    params?: {
        [x: string]: unknown;
        _meta?: {
            [x: string]: unknown;
            progressToken?: string | number | undefined;
            "io.modelcontextprotocol/related-task"?: {
                taskId: string;
            } | undefined;
        } | undefined;
    } | undefined;
}, {
    [x: string]: unknown;
    _meta?: {
        [x: string]: unknown;
        progressToken?: string | number | undefined;
        "io.modelcontextprotocol/related-task"?: {
            taskId: string;
        } | undefined;
    } | undefined;
}>;
