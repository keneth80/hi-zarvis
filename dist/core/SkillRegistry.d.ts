/**
 * SkillRegistry — 스킬 플러그인 시스템
 *
 * 스킬을 등록하면 자동으로:
 * - MCP 도구 목록에 추가
 * - 핸들러 라우팅에 연결
 * - 초기화/정리 라이프사이클 관리
 *
 * hi-ai의 메모리 문제를 피하기 위해:
 * - static singleton 없음 → 인스턴스를 명시적으로 관리
 * - 스킬별 dispose()로 리소스 확실히 해제
 * - 지연 로딩 지원 (필요할 때만 초기화)
 */
import type { Skill, ToolDef, ToolHandler, RefinePolicy } from '../types/index.js';
export declare class SkillRegistry {
    private skills;
    private handlerMap;
    private refinePolicies;
    private initialized;
    /**
     * 스킬 등록
     */
    register(skill: Skill): void;
    /**
     * 스킬 제거 (런타임 중 제거 가능)
     */
    unregister(skillId: string): Promise<void>;
    /**
     * 모든 스킬 초기화
     */
    initializeAll(): Promise<void>;
    /**
     * 모든 스킬 정리 (서버 종료 시)
     */
    disposeAll(): Promise<void>;
    /**
     * 도구의 정제 정책 조회
     * 스킬이 선언한 정책을 반환. 미등록 도구는 'auto'.
     */
    getRefinePolicy(toolName: string): RefinePolicy;
    /**
     * 전체 MCP 도구 목록
     */
    getAllTools(): ToolDef[];
    /**
     * 도구 핸들러 조회
     */
    getHandler(toolName: string): ToolHandler | null;
    /**
     * 도구가 어느 스킬에 속하는지
     */
    getSkillForTool(toolName: string): Skill | null;
    /**
     * 등록된 스킬 목록
     */
    listSkills(): Array<{
        id: string;
        name: string;
        toolCount: number;
    }>;
    /**
     * 전체 상태 보고
     */
    getStatus(): string;
    /** 등록 스킬 수 */
    get size(): number;
    /** 등록 도구 수 */
    get toolCount(): number;
}
