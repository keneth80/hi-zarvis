/**
 * GitProvider — Git 컨텍스트 제공자 (Null Object Pattern)
 *
 * .git 존재 시 → ActiveGitProvider (git CLI via execSync)
 * .git 없음 시 → NullGitProvider (조용히 null 반환)
 *
 * 의존성: 없음 (simple-git 안 씀, child_process.execSync만 사용)
 *
 * 보안: .env, .pem 등 민감 파일은 diff 결과에서 자동 필터링
 */
export interface GitContext {
    branch: string | null;
    lastCommits: Array<{
        hash: string;
        message: string;
        date: string;
        files: string[];
    }>;
    uncommittedSummary: string | null;
    uncommittedFiles: string[];
    diffHunkSummary: string | null;
}
export interface GitProvider {
    /** Git 사용 가능 여부 */
    readonly available: boolean;
    /** 현재 브랜치 + 상태 한 줄 */
    getBranchStatus(): string | null;
    /** 최근 커밋 메시지 (인덱싱용) */
    getRecentCommits(count?: number): Array<{
        hash: string;
        message: string;
        date: string;
        files: string[];
    }>;
    /** 미커밋 변경사항 요약 (diff --stat) */
    getUncommittedChanges(): string | null;
    /** 함수 단위 diff 요약 (diff -U0 --function-context 기반) */
    getDiffSummary(): string | null;
    /** 풀 컨텍스트 조립 */
    getFullContext(): GitContext;
    dispose(): void;
}
export declare class ActiveGitProvider implements GitProvider {
    readonly available = true;
    private repoPath;
    private diffCache;
    private readonly DIFF_CACHE_TTL;
    constructor(repoPath: string);
    getBranchStatus(): string | null;
    getRecentCommits(count?: number): Array<{
        hash: string;
        message: string;
        date: string;
        files: string[];
    }>;
    getUncommittedChanges(): string | null;
    getDiffSummary(): string | null;
    getFullContext(): GitContext;
    dispose(): void;
    private exec;
    private getUncommittedFileList;
    /**
     * diff 출력에서 변경된 함수/클래스 이름 추출
     * @@ hunk header에 함수명이 나오는 걸 활용
     */
    private parseDiffToFunctionChanges;
}
export declare class NullGitProvider implements GitProvider {
    readonly available = false;
    getBranchStatus(): string | null;
    getRecentCommits(): Array<{
        hash: string;
        message: string;
        date: string;
        files: string[];
    }>;
    getUncommittedChanges(): string | null;
    getDiffSummary(): string | null;
    getFullContext(): GitContext;
    dispose(): void;
}
export declare function createGitProvider(projectRoot: string): GitProvider;
