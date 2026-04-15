/**
 * 스킬 작성 예제
 *
 * 새 스킬을 만들려면:
 * 1. Skill 인터페이스를 구현하는 함수를 만들고
 * 2. index.ts에서 registry.register()로 등록
 *
 * 예: 메모리 스킬, 코드 분석 스킬, 플래닝 스킬 등
 */
import type { Skill } from '../types/index.js';
/**
 * 예제: 간단한 시간 스킬
 */
export declare function createTimeSkill(): Skill;
/**
 * 스킬 작성 가이드:
 *
 * 1. tools 배열에 MCP 도구 정의를 넣음
 * 2. handlers 객체에 각 도구의 핸들러를 넣음 (키 = tools의 name)
 * 3. refinePolicy로 도구별 정제 정책 선언:
 *    - 'never' → 코드/데이터/정밀 결과 → 절대 건드리지 않음
 *    - 'safe'  → 상태 보고/메타 정보 → 길면 압축 허용
 *    - 'auto'  → ContextEngine이 내용 보고 판단 (기본값, 생략 가능)
 * 4. initialize()가 필요하면 구현 (DB 연결, 파일 로드 등)
 * 5. dispose()를 구현하여 리소스 정리 (메모리 해제, DB 닫기 등)
 * 6. getStatus()로 현재 상태를 보고
 *
 * 주의:
 * - static singleton 사용 금지 → 인스턴스를 Harness가 관리
 * - 무한히 커지는 Map/Array 금지 → 크기 제한 필수
 * - 외부 리소스는 반드시 dispose()에서 해제
 *
 * 등록:
 * ```ts
 * // src/index.ts
 * import { createMySkill } from './skills/mySkill.js';
 * registry.register(createMySkill());
 * ```
 */
