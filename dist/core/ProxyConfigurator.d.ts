/**
 * ProxyConfigurator — API 호출 시 프록시 설정
 */
export interface ProxyConfig {
    enabled: boolean;
    httpProxy?: string;
    httpsProxy?: string;
    noProxy: string[];
    timeout: number;
    retryDirect: boolean;
}
export declare class ProxyConfigurator {
    private config;
    private cfgPath;
    constructor(projectRoot: string);
    detect(): {
        envProxy: string | null;
        isCorpNet: boolean;
        hints: string[];
    };
    configure(mode: 'none' | 'env' | 'manual', manual?: {
        http?: string;
        https?: string;
    }): ProxyConfig;
    needsProxy(provider: string): {
        needed: boolean;
        proxy: string | null;
        endpoint: string;
    };
    getConfig(): Readonly<ProxyConfig>;
    getStatus(): string;
    dispose(): void;
    private load;
    private save;
    private applyEnv;
    private parseNoProxy;
}
