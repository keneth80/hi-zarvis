/**
 * CodeIntel Skill — Git 컨텍스트 + 심볼 인덱싱
 *
 * 6개 MCP 도구:
 *   context_scan     — 프로젝트 심볼 스캔 (증분)
 *   context_symbol   — 심볼 검색
 *   context_refs     — 참조 검색 (어디서 사용?)
 *   context_deps     — 의존성 그래프
 *   context_git      — Git 상태 + diff 요약
 *   context_map      — 프로젝트 전체 지형도 (심볼맵 + Git)
 */
import type { Skill } from '../types/index.js';
export declare function createCodeIntelSkill(projectRoot: string, symbolStorePath: string): Skill;
