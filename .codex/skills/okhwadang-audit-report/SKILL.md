---
name: okhwadang-audit-report
description: 옥화당 전수조사 진행률·완료 여부를 보고하거나 다음 증분 조사 대상을 산정할 때 사용한다. 조사율과 통과율을 구분한다.
---

# 옥화당 조사 6 결과 보고

먼저 [공통 실행 계약](../okhwadang-audit/references/contract.md)을 읽고 대상 저장소, 기록 형식, 상태 전환과 중복 제외 규칙을 적용한다.

## 실행

결과 보고와 이후 증분 조사

- inventory를 다시 비교해 조사 중 추가된 기능이 빠지지 않았는지 확인한다.
- 전체·유효 PASS·FAIL·BLOCKED·TODO·STALE·RETEST·적용 제외 수를 보고한다.
- 다음 실행은 registry를 읽고 유효 PASS를 제외한 후보부터 이어간다.

완료 기준: 조사 완료와 품질 통과 기준을 각각 판정하고, 남은 항목 ID와 이유가 공개됨.

## 추가 실행 지침

[완료 기준과 보고 양식](../okhwadang-audit/references/reporting.md)을 읽는다.

입력: registry, inventory, 회차 결과, findings, 현재 버전의 변경 정보.
출력: checklist.md, runs/<run-id>/summary.md, 다음 후보 목록과 제외 이유.

미반영 실행 결과와 오래된 상태를 먼저 조정하고 상태 합계가 전체 항목 수와 일치하는지 확인한다. 고유 키 중복, 깨진 증거 링크, 누락된 결함 연결을 보고한다. PASS 유효성을 확인할 수 없으면 STALE 또는 검증 공백으로 남긴다.

보고 요청만으로 테스트·결함 수정·배포를 실행하지 않는다. registry가 없으면 조사 미시작이라고 보고하고 1단계를 다음 작업으로 안내한다. 빈 registry를 100% 완료로 보고하지 않는다.

기준 버전·환경을 함께 표기한다. FAIL이 남아 있으면 조사 완료와 품질 통과를 분리한다. 분모에 BLOCKED/TODO/STALE/RETEST를 포함하고 NOT_APPLICABLE만 근거와 함께 제외한다. 다음 실행이 필요한 항목 ID와 선택 이유를 저장한다.

## 종료와 연결

단독 호출과 전체 조사 흐름 모두 이 단계의 결과를 저장하고 보고한 뒤 종료한다. 후보가 없어도 전체 진행 스킬을 다시 호출하지 않는다. 남은 blocker와 다음 항목 ID를 기록하며, [전체 진행 스킬](../okhwadang-audit/SKILL.md)은 사용자의 다음 재개 요청 때만 사용한다.
