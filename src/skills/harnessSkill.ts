/**
 * Harness Skill — 코어 모듈 10개 MCP 도구
 */

import type { Skill, ToolDef, ToolHandler } from '../types/index.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { ApiKeyVault } from '../core/ApiKeyVault.js';
import { ContextEngine } from '../core/ContextEngine.js';
import { ClaudeignoreManager } from '../core/ClaudeignoreManager.js';
import { ProxyConfigurator } from '../core/ProxyConfigurator.js';

export interface HarnessRefs {
  vault: ApiKeyVault;
  context: ContextEngine;
  claudeignore: ClaudeignoreManager;
  proxy: ProxyConfigurator;
}

export function createHarnessSkill(projectRoot: string, refs: HarnessRefs): Skill {
  const { vault, context, claudeignore, proxy } = refs;

  const tools: ToolDef[] = [
    { name: 'harness_init', description: '🛡️ HI-ZARVIS 초기화 — Vault, .claudeignore, 프록시 감지, Context Engine 활성화',
      inputSchema: { type: 'object', properties: { projectRoot: { type: 'string' } } } },
    { name: 'harness_status', description: '🛡️ 전체 상태 종합',
      inputSchema: { type: 'object', properties: {} } },
    { name: 'vault_status', description: '🔐 API Key 보호 상태 (마스킹)',
      inputSchema: { type: 'object', properties: {} } },
    { name: 'vault_register_key', description: '🔐 API Key 수동 등록',
      inputSchema: { type: 'object', properties: { envKey: { type: 'string' }, provider: { type: 'string' } }, required: ['envKey', 'provider'] } },
    { name: 'context_status', description: '📊 Context Engine 상태 — RAG 히스토리, 캐시, 정제 통계',
      inputSchema: { type: 'object', properties: {} } },
    { name: 'context_search', description: '🔍 히스토리에서 관련 컨텍스트 검색 (RAG)',
      inputSchema: { type: 'object', properties: { query: { type: 'string', description: '검색 쿼리' } }, required: ['query'] } },
    { name: 'claudeignore_status', description: '📋 .claudeignore 상태',
      inputSchema: { type: 'object', properties: {} } },
    { name: 'claudeignore_check', description: '📋 파일 무시 여부 확인',
      inputSchema: { type: 'object', properties: { filePath: { type: 'string' } }, required: ['filePath'] } },
    { name: 'proxy_config', description: '🌐 프록시 설정',
      inputSchema: { type: 'object', properties: { mode: { type: 'string', enum: ['none', 'env', 'manual'] }, httpProxy: { type: 'string' }, httpsProxy: { type: 'string' } }, required: ['mode'] } },
    { name: 'proxy_check', description: '🌐 프로바이더별 프록시 확인',
      inputSchema: { type: 'object', properties: { provider: { type: 'string' } }, required: ['provider'] } },
  ];

  const text = (t: string): CallToolResult => ({ content: [{ type: 'text', text: t }] });

  const handlers: Record<string, ToolHandler> = {
    async harness_init() {
      const vr = vault.initialize();
      const cr = claudeignore.initialize();
      const pd = proxy.detect();
      return text([
        '', '╔══════════════════════════════════════════════════╗',
        '║         🛡️  HI-ZARVIS 초기화 완료               ║',
        '╚══════════════════════════════════════════════════╝', '',
        `🔐 Vault: ${vr.loaded}개 키 (${vr.detected.join(', ') || '-'})`,
        `📋 .claudeignore: ${cr.created ? '생성' : '확인'} (${cr.entries}개) [${cr.projectTypes.join(', ') || 'generic'}]`,
        `🌐 Proxy: ${pd.envProxy || '직접 연결'}${pd.isCorpNet ? ' (기업망)' : ''}`,
        `📊 Context Engine: RAG + Cache + Refine 파이프라인 활성`,
        `   도구 응답 자동 정제 → 캐시 → 히스토리 인덱싱`, '',
      ].join('\n'));
    },

    async harness_status() {
      let s = `\n${'═'.repeat(45)}\n  🛡️ HI-ZARVIS\n${'═'.repeat(45)}\n\n`;
      s += vault.getStatus() + '\n';
      s += context.getStatus() + '\n';
      s += proxy.getStatus();
      s += `\n${'═'.repeat(45)}\n`;
      return text(s);
    },

    async vault_status() { return text(vault.getStatus()); },

    async vault_register_key(args) {
      if (!process.env[args.envKey as string]) return text(`⚠️ ${args.envKey} 없음`);
      vault.initialize();
      return text(`✅ 등록\n${vault.getStatus()}`);
    },

    async context_status() { return text(context.getStatus()); },

    async context_search(args) {
      const query = args.query as string;
      const related = context.getRelevantContext('search', { query });
      return text(related || `검색 결과 없음: "${query}"`);
    },

    async claudeignore_status() { return text(claudeignore.getStatus()); },

    async claudeignore_check(args) {
      const ignored = claudeignore.isIgnored(args.filePath as string);
      return text(ignored ? `🚫 ${args.filePath} → 무시됨` : `✅ ${args.filePath} → 접근 가능`);
    },

    async proxy_config(args) {
      proxy.configure(args.mode as any, { http: args.httpProxy as string, https: args.httpsProxy as string });
      return text(`✅ 프록시 (${args.mode})\n${proxy.getStatus()}`);
    },

    async proxy_check(args) {
      const r = proxy.needsProxy(args.provider as string);
      return text(r.needed ? `🌐 ${args.provider}: 프록시 필요 → ${r.proxy}` : `✅ ${args.provider}: 직접 연결`);
    },
  };

  return {
    id: 'harness', name: 'HI-ZARVIS Harness',
    description: 'API Key 보호, Context Engine, .claudeignore, 프록시',
    tools, handlers,
    refinePolicy: {
      'harness_init': 'never',          // 초기화 결과 보호
      'harness_status': 'safe',         // 긴 상태 보고 압축 가능
      'vault_status': 'safe',           // 키 목록 압축 가능
      'vault_register_key': 'never',    // 등록 결과 보호
      'context_status': 'safe',         // 통계 압축 가능
      'context_search': 'never',        // 검색 결과 보호
      'claudeignore_status': 'safe',    // 패턴 목록 압축 가능
      'claudeignore_check': 'never',    // 확인 결과 보호
      'proxy_config': 'never',          // 설정 결과 보호
      'proxy_check': 'safe',            // 프록시 상태 압축 가능
    },
    getStatus: () => '활성',
    dispose: () => { vault.dispose(); context.dispose(); claudeignore.dispose(); proxy.dispose(); },
  };
}
