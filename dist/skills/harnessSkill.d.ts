/**
 * Harness Skill — 코어 모듈 10개 MCP 도구
 */
import type { Skill } from '../types/index.js';
import { ApiKeyVault } from '../core/ApiKeyVault.js';
import { ContextEngine } from '../core/ContextEngine.js';
import { ClaudeignoreManager } from '../core/ClaudeignoreManager.js';
import { ProxyConfigurator } from '../core/ProxyConfigurator.js';
export interface HarnessRefs {
    vault: ApiKeyVault;
    context: ContextEngine;
    claudeignore: ClaudeignoreManager;
    proxy: ProxyConfigurator;
}
export declare function createHarnessSkill(projectRoot: string, refs: HarnessRefs): Skill;
