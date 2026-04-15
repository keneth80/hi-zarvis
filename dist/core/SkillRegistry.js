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
export class SkillRegistry {
    skills = new Map();
    handlerMap = new Map();
    refinePolicies = new Map(); // tool name → policy
    initialized = false;
    /**
     * 스킬 등록
     */
    register(skill) {
        if (this.skills.has(skill.id)) {
            throw new Error(`Skill already registered: ${skill.id}`);
        }
        // 도구 이름 충돌 체크
        for (const tool of skill.tools) {
            if (this.handlerMap.has(tool.name)) {
                const existing = this.handlerMap.get(tool.name);
                throw new Error(`Tool name conflict: "${tool.name}" already registered by skill "${existing.skill.id}"`);
            }
        }
        // 등록
        this.skills.set(skill.id, skill);
        for (const tool of skill.tools) {
            const handler = skill.handlers[tool.name];
            if (!handler) {
                throw new Error(`Skill "${skill.id}" declares tool "${tool.name}" but has no handler`);
            }
            this.handlerMap.set(tool.name, { skill, handler });
            // 정제 정책 수집 (스킬이 선언한 것 우선, 없으면 'auto')
            const policy = skill.refinePolicy?.[tool.name] ?? 'auto';
            this.refinePolicies.set(tool.name, policy);
        }
    }
    /**
     * 스킬 제거 (런타임 중 제거 가능)
     */
    async unregister(skillId) {
        const skill = this.skills.get(skillId);
        if (!skill)
            return;
        if (skill.dispose) {
            await skill.dispose();
        }
        for (const tool of skill.tools) {
            this.handlerMap.delete(tool.name);
            this.refinePolicies.delete(tool.name);
        }
        this.skills.delete(skillId);
    }
    /**
     * 모든 스킬 초기화
     */
    async initializeAll() {
        if (this.initialized)
            return;
        for (const skill of this.skills.values()) {
            if (skill.initialize) {
                await skill.initialize();
            }
        }
        this.initialized = true;
    }
    /**
     * 모든 스킬 정리 (서버 종료 시)
     */
    async disposeAll() {
        for (const skill of this.skills.values()) {
            if (skill.dispose) {
                try {
                    await skill.dispose();
                }
                catch (err) {
                    console.error(`[HI-ZARVIS] Error disposing skill "${skill.id}":`, err);
                }
            }
        }
        this.skills.clear();
        this.handlerMap.clear();
        this.refinePolicies.clear();
        this.initialized = false;
    }
    /**
     * 도구의 정제 정책 조회
     * 스킬이 선언한 정책을 반환. 미등록 도구는 'auto'.
     */
    getRefinePolicy(toolName) {
        return this.refinePolicies.get(toolName) ?? 'auto';
    }
    /**
     * 전체 MCP 도구 목록
     */
    getAllTools() {
        const tools = [];
        for (const skill of this.skills.values()) {
            tools.push(...skill.tools);
        }
        return tools;
    }
    /**
     * 도구 핸들러 조회
     */
    getHandler(toolName) {
        return this.handlerMap.get(toolName)?.handler || null;
    }
    /**
     * 도구가 어느 스킬에 속하는지
     */
    getSkillForTool(toolName) {
        return this.handlerMap.get(toolName)?.skill || null;
    }
    /**
     * 등록된 스킬 목록
     */
    listSkills() {
        return [...this.skills.values()].map(s => ({
            id: s.id,
            name: s.name,
            toolCount: s.tools.length,
        }));
    }
    /**
     * 전체 상태 보고
     */
    getStatus() {
        const skills = this.listSkills();
        const totalTools = skills.reduce((sum, s) => sum + s.toolCount, 0);
        let status = `🔧 스킬 레지스트리: ${skills.length}개 스킬, ${totalTools}개 도구\n`;
        for (const s of skills) {
            const skill = this.skills.get(s.id);
            const skillStatus = skill.getStatus ? skill.getStatus() : '활성';
            status += `   [${s.id}] ${s.name} (${s.toolCount}개) — ${skillStatus}\n`;
        }
        return status;
    }
    /** 등록 스킬 수 */
    get size() {
        return this.skills.size;
    }
    /** 등록 도구 수 */
    get toolCount() {
        return this.handlerMap.size;
    }
}
//# sourceMappingURL=SkillRegistry.js.map