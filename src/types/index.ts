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
