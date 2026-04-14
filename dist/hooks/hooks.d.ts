/**
 * Claude Code Hooks (방법 A) — 이중 방어
 *
 * 모든 MCP 도구 출력(외부 포함)에서 API Key 새니타이즈
 */
export declare function postToolUseHook(input: string): string;
export declare function preToolUseHook(input: string): string;
export declare function installHooks(projectRoot?: string): string;
