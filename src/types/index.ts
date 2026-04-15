/**
 * HI-ZARVIS Type System
 * 
 * 핵심 인터페이스:
 * - Skill:     확장 가능한 도구/MCP 플러그인 단위
 * - ToolDef:   MCP 도구 정의
 * - ToolResult: MCP 도구 실행 결과
 */

import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

// ============================================================================
// MCP Tool
// ============================================================================

export interface ToolDef {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, any>;
    required?: string[];
  };
  annotations?: {
    title?: string;
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    openWorldHint?: boolean;
  };
}

export type ToolHandler = (args: Record<string, unknown>) => Promise<CallToolResult>;

// ============================================================================
// Refinement Policy — 스킬이 도구별 정제 정책을 선언
// ============================================================================

export type RefinePolicy = 'never' | 'safe' | 'auto';
/**
 * 'never' — 절대 정제하지 않음 (코드, 구조화 데이터, 정밀 분석)
 * 'safe'  — 정제 가능 (상태 보고, 목록, 메타데이터)
 * 'auto'  — ContextEngine이 내용 기반으로 판단 (기본값)
 *           → 코드/JSON/에러 감지 시 passthrough, 아니면 정제
 */

// ============================================================================
// Skill System — 확장 가능한 플러그인 단위
// ============================================================================

export interface Skill {
  /** 고유 ID (예: "vault", "compactor", "memory") */
  id: string;

  /** 표시 이름 */
  name: string;

  /** 설명 */
  description: string;

  /** 이 스킬이 제공하는 MCP 도구 정의 목록 */
  tools: ToolDef[];

  /** 이 스킬이 제공하는 MCP 도구 핸들러 (name → handler) */
  handlers: Record<string, ToolHandler>;

  /**
   * 도구별 정제 정책 (name → RefinePolicy)
   * 선언하지 않은 도구는 'auto' (기본값)
   * 
   * 예:
   * refinePolicy: {
   *   'find_symbol': 'never',     // 코드 결과 보호
   *   'harness_status': 'safe',   // 긴 상태 보고 압축 허용
   * }
   */
  refinePolicy?: Record<string, RefinePolicy>;

  /** 스킬 초기화 (서버 시작 시 1회) */
  initialize?(): Promise<void> | void;

  /** 스킬 정리 (서버 종료 시) */
  dispose?(): Promise<void> | void;

  /** 스킬 상태 보고 */
  getStatus?(): string;
}

// ============================================================================
// Harness Config
// ============================================================================

export interface HarnessConfig {
  projectRoot: string;
  maxContextTokens: number;
  compactThreshold: number;
  targetAfterCompact: number;
  preserveRecentTurns: number;
  logSanitize: boolean;
  autoCompact: boolean;
  verbose: boolean;
}

export const DEFAULT_CONFIG: HarnessConfig = {
  projectRoot: process.cwd(),
  maxContextTokens: 200_000,
  compactThreshold: 0.60,
  targetAfterCompact: 0.30,
  preserveRecentTurns: 5,
  logSanitize: true,
  autoCompact: true,
  verbose: false,
};
