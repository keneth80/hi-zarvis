#!/usr/bin/env node
/**
 * HI-ZARVIS 연기 테스트 (Smoke Test)
 *
 * Claude Code 없이 MCP 서버를 직접 실행하여 도구 호출을 시뮬레이션.
 *
 * 사용법:
 *   npm run build
 *   node dist/test-smoke.js
 *
 * 또는 ts 직접 실행:
 *   npx tsx src/test-smoke.ts
 */
import { SkillRegistry } from './core/SkillRegistry.js';
import { ApiKeyVault } from './core/ApiKeyVault.js';
import { ContextEngine } from './core/ContextEngine.js';
import { ClaudeignoreManager } from './core/ClaudeignoreManager.js';
import { ProxyConfigurator } from './core/ProxyConfigurator.js';
import { createHarnessSkill } from './skills/harnessSkill.js';
import { createTimeSkill } from './skills/_example.js';
// ── 색상 ──
const G = '\x1b[32m'; // green
const R = '\x1b[31m'; // red
const Y = '\x1b[33m'; // yellow
const C = '\x1b[36m'; // cyan
const D = '\x1b[2m'; // dim
const X = '\x1b[0m'; // reset
const B = '\x1b[1m'; // bold
let passed = 0;
let failed = 0;
function ok(name, detail) {
    passed++;
    console.log(`  ${G}✓${X} ${name}${detail ? `  ${D}${detail}${X}` : ''}`);
}
function fail(name, err) {
    failed++;
    console.log(`  ${R}✗${X} ${name}  ${R}${err}${X}`);
}
async function callTool(registry, vault, context, name, args = {}) {
    const handler = registry.getHandler(name);
    if (!handler)
        throw new Error(`도구 없음: ${name}`);
    // 파이프라인 시뮬레이션: cache → execute → sanitize → refine
    const cached = context.checkCache(name, args);
    if (cached.hit)
        return `[CACHE] ${cached.result.substring(0, 100)}`;
    const result = await handler(args);
    let output = '';
    if (result.content && Array.isArray(result.content)) {
        for (const item of result.content) {
            if (item.type === 'text') {
                const sanitized = vault.sanitize(item.text);
                output += sanitized + '\n';
            }
        }
    }
    const processed = context.processResponse(name, args, output);
    return processed.output;
}
async function main() {
    console.log(`\n${B}${C}🛡️ HI-ZARVIS Smoke Test${X}\n`);
    console.log(`${D}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${X}\n`);
    const projectRoot = process.cwd();
    // ── 1. 모듈 초기화 ──
    console.log(`${Y}[1] 코어 모듈 초기화${X}`);
    let vault;
    let context;
    let claudeignore;
    let proxy;
    let registry;
    try {
        vault = new ApiKeyVault(projectRoot);
        ok('ApiKeyVault 생성');
    }
    catch (e) {
        fail('ApiKeyVault 생성', e.message);
        return;
    }
    try {
        context = new ContextEngine(projectRoot);
        ok('ContextEngine 생성', `.hi-zarvis/ 폴더`);
    }
    catch (e) {
        fail('ContextEngine 생성', e.message);
        return;
    }
    try {
        claudeignore = new ClaudeignoreManager(projectRoot);
        ok('ClaudeignoreManager 생성');
    }
    catch (e) {
        fail('ClaudeignoreManager 생성', e.message);
        return;
    }
    try {
        proxy = new ProxyConfigurator(projectRoot);
        ok('ProxyConfigurator 생성');
    }
    catch (e) {
        fail('ProxyConfigurator 생성', e.message);
        return;
    }
    try {
        registry = new SkillRegistry();
        registry.register(createHarnessSkill(projectRoot, { vault, context, claudeignore, proxy }));
        registry.register(createTimeSkill());
        context.setRegistry(registry); // ★ refinePolicy 조회 연결
        ok('SkillRegistry', `${registry.size}개 스킬, ${registry.toolCount}개 도구`);
    }
    catch (e) {
        fail('SkillRegistry', e.message);
        return;
    }
    // ── 2. 도구 목록 확인 ──
    console.log(`\n${Y}[2] 도구 등록 확인${X}`);
    const tools = registry.getAllTools();
    const expectedTools = [
        'harness_init', 'harness_status', 'vault_status', 'vault_register_key',
        'context_status', 'context_search', 'claudeignore_status', 'claudeignore_check',
        'proxy_config', 'proxy_check', 'get_current_time',
    ];
    for (const name of expectedTools) {
        if (registry.getHandler(name)) {
            ok(name);
        }
        else {
            fail(name, '핸들러 없음');
        }
    }
    // ── 3. 도구 실행 테스트 ──
    console.log(`\n${Y}[3] 도구 실행 테스트${X}`);
    // harness_init
    try {
        const result = await callTool(registry, vault, context, 'harness_init');
        if (result.includes('HI-ZARVIS'))
            ok('harness_init', '초기화 성공');
        else
            fail('harness_init', '예상 출력 없음');
    }
    catch (e) {
        fail('harness_init', e.message);
    }
    // vault_status
    try {
        const result = await callTool(registry, vault, context, 'vault_status');
        if (result.includes('Vault') || result.includes('🔐'))
            ok('vault_status');
        else
            fail('vault_status', '예상 출력 없음');
    }
    catch (e) {
        fail('vault_status', e.message);
    }
    // context_status
    try {
        const result = await callTool(registry, vault, context, 'context_status');
        if (result.includes('Context Engine') || result.includes('📊'))
            ok('context_status');
        else
            fail('context_status', '예상 출력 없음');
    }
    catch (e) {
        fail('context_status', e.message);
    }
    // get_current_time
    try {
        const result = await callTool(registry, vault, context, 'get_current_time');
        if (result.includes('시간') || result.includes('ISO'))
            ok('get_current_time');
        else
            fail('get_current_time', '예상 출력 없음');
    }
    catch (e) {
        fail('get_current_time', e.message);
    }
    // claudeignore_check
    try {
        const result = await callTool(registry, vault, context, 'claudeignore_check', { filePath: '.env' });
        if (result.includes('🚫') || result.includes('무시'))
            ok('claudeignore_check .env', '무시됨 확인');
        else
            fail('claudeignore_check .env', result.substring(0, 80));
    }
    catch (e) {
        fail('claudeignore_check', e.message);
    }
    // proxy_check
    try {
        const result = await callTool(registry, vault, context, 'proxy_check', { provider: 'anthropic' });
        if (result.includes('anthropic'))
            ok('proxy_check anthropic');
        else
            fail('proxy_check', '예상 출력 없음');
    }
    catch (e) {
        fail('proxy_check', e.message);
    }
    // ── 4. Context Engine 파이프라인 테스트 ──
    console.log(`\n${Y}[4] Context Engine 파이프라인${X}`);
    // Cache miss → 저장 → Cache hit (이전 세션 간섭 방지를 위해 매번 다른 키 사용)
    const cacheTestTool = `cache_test_${Date.now()}`;
    const cacheTestArgs = { nonce: Math.random().toString(36).slice(2) };
    try {
        const miss = context.checkCache(cacheTestTool, cacheTestArgs);
        if (!miss.hit)
            ok('Cache miss (첫 호출)');
        else
            fail('Cache miss', '캐시가 이미 존재');
    }
    catch (e) {
        fail('Cache miss', e.message);
    }
    try {
        context.processResponse(cacheTestTool, cacheTestArgs, '테스트 캐시 데이터');
        const hit = context.checkCache(cacheTestTool, cacheTestArgs);
        if (hit.hit)
            ok('Cache hit (재호출)', '캐시 재사용 확인');
        else
            fail('Cache hit', '캐시 미스');
    }
    catch (e) {
        fail('Cache hit', e.message);
    }
    // Refine 테스트 — harness_status(safe 정책)에 3000자 넘는 목록
    try {
        const items = Array.from({ length: 50 }, (_, i) => `- item${i}: this is a description line for entry number ${i} with some extra padding text to make it longer`);
        const header = 'Status Report\nGenerated at ' + new Date().toISOString() + '\n\n';
        const longList = header + items.join('\n');
        // 디버그: 길이 확인
        if (longList.length < 3000) {
            fail('Response Refine', `테스트 데이터 짧음 (${longList.length}자, 3000자 필요)`);
        }
        else {
            const result = context.processResponse('harness_status', {}, longList);
            if (result.stats.strategy !== 'passthrough') {
                ok('Response Refine', `${result.stats.strategy}: ${result.stats.saved} 토큰 절감 (${longList.length}자)`);
            }
            else {
                fail('Response Refine', `passthrough — ${result.stats.reason || '사유 불명'} (${longList.length}자)`);
            }
        }
    }
    catch (e) {
        fail('Response Refine', e.message);
    }
    // RAG 검색
    try {
        context.processResponse('analyze', { file: 'test.ts' }, 'function hello world typescript');
        context.processResponse('review', { file: 'test.ts' }, 'test.ts 코드 리뷰 결과 이상 없음');
        const related = context.getRelevantContext('analyze', { file: 'test.ts' });
        if (related && related.includes('관련 히스토리'))
            ok('RAG 검색', '관련 히스토리 발견');
        else
            fail('RAG 검색', '히스토리 없음');
    }
    catch (e) {
        fail('RAG 검색', e.message);
    }
    // ── 5. API Key 새니타이즈 ──
    console.log(`\n${Y}[5] API Key 새니타이즈${X}`);
    try {
        const dirty = 'Using key sk-ant-abc123xyz789xyz to call API with sk-abcdefghijklmnopqrstuvwxyz';
        const clean = vault.sanitize(dirty);
        if (!clean.includes('sk-ant-') && !clean.includes('sk-abcdef'))
            ok('Vault 새니타이즈', '키 마스킹 확인');
        else
            fail('Vault 새니타이즈', '키가 남아있음');
    }
    catch (e) {
        fail('Vault 새니타이즈', e.message);
    }
    // ── 6. 영속성 확인 ──
    console.log(`\n${Y}[6] JSON 영속성 (.hi-zarvis/)${X}`);
    try {
        const { existsSync } = await import('fs');
        const { join } = await import('path');
        const dir = join(projectRoot, '.hi-zarvis');
        context.flush(); // 강제 저장
        if (existsSync(dir))
            ok('.hi-zarvis/ 디렉토리');
        else
            fail('.hi-zarvis/', '디렉토리 없음');
        if (existsSync(join(dir, 'history.json')))
            ok('history.json');
        else
            fail('history.json', '파일 없음');
        if (existsSync(join(dir, 'cache.json')))
            ok('cache.json');
        else
            fail('cache.json', '파일 없음');
        if (existsSync(join(dir, 'stats.json')))
            ok('stats.json');
        else
            fail('stats.json', '파일 없음');
        // stats 내용 확인
        const stats = JSON.parse((await import('fs')).readFileSync(join(dir, 'stats.json'), 'utf-8'));
        if (stats.sessionCount >= 1)
            ok('stats.json 내용', `세션 ${stats.sessionCount}회, 절감 ${stats.totalTokensSaved}`);
        else
            fail('stats.json 내용', '세션 카운트 0');
    }
    catch (e) {
        fail('영속성', e.message);
    }
    // ── 7. Dispose (메모리 해제) ──
    console.log(`\n${Y}[7] Dispose (메모리 해제)${X}`);
    try {
        context.dispose();
        const stats = context.getStats();
        if (stats.historySize === 0)
            ok('ContextEngine dispose', '히스토리 초기화됨');
        else
            fail('ContextEngine dispose', `${stats.historySize}건 남아있음`);
    }
    catch (e) {
        fail('dispose', e.message);
    }
    try {
        vault.dispose();
        ok('ApiKeyVault dispose');
    }
    catch (e) {
        fail('ApiKeyVault dispose', e.message);
    }
    try {
        await registry.disposeAll();
        if (registry.size === 0)
            ok('SkillRegistry disposeAll', '스킬 0개');
        else
            fail('SkillRegistry disposeAll', `${registry.size}개 남아있음`);
    }
    catch (e) {
        fail('SkillRegistry disposeAll', e.message);
    }
    // ── 결과 ──
    console.log(`\n${D}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${X}`);
    console.log(`\n${B}결과: ${G}${passed} passed${X}${failed > 0 ? `, ${R}${failed} failed${X}` : ''}${X}`);
    if (failed === 0) {
        console.log(`\n${G}${B}🎉 모든 테스트 통과! MCP 서버 실행 준비 완료.${X}`);
        console.log(`\n${D}다음 단계:${X}`);
        console.log(`  ${C}1.${X} .claude/settings.json 에 MCP 서버 등록`);
        console.log(`  ${C}2.${X} Claude Code에서 ${B}harness_init${X} 호출`);
        console.log(`  ${C}3.${X} http://localhost:3800 대시보드 확인\n`);
    }
    else {
        console.log(`\n${R}일부 테스트 실패. 위 에러를 확인하세요.${X}\n`);
        process.exit(1);
    }
}
main().catch(e => {
    console.error(`\n${R}테스트 실행 실패:${X}`, e);
    process.exit(1);
});
//# sourceMappingURL=test-smoke.js.map