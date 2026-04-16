/**
 * ContextEngine — .hi-zarvis/ 폴더 기반 JSON 영속 컨텍스트 엔진
 * 
 * 저장소:
 *   .hi-zarvis/
 *   ├── history.json   ← RAG 히스토리 (세션 간 유지)
 *   ├── cache.json     ← 결과 캐시 (TTL 만료 시 정리)
 *   └── stats.json     ← 누적 통계
 * 
 * 3가지 전략:
 *   1. RAG for History  — TF-IDF 키워드 검색 + JSON 영속
 *   2. Prompt Caching   — 도구+입력 해시 기반 TTL 캐시
 *   3. Pre-Send Refine  — 긴 응답 자동 압축
 * 
 * I/O 최적화:
 *   - 쓰기는 디바운스 (5초 간격으로 묶어서 flush)
 *   - 읽기는 초기화 시 1회만
 *   - 200건 × 300자 ≈ ~80KB → 성능 문제 없음
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'fs';
import path from 'path';

// ============================================================================
// Types
// ============================================================================

interface HistoryEntry {
  id: string;
  tool: string;
  input: string;
  output: string;        // 요약 300자
  keywords: string[];
  searchTokens: string[]; // 사전 토큰화된 검색용 배열 (저장 시 계산)
  timestamp: number;
  tokensSaved: number;
}

interface CacheEntry {
  key: string;
  result: string;
  timestamp: number;
  hits: number;
  tokensSaved: number;
}

interface StatsData {
  totalTokensSaved: number;
  totalRefined: number;
  totalCacheHits: number;
  totalCacheSaved: number;
  sessionCount: number;
  createdAt: string;
  lastSessionAt: string;
}

export interface ContextStats {
  historySize: number;
  historySaved: string;
  cacheSize: number;
  cacheHits: number;
  cacheSaved: number;
  totalRefined: number;
  totalTokensSaved: number;
}

// ============================================================================
// JSON Store — 디바운스 파일 I/O
// ============================================================================

class JsonStore<T> {
  private data: T;
  private filePath: string;
  private dirty = false;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly DEBOUNCE_MS = 5000;

  constructor(filePath: string, defaultValue: T) {
    this.filePath = filePath;
    this.data = this.load(defaultValue);
  }

  get(): T { return this.data; }

  set(value: T): void {
    this.data = value;
    this.markDirty();
  }

  /** 변경 표시 → 디바운스 후 flush */
  markDirty(): void {
    this.dirty = true;
    if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => this.flush(), this.DEBOUNCE_MS);
    }
  }

  /** 즉시 디스크에 쓰기 (원자적: tmp 작성 → rename) */
  flush(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (!this.dirty) return;
    try {
      const tmpPath = `${this.filePath}.tmp`;
      // 1. 임시 파일에 먼저 안전하게 쓰기
      writeFileSync(tmpPath, JSON.stringify(this.data, null, 2), 'utf-8');
      // 2. 원본으로 rename (OS 레벨 원자적 → Ctrl+C에도 파일 깨짐 없음)
      renameSync(tmpPath, this.filePath);
      this.dirty = false;
    } catch (err) {
      console.error(`[HI-ZARVIS] Failed to write ${this.filePath}:`, err);
    }
  }

  /** 메모리만 초기화 (디스크 파일은 건드리지 않음) */
  clearMemory(emptyValue: T): void {
    this.data = emptyValue;
  }

  dispose(): void {
    this.flush();
    if (this.flushTimer) clearTimeout(this.flushTimer);
  }

  private load(defaultValue: T): T {
    try {
      if (existsSync(this.filePath)) {
        const raw = readFileSync(this.filePath, 'utf-8');
        if (raw.trim().length === 0) return defaultValue; // 0바이트 파일 방어
        return JSON.parse(raw);
      }
    } catch {
      // JSON 파싱 실패 (깨진 파일) → 백업 후 기본값
      try {
        const backupPath = `${this.filePath}.corrupted.${Date.now()}`;
        renameSync(this.filePath, backupPath);
        console.error(`[HI-ZARVIS] Corrupted file backed up: ${backupPath}`);
      } catch { /* 백업 실패도 무시 */ }
    }
    return defaultValue;
  }
}

// ============================================================================
// 1. RAG for History
// ============================================================================

class HistoryIndex {
  private store: JsonStore<HistoryEntry[]>;
  private idfCache = new Map<string, number>();
  private readonly MAX_ENTRIES = 200;

  constructor(storePath: string) {
    this.store = new JsonStore<HistoryEntry[]>(storePath, []);

    // 부팅 시 오래된 항목 정리 (7일 이상)
    const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const entries = this.store.get();
    const cleaned = entries.filter(e => e.timestamp > cutoff);
    if (cleaned.length !== entries.length) {
      this.store.set(cleaned);
    }
  }

  add(entry: HistoryEntry): void {
    const entries = this.store.get();
    if (entries.length >= this.MAX_ENTRIES) {
      entries.shift();
    }
    entries.push(entry);
    this.store.set(entries);
    this.idfCache.clear();
  }

  search(query: string, topK = 3): HistoryEntry[] {
    const entries = this.store.get();
    if (entries.length === 0) return [];

    const queryTokens = this.tokenize(query);
    if (queryTokens.length === 0) return entries.slice(-topK);

    const scores = entries.map((entry, idx) => {
      // ★ 사전 토큰화된 searchTokens 사용 (매번 tokenize 안 함)
      const entryTokens = new Set(entry.searchTokens || entry.keywords);
      let score = 0;
      for (const qt of queryTokens) {
        if (entryTokens.has(qt)) score += this.idf(qt, entries);
      }
      const recency = 1 + (idx / entries.length) * 0.3;
      return { entry, score: score * recency };
    });

    return scores
      .filter(s => s.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, topK)
      .map(s => s.entry);
  }

  getSummary(): string {
    const entries = this.store.get();
    if (entries.length === 0) return '히스토리 없음';
    const saved = entries.reduce((s, e) => s + e.tokensSaved, 0);
    const tools = [...new Set(entries.map(e => e.tool))];
    return `${entries.length}건 (${tools.length}종), ${this.fmtNum(saved)} 토큰 절감`;
  }

  get size(): number { return this.store.get().length; }
  flush(): void { this.store.flush(); }
  dispose(): void {
    this.store.dispose();       // flush + timer 정리
    this.store.clearMemory([]); // 메모리만 비움 (디스크는 보존)
    this.idfCache.clear();
  }

  private tokenize(text: string): string[] {
    return text.toLowerCase().replace(/[^\w\sㄱ-힣]/g, ' ')
      .split(/\s+/).filter(t => t.length >= 2 && !STOP_WORDS.has(t));
  }

  private idf(term: string, entries: HistoryEntry[]): number {
    const cached = this.idfCache.get(term);
    if (cached !== undefined) return cached;
    // ★ searchTokens로 df 계산 (매번 output을 toLowerCase+includes 안 함)
    const df = entries.filter(e =>
      (e.searchTokens || e.keywords).includes(term)
    ).length;
    const score = df > 0 ? Math.log(entries.length / df) + 1 : 0;
    this.idfCache.set(term, score);
    return score;
  }

  private fmtNum(n: number): string { return n >= 1000 ? `${(n / 1000).toFixed(1)}K` : n.toString(); }
}

// ============================================================================
// 2. Prompt Caching
// ============================================================================

class ResultCache {
  private store: JsonStore<Record<string, CacheEntry>>;
  private readonly MAX_SIZE = 50;
  private readonly TTL = 5 * 60 * 1000; // 5분
  private sessionHits = 0;
  private sessionSaved = 0;

  constructor(storePath: string) {
    this.store = new JsonStore<Record<string, CacheEntry>>(storePath, {});
    this.cleanExpired();
  }

  makeKey(tool: string, args: Record<string, unknown>): string {
    const argsStr = this.stableStringify(args);
    return `${tool}:${this.hash(argsStr)}`;
  }

  /** 깊은 객체도 키 순서에 무관하게 동일한 문자열 생성 */
  private stableStringify(obj: any): string {
    if (obj === null || typeof obj !== 'object') return JSON.stringify(obj);
    if (Array.isArray(obj)) return `[${obj.map(item => this.stableStringify(item)).join(',')}]`;
    const keys = Object.keys(obj).sort();
    const pairs = keys.map(k => `${JSON.stringify(k)}:${this.stableStringify(obj[k])}`);
    return `{${pairs.join(',')}}`;
  }

  get(key: string): { hit: true; result: string; age: number } | { hit: false } {
    const cache = this.store.get();
    const entry = cache[key];
    if (!entry) return { hit: false };

    const age = Date.now() - entry.timestamp;
    if (age > this.TTL) {
      delete cache[key];
      this.store.markDirty();
      return { hit: false };
    }

    entry.hits++;
    this.sessionHits++;
    this.sessionSaved += entry.tokensSaved;
    this.store.markDirty();
    return { hit: true, result: entry.result, age };
  }

  set(key: string, result: string, originalTokens: number): void {
    const cache = this.store.get();

    // LRU: 오래된 항목 제거
    const keys = Object.keys(cache);
    if (keys.length >= this.MAX_SIZE) {
      const oldest = keys.sort((a, b) => cache[a].timestamp - cache[b].timestamp)[0];
      delete cache[oldest];
    }

    cache[key] = { key, result, timestamp: Date.now(), hits: 0, tokensSaved: originalTokens };
    this.store.markDirty();
  }

  isUncacheable(tool: string): boolean {
    const skip = [
      'save_memory', 'delete_memory', 'update_memory', 'link_memories',
      'prioritize_memory', 'harness_init', 'proxy_config', 'vault_register_key',
      'context_compact',
    ];
    return skip.includes(tool);
  }

  getStats(): { size: number; hits: number; saved: number } {
    return { size: Object.keys(this.store.get()).length, hits: this.sessionHits, saved: this.sessionSaved };
  }

  flush(): void { this.store.flush(); }
  dispose(): void { this.store.dispose(); }

  private cleanExpired(): void {
    const cache = this.store.get();
    const now = Date.now();
    let cleaned = false;
    for (const [key, entry] of Object.entries(cache)) {
      if (now - entry.timestamp > this.TTL) {
        delete cache[key];
        cleaned = true;
      }
    }
    if (cleaned) this.store.markDirty();
  }

  private hash(str: string): string {
    let h = 0;
    for (let i = 0; i < str.length; i++) {
      h = ((h << 5) - h + str.charCodeAt(i)) | 0;
    }
    return (h >>> 0).toString(36);
  }
}

// ============================================================================
// 3. Pre-Send Refinement — 스킬 선언 기반 정제
// ============================================================================

/**
 * 정제 정책은 각 Skill이 refinePolicy에서 선언:
 *   'never' → 절대 passthrough
 *   'safe'  → 정제 대상
 *   'auto'  → 내용 기반 판단 (코드/JSON/에러 → passthrough, 그 외 → 정제)
 * 
 * ContextEngine.setRegistry()로 SkillRegistry를 주입받아 정책 조회.
 * 하드코딩 없음 → 새 스킬 추가 시 자동 적용.
 */

interface RefinementResult {
  refined: string;
  originalTokens: number;
  refinedTokens: number;
  strategy: 'passthrough' | 'safe_trim' | 'list_trim';
  reason?: string;
}

class ResponseRefiner {
  private readonly LONG = 3000;
  private readonly TARGET = 1500;
  private policyLookup: ((tool: string) => import('../types/index.js').RefinePolicy) | null = null;

  /** SkillRegistry의 정책 조회 함수를 연결 */
  setPolicyLookup(fn: (tool: string) => import('../types/index.js').RefinePolicy): void {
    this.policyLookup = fn;
  }

  refine(tool: string, output: string): RefinementResult {
    const origTok = this.estTokens(output);
    const policy = this.policyLookup ? this.policyLookup(tool) : 'auto';

    // ── 정책 기반 판단 ──

    // 1. 'never' → 무조건 passthrough
    if (policy === 'never') {
      return this.pass(output, origTok, `스킬 정책: never`);
    }

    // 2. 짧은 응답은 어떤 정책이든 그대로
    if (output.length <= this.LONG) {
      return this.pass(output, origTok, '짧은 응답');
    }

    // 3. 'auto' → 내용 기반 안전 체크
    if (policy === 'auto') {
      if (/```[\s\S]*?```/.test(output)) return this.pass(output, origTok, '코드 블록 포함');
      if (this.looksLikeStructuredData(output)) return this.pass(output, origTok, '구조화 데이터');
      if (/error|exception|failed|실패|에러/i.test(output)) return this.pass(output, origTok, '에러 메시지');
      // auto이면서 위 체크를 통과한 경우 → 정제 허용
    }

    // 4. 'safe' 또는 'auto'에서 안전 체크 통과 → 정제 실행

    if (this.isList(output)) {
      const refined = this.trimList(output);
      return { refined, originalTokens: origTok, refinedTokens: this.estTokens(refined), strategy: 'list_trim' };
    }

    const refined = this.safeTrim(output);
    return { refined, originalTokens: origTok, refinedTokens: this.estTokens(refined), strategy: 'safe_trim' };
  }

  // ── 전략들 (안전한 것만) ──

  /** 목록 항목만 줄임 (헤더/설명은 전부 보존) */
  private trimList(text: string): string {
    const lines = text.split('\n');
    const items = lines.filter(l => /^\s*[-*•\d]/.test(l));
    if (items.length <= 15) return text; // 15개 이하면 그대로

    // 비목록 라인(헤더, 설명)은 전부 보존
    const nonItems = lines.filter(l => !/^\s*[-*•\d]/.test(l));
    return [
      ...nonItems,
      ...items.slice(0, 10),
      `  ... (${items.length - 13}개 항목 생략, 총 ${items.length}개)`,
      ...items.slice(-3),
    ].join('\n');
  }

  /** 안전한 트리밍: 앞 + 뒤 보존, 중간만 생략 표시 */
  private safeTrim(text: string): string {
    const half = Math.floor(this.TARGET / 2);
    const front = text.substring(0, half);
    const back = text.substring(text.length - half);
    const omitted = text.length - half * 2;

    return `${front}\n\n[... 중간 ${omitted}자 생략 (원본 ${text.length}자) ...]\n\n${back}`;
  }

  private pass(output: string, tokens: number, reason: string): RefinementResult {
    return { refined: output, originalTokens: tokens, refinedTokens: tokens, strategy: 'passthrough', reason };
  }

  private looksLikeStructuredData(text: string): boolean {
    const trimmed = text.trim();
    // JSON
    if ((trimmed.startsWith('{') && trimmed.endsWith('}')) ||
        (trimmed.startsWith('[') && trimmed.endsWith(']'))) return true;
    // 테이블 (마크다운 |---|)
    if (/\|[\s-]+\|/.test(text)) return true;
    // XML/HTML
    if (/<\w+[\s>]/.test(text) && /<\/\w+>/.test(text)) return true;
    return false;
  }

  private isList(text: string): boolean {
    const lines = text.split('\n');
    const items = lines.filter(l => /^\s*[-*•\d]/.test(l));
    return items.length > 5 && items.length > lines.length * 0.4;
  }

  private estTokens(t: string): number {
    const kr = (t.match(/[\u3131-\uD79D]/g) || []).length;
    return Math.ceil(kr * 1.5 + (t.length - kr) * 0.25);
  }
}

// ============================================================================
// ContextEngine — 통합
// ============================================================================

export class ContextEngine {
  private history: HistoryIndex;
  private cache: ResultCache;
  private refiner: ResponseRefiner;
  private statsStore: JsonStore<StatsData>;
  private sessionTokensSaved = 0;
  private sessionRefined = 0;
  private dataDir: string;

  // Git 컨텍스트 (외부에서 주입 가능, Null Object Pattern)
  private git: import('./GitProvider.js').GitProvider | null = null;

  constructor(projectRoot?: string) {
    this.dataDir = path.join(projectRoot || process.cwd(), '.hi-zarvis');
    this.ensureDir();

    this.history = new HistoryIndex(path.join(this.dataDir, 'history.json'));
    this.cache = new ResultCache(path.join(this.dataDir, 'cache.json'));
    this.refiner = new ResponseRefiner();

    this.statsStore = new JsonStore<StatsData>(path.join(this.dataDir, 'stats.json'), {
      totalTokensSaved: 0, totalRefined: 0, totalCacheHits: 0, totalCacheSaved: 0,
      sessionCount: 0, createdAt: new Date().toISOString(), lastSessionAt: '',
    });

    const stats = this.statsStore.get();
    stats.sessionCount++;
    stats.lastSessionAt = new Date().toISOString();
    this.statsStore.set(stats);
  }

  /** GitProvider 주입 (index.ts에서 codeIntelSkill 초기화 후 연결) */
  public setGitProvider(git: import('./GitProvider.js').GitProvider): void {
    this.git = git;
  }

  /** SkillRegistry 연결 → 정제 정책을 스킬 선언에서 조회 */
  public setRegistry(registry: import('./SkillRegistry.js').SkillRegistry): void {
    this.refiner.setPolicyLookup((tool) => registry.getRefinePolicy(tool));
  }

  /** 도구 호출 전 — 캐시 체크 */
  public checkCache(tool: string, args: Record<string, unknown>): {
    hit: true; result: string; message: string;
  } | { hit: false } {
    if (this.cache.isUncacheable(tool)) return { hit: false };
    const key = this.cache.makeKey(tool, args);
    const cached = this.cache.get(key);
    if (cached.hit) {
      // 누적 통계 업데이트
      const stats = this.statsStore.get();
      stats.totalCacheHits++;
      stats.totalCacheSaved += cached.result.length;
      this.statsStore.markDirty();

      return {
        hit: true, result: cached.result,
        message: `⚡ 캐시 히트 (${this.fmtAge(cached.age)}전 결과 재사용)`,
      };
    }
    return { hit: false };
  }

  /** 도구 호출 전 — 관련 컨텍스트 파이프라인 조립 */
  public getRelevantContext(tool: string, args: Record<string, unknown>): string | null {
    const sections: string[] = [];

    // 1. RAG 히스토리 컨텍스트
    const query = `${tool} ${JSON.stringify(args)}`;
    const related = this.history.search(query, 3);
    if (related.length > 0) {
      const lines = ['[📚 관련 히스토리]'];
      for (const r of related) {
        lines.push(`• ${r.tool} (${this.fmtAge(Date.now() - r.timestamp)}전): ${r.output.substring(0, 150)}`);
      }
      sections.push(lines.join('\n'));
    }

    // 2. Git 컨텍스트 (Null Object Pattern: git이 null이면 건너뜀)
    if (this.git?.available) {
      const branch = this.git.getBranchStatus();
      if (branch) sections.push(`[🌿 Git]\n${branch}`);

      // 코드 관련 도구일 때만 diff 정보 추가 (토큰 절약)
      const codeTools = ['find_symbol', 'find_references', 'analyze_complexity',
        'validate_code_quality', 'context_symbol', 'context_refs', 'context_scan'];
      if (codeTools.includes(tool)) {
        const diff = this.git.getDiffSummary();
        if (diff) sections.push(`[📝 현재 변경 중]\n${diff}`);
      }
    }

    return sections.length > 0 ? sections.join('\n\n') : null;
  }

  /** 도구 호출 후 — 정제 + 캐시 + 히스토리 */
  public processResponse(
    tool: string,
    args: Record<string, unknown>,
    rawOutput: string
  ): { output: string; context?: string; stats: { saved: number; strategy: string; reason?: string } } {
    // 1. 정제
    const r = this.refiner.refine(tool, rawOutput);

    // 2. 캐시 저장 (정제된 버전 저장)
    if (!this.cache.isUncacheable(tool)) {
      this.cache.set(this.cache.makeKey(tool, args), r.refined, r.originalTokens);
    }

    // 3. 히스토리 기록 (★ 원본 기준으로 키워드 추출 + 요약)
    //    정제본이 아닌 원본을 기준으로 해야 RAG 검색 정확도가 높음
    const keywords = this.extractKeywords(rawOutput);
    // ★ 검색용 토큰을 저장 시점에 미리 계산 (검색 시 재토큰화 방지)
    const searchTokens = [...new Set([...keywords, ...this.tokenize(rawOutput)])];
    this.history.add({
      id: `h_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      tool,
      input: JSON.stringify(args).substring(0, 100),
      output: rawOutput.substring(0, 300),
      keywords,
      searchTokens,
      timestamp: Date.now(),
      tokensSaved: r.originalTokens - r.refinedTokens,
    });

    // 4. 통계
    const saved = r.originalTokens - r.refinedTokens;
    if (saved > 0) {
      this.sessionTokensSaved += saved;
      this.sessionRefined++;
      const stats = this.statsStore.get();
      stats.totalTokensSaved += saved;
      stats.totalRefined++;
      this.statsStore.markDirty();
    }

    // 5. RAG 컨텍스트
    const context = this.getRelevantContext(tool, args);

    return { output: r.refined, context: context || undefined, stats: { saved, strategy: r.strategy, reason: r.reason } };
  }

  /** 상태 보고 */
  public getStatus(): string {
    const cs = this.cache.getStats();
    const cumulative = this.statsStore.get();

    let s = `📊 Context Engine (.hi-zarvis/)\n\n`;
    s += `🔍 RAG History: ${this.history.getSummary()}\n`;
    s += `💾 Cache: ${cs.size}건, 이번 세션 ${cs.hits}회 히트\n`;
    s += `✂️ Refine: 이번 세션 ${this.sessionRefined}건, ${this.fmtNum(this.sessionTokensSaved)} 토큰 절감\n`;
    s += `\n📈 누적 (${cumulative.sessionCount}회 세션):\n`;
    s += `   총 절감: ~${this.fmtNum(cumulative.totalTokensSaved)} 토큰\n`;
    s += `   총 정제: ${cumulative.totalRefined}건\n`;
    s += `   캐시 히트: ${cumulative.totalCacheHits}회\n`;
    s += `   시작: ${cumulative.createdAt.split('T')[0]}\n`;
    return s;
  }

  /** 통계 (대시보드용) */
  public getStats(): ContextStats {
    const cs = this.cache.getStats();
    const cum = this.statsStore.get();
    return {
      historySize: this.history.size,
      historySaved: this.history.getSummary(),
      cacheSize: cs.size,
      cacheHits: cs.hits + cum.totalCacheHits,
      cacheSaved: cs.saved + cum.totalCacheSaved,
      totalRefined: this.sessionRefined + cum.totalRefined,
      totalTokensSaved: this.sessionTokensSaved + cum.totalTokensSaved,
    };
  }

  /** 즉시 저장 (셧다운 시) */
  public flush(): void {
    this.history.flush();
    this.cache.flush();
    this.statsStore.flush();
  }

  public dispose(): void {
    this.flush();
    this.history.dispose();
    this.cache.dispose();
    this.statsStore.dispose();
    this.sessionTokensSaved = 0;
    this.sessionRefined = 0;
  }

  // ── Private ──

  private ensureDir(): void {
    if (!existsSync(this.dataDir)) {
      mkdirSync(this.dataDir, { recursive: true });
    }
  }

  private extractKeywords(text: string): string[] {
    return text.toLowerCase().replace(/[^\w\sㄱ-힣]/g, ' ')
      .split(/\s+/).filter(t => t.length >= 2 && !STOP_WORDS.has(t)).slice(0, 20);
  }

  private tokenize(text: string): string[] {
    return text.toLowerCase().replace(/[^\w\sㄱ-힣]/g, ' ')
      .split(/\s+/).filter(t => t.length >= 2 && !STOP_WORDS.has(t));
  }

  private fmtAge(ms: number): string {
    if (ms < 60_000) return `${Math.round(ms / 1000)}초`;
    if (ms < 3_600_000) return `${Math.round(ms / 60_000)}분`;
    if (ms < 86_400_000) return `${Math.round(ms / 3_600_000)}시간`;
    return `${Math.round(ms / 86_400_000)}일`;
  }

  private fmtNum(n: number): string { return n >= 1000 ? `${(n / 1000).toFixed(1)}K` : n.toString(); }
}

// ============================================================================
// Stop Words
// ============================================================================

const STOP_WORDS = new Set([
  'the', 'is', 'at', 'of', 'and', 'or', 'to', 'in', 'for', 'on', 'with',
  'this', 'that', 'from', 'it', 'as', 'be', 'was', 'are', 'an', 'by',
  'not', 'but', 'can', 'has', 'have', 'will', 'would', 'should', 'could',
  'do', 'does', 'did', 'been', 'being', 'if', 'then', 'else', 'when',
  'type', 'text', 'true', 'false', 'null', 'undefined', 'string', 'number',
  '이', '그', '저', '것', '수', '등', '및', '또는', '하는', '있는',
  '대한', '통해', '위해', '따라', '대해', '있다', '없다', '한다',
]);
