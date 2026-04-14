/**
 * Claude Code Hooks (방법 A) — 이중 방어
 *
 * 모든 MCP 도구 출력(외부 포함)에서 API Key 새니타이즈
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import path from 'path';
// 패턴 기반 새니타이즈 (Vault 없이도 동작)
const PATTERNS = [
    { re: /sk-ant-[a-zA-Z0-9_-]{10,}/g, label: 'ANTHROPIC_KEY' },
    { re: /sk-[a-zA-Z0-9_-]{20,}/g, label: 'OPENAI_KEY' },
    { re: /AIza[a-zA-Z0-9_-]{35}/g, label: 'GOOGLE_KEY' },
    { re: /ghp_[a-zA-Z0-9]{36,}/g, label: 'GITHUB_TOKEN' },
    { re: /ghs_[a-zA-Z0-9]{36,}/g, label: 'GITHUB_TOKEN' },
    { re: /hf_[a-zA-Z0-9]{20,}/g, label: 'HF_TOKEN' },
    { re: /tvly-[a-zA-Z0-9_-]{20,}/g, label: 'TAVILY_KEY' },
    { re: /AKIA[A-Z0-9]{16}/g, label: 'AWS_KEY' },
    { re: /Bearer [a-zA-Z0-9_\-.]{30,}/g, label: 'BEARER_TOKEN' },
];
function sanitize(text) {
    let out = text;
    for (const { re, label } of PATTERNS) {
        out = out.replace(re, `[${label}:MASKED]`);
    }
    return out;
}
export function postToolUseHook(input) {
    try {
        const ev = JSON.parse(input);
        return sanitize(ev.tool_output || '');
    }
    catch {
        return input;
    }
}
export function preToolUseHook(input) {
    try {
        const ev = JSON.parse(input);
        const inputStr = JSON.stringify(ev.tool_input || {});
        for (const { re } of PATTERNS) {
            if (re.test(inputStr)) {
                console.error(`[HI-ZARVIS Hook] ⚠️ API Key in input: ${ev.tool_name}`);
            }
            re.lastIndex = 0; // reset global regex
        }
    }
    catch { /* ignore */ }
    return '';
}
export function installHooks(projectRoot) {
    const root = projectRoot || process.cwd();
    const dir = path.join(root, '.claude');
    const fp = path.join(dir, 'settings.json');
    if (!existsSync(dir))
        mkdirSync(dir, { recursive: true });
    let settings = {};
    if (existsSync(fp)) {
        try {
            settings = JSON.parse(readFileSync(fp, 'utf-8'));
        }
        catch {
            settings = {};
        }
    }
    const hookScript = path.resolve(root, 'dist/hooks/runner.js');
    settings.hooks = {
        ...settings.hooks,
        PostToolUse: { command: `node ${hookScript} postToolUse`, description: '[HI-ZARVIS] API Key 새니타이즈' },
        PreToolUse: { command: `node ${hookScript} preToolUse`, description: '[HI-ZARVIS] 입력 감시' },
    };
    writeFileSync(fp, JSON.stringify(settings, null, 2));
    return `✅ Hooks 설치: ${fp}\n   PostToolUse + PreToolUse 등록됨`;
}
// CLI runner
const hookType = process.argv[2];
if (hookType === 'postToolUse' || hookType === 'preToolUse') {
    const chunks = [];
    process.stdin.on('data', c => chunks.push(c));
    process.stdin.on('end', () => {
        const input = Buffer.concat(chunks).toString('utf-8');
        const output = hookType === 'postToolUse' ? postToolUseHook(input) : preToolUseHook(input);
        process.stdout.write(output);
    });
}
else if (hookType === 'install') {
    console.log(installHooks(process.argv[3]));
}
//# sourceMappingURL=hooks.js.map