# 과거 기록을 가져올 때 확인할 자료

아래는 2026-11-24 계획 작성 당시의 자료 목록이다. 경로·버전·결과는 실행 시 다시 확인하고 현재 통과로 간주하지 않는다.

현재 저장소에서 확인한 출발점

기준 저장소: `shop-okhwadang`. 계획 작성 시 HEAD는 `39952f07`이며, 기존 미커밋 수정과 새 파일이 있어 이 SHA만으로 현재 작업 내용을 식별할 수 없다. 실제 조사 시작 때 배포 버전과 로컬 변경분을 별도로 기록한다.

| 확인한 기반 | 활용 방법 | 근거 |
|---|---|---|
| 프론트엔드 lint·typecheck·build·Vitest 명령 | 정적 검사와 기존 자동 테스트를 1차 선별에 활용 | `package.json:6–24` |
| 백엔드 Jest 및 DB 연동 E2E 명령 | 결제·포인트 동시성, 쿠폰, 관리자 불변조건 확인에 활용 | `backend/package.json:11–23` |
| 결제 브라우저 점검 체크리스트 | 시나리오를 재사용하되 실제 실행 증거는 별도 확인 | `docs/qa/checkout-payment-e2e.md:1–66` |
| 고객 화면·관리자 화면·API 소스 | 점검 대상 목록 생성의 출발점 | `src/app/`, `backend/src/modules/` |

다음 기존 기록을 최초 조사 때 수집하고, 항목별로 실행 여부·범위·버전·증거를 평가한다.

- `docs/admin-audit-1296.md`
- `docs/audit/issue-612-auth-audit-2026-10-20.md`
- `docs/audit/issue-613-data-audit-2026-10-20.md`
- `docs/audit/security-audit-2026-04-21.md`
- `docs/admin/coupon-membership-audit.md`
- `docs/qa/`의 결제·다크모드·버튼 테마·알림·상품 설명 관련 기록
- `.local/okhwadang/plans/admin-full-audit-plan.md`
- 관련 GitHub Issue·PR·CI 실행 결과와 배포 기록

문서가 있거나 Issue가 닫혀 있다는 이유만으로 통과 처리하지 않는다. 계획만 있으면 시나리오를 가져오고, 재현된 결함이면 기존 결함에 연결하며, 실행 증거가 있으면 정확히 일치하는 범위에만 재사용한다. 기존 기록 전체를 한 번에 “조사 완료”로 가져오지 않는다.

확인된 기존 기록의 경계:

- 관리자 기록에는 38건의 수정·테스트 연결과 로컬 검증 결과가 있다. 인증된 관리자 24개 화면 전수 조작과 실제 PG 환불·알림·운영 효과는 별도 미검증으로 명시되어 있다 (`docs/admin-audit-1296.md:28–94`).
- 인증 감사는 특정 기준 버전의 테스트 결과이며, 전체 API 권한·IDOR, 실제 OAuth, DB E2E까지 통과한 기록은 아니다 (`docs/audit/issue-612-auth-audit-2026-10-20.md:15–35`).
- 데이터 감사의 단위·정적 검증을 실제 외부 호출·DB E2E·운영 검증으로 확대하지 않는다 (`docs/audit/issue-613-data-audit-2026-10-20.md:33–49`).
- 관리자 계획에 있는 webhook 재처리·환불 정합성·발송 정합성·내보내기 등 숨은 API도 inventory에 포함한다 (`.local/okhwadang/plans/admin-full-audit-plan.md:329–346`).
