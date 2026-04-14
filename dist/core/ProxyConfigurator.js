/**
 * ProxyConfigurator — API 호출 시 프록시 설정
 */
import { existsSync, readFileSync, writeFileSync } from 'fs';
import path from 'path';
const DEFAULT_NO_PROXY = ['localhost', '127.0.0.1', '::1', '*.local', '192.168.*', '10.*'];
const API_ENDPOINTS = {
    anthropic: 'api.anthropic.com', openai: 'api.openai.com',
    google: 'generativelanguage.googleapis.com', github: 'api.github.com',
    youtube: 'www.googleapis.com', fal: 'fal.run', tavily: 'api.tavily.com',
};
export class ProxyConfigurator {
    config;
    cfgPath;
    constructor(projectRoot) {
        this.cfgPath = path.join(projectRoot, '.hi-zarvis-proxy.json');
        this.config = this.load();
    }
    detect() {
        const hints = [];
        const envProxy = process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.https_proxy || process.env.http_proxy || null;
        if (envProxy)
            hints.push(`환경변수 프록시: ${envProxy}`);
        const corpIndicators = [process.env.USERDNSDOMAIN, process.env.LOGONSERVER, process.env.KRB5_CONFIG].filter(Boolean);
        const isCorpNet = corpIndicators.length > 0;
        if (isCorpNet)
            hints.push('기업 네트워크 추정');
        if (existsSync(this.cfgPath))
            hints.push('기존 설정 파일 있음');
        return { envProxy, isCorpNet, hints };
    }
    configure(mode, manual) {
        switch (mode) {
            case 'none':
                this.config = { enabled: false, noProxy: DEFAULT_NO_PROXY, timeout: 30000, retryDirect: false };
                break;
            case 'env':
                this.config = {
                    enabled: true,
                    httpProxy: process.env.HTTP_PROXY || process.env.http_proxy,
                    httpsProxy: process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy,
                    noProxy: this.parseNoProxy(process.env.NO_PROXY || process.env.no_proxy || ''),
                    timeout: 30000, retryDirect: true,
                };
                break;
            case 'manual':
                this.config = {
                    enabled: true, httpProxy: manual?.http, httpsProxy: manual?.https || manual?.http,
                    noProxy: DEFAULT_NO_PROXY, timeout: 30000, retryDirect: true,
                };
                break;
        }
        this.save();
        this.applyEnv();
        return this.config;
    }
    needsProxy(provider) {
        const ep = API_ENDPOINTS[provider] || 'unknown';
        if (!this.config.enabled)
            return { needed: false, proxy: null, endpoint: ep };
        for (const np of this.config.noProxy) {
            if (np.startsWith('*') && ep.endsWith(np.slice(1)))
                return { needed: false, proxy: null, endpoint: ep };
            if (ep === np)
                return { needed: false, proxy: null, endpoint: ep };
        }
        return { needed: true, proxy: this.config.httpsProxy || this.config.httpProxy || null, endpoint: ep };
    }
    getConfig() { return { ...this.config }; }
    getStatus() {
        let s = `🌐 Proxy: ${this.config.enabled ? '활성' : '비활성'}\n`;
        if (this.config.enabled) {
            if (this.config.httpProxy)
                s += `   HTTP: ${this.config.httpProxy}\n`;
            if (this.config.httpsProxy)
                s += `   HTTPS: ${this.config.httpsProxy}\n`;
            s += `   NO_PROXY: ${this.config.noProxy.slice(0, 3).join(', ')}${this.config.noProxy.length > 3 ? ` +${this.config.noProxy.length - 3}` : ''}\n`;
        }
        return s;
    }
    dispose() { }
    load() {
        try {
            if (existsSync(this.cfgPath))
                return JSON.parse(readFileSync(this.cfgPath, 'utf-8'));
        }
        catch { /* ignore */ }
        return { enabled: false, noProxy: DEFAULT_NO_PROXY, timeout: 30000, retryDirect: false };
    }
    save() {
        try {
            writeFileSync(this.cfgPath, JSON.stringify(this.config, null, 2));
        }
        catch { /* ro fs */ }
    }
    applyEnv() {
        if (!this.config.enabled) {
            delete process.env.HTTP_PROXY;
            delete process.env.HTTPS_PROXY;
            delete process.env.http_proxy;
            delete process.env.https_proxy;
            return;
        }
        if (this.config.httpProxy) {
            process.env.HTTP_PROXY = this.config.httpProxy;
            process.env.http_proxy = this.config.httpProxy;
        }
        if (this.config.httpsProxy) {
            process.env.HTTPS_PROXY = this.config.httpsProxy;
            process.env.https_proxy = this.config.httpsProxy;
        }
        process.env.NO_PROXY = this.config.noProxy.join(',');
    }
    parseNoProxy(v) {
        return [...new Set([...DEFAULT_NO_PROXY, ...v.split(',').map(s => s.trim()).filter(Boolean)])];
    }
}
//# sourceMappingURL=ProxyConfigurator.js.map