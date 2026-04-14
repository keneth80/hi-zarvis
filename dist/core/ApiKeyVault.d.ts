/**
 * ApiKeyVault — API Key를 AI에게 노출시키지 않는 보안 모듈
 *
 * hi-ai와 다른 점:
 * - static singleton 없음 → 인스턴스를 Harness가 관리
 * - Map 크기 제한 (최대 50개 키)
 * - dispose()로 확실한 메모리 해제
 */
export declare class ApiKeyVault {
    private secrets;
    private registry;
    private envPath;
    constructor(projectRoot: string);
    initialize(): {
        loaded: number;
        detected: string[];
    };
    private parseEnv;
    private register;
    private mask;
    private looksLikeKey;
    private guessProvider;
    /** AI에 보여줄 안전한 인벤토리 */
    getInventory(): Array<{
        alias: string;
        provider: string;
        masked: string;
    }>;
    /** 문자열에서 모든 API Key 마스킹 (Vault 등록 + 패턴 폴백) */
    sanitize(text: string): string;
    /** 특정 프로바이더 키 존재 여부 */
    hasProvider(provider: string): boolean;
    /** 상태 보고 */
    getStatus(): string;
    /** .env.example 생성 */
    writeEnvExample(outputPath: string): void;
    /** 메모리 해제 */
    dispose(): void;
}
