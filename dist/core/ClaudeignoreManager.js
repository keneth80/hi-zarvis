/**
 * ClaudeignoreManager — .claudeignore 자동 생성/관리
 */
import { existsSync, readFileSync, writeFileSync, readdirSync, statSync } from 'fs';
import path from 'path';
const BASE = [
    { pattern: '.env', reason: 'API 키/시크릿', category: 'security', auto: false },
    { pattern: '.env.*', reason: '환경별 시크릿', category: 'security', auto: false },
    { pattern: '*.pem', reason: '인증서', category: 'security', auto: false },
    { pattern: '*.key', reason: '개인키', category: 'security', auto: false },
    { pattern: 'credentials.json', reason: 'API 자격증명', category: 'security', auto: false },
    { pattern: 'service-account*.json', reason: 'GCP SA', category: 'security', auto: false },
    { pattern: '.secrets', reason: '시크릿 폴더', category: 'security', auto: false },
    { pattern: 'dist/', reason: '빌드', category: 'build', auto: false },
    { pattern: 'build/', reason: '빌드', category: 'build', auto: false },
    { pattern: '.next/', reason: 'Next.js', category: 'build', auto: false },
    { pattern: 'out/', reason: 'Static export', category: 'build', auto: false },
    { pattern: 'node_modules/', reason: '의존성', category: 'dep', auto: false },
    { pattern: '__pycache__/', reason: 'Python 캐시', category: 'dep', auto: false },
    { pattern: '.venv/', reason: 'venv', category: 'dep', auto: false },
    { pattern: '*.mp4', reason: '비디오', category: 'media', auto: false },
    { pattern: '*.mp3', reason: '오디오', category: 'media', auto: false },
    { pattern: '*.zip', reason: '압축', category: 'media', auto: false },
    { pattern: '*.db', reason: 'DB', category: 'media', auto: false },
    { pattern: '*.sqlite', reason: 'SQLite', category: 'media', auto: false },
    { pattern: '*.safetensors', reason: 'AI 모델', category: 'media', auto: false },
    { pattern: '*.ckpt', reason: 'AI 체크포인트', category: 'media', auto: false },
    { pattern: '.cache/', reason: '캐시', category: 'cache', auto: false },
    { pattern: 'coverage/', reason: '커버리지', category: 'cache', auto: false },
    { pattern: 'memories/', reason: '메모리 DB', category: 'cache', auto: false },
    { pattern: '.hi-zarvis/', reason: 'Context Engine 데이터', category: 'cache', auto: false },
    { pattern: '.vscode/', reason: 'VS Code', category: 'ide', auto: false },
    { pattern: '.idea/', reason: 'JetBrains', category: 'ide', auto: false },
    { pattern: '.DS_Store', reason: 'macOS', category: 'ide', auto: false },
];
const TYPE_EXTRAS = {
    nextjs: [{ pattern: '.vercel/', reason: 'Vercel', category: 'build', auto: true }],
    python: [{ pattern: '*.pyc', reason: 'bytecode', category: 'cache', auto: true }, { pattern: '*.egg-info/', reason: 'egg', category: 'build', auto: true }],
    docker: [{ pattern: '.docker/', reason: 'Docker', category: 'build', auto: true }],
    comfyui: [{ pattern: 'models/', reason: 'AI 모델(대용량)', category: 'media', auto: true }, { pattern: 'output/', reason: '생성 결과', category: 'media', auto: true }],
    monorepo: [{ pattern: '**/node_modules/', reason: '모노레포 deps', category: 'dep', auto: true }, { pattern: '.turbo/', reason: 'Turborepo', category: 'cache', auto: true }],
};
export class ClaudeignoreManager {
    entries = [];
    types = [];
    root;
    constructor(projectRoot) {
        this.root = projectRoot;
    }
    initialize() {
        this.entries = [...BASE];
        this.detectTypes();
        for (const t of this.types) {
            if (TYPE_EXTRAS[t])
                this.entries.push(...TYPE_EXTRAS[t]);
        }
        this.scanLargeFiles();
        const p = path.join(this.root, '.claudeignore');
        const existed = existsSync(p);
        let updated = false;
        if (existed)
            updated = this.merge(p);
        this.write(p);
        return { created: !existed, updated, entries: this.entries.length, projectTypes: this.types };
    }
    detectTypes() {
        const has = (f) => existsSync(path.join(this.root, f));
        if (has('next.config.js') || has('next.config.mjs') || has('next.config.ts'))
            this.types.push('nextjs');
        if (has('requirements.txt') || has('pyproject.toml'))
            this.types.push('python');
        if (has('Dockerfile') || has('docker-compose.yml'))
            this.types.push('docker');
        if (has('comfy.yaml') || has('custom_nodes'))
            this.types.push('comfyui');
        if (has('turbo.json') || has('pnpm-workspace.yaml'))
            this.types.push('monorepo');
    }
    scanLargeFiles() {
        try {
            for (const f of readdirSync(this.root)) {
                try {
                    const fp = path.join(this.root, f);
                    const st = statSync(fp);
                    if (st.isFile() && st.size > 50 * 1024 * 1024 && !this.entries.some(e => e.pattern === f)) {
                        this.entries.push({ pattern: f, reason: `${Math.round(st.size / 1048576)}MB`, category: 'media', auto: true });
                    }
                    if (f.startsWith('.env') && !this.entries.some(e => e.pattern === f)) {
                        this.entries.push({ pattern: f, reason: '시크릿', category: 'security', auto: true });
                    }
                }
                catch { /* stat fail */ }
            }
        }
        catch { /* readdir fail */ }
    }
    merge(fp) {
        try {
            const existing = new Set(readFileSync(fp, 'utf-8').split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#')));
            let added = 0;
            for (const e of this.entries) {
                if (!existing.has(e.pattern))
                    added++;
            }
            for (const p of existing) {
                if (!this.entries.some(e => e.pattern === p)) {
                    this.entries.push({ pattern: p, reason: '기존', category: 'custom', auto: false });
                }
            }
            return added > 0;
        }
        catch {
            return false;
        }
    }
    write(fp) {
        const lines = [`# .claudeignore — HI-ZARVIS 생성 (${new Date().toISOString()})`, `# 프로젝트: ${this.types.join(', ') || 'generic'}`, ''];
        const cats = [
            { key: 'security', title: '🔐 보안' }, { key: 'dep', title: '📦 의존성' },
            { key: 'build', title: '🏗️ 빌드' }, { key: 'cache', title: '💾 캐시' },
            { key: 'media', title: '🎬 미디어' }, { key: 'ide', title: '🖥️ IDE' },
            { key: 'custom', title: '📝 커스텀' },
        ];
        const seen = new Set();
        for (const c of cats) {
            const items = this.entries.filter(e => e.category === c.key && !seen.has(e.pattern));
            if (items.length === 0)
                continue;
            lines.push(`# ${c.title}`);
            for (const e of items) {
                seen.add(e.pattern);
                lines.push(`${e.pattern}  # ${e.reason}`);
            }
            lines.push('');
        }
        writeFileSync(fp, lines.join('\n'), 'utf-8');
    }
    isIgnored(filePath) {
        const rel = path.relative(this.root, filePath);
        return this.entries.some(e => {
            const p = e.pattern;
            if (p.endsWith('/') && rel.startsWith(p.slice(0, -1)))
                return true;
            if (p.startsWith('*') && rel.endsWith(p.slice(1)))
                return true;
            if (rel === p || rel.startsWith(p + '/'))
                return true;
            return false;
        });
    }
    getStatus() {
        const byCat = {};
        for (const e of this.entries)
            byCat[e.category] = (byCat[e.category] || 0) + 1;
        let s = `📋 .claudeignore: ${this.entries.length}개 패턴\n`;
        s += `   타입: ${this.types.join(', ') || '일반'}\n`;
        for (const [c, n] of Object.entries(byCat))
            s += `   ${c}: ${n}\n`;
        return s;
    }
    dispose() {
        this.entries = [];
        this.types = [];
    }
}
//# sourceMappingURL=ClaudeignoreManager.js.map