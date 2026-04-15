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

import { execSync } from 'child_process';
import { existsSync } from 'fs';
import path from 'path';

// ============================================================================
// Interface
// ============================================================================

export interface GitContext {
  branch: string | null;
  lastCommits: Array<{ hash: string; message: string; date: string; files: string[] }>;
  uncommittedSummary: string | null;    // git diff --stat 요약
  uncommittedFiles: string[];           // 변경된 파일 목록
  diffHunkSummary: string | null;       // 함수 단위 변경 요약
}

export interface GitProvider {
  /** Git 사용 가능 여부 */
  readonly available: boolean;

  /** 현재 브랜치 + 상태 한 줄 */
  getBranchStatus(): string | null;

  /** 최근 커밋 메시지 (인덱싱용) */
  getRecentCommits(count?: number): Array<{ hash: string; message: string; date: string; files: string[] }>;

  /** 미커밋 변경사항 요약 (diff --stat) */
  getUncommittedChanges(): string | null;

  /** 함수 단위 diff 요약 (diff -U0 --function-context 기반) */
  getDiffSummary(): string | null;

  /** 풀 컨텍스트 조립 */
  getFullContext(): GitContext;

  dispose(): void;
}

// ============================================================================
// 민감 파일 필터
// ============================================================================

const SENSITIVE_PATTERNS = [
  /\.env($|\.)/,
  /\.pem$/,
  /\.key$/,
  /\.p12$/,
  /credentials\.json$/,
  /service-account.*\.json$/,
  /\.secrets\//,
  /\.hi-zarvis\//,
  /node_modules\//,
];

function isSensitiveFile(filePath: string): boolean {
  return SENSITIVE_PATTERNS.some(p => p.test(filePath));
}

function filterSensitiveFiles(files: string[]): string[] {
  return files.filter(f => !isSensitiveFile(f));
}

// ============================================================================
// ActiveGitProvider — git CLI로 실제 데이터 추출
// ============================================================================

export class ActiveGitProvider implements GitProvider {
  readonly available = true;
  private repoPath: string;

  // diff 캐시 (같은 세션 내 중복 호출 방지)
  private diffCache: { timestamp: number; result: string } | null = null;
  private readonly DIFF_CACHE_TTL = 10_000; // 10초

  constructor(repoPath: string) {
    this.repoPath = repoPath;
  }

  getBranchStatus(): string | null {
    try {
      const branch = this.exec('git rev-parse --abbrev-ref HEAD').trim();
      const status = this.exec('git status --short');
      const lines = status.trim().split('\n').filter(Boolean);
      const fileCount = lines.length;

      if (fileCount === 0) return `🌿 ${branch} (clean)`;

      const modified = lines.filter(l => l.startsWith(' M') || l.startsWith('M ')).length;
      const added = lines.filter(l => l.startsWith('A ') || l.startsWith('??')).length;
      const deleted = lines.filter(l => l.startsWith('D ') || l.startsWith(' D')).length;

      const parts = [];
      if (modified) parts.push(`${modified} modified`);
      if (added) parts.push(`${added} new`);
      if (deleted) parts.push(`${deleted} deleted`);

      return `🌿 ${branch} (${parts.join(', ')})`;
    } catch {
      return null;
    }
  }

  getRecentCommits(count = 5): Array<{ hash: string; message: string; date: string; files: string[] }> {
    try {
      // --name-only로 변경 파일도 함께 가져옴
      const log = this.exec(
        `git log --pretty=format:"%h|||%s|||%ai" --name-only -${count}`
      );

      const commits: Array<{ hash: string; message: string; date: string; files: string[] }> = [];
      let current: { hash: string; message: string; date: string; files: string[] } | null = null;

      for (const line of log.split('\n')) {
        if (line.includes('|||')) {
          if (current) commits.push(current);
          const [hash, message, date] = line.split('|||');
          current = { hash: hash.trim(), message: message.trim(), date: date.trim(), files: [] };
        } else if (current && line.trim()) {
          const file = line.trim();
          if (!isSensitiveFile(file)) {
            current.files.push(file);
          }
        }
      }
      if (current) commits.push(current);

      return commits;
    } catch {
      return [];
    }
  }

  getUncommittedChanges(): string | null {
    try {
      const stat = this.exec('git diff --stat HEAD');
      if (!stat.trim()) return null;

      // 민감 파일 필터링
      const lines = stat.trim().split('\n');
      const filtered = lines.filter(line => {
        const match = line.match(/^\s*([^\s|]+)/);
        return match ? !isSensitiveFile(match[1]) : true; // summary line은 유지
      });

      return filtered.length > 1 ? filtered.join('\n') : null;
    } catch {
      return null;
    }
  }

  getDiffSummary(): string | null {
    try {
      // 캐시 체크
      if (this.diffCache && Date.now() - this.diffCache.timestamp < this.DIFF_CACHE_TTL) {
        return this.diffCache.result;
      }

      // git diff로 변경된 함수/클래스 추출
      const diff = this.exec('git diff HEAD -U0 --diff-filter=M');
      if (!diff.trim()) return null;

      const summary = this.parseDiffToFunctionChanges(diff);
      this.diffCache = { timestamp: Date.now(), result: summary };

      return summary;
    } catch {
      return null;
    }
  }

  getFullContext(): GitContext {
    return {
      branch: this.getBranchStatus(),
      lastCommits: this.getRecentCommits(),
      uncommittedSummary: this.getUncommittedChanges(),
      uncommittedFiles: this.getUncommittedFileList(),
      diffHunkSummary: this.getDiffSummary(),
    };
  }

  dispose(): void {
    this.diffCache = null;
  }

  // ── Private ──

  private exec(cmd: string): string {
    return execSync(cmd, {
      cwd: this.repoPath,
      encoding: 'utf-8',
      timeout: 5000,         // 5초 타임아웃 (큰 레포에서 행 방지)
      maxBuffer: 512 * 1024, // 512KB (diff가 커질 수 있음)
      stdio: ['pipe', 'pipe', 'pipe'], // stderr 무시
    });
  }

  private getUncommittedFileList(): string[] {
    try {
      const status = this.exec('git diff --name-only HEAD');
      const staged = this.exec('git diff --name-only --cached');
      const files = [...status.trim().split('\n'), ...staged.trim().split('\n')]
        .filter(Boolean)
        .filter(f => !isSensitiveFile(f));
      return [...new Set(files)];
    } catch {
      return [];
    }
  }

  /**
   * diff 출력에서 변경된 함수/클래스 이름 추출
   * @@ hunk header에 함수명이 나오는 걸 활용
   */
  private parseDiffToFunctionChanges(diff: string): string {
    const changes: Map<string, Set<string>> = new Map(); // file → functions

    let currentFile = '';

    for (const line of diff.split('\n')) {
      // diff --git a/src/foo.ts b/src/foo.ts
      if (line.startsWith('diff --git')) {
        const match = line.match(/b\/(.+)$/);
        if (match) {
          currentFile = match[1];
          if (isSensitiveFile(currentFile)) currentFile = ''; // 민감 파일 스킵
        }
        continue;
      }

      if (!currentFile) continue;

      // @@ -10,0 +11,3 @@ function handleLogin(
      if (line.startsWith('@@')) {
        const funcMatch = line.match(/@@.*@@\s*(.+)/);
        if (funcMatch) {
          const funcSig = funcMatch[1].trim();
          // 함수/클래스/메서드 시그니처만 추출
          if (/^(function|class|export|async|const|private|public|protected)/.test(funcSig) ||
              /\(.*\)/.test(funcSig)) {
            if (!changes.has(currentFile)) changes.set(currentFile, new Set());
            // 시그니처를 짧게 정리
            const short = funcSig.substring(0, 80).replace(/\{.*$/, '').trim();
            changes.get(currentFile)!.add(short);
          }
        }
      }
    }

    if (changes.size === 0) return '';

    const lines: string[] = [];
    for (const [file, funcs] of changes) {
      const funcList = [...funcs].slice(0, 5); // 파일당 최대 5개
      lines.push(`${file}: ${funcList.join(', ')}${funcs.size > 5 ? ` +${funcs.size - 5}` : ''}`);
    }

    return lines.join('\n');
  }
}

// ============================================================================
// NullGitProvider — Git 없을 때 조용히 null 반환
// ============================================================================

export class NullGitProvider implements GitProvider {
  readonly available = false;

  getBranchStatus(): string | null { return null; }
  getRecentCommits(): Array<{ hash: string; message: string; date: string; files: string[] }> { return []; }
  getUncommittedChanges(): string | null { return null; }
  getDiffSummary(): string | null { return null; }
  getFullContext(): GitContext {
    return { branch: null, lastCommits: [], uncommittedSummary: null, uncommittedFiles: [], diffHunkSummary: null };
  }
  dispose(): void {}
}

// ============================================================================
// Factory
// ============================================================================

export function createGitProvider(projectRoot: string): GitProvider {
  const hasGit = existsSync(path.join(projectRoot, '.git'));
  if (!hasGit) return new NullGitProvider();

  // git 명령어 사용 가능한지 확인
  try {
    execSync('git --version', { stdio: 'pipe', timeout: 3000 });
    return new ActiveGitProvider(projectRoot);
  } catch {
    return new NullGitProvider();
  }
}
