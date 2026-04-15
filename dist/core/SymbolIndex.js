/**
 * SymbolIndex — 경량 심볼 인덱서 (ts-morph 대체)
 *
 * hi-ai에서 ts-morph가 200MB 메모리를 잡아먹은 문제를 해결:
 * - 정규식 기반으로 함수/클래스/인터페이스 시그니처만 추출
 * - 파일 해시 기반 증분 업데이트 (변경된 파일만 재분석)
 * - .hi-zarvis/symbols.json에 영속 저장
 * - AST 파싱 없이 80%의 정보를 1%의 메모리로
 *
 * 추출 대상:
 * - 함수 (function, arrow, method)
 * - 클래스
 * - 인터페이스 / 타입
 * - export 관계
 * - import 의존성
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'fs';
import { createHash } from 'crypto';
import path from 'path';
// ============================================================================
// Regex Patterns — 언어별 심볼 추출
// ============================================================================
// TypeScript / JavaScript
const TS_PATTERNS = {
    // export function foo(bar: string): void {
    func: /^(\s*)(export\s+)?(async\s+)?function\s+(\w+)\s*(\([^)]*\))/gm,
    // export const foo = (bar: string) => {
    arrowFunc: /^(\s*)(export\s+)?(const|let)\s+(\w+)\s*=\s*(async\s+)?\([^)]*\)\s*(?::\s*[^=]+)?\s*=>/gm,
    // class Foo extends Bar {
    class: /^(\s*)(export\s+)?(abstract\s+)?class\s+(\w+)(?:\s+extends\s+(\w+))?(?:\s+implements\s+([^{]+))?/gm,
    // interface Foo { / type Foo = {
    iface: /^(\s*)(export\s+)?(?:interface|type)\s+(\w+)/gm,
    // methodName(args): ReturnType {
    method: /^\s+(public|private|protected|static|async|readonly|\s)*(\w+)\s*(\([^)]*\))/gm,
    // import { x } from 'y'  /  import x from 'y'
    import: /import\s+(?:\{[^}]+\}|[\w*]+(?:\s+as\s+\w+)?)\s+from\s+['"]([^'"]+)['"]/gm,
};
// Python
const PY_PATTERNS = {
    func: /^(\s*)(async\s+)?def\s+(\w+)\s*\(([^)]*)\)/gm,
    class: /^(\s*)class\s+(\w+)(?:\(([^)]*)\))?/gm,
    import: /^(?:from\s+(\S+)\s+)?import\s+(.+)/gm,
};
// ============================================================================
// SymbolIndex
// ============================================================================
export class SymbolIndex {
    store;
    projectRoot;
    storePath;
    // 분석 대상 확장자
    EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.py']);
    // 무시할 디렉토리
    IGNORE_DIRS = new Set([
        'node_modules', 'dist', 'build', '.next', '.git', '.hi-zarvis',
        'coverage', '__pycache__', '.venv', 'venv', '.turbo',
    ]);
    // 최대 파일 수 (메모리 보호)
    MAX_FILES = 500;
    // 최대 파일 크기 (100KB 이상은 스킵)
    MAX_FILE_SIZE = 100 * 1024;
    constructor(projectRoot, storePath) {
        this.projectRoot = projectRoot;
        this.storePath = storePath;
        this.store = this.load();
    }
    /**
     * 프로젝트 스캔 (증분)
     * 변경된 파일만 재분석, 삭제된 파일은 제거
     */
    scan() {
        const files = this.discoverFiles();
        let analyzed = 0, cached = 0, removed = 0;
        const newFiles = new Set(files);
        // 삭제된 파일 제거
        for (const existing of Object.keys(this.store.files)) {
            if (!newFiles.has(existing)) {
                delete this.store.files[existing];
                removed++;
            }
        }
        // 각 파일 분석 (해시 비교로 증분)
        for (const file of files) {
            const abs = path.join(this.projectRoot, file);
            const content = this.readSafe(abs);
            if (!content)
                continue;
            const hash = this.hash(content);
            const existing = this.store.files[file];
            if (existing && existing.hash === hash) {
                cached++;
                continue;
            }
            // 변경됨 → 재분석
            const ext = path.extname(file).toLowerCase();
            const symbols = ext === '.py' ? this.analyzePython(content, file) : this.analyzeTS(content, file);
            const imports = ext === '.py' ? this.extractPythonImports(content) : this.extractTSImports(content);
            this.store.files[file] = { file, hash, symbols, imports, lastAnalyzed: Date.now() };
            analyzed++;
        }
        this.store.lastFullScan = Date.now();
        this.save();
        return { analyzed, cached, removed, total: Object.keys(this.store.files).length };
    }
    /** 심볼 검색 (이름으로) */
    findSymbol(name) {
        const results = [];
        const lower = name.toLowerCase();
        for (const fileData of Object.values(this.store.files)) {
            for (const sym of fileData.symbols) {
                if (sym.name.toLowerCase().includes(lower)) {
                    results.push(sym);
                }
            }
        }
        return results.sort((a, b) => {
            // 정확히 일치하는 것 먼저
            const aExact = a.name.toLowerCase() === lower ? 0 : 1;
            const bExact = b.name.toLowerCase() === lower ? 0 : 1;
            return aExact - bExact;
        });
    }
    /** 심볼 참조 검색 (어디서 사용되는지) */
    findReferences(symbolName) {
        const refs = [];
        const regex = new RegExp(`\\b${this.escapeRegex(symbolName)}\\b`, 'g');
        for (const fileData of Object.values(this.store.files)) {
            const abs = path.join(this.projectRoot, fileData.file);
            const content = this.readSafe(abs);
            if (!content)
                continue;
            const lines = content.split('\n');
            for (let i = 0; i < lines.length; i++) {
                if (regex.test(lines[i])) {
                    refs.push({
                        file: fileData.file,
                        line: i + 1,
                        context: lines[i].trim().substring(0, 120),
                    });
                }
                regex.lastIndex = 0;
            }
        }
        return refs.slice(0, 20); // 최대 20개
    }
    /** 파일의 의존성 그래프 (import 기반) */
    getDependencies(filePath) {
        const rel = path.relative(this.projectRoot, filePath);
        const fileData = this.store.files[rel];
        const imports = fileData?.imports || [];
        const importedBy = [];
        // 이 파일을 import하는 다른 파일 찾기
        const baseName = path.basename(rel, path.extname(rel));
        for (const [otherFile, otherData] of Object.entries(this.store.files)) {
            if (otherFile === rel)
                continue;
            if (otherData.imports.some(imp => imp.includes(baseName) || imp.includes(rel))) {
                importedBy.push(otherFile);
            }
        }
        return { imports, importedBy };
    }
    /** 프로젝트 심볼 맵 요약 (AI 컨텍스트 주입용) */
    getProjectSummary() {
        const files = Object.values(this.store.files);
        if (files.length === 0)
            return '심볼 인덱스 비어있음 (context_scan 실행 필요)';
        const totalSymbols = files.reduce((s, f) => s + f.symbols.length, 0);
        const byKind = {};
        for (const f of files) {
            for (const s of f.symbols) {
                byKind[s.kind] = (byKind[s.kind] || 0) + 1;
            }
        }
        let summary = `📐 Symbol Map: ${files.length}개 파일, ${totalSymbols}개 심볼\n`;
        for (const [kind, count] of Object.entries(byKind)) {
            summary += `   ${kind}: ${count}\n`;
        }
        // 주요 export 심볼 (상위 15개)
        const exports = files.flatMap(f => f.symbols.filter(s => s.exported))
            .sort((a, b) => a.name.localeCompare(b.name))
            .slice(0, 15);
        if (exports.length > 0) {
            summary += `\n주요 exports:\n`;
            for (const e of exports) {
                summary += `   ${e.kind} ${e.name} (${e.file}:${e.line})\n`;
            }
        }
        return summary;
    }
    /** ContextEngine 키워드로 사용할 심볼 이름 목록 */
    getSymbolKeywords() {
        const names = new Set();
        for (const fileData of Object.values(this.store.files)) {
            for (const sym of fileData.symbols) {
                names.add(sym.name.toLowerCase());
            }
        }
        return [...names];
    }
    getStats() {
        const files = Object.keys(this.store.files).length;
        const symbols = Object.values(this.store.files).reduce((s, f) => s + f.symbols.length, 0);
        return { files, symbols, lastScan: this.store.lastFullScan };
    }
    dispose() {
        this.save();
        this.store = { files: {}, lastFullScan: 0 };
    }
    // ============================================================================
    // File Discovery
    // ============================================================================
    discoverFiles() {
        const files = [];
        this.walkDir('', files);
        return files.slice(0, this.MAX_FILES);
    }
    walkDir(relDir, files) {
        if (files.length >= this.MAX_FILES)
            return;
        const absDir = path.join(this.projectRoot, relDir);
        let entries;
        try {
            entries = readdirSync(absDir);
        }
        catch {
            return;
        }
        for (const entry of entries) {
            if (files.length >= this.MAX_FILES)
                break;
            if (entry.startsWith('.'))
                continue;
            if (this.IGNORE_DIRS.has(entry))
                continue;
            const relPath = relDir ? `${relDir}/${entry}` : entry;
            const absPath = path.join(absDir, entry);
            try {
                const stat = statSync(absPath);
                if (stat.isDirectory()) {
                    this.walkDir(relPath, files);
                }
                else if (stat.isFile() && stat.size <= this.MAX_FILE_SIZE) {
                    const ext = path.extname(entry).toLowerCase();
                    if (this.EXTENSIONS.has(ext)) {
                        files.push(relPath);
                    }
                }
            }
            catch { /* stat 실패 무시 */ }
        }
    }
    // ============================================================================
    // TypeScript / JavaScript 분석
    // ============================================================================
    analyzeTS(content, file) {
        const symbols = [];
        const lines = content.split('\n');
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            const lineNum = i + 1;
            // function
            const funcMatch = line.match(/^(\s*)(export\s+)?(async\s+)?function\s+(\w+)\s*(\([^)]*\))/);
            if (funcMatch) {
                symbols.push({
                    name: funcMatch[4], kind: 'function',
                    signature: line.trim().replace(/\{.*$/, '').trim(),
                    file, line: lineNum, exported: !!funcMatch[2],
                });
                continue;
            }
            // arrow function
            const arrowMatch = line.match(/^(\s*)(export\s+)?(const|let)\s+(\w+)\s*=\s*(async\s+)?\(/);
            if (arrowMatch) {
                symbols.push({
                    name: arrowMatch[4], kind: 'function',
                    signature: line.trim().replace(/\{.*$/, '').replace(/=>.*$/, '=>').trim(),
                    file, line: lineNum, exported: !!arrowMatch[2],
                });
                continue;
            }
            // class
            const classMatch = line.match(/^(\s*)(export\s+)?(abstract\s+)?class\s+(\w+)/);
            if (classMatch) {
                symbols.push({
                    name: classMatch[4], kind: 'class',
                    signature: line.trim().replace(/\{.*$/, '').trim(),
                    file, line: lineNum, exported: !!classMatch[2],
                });
                continue;
            }
            // interface / type
            const ifaceMatch = line.match(/^(\s*)(export\s+)?(interface|type)\s+(\w+)/);
            if (ifaceMatch) {
                symbols.push({
                    name: ifaceMatch[4], kind: ifaceMatch[3] === 'interface' ? 'interface' : 'type',
                    signature: line.trim().replace(/\{.*$/, '').replace(/=.*$/, '').trim(),
                    file, line: lineNum, exported: !!ifaceMatch[2],
                });
                continue;
            }
            // class method (inside class body, indented)
            if (/^\s{2,}/.test(line)) {
                const methodMatch = line.match(/^\s+(public|private|protected|static|async|readonly|\s)*(\w+)\s*\(/);
                if (methodMatch && methodMatch[2] !== 'if' && methodMatch[2] !== 'for' &&
                    methodMatch[2] !== 'while' && methodMatch[2] !== 'switch' && methodMatch[2] !== 'catch') {
                    symbols.push({
                        name: methodMatch[2], kind: 'method',
                        signature: line.trim().replace(/\{.*$/, '').trim(),
                        file, line: lineNum, exported: false,
                    });
                }
            }
        }
        return symbols;
    }
    extractTSImports(content) {
        const imports = [];
        const regex = /import\s+(?:\{[^}]+\}|[\w*]+(?:\s+as\s+\w+)?)\s+from\s+['"]([^'"]+)['"]/g;
        let match;
        while ((match = regex.exec(content)) !== null) {
            imports.push(match[1]);
        }
        return imports;
    }
    // ============================================================================
    // Python 분석
    // ============================================================================
    analyzePython(content, file) {
        const symbols = [];
        const lines = content.split('\n');
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            const lineNum = i + 1;
            const funcMatch = line.match(/^(\s*)(async\s+)?def\s+(\w+)\s*\(([^)]*)\)/);
            if (funcMatch) {
                const indent = funcMatch[1].length;
                symbols.push({
                    name: funcMatch[3],
                    kind: indent > 0 ? 'method' : 'function',
                    signature: line.trim().replace(/:.*$/, '').trim(),
                    file, line: lineNum, exported: !funcMatch[3].startsWith('_'),
                });
                continue;
            }
            const classMatch = line.match(/^class\s+(\w+)(?:\(([^)]*)\))?/);
            if (classMatch) {
                symbols.push({
                    name: classMatch[1], kind: 'class',
                    signature: line.trim().replace(/:.*$/, '').trim(),
                    file, line: lineNum, exported: !classMatch[1].startsWith('_'),
                });
            }
        }
        return symbols;
    }
    extractPythonImports(content) {
        const imports = [];
        const regex = /^(?:from\s+(\S+)\s+)?import\s+(.+)/gm;
        let match;
        while ((match = regex.exec(content)) !== null) {
            imports.push(match[1] || match[2].split(',')[0].trim());
        }
        return imports;
    }
    // ============================================================================
    // Persistence
    // ============================================================================
    load() {
        try {
            if (existsSync(this.storePath)) {
                const raw = readFileSync(this.storePath, 'utf-8');
                if (raw.trim())
                    return JSON.parse(raw);
            }
        }
        catch { /* 깨진 파일 무시 */ }
        return { files: {}, lastFullScan: 0 };
    }
    save() {
        try {
            const { writeFileSync, renameSync } = require('fs');
            const tmp = `${this.storePath}.tmp`;
            writeFileSync(tmp, JSON.stringify(this.store), 'utf-8'); // compact (no indent)
            renameSync(tmp, this.storePath);
        }
        catch { /* 저장 실패 무시 */ }
    }
    readSafe(absPath) {
        try {
            return readFileSync(absPath, 'utf-8');
        }
        catch {
            return null;
        }
    }
    hash(content) {
        return createHash('md5').update(content).digest('hex').substring(0, 12);
    }
    escapeRegex(str) {
        return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
}
//# sourceMappingURL=SymbolIndex.js.map