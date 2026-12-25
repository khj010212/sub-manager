# 구독 매니저 (sub-manager)

카드 명세서(Excel/CSV)를 올리면 정기결제를 자동으로 찾아주고, 고정 지출과 결제일을 한눈에 보여주는 구독 관리 앱입니다.
결제일 3일 전에 이메일 / Slack / Discord로 알림을 보냅니다.

**배포 주소: https://sub-manager-2fdp.vercel.app** (이메일 또는 Google 계정으로 가입 후 이용)

| 대시보드 | 명세서 업로드 |
| --- | --- |
| ![월 지출 합계와 다가오는 결제일을 보여주는 대시보드](docs/images/dashboard.png) | ![카드 명세서에서 정기결제를 찾아낸 화면](docs/images/import.png) |

<sub>화면의 구독 내역은 예시 데이터입니다.</sub>

- 프레임워크: Next.js (App Router) + React + Tailwind CSS
- 인증/DB: Supabase (Auth + Postgres + RLS)
- 알림: Resend(이메일), Slack/Discord 웹훅
- 배포: Vercel (Vercel Cron으로 매일 `/api/cron` 호출)

## 주요 기능

- 카드 명세서 업로드 → 정기결제 탐지 (EUC-KR/UTF-8 CSV, xlsx 지원). **파싱은 브라우저에서만 이뤄지며 명세서 원본은 서버로 전송되지 않습니다.**
- 구독 직접 추가 / 일시정지 / 삭제, 카테고리별 월 환산 지출 통계
- 결제일 D-3 알림 (이메일, Slack, Discord)

## 시작하기

```bash
npm install
cp .env.example .env.local   # 값을 채워 넣으세요
npm run dev                  # http://localhost:3000
```

### 환경변수

| 이름 | 필수 | 설명 |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | O | Supabase 프로젝트 URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | O | Supabase anon 키 (RLS로 보호됨) |
| `SUPABASE_SERVICE_ROLE_KEY` | 크론 | **서버 전용.** RLS를 우회하므로 `NEXT_PUBLIC_` 접두사 금지 |
| `CRON_SECRET` | 크론 | `/api/cron` 인증용. 비어 있으면 크론은 500으로 요청을 거부합니다 |
| `RESEND_API_KEY` | 선택 | 이메일 알림용 |
| `RESEND_FROM_EMAIL` | 선택 | 발신 주소. 도메인 인증 필요 (미설정 시 `onboarding@resend.dev`는 계정 소유자에게만 발송 가능) |

### 데이터베이스

`supabase/migrations/`의 SQL을 파일명 순서대로 Supabase SQL Editor나 CLI로 적용하세요. **코드 배포보다 먼저** 적용해야 합니다.
`subscriptions`, `user_settings` 테이블과 **본인 데이터만 접근하도록 하는 RLS 정책**이 들어 있습니다.

## 스크립트

| 명령 | 설명 |
| --- | --- |
| `npm run dev` | 개발 서버 |
| `npm run build` | 프로덕션 빌드 (타입 검사 포함) |
| `npm run lint` | ESLint |
| `npm test` | 단위 테스트 (`tests/`, Node 내장 테스트 러너, 추가 의존성 없음) |

테스트는 `tsc`로 `dist-test/`에 컴파일한 뒤 `node --test`로 실행합니다.
`it.todo` 성격의 `{ todo: ... }` 테스트는 아직 구현되지 않은 개선 목표이며, 실패해도 전체 결과에 영향을 주지 않습니다.

## 구조

```
src/
  app/
    api/cron/route.ts     결제일 이월 + D-3 알림 발송 (Vercel Cron, Bearer 인증)
    dashboard/            구독 대시보드
    import/               명세서 업로드 및 탐지 결과 검수
    login/, auth/callback Supabase 인증
  components/             공용 컴포넌트
  lib/
    date.ts               KST 기준 날짜 유틸 (월말 보정, 이월, D-day)
    detector.ts           정기결제 탐지 엔진
    statementParser.ts    카드사 명세서 파싱 (브라우저 전용)
    webhook.ts            웹훅 URL 허용 목록 검증 (SSRF 방어)
    cronAuth.ts           크론 요청 인증
    subscriptionsRepo.ts  Supabase 데이터 접근
tests/                    단위 테스트
supabase/migrations/      DB 스키마 + RLS
```

## 날짜 처리 원칙

- "오늘"은 항상 **KST(Asia/Seoul)** 기준입니다 (`getKSTDateString`). `new Date().toISOString()`을 직접 쓰면 KST 00~09시에 하루 전 날짜가 나옵니다.
- 결제일이 말일(29~31일)인 달에 해당 일자가 없으면 그 달의 말일로 보정합니다. (예: 1/31 + 1개월 = 2/28)
- 원래 결제 일자는 `billing_day` 컬럼에 따로 저장합니다. 이월은 항상 이 값을 기준으로 계산하므로 2월에 28일로 보정돼도 3월에는 31일로 돌아옵니다.
