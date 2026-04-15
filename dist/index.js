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
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema, ListResourcesRequestSchema, ReadResourceRequestSchema, ErrorCode, McpError, } from '@modelcontextprotocol/sdk/types.js';
import { SkillRegistry } from './core/SkillRegistry.js';
import { ApiKeyVault } from './core/ApiKeyVault.js';
import { ContextEngine } from './core/ContextEngine.js';
import { ClaudeignoreManager } from './core/ClaudeignoreManager.js';
import { ProxyConfigurator } from './core/ProxyConfigurator.js';
import { Dashboard } from './core/Dashboard.js';
import { createHarnessSkill } from './skills/harnessSkill.js';
import { createTimeSkill } from './skills/_example.js';
import { createCodeIntelSkill } from './skills/codeIntelSkill.js';
import { createGitProvider } from './core/GitProvider.js';
import path from 'path';
function createServer() {
    const projectRoot = process.cwd();
    const dataDir = path.join(projectRoot, '.hi-zarvis');
    // ── Core ──
    const vault = new ApiKeyVault(projectRoot);
    const context = new ContextEngine(projectRoot);
    const claudeignore = new ClaudeignoreManager(projectRoot);
    const proxy = new ProxyConfigurator(projectRoot);
    // Git → ContextEngine 파이프라인 연결
    const git = createGitProvider(projectRoot);
    context.setGitProvider(git);
    // ── Skills ──
    const registry = new SkillRegistry();
    registry.register(createHarnessSkill(projectRoot, { vault, context, claudeignore, proxy }));
    registry.register(createTimeSkill());
    registry.register(createCodeIntelSkill(projectRoot, path.join(dataDir, 'symbols.json')));
    // Registry → ContextEngine 연결 (정제 정책을 스킬 선언에서 조회)
    context.setRegistry(registry);
    // ── Dashboard ──
    const dashboard = new Dashboard({ vault, context, registry, proxy });
    // ── MCP Server ──
    const server = new Server({ name: 'HI-ZARVIS', version: '1.0.0' }, { capabilities: { tools: {}, resources: {} } });
    server.setRequestHandler(ListToolsRequestSchema, async () => ({
        tools: registry.getAllTools(),
    }));
    server.setRequestHandler(ListResourcesRequestSchema, async () => ({
        resources: [
            { uri: 'zarvis://status', name: '🛡️ Status', description: '전체 상태', mimeType: 'text/plain' },
            { uri: 'zarvis://skills', name: '🔧 Skills', description: '스킬/도구', mimeType: 'text/plain' },
            { uri: 'zarvis://context', name: '📊 Context Engine', description: 'RAG + Cache + Refine', mimeType: 'text/plain' },
        ],
    }));
    server.setRequestHandler(ReadResourceRequestSchema, async (req) => {
        const t = (s) => ({ contents: [{ uri: req.params.uri, mimeType: 'text/plain', text: s }] });
        switch (req.params.uri) {
            case 'zarvis://status': {
                const inv = vault.getInventory();
                const stats = context.getStats();
                return t(`HI-ZARVIS v1.0\n\n🔐 Vault: ${inv.length}개\n📊 절감: ~${stats.totalTokensSaved.toLocaleString()} 토큰\n🌐 Proxy: ${proxy.getConfig().enabled ? '활성' : '비활성'}\n🔧 ${registry.size} skills, ${registry.toolCount} tools\n📡 Dashboard: http://localhost:${3800}`);
            }
            case 'zarvis://skills': return t(registry.getStatus());
            case 'zarvis://context': return t(context.getStatus());
            default: throw new McpError(ErrorCode.InvalidRequest, `Unknown: ${req.params.uri}`);
        }
    });
    // ═══ Tool Execution Pipeline ═══
    server.setRequestHandler(CallToolRequestSchema, async (request) => {
        const { name, arguments: args } = request.params;
        const handler = registry.getHandler(name);
        const safeArgs = args || {};
        if (!handler) {
            throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${name}`);
        }
        try {
            // ① Cache Check
            const cached = context.checkCache(name, safeArgs);
            if (cached.hit) {
                dashboard.pushEvent({
                    timestamp: Date.now(), tool: name, phase: 'cache_hit',
                    detail: `캐시 재사용`, tokensSaved: cached.result.length,
                });
                return { content: [
                        { type: 'text', text: cached.result },
                        { type: 'text', text: `\n${cached.message}` },
                    ] };
            }
            // ② Execute
            const t0 = Date.now();
            const result = await handler(safeArgs);
            dashboard.pushEvent({
                timestamp: Date.now(), tool: name, phase: 'execute',
                detail: `${Date.now() - t0}ms`, tokensSaved: 0,
            });
            // ③ Sanitize
            let rawOutput = '';
            if (result.content && Array.isArray(result.content)) {
                for (const item of result.content) {
                    if (item.type === 'text' && typeof item.text === 'string') {
                        const before = item.text;
                        item.text = vault.sanitize(item.text);
                        if (before !== item.text) {
                            dashboard.pushEvent({
                                timestamp: Date.now(), tool: name, phase: 'sanitize',
                                detail: 'API Key 마스킹됨', tokensSaved: 0,
                            });
                        }
                        rawOutput += item.text + '\n';
                    }
                }
            }
            // ④⑤ Refine + Store
            const processed = context.processResponse(name, safeArgs, rawOutput);
            if (processed.stats.strategy !== 'passthrough' && processed.stats.saved > 0) {
                result.content = [{ type: 'text', text: processed.output }];
                dashboard.pushEvent({
                    timestamp: Date.now(), tool: name, phase: 'refine',
                    detail: processed.stats.strategy, tokensSaved: processed.stats.saved,
                });
                if (processed.stats.saved > 50) {
                    result.content.push({
                        type: 'text',
                        text: `\n[✂️ ${processed.stats.strategy}: ~${processed.stats.saved} 토큰 절감]`,
                    });
                }
            }
            // ⑥ RAG Context
            if (processed.context) {
                result.content.push({ type: 'text', text: `\n${processed.context}` });
                dashboard.pushEvent({
                    timestamp: Date.now(), tool: name, phase: 'rag',
                    detail: '관련 히스토리 주입', tokensSaved: 0,
                });
            }
            return result;
        }
        catch (error) {
            const msg = error instanceof Error ? vault.sanitize(error.message) : 'Unknown';
            if (error instanceof McpError)
                throw error;
            throw new McpError(ErrorCode.InternalError, `Tool failed: ${msg}`);
        }
    });
    return {
        server, registry, dashboard,
        dispose: async () => { dashboard.stop(); git.dispose(); context.dispose(); await registry.disposeAll(); },
    };
}
// ── Exports ──
export { SkillRegistry } from './core/SkillRegistry.js';
export { ApiKeyVault } from './core/ApiKeyVault.js';
export { ContextEngine } from './core/ContextEngine.js';
export { ClaudeignoreManager } from './core/ClaudeignoreManager.js';
export { ProxyConfigurator } from './core/ProxyConfigurator.js';
export { Dashboard } from './core/Dashboard.js';
export { createGitProvider } from './core/GitProvider.js';
export { SymbolIndex } from './core/SymbolIndex.js';
export default function ({ sessionId, config }) {
    const { server, dashboard } = createServer();
    dashboard.start();
    return server;
}
// ── CLI ──
async function main() {
    const { server, registry, dashboard, dispose } = createServer();
    const transport = new StdioServerTransport();
    // 대시보드 시작
    dashboard.start();
    const shutdown = async () => {
        console.error('\n[HI-ZARVIS] 💾 상태를 안전하게 저장하고 종료합니다...');
        await dispose();
        await server.close();
        process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    process.on('uncaughtException', (err) => {
        if (err.message?.includes('EPIPE'))
            return;
        console.error('Uncaught:', err);
        process.exit(1);
    });
    console.error(`[HI-ZARVIS] ${registry.size} skills, ${registry.toolCount} tools`);
    console.error(`[HI-ZARVIS] Pipeline: Cache → Execute → Sanitize → Refine → RAG`);
    await server.connect(transport);
}
if (process.argv[1]?.includes('hi-zarvis') || process.argv[1]?.endsWith('index.js')) {
    main().catch(e => { console.error('Init failed:', e); process.exit(1); });
}
//# sourceMappingURL=index.js.map