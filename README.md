# Sync

PC용 할 일, 캘린더, 타이머, YouTube 플레이어를 한 화면에서 사용합니다.

로그인하면 할 일과 일정이 PostgreSQL에 저장됩니다. **Calendar → 공유 캘린더**에서 캘린더를 만들고 Sync에 가입한 사람을 초대하세요. 초대받은 사람은 같은 메뉴에서 수락하거나 거절합니다.

**Todo**에서 할 일을 추가하거나 날짜 상세에서 할 일·일정을 등록할 때 캘린더를 선택합니다. 기본값은 **개인**입니다. 공유하면 메모도 멤버에게 공개되고 개인으로 되돌릴 수 없습니다. 소유자와 편집자는 수정·완료·삭제할 수 있고, 보기 전용 멤버는 조회할 수 있습니다. 루틴과 직접 정렬은 개인 할 일에 적용됩니다.

캘린더 상단에 **실시간**이 표시되면 다른 사용자의 변경이 자동으로 반영됩니다. 같은 일정을 편집하다가 충돌하면 최신 일정과 내 입력을 비교해 다시 선택할 수 있습니다. 날짜 상세에서 일정을 열고 **변경 이력**을 누르면 버전별 작성자, 시각, 내용을 볼 수 있습니다.

**[서버 실행과 시험 계정 안내](server/README.md)** 에서 개발용 PostgreSQL, Google 로그인 설정 및 두 브라우저를 이용한 시연 방법을 확인할 수 있습니다. 웹만 실행할 때는 `npm run dev`로 게스트 공간을 사용할 수 있습니다.

서버는 PostgreSQL의 행 수준 보안(RLS)으로 개인 자료와 공유 캘린더 접근 범위를 검사합니다. `bootLocal`은 앱 계정 `sync_app`을 자동으로 준비합니다. 외부 PostgreSQL은 [계정 분리 설정](server/README.md#3-별도-postgresql을-이용하는-일반-실행)을 확인하세요.

## 할 일 자동 이월과 집중 타이머

상단 **설정 → 할 일 자동 이월**을 켜고 이월 시각을 선택한 뒤 **이월 설정 저장**을 누르세요. 처음에는 꺼져 있고 기본 시각은 23시입니다. 해당 날짜에 끝내지 못한 개인 할 일만 다음 날로 옮깁니다. 자정으로 설정하면 전날의 미완료 항목을 오늘로 옮깁니다. 앱을 닫아 둔 동안 지난 시각은 다시 열 때 확인합니다.

오늘 이월이 끝나면 **Todo**의 새 개인 할 일 기본 날짜가 내일로 바뀝니다. **All Dates**에서 바로 볼 수 있습니다. 오늘을 직접 지정하면 자정까지 오늘 목록에 남고, 미완료 상태면 자정이나 다음 실행 시 이월됩니다. 직접 고른 과거 날짜와 공유 할 일은 그대로 유지됩니다.

**Timer**에서 타이머를 시작하면 다른 화면으로 이동해도 계속 진행됩니다. 단계가 끝나면 앱 안에 완료 안내가 표시되고, 권한이 있으면 시스템 알림도 요청합니다. [UC9 개발 로그](docs/dev-logs/TASK-024-할-일-자동-이월과-타이머-알림-분리.md)에서 이월 대상과 검증 결과를 확인할 수 있습니다.

## YouTube 검색과 재생

상단의 **YouTube 음악 → YouTube 추가**에서 영상 URL을 넣고 **바로 재생**을 누르세요. URL로 추가할 때는 검색 키가 필요 없습니다. 곡명 검색을 쓰려면 `.env.local`에 `VITE_YOUTUBE_API_KEY`를 설정한 뒤 개발 서버를 다시 시작하세요.

반복 버튼은 **반복 꺼짐 → 목록 반복 → 한 곡 반복** 순서로 바뀝니다. 반복을 끄면 마지막 곡에서 멈추고, 재생을 누르면 그 곡을 처음부터 듣습니다. 셔플은 각 곡을 한 번씩 재생합니다. 한 곡 반복 중에도 이전·다음 곡 버튼으로 이동할 수 있습니다. [반복 재생과 이월 검증 기록](docs/dev-logs/TASK-025-YouTube-반복과-마감-후-자동-이월.md)에서 동작별 결과를 볼 수 있습니다.

창을 최소화하면 재생은 계속되고, 완전히 닫으면 멈춥니다. [UC7 개발 로그](docs/dev-logs/TASK-023-MediaPlayer와-YouTubePlayerAdapter-분리.md)에서 재생 제어 구조, 30초 탐색 시험 결과와 재현 방법을 확인할 수 있습니다.

## 연결이 끊겼을 때

로그인하고 목록을 한 번 불러온 탭에서 계속 편집하세요. 변경은 이 브라우저에 계정별로 저장되고 **동기화 대기**에 건수가 표시됩니다. 다시 연결하면 서버에서 권한과 버전을 확인합니다. **보류된 변경 확인**을 누르면 충돌한 입력을 비교할 수 있습니다. 로그아웃한 뒤에도 대기 중인 자료는 같은 계정으로 로그인하면 이어집니다.

웹 배포판은 온라인에서 앱을 한 번 열고 정적 파일을 받은 뒤 같은 탭을 오프라인으로 새로고침할 수 있습니다. 개발 서버로 시연할 때는 탭을 열어 둔 채 네트워크만 끊으세요. 로그인, 공유 권한 관리와 이력 조회는 연결이 필요합니다.

**계정 메뉴 → 게스트 자료 가져오기**에서 항목 수와 대상 계정을 확인하고 본인 자료임을 체크하면 개인 목록으로 복사합니다. 이전 계정별 저장본이 있으면 따로 선택할 수 있습니다. 기기 원본은 유지됩니다. 브라우저 저장소를 지우면 아직 전송하지 않은 변경도 사라집니다.

## React + TypeScript + Vite

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the ESLint configuration

If you are developing a production application, we recommend updating the configuration to enable type-aware lint rules:

```js
export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      // Other configs...

      // Remove tseslint.configs.recommended and replace with this
      tseslint.configs.recommendedTypeChecked,
      // Alternatively, use this for stricter rules
      tseslint.configs.strictTypeChecked,
      // Optionally, add this for stylistic rules
      tseslint.configs.stylisticTypeChecked,

      // Other configs...
    ],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json', './tsconfig.app.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      // other options...
    },
  },
])
```

You can also install [eslint-plugin-react-x](https://github.com/Rel1cx/eslint-react/tree/main/packages/plugins/eslint-plugin-react-x) and [eslint-plugin-react-dom](https://github.com/Rel1cx/eslint-react/tree/main/packages/plugins/eslint-plugin-react-dom) for React-specific lint rules:

```js
// eslint.config.js
import reactX from 'eslint-plugin-react-x'
import reactDom from 'eslint-plugin-react-dom'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      // Other configs...
      // Enable lint rules for React
      reactX.configs['recommended-typescript'],
      // Enable lint rules for React DOM
      reactDom.configs.recommended,
    ],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json', './tsconfig.app.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      // other options...
    },
  },
])
```
