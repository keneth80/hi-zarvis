/**
 * HI-ZARVIS Type System
 *
 * 핵심 인터페이스:
 * - Skill:     확장 가능한 도구/MCP 플러그인 단위
 * - ToolDef:   MCP 도구 정의
 * - ToolResult: MCP 도구 실행 결과
 */
export const DEFAULT_CONFIG = {
    projectRoot: process.cwd(),
    maxContextTokens: 200_000,
    compactThreshold: 0.60,
    targetAfterCompact: 0.30,
    preserveRecentTurns: 5,
    logSanitize: true,
    autoCompact: true,
    verbose: false,
};
//# sourceMappingURL=index.js.map