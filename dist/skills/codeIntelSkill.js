/**
 * CodeIntel Skill — Git 컨텍스트 + 심볼 인덱싱
 *
 * 6개 MCP 도구:
 *   context_scan     — 프로젝트 심볼 스캔 (증분)
 *   context_symbol   — 심볼 검색
 *   context_refs     — 참조 검색 (어디서 사용?)
 *   context_deps     — 의존성 그래프
 *   context_git      — Git 상태 + diff 요약
 *   context_map      — 프로젝트 전체 지형도 (심볼맵 + Git)
 */
import { createGitProvider } from '../core/GitProvider.js';
import { SymbolIndex } from '../core/SymbolIndex.js';
export function createCodeIntelSkill(projectRoot, symbolStorePath) {
    let git;
    let symbols;
    const tools = [
        {
            name: 'context_scan',
            description: '📐 프로젝트 심볼 스캔 — 함수/클래스/인터페이스 인덱싱 (증분, 변경된 파일만 재분석)',
            inputSchema: { type: 'object', properties: {} },
        },
        {
            name: 'context_symbol',
            description: '🔍 심볼 검색 — 함수/클래스/타입 이름으로 정의 위치 찾기',
            inputSchema: {
                type: 'object',
                properties: { name: { type: 'string', description: '검색할 심볼 이름' } },
                required: ['name'],
            },
        },
        {
            name: 'context_refs',
            description: '🔗 참조 검색 — 심볼이 어디서 사용되는지 찾기',
            inputSchema: {
                type: 'object',
                properties: { name: { type: 'string', description: '심볼 이름' } },
                required: ['name'],
            },
        },
        {
            name: 'context_deps',
            description: '📦 의존성 그래프 — 파일의 import/importedBy 관계',
            inputSchema: {
                type: 'object',
                properties: { file: { type: 'string', description: '파일 경로' } },
                required: ['file'],
            },
        },
        {
            name: 'context_git',
            description: '🌿 Git 상태 — 브랜치, 최근 커밋, 미커밋 변경사항, 함수 단위 diff',
            inputSchema: { type: 'object', properties: {} },
        },
        {
            name: 'context_map',
            description: '🗺️ 프로젝트 지형도 — 심볼맵 요약 + Git 상태 + 변경 이력 종합',
            inputSchema: { type: 'object', properties: {} },
        },
    ];
    const text = (t) => ({ content: [{ type: 'text', text: t }] });
    const handlers = {
        async context_scan() {
            const result = symbols.scan();
            const stats = symbols.getStats();
            return text([
                `📐 심볼 스캔 완료`,
                ``,
                `분석: ${result.analyzed}개 파일 (신규/변경)`,
                `캐시: ${result.cached}개 파일 (변경 없음)`,
                `제거: ${result.removed}개 파일 (삭제됨)`,
                `총: ${result.total}개 파일, ${stats.symbols}개 심볼`,
            ].join('\n'));
        },
        async context_symbol(args) {
            const name = args.name;
            const results = symbols.findSymbol(name);
            if (results.length === 0) {
                return text(`🔍 "${name}" — 심볼 없음. context_scan을 먼저 실행하세요.`);
            }
            const lines = [`🔍 "${name}" — ${results.length}개 발견\n`];
            for (const s of results.slice(0, 10)) {
                const badge = s.exported ? '📤' : '📎';
                lines.push(`${badge} ${s.kind} ${s.name}  ${s.file}:${s.line}`);
                lines.push(`   ${s.signature}`);
            }
            if (results.length > 10)
                lines.push(`\n... +${results.length - 10}개`);
            return text(lines.join('\n'));
        },
        async context_refs(args) {
            const name = args.name;
            const refs = symbols.findReferences(name);
            if (refs.length === 0) {
                return text(`🔗 "${name}" — 참조 없음`);
            }
            const lines = [`🔗 "${name}" — ${refs.length}곳에서 사용\n`];
            for (const r of refs) {
                lines.push(`  ${r.file}:${r.line}  ${r.context}`);
            }
            return text(lines.join('\n'));
        },
        async context_deps(args) {
            const file = args.file;
            const deps = symbols.getDependencies(file);
            const lines = [`📦 ${file} 의존성\n`];
            lines.push(`imports (${deps.imports.length}):`);
            for (const imp of deps.imports)
                lines.push(`  → ${imp}`);
            lines.push(`\nimportedBy (${deps.importedBy.length}):`);
            for (const by of deps.importedBy)
                lines.push(`  ← ${by}`);
            return text(lines.join('\n'));
        },
        async context_git() {
            if (!git.available) {
                return text('🌿 Git 비활성 (.git 디렉토리 없음)');
            }
            const ctx = git.getFullContext();
            const lines = [];
            if (ctx.branch)
                lines.push(ctx.branch);
            if (ctx.lastCommits.length > 0) {
                lines.push('\n📋 최근 커밋:');
                for (const c of ctx.lastCommits.slice(0, 5)) {
                    const date = c.date.split(' ')[0];
                    lines.push(`  ${c.hash} ${date} ${c.message}`);
                    if (c.files.length > 0) {
                        lines.push(`    ${c.files.slice(0, 3).join(', ')}${c.files.length > 3 ? ` +${c.files.length - 3}` : ''}`);
                    }
                }
            }
            if (ctx.uncommittedSummary) {
                lines.push(`\n📝 미커밋 변경:\n${ctx.uncommittedSummary}`);
            }
            if (ctx.diffHunkSummary) {
                lines.push(`\n🔧 변경된 함수:\n${ctx.diffHunkSummary}`);
            }
            return text(lines.join('\n') || '🌿 Git 정보 없음');
        },
        async context_map() {
            const lines = ['🗺️ 프로젝트 지형도\n'];
            // 심볼맵
            lines.push(symbols.getProjectSummary());
            // Git 상태
            if (git.available) {
                const branch = git.getBranchStatus();
                if (branch)
                    lines.push(`\n${branch}`);
                const diff = git.getDiffSummary();
                if (diff)
                    lines.push(`\n🔧 현재 작업 중:\n${diff}`);
                const commits = git.getRecentCommits(3);
                if (commits.length > 0) {
                    lines.push('\n📋 최근 작업:');
                    for (const c of commits) {
                        lines.push(`  ${c.hash} ${c.message}`);
                    }
                }
            }
            return text(lines.join('\n'));
        },
    };
    return {
        id: 'codeintel',
        name: 'Code Intelligence',
        description: 'Git 컨텍스트 + 심볼 인덱싱 (경량 AST)',
        tools,
        handlers,
        refinePolicy: {
            'context_scan': 'safe', // 스캔 결과 요약 → 압축 가능
            'context_symbol': 'never', // 심볼 정의 위치 → 보호
            'context_refs': 'never', // 참조 목록 → 보호
            'context_deps': 'never', // 의존성 그래프 → 보호
            'context_git': 'auto', // Git 상태 → 짧으면 통과, 길면 내용 기반
            'context_map': 'safe', // 지형도 요약 → 압축 가능
        },
        initialize() {
            git = createGitProvider(projectRoot);
            symbols = new SymbolIndex(projectRoot, symbolStorePath);
        },
        getStatus() {
            const stats = symbols.getStats();
            const gitStatus = git.available ? 'Git ✅' : 'Git ❌';
            return `${gitStatus}, ${stats.files}개 파일, ${stats.symbols}개 심볼`;
        },
        dispose() {
            git.dispose();
            symbols.dispose();
        },
    };
}
//# sourceMappingURL=codeIntelSkill.js.map