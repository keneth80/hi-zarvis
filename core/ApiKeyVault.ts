/**
 * ApiKeyVault — API Key를 AI에게 노출시키지 않는 보안 모듈
 * 
 * hi-ai와 다른 점:
 * - static singleton 없음 → 인스턴스를 Harness가 관리
 * - Map 크기 제한 (최대 50개 키)
 * - dispose()로 확실한 메모리 해제
 */

import { readFileSync, existsSync, writeFileSync } from 'fs';
import path from 'path';

interface VaultEntry {
  alias: string;
  masked: string;
  envKey: string;
  provider: string;
}

const KEY_PATTERNS: Array<{ provider: string; prefix: string; pattern: RegExp }> = [
  { provider: 'anthropic', prefix: 'ANTHROPIC_API_KEY', pattern: /^sk-ant-[a-zA-Z0-9_-]+$/ },
  { provider: 'openai', prefix: 'OPENAI_API_KEY', pattern: /^sk-[a-zA-Z0-9_-]{20,}$/ },
  { provider: 'google', prefix: 'GOOGLE_API_KEY', pattern: /^AIza[a-zA-Z0-9_-]{35}$/ },
  { provider: 'google', prefix: 'GEMINI_API_KEY', pattern: /^AIza[a-zA-Z0-9_-]{35}$/ },
  { provider: 'tavily', prefix: 'TAVILY_API_KEY', pattern: /^tvly-[a-zA-Z0-9_-]+$/ },
  { provider: 'fal', prefix: 'FAL_KEY', pattern: /^[a-f0-9]{8}-[a-f0-9-]+$/ },
  { provider: 'elevenlabs', prefix: 'ELEVENLABS_API_KEY', pattern: /^[a-f0-9]{32}$/ },
  { provider: 'huggingface', prefix: 'HF_TOKEN', pattern: /^hf_[a-zA-Z0-9]+$/ },
  { provider: 'github', prefix: 'GITHUB_TOKEN', pattern: /^gh[ps]_[a-zA-Z0-9]{36,}$/ },
  { provider: 'aws', prefix: 'AWS_SECRET_ACCESS_KEY', pattern: /^[a-zA-Z0-9/+=]{40}$/ },
];

// 패턴 기반 폴백 새니타이즈 (Vault에 없는 키도 잡음)
const FALLBACK_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /sk-ant-[a-zA-Z0-9_-]{10,}/g, label: 'ANTHROPIC_KEY' },
  { pattern: /sk-[a-zA-Z0-9_-]{20,}/g, label: 'OPENAI_KEY' },
  { pattern: /AIza[a-zA-Z0-9_-]{35}/g, label: 'GOOGLE_KEY' },
  { pattern: /ghp_[a-zA-Z0-9]{36,}/g, label: 'GITHUB_TOKEN' },
  { pattern: /ghs_[a-zA-Z0-9]{36,}/g, label: 'GITHUB_TOKEN' },
  { pattern: /hf_[a-zA-Z0-9]{20,}/g, label: 'HF_TOKEN' },
  { pattern: /tvly-[a-zA-Z0-9_-]{20,}/g, label: 'TAVILY_KEY' },
  { pattern: /AKIA[A-Z0-9]{16}/g, label: 'AWS_KEY' },
  { pattern: /Bearer [a-zA-Z0-9_\-.]{30,}/g, label: 'BEARER_TOKEN' },
];

const MAX_KEYS = 50;

export class ApiKeyVault {
  private secrets = new Map<string, string>();     // envKey → 실제값
  private registry = new Map<string, VaultEntry>(); // envKey → 메타
  private envPath: string;

  constructor(projectRoot: string) {
    this.envPath = path.join(projectRoot, '.env');
  }

  public initialize(): { loaded: number; detected: string[] } {
    const detected: string[] = [];

    // .env 파싱
    if (existsSync(this.envPath)) {
      this.parseEnv(readFileSync(this.envPath, 'utf-8'));
    }

    // process.env 보조 감지
    for (const kp of KEY_PATTERNS) {
      const val = process.env[kp.prefix];
      if (val && !this.secrets.has(kp.prefix) && this.secrets.size < MAX_KEYS) {
        this.register(kp.prefix, val, kp.provider);
        detected.push(kp.prefix);
      }
    }

    return { loaded: this.secrets.size, detected };
  }

  private parseEnv(content: string): void {
    for (const line of content.split('\n')) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      const eq = t.indexOf('=');
      if (eq === -1) continue;

      const key = t.substring(0, eq).trim();
      let val = t.substring(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }

      const match = KEY_PATTERNS.find(p => p.prefix === key || p.pattern.test(val));
      if (match || this.looksLikeKey(key, val)) {
        if (this.secrets.size < MAX_KEYS) {
          this.register(key, val, match?.provider || this.guessProvider(key));
        }
      }
    }
  }

  private register(envKey: string, value: string, provider: string): void {
    this.secrets.set(envKey, value);
    this.registry.set(envKey, {
      alias: envKey,
      masked: this.mask(value),
      envKey,
      provider,
    });
    process.env[envKey] = value;
  }

  private mask(v: string): string {
    if (v.length <= 4) return '****';
    return '*'.repeat(Math.min(8, v.length - 4)) + v.slice(-4);
  }

  private looksLikeKey(key: string, val: string): boolean {
    const kl = key.toLowerCase();
    return ['api_key', 'secret', 'token', 'access_key', '_key'].some(i => kl.includes(i))
      && val.length >= 16 && /^[a-zA-Z0-9_\-/+=]{16,}$/.test(val);
  }

  private guessProvider(key: string): string {
    const l = key.toLowerCase();
    if (l.includes('anthropic') || l.includes('claude')) return 'anthropic';
    if (l.includes('openai') || l.includes('gpt')) return 'openai';
    if (l.includes('google') || l.includes('gemini')) return 'google';
    if (l.includes('aws')) return 'aws';
    return 'unknown';
  }

  /** AI에 보여줄 안전한 인벤토리 */
  public getInventory(): Array<{ alias: string; provider: string; masked: string }> {
    return [...this.registry.values()].map(e => ({
      alias: e.alias, provider: e.provider, masked: e.masked,
    }));
  }

  /** 문자열에서 모든 API Key 마스킹 (Vault 등록 + 패턴 폴백) */
  public sanitize(text: string): string {
    let out = text;

    // 1. Vault에 등록된 키 치환
    for (const [envKey, val] of this.secrets) {
      if (val.length >= 8) {
        out = out.replaceAll(val, `[${envKey}:MASKED]`);
      }
    }

    // 2. 패턴 폴백 (미등록 키도 잡음)
    for (const fp of FALLBACK_PATTERNS) {
      out = out.replace(fp.pattern, `[${fp.label}:MASKED]`);
    }

    return out;
  }

  /** 특정 프로바이더 키 존재 여부 */
  public hasProvider(provider: string): boolean {
    return [...this.registry.values()].some(e => e.provider === provider);
  }

  /** 상태 보고 */
  public getStatus(): string {
    const providers = [...new Set([...this.registry.values()].map(e => e.provider))];
    let s = `🔐 Vault: ${this.registry.size}개 보호 중 (${providers.join(', ') || '없음'})\n`;
    for (const e of this.registry.values()) {
      s += `   ${e.alias} (${e.provider}): ${e.masked}\n`;
    }
    return s;
  }

  /** .env.example 생성 */
  public writeEnvExample(outputPath: string): void {
    const lines = ['# HI-ZARVIS .env template', ''];
    for (const e of this.registry.values()) {
      lines.push(`# ${e.provider}`);
      lines.push(`${e.envKey}=your_${e.provider}_key_here`);
      lines.push('');
    }
    writeFileSync(outputPath, lines.join('\n'), 'utf-8');
  }

  /** 메모리 해제 */
  public dispose(): void {
    this.secrets.clear();
    this.registry.clear();
  }
}
