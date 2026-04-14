/**
 * 스킬 작성 예제
 * 
 * 새 스킬을 만들려면:
 * 1. Skill 인터페이스를 구현하는 함수를 만들고
 * 2. index.ts에서 registry.register()로 등록
 * 
 * 예: 메모리 스킬, 코드 분석 스킬, 플래닝 스킬 등
 */

import type { Skill, ToolDef, ToolHandler } from '../types/index.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

/**
 * 예제: 간단한 시간 스킬
 */
export function createTimeSkill(): Skill {
  const tools: ToolDef[] = [
    {
      name: 'get_current_time',
      description: '현재 시간 조회 (ISO 8601 + 한국어)',
      inputSchema: {
        type: 'object',
        properties: {
          timezone: { type: 'string', description: 'IANA timezone (기본: Asia/Seoul)' },
        },
      },
    },
  ];

  const handlers: Record<string, ToolHandler> = {
    async get_current_time(args): Promise<CallToolResult> {
      const tz = (args.timezone as string) || 'Asia/Seoul';
      const now = new Date();
      const formatted = now.toLocaleString('ko-KR', { timeZone: tz });
      const iso = now.toISOString();

      return {
        content: [{
          type: 'text',
          text: `🕐 현재 시간\nISO: ${iso}\n한국: ${formatted}\nTimezone: ${tz}`,
        }],
      };
    },
  };

  return {
    id: 'time',
    name: '시간 유틸리티',
    description: '현재 시간 조회',
    tools,
    handlers,
    getStatus: () => '활성',
  };
}

/**
 * 스킬 작성 가이드:
 * 
 * 1. tools 배열에 MCP 도구 정의를 넣음
 * 2. handlers 객체에 각 도구의 핸들러를 넣음 (키 = tools의 name)
 * 3. initialize()가 필요하면 구현 (DB 연결, 파일 로드 등)
 * 4. dispose()를 구현하여 리소스 정리 (메모리 해제, DB 닫기 등)
 * 5. getStatus()로 현재 상태를 보고
 * 
 * 주의:
 * - static singleton 사용 금지 → 인스턴스를 Harness가 관리
 * - 무한히 커지는 Map/Array 금지 → 크기 제한 필수
 * - 외부 리소스는 반드시 dispose()에서 해제
 * 
 * 등록:
 * ```ts
 * // src/index.ts
 * import { createMySkill } from './skills/mySkill.js';
 * registry.register(createMySkill());
 * ```
 */
