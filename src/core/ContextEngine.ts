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

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import path from 'path';

// ============================================================================
// Types
// ============================================================================

interface HistoryEntry {
  id: string;
  tool: string;
  input: string;
  output: string;       // 요약 300자
  keywords: string[];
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

  /** 즉시 디스크에 쓰기 */
  flush(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (!this.dirty) return;
    try {
      writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), 'utf-8');
      this.dirty = false;
    } catch (err) {
      console.error(`[HI-ZARVIS] Failed to write ${this.filePath}:`, err);
    }
  }

  dispose(): void {
    this.flush(); // 남은 변경사항 저장
    if (this.flushTimer) clearTimeout(this.flushTimer);
  }

  private load(defaultValue: T): T {
    try {
      if (existsSync(this.filePath)) {
        return JSON.parse(readFileSync(this.filePath, 'utf-8'));
      }
    } catch {
      // 파싱 실패 시 기본값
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
      const entryTokens = new Set([...entry.keywords, ...this.tokenize(entry.output)]);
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
  dispose(): void { this.store.dispose(); this.idfCache.clear(); }

  private tokenize(text: string): string[] {
    return text.toLowerCase().replace(/[^\w\sㄱ-힣]/g, ' ')
      .split(/\s+/).filter(t => t.length >= 2 && !STOP_WORDS.has(t));
  }

  private idf(term: string, entries: HistoryEntry[]): number {
    const cached = this.idfCache.get(term);
    if (cached !== undefined) return cached;
    const df = entries.filter(e =>
      e.keywords.includes(term) || e.output.toLowerCase().includes(term)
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
    const argsStr = JSON.stringify(args, Object.keys(args).sort());
    return `${tool}:${this.hash(argsStr)}`;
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
// 3. Pre-Send Refinement
// ============================================================================

class ResponseRefiner {
  private readonly LONG = 2000;
  private readonly TARGET = 800;

  refine(tool: string, output: string): { refined: string; originalTokens: number; refinedTokens: number; strategy: string } {
    const origTok = this.estTokens(output);
    if (output.length <= this.LONG) {
      return { refined: output, originalTokens: origTok, refinedTokens: origTok, strategy: 'passthrough' };
    }

    let refined: string;
    let strategy: string;

    if (this.hasCode(output)) {
      refined = this.refineCode(output);
      strategy = 'structured';
    } else if (this.isList(output)) {
      refined = this.refineList(output);
      strategy = 'structured';
    } else {
      refined = this.extractKey(output);
      strategy = 'summarize';
    }

    return { refined, originalTokens: origTok, refinedTokens: this.estTokens(refined), strategy };
  }

  private refineCode(text: string): string {
    const parts: string[] = [];
    const blocks: string[] = [];
    let inCode = false, code = '', prose = '';

    for (const line of text.split('\n')) {
      if (line.startsWith('```')) {
        if (inCode) {
          code += line + '\n';
          blocks.push(code.trim());
          code = '';
          inCode = false;
        } else {
          if (prose.trim()) parts.push(prose.trim().split('\n').slice(0, 2).join('\n'));
          prose = '';
          code = line + '\n';
          inCode = true;
        }
      } else if (inCode) { code += line + '\n'; }
      else { prose += line + '\n'; }
    }
    if (prose.trim()) parts.push(prose.trim().split('\n').slice(0, 2).join('\n'));

    for (const b of blocks) {
      const lines = b.split('\n');
      if (lines.length > 50) {
        parts.push(lines.slice(0, 30).join('\n') + `\n... (${lines.length - 30}줄 생략)\n` + lines.slice(-5).join('\n'));
      } else parts.push(b);
    }
    return parts.join('\n\n');
  }

  private refineList(text: string): string {
    const lines = text.split('\n');
    const items = lines.filter(l => /^\s*[-*•\d]/.test(l));
    if (items.length <= 10) return text;
    const header = lines.filter(l => !/^\s*[-*•\d]/.test(l)).slice(0, 3);
    return [...header, ...items.slice(0, 7), `  ... (${items.length - 10}개 생략)`, ...items.slice(-3)].join('\n');
  }

  private extractKey(text: string): string {
    const sents = text.split(/(?<=[.!?。\n])\s+/);
    const scored = sents.map(s => ({ s, sc: this.sentScore(s) })).sort((a, b) => b.sc - a.sc);
    let r = '', n = 0;
    for (const { s } of scored) {
      if (r.length + s.length > this.TARGET && n > 0) break;
      r += s + ' ';
      n++;
    }
    if (r.length < text.length * 0.8) r += `\n[원본 ${text.length}자 → ${r.trim().length}자 정제]`;
    return r.trim();
  }

  private sentScore(s: string): number {
    let sc = 0;
    if (/`[^`]+`/.test(s)) sc += 3;
    if (/\d+/.test(s)) sc += 2;
    if (/결과|error|성공|실패|완료|핵심|중요/.test(s)) sc += 3;
    if (s.length < 100) sc += 1;
    if (s.length > 300) sc -= 2;
    return sc;
  }

  private hasCode(t: string): boolean {
    const m = t.match(/```[\s\S]*?```/g);
    return !!m && m.reduce((s, x) => s + x.length, 0) > t.length * 0.3;
  }

  private isList(t: string): boolean {
    const lines = t.split('\n');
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

    // 세션 카운트 증가
    const stats = this.statsStore.get();
    stats.sessionCount++;
    stats.lastSessionAt = new Date().toISOString();
    this.statsStore.set(stats);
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

  /** 도구 호출 전 — 관련 컨텍스트 검색 */
  public getRelevantContext(tool: string, args: Record<string, unknown>): string | null {
    const query = `${tool} ${JSON.stringify(args)}`;
    const related = this.history.search(query, 3);
    if (related.length === 0) return null;

    const lines = ['[📚 관련 히스토리]'];
    for (const r of related) {
      lines.push(`• ${r.tool} (${this.fmtAge(Date.now() - r.timestamp)}전): ${r.output.substring(0, 150)}`);
    }
    return lines.join('\n');
  }

  /** 도구 호출 후 — 정제 + 캐시 + 히스토리 */
  public processResponse(
    tool: string,
    args: Record<string, unknown>,
    rawOutput: string
  ): { output: string; context?: string; stats: { saved: number; strategy: string } } {
    // 1. 정제
    const r = this.refiner.refine(tool, rawOutput);

    // 2. 캐시 저장
    if (!this.cache.isUncacheable(tool)) {
      this.cache.set(this.cache.makeKey(tool, args), r.refined, r.originalTokens);
    }

    // 3. 히스토리 기록
    this.history.add({
      id: `h_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      tool,
      input: JSON.stringify(args).substring(0, 100),
      output: r.refined.substring(0, 300),
      keywords: this.extractKeywords(rawOutput),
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

    return { output: r.refined, context: context || undefined, stats: { saved, strategy: r.strategy } };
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
