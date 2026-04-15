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
export interface SymbolInfo {
    name: string;
    kind: 'function' | 'class' | 'interface' | 'type' | 'variable' | 'method';
    signature: string;
    file: string;
    line: number;
    exported: boolean;
}
export interface FileSymbols {
    file: string;
    hash: string;
    symbols: SymbolInfo[];
    imports: string[];
    lastAnalyzed: number;
}
export interface SymbolMap {
    files: Record<string, FileSymbols>;
    lastFullScan: number;
}
export declare class SymbolIndex {
    private store;
    private projectRoot;
    private storePath;
    private readonly EXTENSIONS;
    private readonly IGNORE_DIRS;
    private readonly MAX_FILES;
    private readonly MAX_FILE_SIZE;
    constructor(projectRoot: string, storePath: string);
    /**
     * 프로젝트 스캔 (증분)
     * 변경된 파일만 재분석, 삭제된 파일은 제거
     */
    scan(): {
        analyzed: number;
        cached: number;
        removed: number;
        total: number;
    };
    /** 심볼 검색 (이름으로) */
    findSymbol(name: string): SymbolInfo[];
    /** 심볼 참조 검색 (어디서 사용되는지) */
    findReferences(symbolName: string): Array<{
        file: string;
        line: number;
        context: string;
    }>;
    /** 파일의 의존성 그래프 (import 기반) */
    getDependencies(filePath: string): {
        imports: string[];
        importedBy: string[];
    };
    /** 프로젝트 심볼 맵 요약 (AI 컨텍스트 주입용) */
    getProjectSummary(): string;
    /** ContextEngine 키워드로 사용할 심볼 이름 목록 */
    getSymbolKeywords(): string[];
    getStats(): {
        files: number;
        symbols: number;
        lastScan: number;
    };
    dispose(): void;
    private discoverFiles;
    private walkDir;
    private analyzeTS;
    private extractTSImports;
    private analyzePython;
    private extractPythonImports;
    private load;
    private save;
    private readSafe;
    private hash;
    private escapeRegex;
}
