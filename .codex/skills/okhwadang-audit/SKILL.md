---
name: okhwadang-audit
description: 옥화당 사이트 전수조사를 시작하거나 중단된 조사를 이어갈 때 사용한다. 단계별 스킬을 연결하고 기존 결과가 유효한 항목을 제외한다.
---

# 옥화당 전수조사 시작과 재개

기능 × 시나리오 × 환경별로 조사하고 유효한 기존 결과를 재사용한다. 전수조사의 목적은 정의한 범위의 결함을 증거로 확인하는 것이며 미래의 모든 버그가 없음을 보장하지 않는다.

먼저 [공통 실행 계약](references/contract.md)을 읽는다. 현재 요청의 영역·환경·단계 제한을 유지한다. 이 스킬은 일반 Codex 도구로 실행한다.

## 단계 연결

| 단계 | 호출 | 실행 지침 |
|---|---|---|
| 1 | `$okhwadang-audit-inventory` | [옥화당 조사 1 목록](../okhwadang-audit-inventory/SKILL.md) |
| 2 | `$okhwadang-audit-import` | [옥화당 조사 2 기록 이관](../okhwadang-audit-import/SKILL.md) |
| 3 | `$okhwadang-audit-baseline` | [옥화당 조사 3 자동 검사](../okhwadang-audit-baseline/SKILL.md) |
| 4 | `$okhwadang-audit-flows` | [옥화당 조사 4 실제 흐름](../okhwadang-audit-flows/SKILL.md) |
| 5 | `$okhwadang-audit-retest` | [옥화당 조사 5 재검증](../okhwadang-audit-retest/SKILL.md) |
| 6 | `$okhwadang-audit-report` | [옥화당 조사 6 결과 보고](../okhwadang-audit-report/SKILL.md) |

## 실행과 재개

1. 대상 저장소와 `docs/qa/full-audit/registry.json`, 최근 회차 결과를 확인한다. 기존 결과는 초기화하지 않는다. registry가 있으면 저장소 루트에서 `python3 .codex/skills/okhwadang-audit/next_items.py`를 실행해 현재 작업 트리 기준으로 next-items.json을 갱신한다. 출력의 환경별 공백, 조사율, 통과율과 다음 후보를 읽는다. 목록이 바뀌면 실행 직전 다시 생성한다. 보고 전용 요청에는 `--read-only`를 붙인다.
2. 처음이면 1 → 2 → 3 → 4 순서로 진행한다. 기존 조사이면 변경 영향과 증거 유효성을 먼저 확인하고 필요한 단계만 실행한다.
3. 실제 단계로 넘어갈 때 표의 SKILL.md를 읽고 그 단계의 입력·결과·완료 조건을 따른다. 전체 참고 파일을 한꺼번에 읽지 않는다.
4. 기본 조사 대기열은 TODO, STALE, 해소된 BLOCKED이다. 수정본이 준비된 RETEST는 5단계로 보낸다. 유효한 PASS와 미수정 FAIL은 반복 조사하지 않는다.
5. 사용자가 전체 조사를 요청했으면 10~20개는 저장 단위일 뿐 종료 한도가 아니다. 수행 가능한 항목을 계속 처리한다. 한 영역이 막히면 blocker를 기록하고 독립 항목을 진행한다.
6. 5단계는 수정본이 있는 결함을 재검증한다. 수정 요청이 함께 있으면 저장소의 구현 흐름으로 수정 후 돌아오며, 조사만 요청한 상태에서 임의로 수정·배포하지 않는다.
7. 수행할 후보가 끝나거나 더 진행할 수 없는 경우 6단계로 집계한다. 보고만 요청했으면 6단계만 수행한다. 보고서와 다음 항목 ID를 남기고 종료한다.

## 대표 호출

- `$okhwadang-audit 옥화당 미조사 항목만 계속 조사해줘`
- `$okhwadang-audit 결제 영역에서 변경된 항목만 점검해줘`
- 수정본 검증만: `$okhwadang-audit-retest`
- 진행 현황만: `$okhwadang-audit-report`

선택/집계 자동화가 실제로 필요할 때만 [최소 자동화 기준](references/automation.md)을 읽는다. 스킬 파일만 설치된 상태를 자동 실행기나 이미 완료된 조사로 설명하지 않는다.
