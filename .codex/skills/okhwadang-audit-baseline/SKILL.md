---
name: okhwadang-audit-baseline
description: 옥화당 전수조사에서 lint·타입·빌드·단위·DB 통합 검사의 기준선을 확보할 때 사용한다. 실제 브라우저 검증은 별도 단계다.
---

# 옥화당 조사 3 자동 검사

먼저 [공통 실행 계약](../okhwadang-audit/references/contract.md)을 읽고 대상 저장소, 기록 형식, 상태 전환과 중복 제외 규칙을 적용한다.

## 실행

자동 검사 기준선 확보

- 기존 테스트 환경과 `make bootstrap` 절차를 확인하고 격리 환경에서 실행한다.
- 프론트엔드: `npm run lint`, `npm run typecheck`, `npm run test:run`, `npm run build`.
- 백엔드: `npm run lint`, `npm run build`, `npm run test -- --runInBand`.
- DB 연동: 테스트 전용 DB임을 확인한 뒤 저장소의 `bash scripts/test.sh e2e` 경로 사용.
- 기존 실패·환경 실패·새 결함을 구분하고 명령, 종료 코드, 로그를 보관한다.

주의: `backend/package.json:16`의 E2E 경로는 DB 초기화를 포함한다. 운영 DB 연결이 아닌지 확인하기 전 실행하지 않는다.

완료 기준: 각 검사가 실행 결과 또는 명시적인 BLOCKED 사유를 가지며, 자동 테스트 결과를 매핑된 시나리오에만 반영.

## 추가 실행 지침

입력: 기준 버전/dirty 상태, registry, 안전하게 격리된 실행 환경.
출력: 명령·작업 경로·종료 코드·검사 결과·비식별 로그 및 매핑된 점검 결과.

실행 전 현재 package.json과 scripts/test.sh를 읽고 명령의 유효성을 확인한다. 필요한 bootstrap을 수행하되 기존 작업과 서버를 임의로 교체하지 않는다. 공통 모듈 변경이나 새로운 baseline 검증이 필요한 범위의 기존 테스트를 실행한다. 동일 baseline의 유효한 결과를 이유 없이 반복하지 않는다.

DB 초기화 경로는 실제 대상이 격리된 테스트 DB라는 근거를 확인한 뒤 실행한다. DB 이름에 test가 있다는 것만으로 운영과 분리되었다고 단정하지 않는다. 확인 불가 시 DB 검사를 BLOCKED로 남기고 안전한 나머지 검사를 계속한다.

검사 실패는 로그와 최소 재현을 살펴 제품 결함·기존 실패·환경 실패로 분리한다. 도구 실패나 건너뛴 테스트를 제품 FAIL/PASS로 오인하지 않는다. 정적 검사나 unit 통과만으로 browser가 필요한 항목을 PASS 처리하지 않는다. 결과만 요청받았다면 코드 수정은 수행하지 않는다.

## 종료와 연결

단독 호출이면 이 단계의 결과와 남은 항목을 보고하고 종료한다. 전체 조사 흐름에서 실행 중이면 결과를 저장한 뒤 [다음 스킬](../okhwadang-audit-flows/SKILL.md)로 연결한다. 다음 단계의 입력을 충족하지 못한 부분은 BLOCKED로 명시한다.
