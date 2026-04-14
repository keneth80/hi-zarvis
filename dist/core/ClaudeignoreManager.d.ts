/**
 * ClaudeignoreManager — .claudeignore 자동 생성/관리
 */
export declare class ClaudeignoreManager {
    private entries;
    private types;
    private root;
    constructor(projectRoot: string);
    initialize(): {
        created: boolean;
        updated: boolean;
        entries: number;
        projectTypes: string[];
    };
    private detectTypes;
    private scanLargeFiles;
    private merge;
    private write;
    isIgnored(filePath: string): boolean;
    getStatus(): string;
    dispose(): void;
}
