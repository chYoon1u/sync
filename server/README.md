# Sync 계정·할 일·캘린더 서버

Spring Boot 4.1.3, Spring Security, PostgreSQL 17, Flyway를 사용한다. 로그인한 사용자의 개인 할 일과 일정, 공유 캘린더, 초대 및 멤버 권한을 서버에서 관리한다. 여덟 개의 업무 테이블에 PostgreSQL 행 수준 보안(RLS)을 적용했다. 여러 브라우저가 같은 서버에 연결되면 같은 계정의 저장 자료를 확인할 수 있다.

## 1. Windows에서 바로 실행

Java 17 JDK와 Node.js가 필요하다. 이 프로젝트에서는 Node.js 24로 확인했다. 최초 실행에는 Gradle과 의존성을 받을 인터넷 연결이 필요하다.

프로젝트 루트에서 PowerShell 창 두 개를 사용한다.

**창 1 · 서버와 개발용 DB**

```powershell
Set-Location server
.\gradlew.bat bootLocal
```

**창 2 · 웹**  
이미 의존성을 설치한 작업본에서는 `npm ci`를 생략한다.

```powershell
npm ci
npm run dev
```

[Sync 웹](http://127.0.0.1:5173/)을 열고 오른쪽 위 **로그인 → 시험 계정 A**를 선택한다. 별도의 브라우저 프로필이나 시크릿 창에서 **시험 계정 B**를 선택한다. 같은 프로필의 탭은 세션을 공유한다. 계정 이름을 누르면 이메일과 로그아웃 버튼이 표시된다. 투두 축소 모드에서는 원래 크기로 돌아오면 계정 메뉴가 보인다.

- `bootLocal`은 Spring의 `local` 프로필로 동작한다. PostgreSQL 17.12 프로세스를 루프백의 임시 포트에서 실행하고 `server/.local/postgres/`에 데이터를 보관한다. PostgreSQL이나 Docker를 따로 설치할 필요가 없다. 기존 DB의 소유자인 `postgres`가 개발용 계정 준비와 Flyway 마이그레이션을 수행한다. 앱의 요청 처리용 커넥션 풀은 `sync_app`으로 접속한다.
- 로컬 시험 DB는 개발 전용이며 같은 PC의 다른 프로세스가 접속할 수 있다. 개인용 개발 PC에서만 사용한다. 외부 서비스에서는 아래 3절에 따라 별도 DB와 일반 실행을 사용한다.
- Spring은 `127.0.0.1:8080`에서 실행한다. Vite가 `/api/`, `/oauth2/`, `/login/oauth2/`, `/logout`을 프록시한다. 웹 접속 주소와 콜백 주소의 호스트는 모두 `127.0.0.1`로 맞춘다.
- 종료할 때는 실행한 각 콘솔에서 Ctrl+C를 누른다. 서버 메모리의 세션은 재시작 시 사라진다. DB에 저장한 계정은 같은 식별자로 다시 연결된다.

### 두 계정으로 공유 일정 확인하기

1. A와 B를 서로 다른 브라우저 프로필에서 한 번씩 로그인해 두 계정을 등록한다. A의 **Todo**에서 할 일을 하나 추가한다.
2. A의 **Calendar → 공유 캘린더**에서 이름을 입력하고 **만들기**를 누른다. `b@sync.example`을 **보기 전용**으로 초대한다. 이메일은 계정을 찾는 데 사용하며 초대는 앱 안에 도착한다.
3. A가 공유 창을 닫고 날짜를 선택한다. **일정 추가**에서 새 캘린더를 선택해 14시 회의를 저장한다. 기본 선택은 **개인**이다. 개인 일정을 공유로 옮기면 다시 개인으로 돌릴 수 없다.
4. B의 **공유 캘린더**에서 초대를 수락한다. 회의는 볼 수 있지만 편집할 수 없고, A의 개인 할 일과 개인 일정은 보이지 않는다.
5. 두 창 모두 **실시간**으로 연결되어 있는지 확인한다. A가 B를 **편집 가능**으로 바꾸면 B가 열어 둔 회의의 편집 기능이 활성화된다.
6. 양쪽에서 같은 회의를 연다. A가 16시를 입력해 둔 상태에서 B가 15시로 먼저 저장한다. A의 월간 화면에는 15시가 표시되고 편집란에는 16시가 유지된다.
7. A가 **일정 저장**을 누른다. 충돌 안내에서 **최신 내용 불러오기**를 선택하면 15시가 입력란에 반영된다. **변경 이력**을 열어 v1 생성과 v2 수정만 있는지 확인한다. **내 변경으로 저장**을 선택하면 방금 비교한 버전이 여전히 최신일 때만 16시로 저장한다.

**개별 일정 삭제**는 목록에서만 숨기고 삭제 시각과 이력을 남긴다. **공유 캘린더 삭제**는 해당 캘린더의 모든 할 일, 일정, 이력, 멤버 및 초대를 함께 삭제한다.

### 공유 할 일과 연결 복구 확인하기

1. 편집 권한이 있는 B가 **Todo**를 연다. A가 새 할 일 입력 아래에서 공유 캘린더를 선택해 할 일을 등록한다. B가 완료로 표시하면 A의 목록에도 완료 상태가 표시된다.
2. B의 브라우저에서 네트워크를 끊고 완료를 취소한다. **동기화 대기 1건**이 보이는 동안 A가 같은 할 일의 제목을 고친다.
3. B의 연결을 복구한다. **보류된 변경 1건 확인**에서 서버 제목과 기기 내용을 비교한다. **서버 내용 유지**는 확인 후 해당 변경과 관련 후속 입력을 버린다. **이 버전에 내 변경 적용**은 화면에 표시한 버전으로 본인의 전체 내용을 다시 제출한다.
4. B가 다시 오프라인으로 수정한 사이 A가 B를 멤버에서 제거한다. 재연결하면 B의 목록에서 자료가 사라지고 B의 변경은 반영되지 않는다.

## 2. Google 로그인 활성화

1. [Google Cloud의 OAuth 클라이언트](https://console.cloud.google.com/auth/clients)에서 해당 프로젝트의 Google Auth Platform을 설정한다. 앱 유형은 **웹 애플리케이션**으로 선택한다. 외부 앱의 테스트 모드를 사용한다면 로그인할 Google 계정을 테스트 사용자로 등록한다.
2. 승인된 리디렉션 URI에 아래 주소를 그대로 등록한다. 주소 끝에 슬래시를 덧붙이지 않는다.

   ```text
   http://127.0.0.1:5173/login/oauth2/code/google
   ```

3. `server/.env.local`을 연다. 파일이 없다면 `server/`에서 `Copy-Item .env.example .env.local`로 만든다. 아래 두 값은 서버 전용이다. 따옴표 없이 입력한다. 루트의 Vite 환경 파일, 채팅, 커밋, 영상에는 넣지 않는다.

   ```dotenv
   GOOGLE_CLIENT_ID=
   GOOGLE_CLIENT_SECRET=
   ```

4. 서버를 다시 시작하고 [웹](http://127.0.0.1:5173/)에서 **로그인 → Google로 로그인**을 선택한다. 실제 로그인 뒤 새로고침해 이름과 이메일이 유지되는지 확인하고, 로그아웃 후 [현재 계정 조회](http://127.0.0.1:5173/api/me)가 401을 반환하는지 확인한다.

두 값이 모두 비어 있으면 Google 로그인을 비활성화한다. 한쪽만 설정하면 서버가 구성 오류를 알려 준다. `VITE_YOUTUBE_API_KEY`와 Spotify 설정은 Google 로그인에 쓰이지 않는다. 리디렉션 오류가 난다면 실제 웹 주소, `SYNC_APP_URL`, Google에 등록한 URI와 포트를 확인한다. `SYNC_APP_URL`에는 끝의 슬래시를 제외한 웹 주소만 넣는다.

Google 설정은 [OpenID Connect 안내](https://developers.google.com/identity/openid-connect/openid-connect)와 [Spring Security OAuth2 Login](https://docs.spring.io/spring-security/reference/servlet/oauth2/login/core.html)을 참고한다.

[실제 Google 계정 재로그인과 Windows 알림 검증 기록](../docs/dev-logs/TASK-027-Google-로그인과-Windows-알림-실환경-검증.md)에 활성화 전후 비교, 계정 ID를 노출하지 않는 확인 절차, 로컬 Chrome 시험 명령을 정리했다.

## 3. 별도 PostgreSQL을 이용하는 일반 실행

전용 DB와 서로 다른 두 로그인을 사용한다. 기존 1~4단계 환경은 테이블을 소유한 기존 계정과 DB를 그대로 두고 아래 두 번째 코드 블록부터 적용한다. 다른 서비스가 같이 쓰는 DB는 사용하지 않는다.

새 환경이라면 관리자 계정의 `psql`에서 먼저 일반 소유자와 데이터베이스를 준비한다.

```sql
CREATE ROLE sync LOGIN NOSUPERUSER NOBYPASSRLS;
\password sync
CREATE DATABASE sync OWNER sync;
```

앱 전용 로그인은 다음과 같이 한 번 준비한다. 이미 `sync_app`이 있는 경우 소유권, 권한과 다른 역할의 멤버십을 확인한다. 관리자 또는 다른 서비스 계정을 재사용하지 않는다.

```sql
\connect sync
CREATE ROLE sync_app LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
\password sync_app
GRANT CONNECT ON DATABASE sync TO sync_app;
SELECT has_schema_privilege('sync_app', 'public', 'CREATE');
```

마지막 결과는 `false`여야 한다. 기존 DB의 `public` 스키마에 전체 사용자의 생성 권한이 남아 있다면 [스키마 권한 안내](https://www.postgresql.org/docs/17/ddl-schemas.html)를 참고해 전용 DB에서 `REVOKE CREATE ON SCHEMA public FROM PUBLIC;`을 실행한다. 스키마를 관리할 수 있는 권한은 마이그레이션 계정에만 둔다.

`server/.env.local`에서 아래 값을 지정한다. 브라우저나 Electron 앱에 DB 접속 정보를 배포하지 않는다.

| 설정 | 용도 |
|---|---|
| `DB_URL` | 두 계정이 사용할 같은 DB. 기본값은 `jdbc:postgresql://127.0.0.1:5432/sync` |
| `DB_USERNAME`, `DB_PASSWORD` | 기존 테이블을 소유한 Flyway 마이그레이션 계정과 암호. 사용자 이름 기본값은 `sync` |
| `DB_APP_PASSWORD` | 일반 쿼리에 사용하는 `sync_app`의 별도 암호 |

마이그레이션을 배포 단계에서 별도로 완료한 환경은 실행 프로세스에 `SPRING_FLYWAY_ENABLED=false`를 설정하고 소유자 암호를 제공하지 않아도 된다. RLS 검사와 일반 DB 접속은 이때도 필요하다. Google 로그인을 쓰려면 2절의 설정을 추가한다.

```powershell
Set-Location server
.\gradlew.bat bootRun
```

일반 실행은 기본 프로필을 사용하므로 시험 계정 로그인 경로가 열리지 않는다. `bootLocal`은 설정한 외부 DB 대신 자체 DB를 사용한다. 두 실행 방식을 동시에 기본 포트로 시작할 수 없다. Flyway가 시작 시 [계정](src/main/resources/db/migration/V1__create_user_account.sql), [공유 캘린더](src/main/resources/db/migration/V2__shared_calendars.sql), [할 일과 일정](src/main/resources/db/migration/V3__agenda.sql), [버전과 이력](src/main/resources/db/migration/V4__event_revisions.sql), [공유 할 일](src/main/resources/db/migration/V5__shared_todos.sql), [변경 식별자](src/main/resources/db/migration/V6__agenda_change_log.sql) 순서로 미적용 버전만 실행한다. 기존 일정은 v1로 유지하며 이력의 최초 기록에는 마이그레이션 시각을 남기고 작성자 정보는 비워 둔다.

V7~V9는 기존 행을 유지한 채 [계정과 사용자 식별](src/main/resources/db/migration/V7__database_identity.sql), [캘린더·멤버·초대](src/main/resources/db/migration/V8__calendar_rls.sql), [할 일·일정·이력·변경 ID](src/main/resources/db/migration/V9__agenda_rls.sql) 정책을 순서대로 적용한다. 서버가 기동할 때 [DatabaseRoleCheck](src/main/java/com/sync/server/DatabaseRoleCheck.java)가 현재 DB 계정과 여덟 테이블의 RLS 적용 여부를 검사한다. 앱 계정이 소유자이거나 RLS를 우회할 수 있는 경우 기동을 거부한다.

## 4. 요청 흐름과 데이터 경계

| 경로 | 동작 |
|---|---|
| `GET /api/auth/config` | 활성 로그인 방식과 CSRF 헤더 이름·토큰을 반환한다. |
| `GET /oauth2/authorization/google` | 설정이 있을 때 Google로 이동한다. 콜백은 `/login/oauth2/code/google`이다. |
| `GET /api/me` | 세션 계정의 `id`, `displayName`, `email`, `profileImageUrl`을 반환한다. 세션이 없거나 만료되면 401이다. |
| `POST /api/auth/local/a`, `POST /api/auth/local/b` | 로컬에서만 시험 계정에 로그인한다. 요청에 CSRF 헤더가 필요하다. |
| `POST /logout` | CSRF 헤더를 확인하고 세션과 쿠키를 폐기한 뒤 204를 반환한다. |
| `GET /api/agenda` | 개인용 및 참여 중인 캘린더의 할 일과 일정을 반환한다. 선택적 `from`, `to`는 양 끝 날짜를 포함한다. 기간을 지정하면 날짜 없는 할 일은 제외한다. |
| `POST /api/todos`, `PUT·DELETE /api/todos/{id}` | 개인 또는 공유 할 일을 생성·수정·삭제한다. PUT 본문과 DELETE 쿼리에 양의 정수인 `baseVersion`이 필요하다. |
| `POST /api/todos/batch` | `created`, `updated`(각 행의 `baseVersion` 포함), `deleted`(ID 배열), `deleteVersions`(ID별 버전), 선택적 `order`(개인 항목)를 단일 트랜잭션으로 처리한다. |
| `POST /api/events` | 개인 또는 편집할 수 있는 공유 일정과 생성 이력을 v1로 함께 저장한다. |
| `PUT /api/events/{id}` | 일정 전체와 열었을 때의 정수 `baseVersion`을 요청 본문에 넣는다. 성공하면 변경 후 버전을 반환한다. |
| `DELETE /api/events/{id}?baseVersion=2` | 버전이 일치하면 삭제 시각을 기록하고 204를 반환한다. |
| `GET /api/events/{id}/revisions` | 권한이 있는 사용자가 삭제된 일정을 포함해 버전별 이력을 최신순으로 읽는다. 개인에서 공유로 옮기기 전 이력은 제외한다. |
| `GET·POST /api/calendars`, `PATCH·DELETE /api/calendars/{id}` | 참여 목록을 조회하거나 새 캘린더를 만든다. 소유자만 이름 변경과 삭제를 할 수 있다. |
| `POST /api/calendars/{id}/invitations` | 소유자가 가입된 이메일과 권한(`VIEWER`, `EDITOR`)을 지정한다. |
| `GET /api/invitations`, `POST /api/invitations/{id}/accept` 또는 `/decline` | 수신자만 받은 초대를 조회하고 수락·거절한다. |
| `PATCH·DELETE /api/calendars/{id}/members/{userId}` | 소유자만 다른 멤버의 권한을 바꾸거나 제거한다. |

Spring Security가 Google의 인증 코드를 교환하고 ID 토큰을 검증한다. 서버는 이메일 인증 여부를 확인하고 `google:<sub>`를 기준으로 계정을 생성하거나 갱신한다. PostgreSQL의 고유 제약과 `ON CONFLICT`로 동시 첫 로그인에서도 동일한 UUID를 사용한다. 로컬 계정에는 `local:a`, `local:b`를 사용한다.

세션 쿠키는 `HttpOnly`, `SameSite=Lax`이며 비활성 만료 시간은 30분이다. React는 새로고침, 창 복귀, 네트워크 복구, 다른 탭의 계정 변경 때 세션을 다시 조회한다. 브라우저에 Google 토큰을 저장하지 않는다. [CSRF 보호](https://docs.spring.io/spring-security/reference/servlet/exploits/csrf.html)는 로그인과 로그아웃에서도 유지한다.

모든 변경 요청에 CSRF 토큰이 필요하다. 소유자는 인증된 세션으로 정한다. 클라이언트가 보내는 `X-Sync-Account`는 다른 탭에서 쿠키가 바뀌었을 때 이전 계정의 요청을 거절하는 용도다. 소유자 외에는 멤버 이메일과 보낸 초대 목록을 제공하지 않는다.

게스트 자료와 1단계의 계정별 로컬 할 일·일정은 자동 업로드하지 않고 기존 키에 그대로 둔다. 로그아웃하면 게스트 자료를 복원한다. 계정별 화면 설정과 루틴 템플릿은 `sync:<UUID>:prefs:…`에 저장하며 서버에서 가져온 할 일과 일정을 이 공간에 복제하지 않는다. 루틴에서 생성된 개별 할 일은 서버에 저장한다. 트래커·타이머·재생 목록은 기기별 로컬 공간에 남는다.

### 오프라인 편집과 최초 이전

- 브라우저는 마지막 조회 자료를 `sync:<UUID>:agenda-v1`에 보관한다. 멤버 연락처와 초대 목록은 캐시에서 제외한다. 브라우저 저장소는 암호화된 보관함이 아니므로 개인 기기에서 사용한다.
- 할 일과 일정 변경은 전송 전에 `sync:<UUID>:pending:<changeId>`로 기록한다. 새 일정도 클라이언트에서 UUID를 발급하므로 오프라인에서 이어서 편집·삭제할 수 있다. 재접속 시 최신 목록 위에 대기 중인 입력을 표시하고 같은 계정의 요청만 순서대로 전송한다. 성공하면 해당 키를 지운다. 충돌하는 변경과 그 항목의 후속 변경은 보류하고 다른 항목은 계속 전송한다.
- 할 일 일괄 저장과 일정 생성·수정·삭제에는 `X-Sync-Change-Id` 헤더로 UUID를 보낸다. 서버는 변경과 같은 트랜잭션에 계정 ID, 변경 ID, 작업 종류, 요청 해시를 기록한다. 같은 요청을 다시 받으면 204를 반환한다. 할 일 중복 응답에는 `X-Sync-Replayed: true`도 포함한다. 같은 ID로 다른 요청을 보내면 409다. 중복 요청은 이력과 알림을 추가하지 않는다.
- 서버가 401을 반환하면 이전 작업 공간을 닫는다. 네트워크 오류로 세션을 조회하지 못하면 기존에 확인된 탭과 같은 계정일 때만 캐시를 연다. 변경 전송 시 세션과 `X-Sync-Account`를 서버에서 다시 확인한다. 연결이 끊긴 동안에는 멤버 권한 변경을 알 수 없으며 재연결 후 반영한다.
- **계정 메뉴**에서 본인 소유임을 확인한 게스트 자료나 과거 계정별 저장본만 개인 목록으로 복사한다. 원본은 그대로 둔다. 대상 계정, 원본 위치와 항목 ID에서 재현 가능한 UUID를 만들고 승인된 항목마다 완료 기록을 남긴다. 루틴 템플릿은 이전하지 않는다.
- 웹 배포판의 서비스 워커는 앱 시작 화면과 정적 파일만 저장한다. 로그인·API 응답을 서비스 워커에 저장하지 않는다. 개발용 Vite와 패키징된 Electron에서는 서비스 워커를 등록하지 않는다.

### 동시 수정과 실시간 연결

개인 일정은 본인만, 공유 일정은 소유자와 편집자만 변경한다. 권한을 확인한 뒤 DB에서 버전과 삭제 여부를 조건으로 변경한다. 일정과 이력을 같은 트랜잭션으로 묶어 이력 생성이 실패하면 일정 변경도 취소한다. 잘못된 기준 버전은 400, 세션 부재는 401, 보기 전용 사용자의 변경은 403, 다른 사람의 개인 일정은 404다. 권한이 있는 사용자가 지난 버전으로 수정하거나 삭제하면 409와 함께 `message`, `current`를 돌려준다. `current.deletedAt`이 있으면 복원이나 재저장을 허용하지 않는다.

Spring은 `/api/ws`에서 HTTP 로그인 세션과 `SYNC_APP_URL` 출처를 확인한다. STOMP 연결 시 세션의 UUID와 `X-Sync-Account`가 일치해야 한다. 브라우저가 구독할 수 있는 경로는 [사용자별](https://docs.spring.io/spring-framework/reference/web/websocket/stomp/user-destination.html) `/user/queue/agenda` 하나다. 서버는 [트랜잭션 커밋 후](https://docs.spring.io/spring-framework/reference/data-access/transaction/event.html) 해당 사용자에게 `CHANGED`만 보내고 클라이언트가 권한을 확인하는 API로 다시 읽는다. 일정, 개인·공유 할 일, 초대, 멤버 변경을 이 경로로 알린다. 접속이 끊기면 1초부터 최대 15초 간격으로 재시도하고, 재연결 시 구독을 복구한 뒤 누락된 변경을 조회한다.

이 구성은 Spring 서버 한 대의 메모리 브로커를 사용한다. 배포 시 프록시에서 `/api/ws`의 WebSocket 업그레이드를 허용하고 앱의 실제 출처를 설정한다. 할 일과 일정은 모두 버전을 검사하며 변경 이력은 일정에 남긴다. 공유 할 일을 이전 버전으로 수정하면 409와 최신 내용을 반환한다. 삭제된 할 일은 404다.

### PostgreSQL에서 다시 확인하는 권한

Spring 서비스의 권한 검사와 SQL 조건을 유지하고 DB에서도 행별로 범위를 제한한다. 보기 전용 사용자는 공유 항목 수정 시 403을 받는다. 제거된 멤버가 기존 항목을 변경하려 하면 해당 행이 조회되지 않아 404를 받는다.

[DbActor](src/main/java/com/sync/server/DbActor.java)는 서버가 인증한 계정 UUID를 매 트랜잭션에서 `set_config('sync.user_id', ..., true)`로 설정한다. 로그인 중에는 서버가 확인한 공급자의 식별자만 `sync.login_subject`에 설정한다. 두 설정의 수명은 [해당 트랜잭션](https://www.postgresql.org/docs/17/functions-admin.html#FUNCTIONS-ADMIN-SET)까지다. 요청 헤더로 사용자를 선택할 수 없다. 인증 정보가 없으면 앱 계정으로 조회한 업무 데이터는 0행이다.

| 테이블 | 앱 계정의 접근 범위 |
|---|---|
| `user_account` | 본인 프로필만 조회한다. 로그인 시 확인한 공급자의 식별자와 일치하는 행만 등록·갱신한다. 타인의 연락처와 이름은 초대·이력 등 해당 용도로 제한한 함수에서 가져온다. |
| `shared_calendar`, `calendar_member`, `calendar_invitation` | 멤버와 초대 대상자에게 해당하는 내용만 표시한다. 소유자는 멤버와 초대를 관리한다. 멤버 등록은 캘린더 생성이나 당사자의 초대 수락으로 제한한다. |
| `todo`, `calendar_event` | 개인 행은 본인만 접근한다. 공유 행은 현 멤버에게 보이며 소유자와 편집자만 변경할 수 있다. 공유 항목의 소속 변경은 DB 트리거에서도 거부한다. |
| `event_revision` | 현재 일정과 공개 범위가 같은 이력만 읽는다. 일정 변경 트리거가 이력을 생성한다. 앱은 이력 테이블에 직접 쓰지 못한다. |
| `agenda_change` | 본인의 중복 처리 기록만 조회·추가할 수 있다. 수정·삭제할 수 없다. |

[PostgreSQL의 행 보안](https://www.postgresql.org/docs/17/ddl-rowsecurity.html)에 따라 대상 행과 변경 후 행을 검사한다. 추가 권한이 필요한 함수는 [고정 검색 경로와 실행 권한 제한](https://www.postgresql.org/docs/17/sql-createfunction.html#SQL-CREATEFUNCTION-SECURITY)을 적용한다. 이 설계에서는 Spring이 인증한 사용자 식별자를 신뢰한다. PostgreSQL의 [사용자 정의 설정](https://www.postgresql.org/docs/17/runtime-config-custom.html)은 DB에 직접 접속해 임의 SQL을 실행할 수 있는 사용자가 바꿀 수 있다. DB 로그인은 서버에만 제공한다.

## 5. 검증

| 위치 | 명령 | 확인 항목 |
|---|---|---|
| `server/` | `.\gradlew.bat build` | PostgreSQL, Flyway, 모의 OIDC, CSRF, 계정 분리, 일괄 저장과 롤백, 소유자 제약, 초대 중복 수락과 권한, 실행 JAR |
| `server/` | `.\gradlew.bat test --tests com.sync.server.RlsTest --rerun-tasks` | 실제 `sync_app` 로그인으로 조건 없는 SQL, 계정 격리, 권한 회수, 같은 DB 연결의 재사용 검증 |
| 루트 | `npm run test` | UI, Zustand 스토어, 계정 전환과 비동기 응답 처리 |
| 루트 | `npm run build` | TypeScript와 Vite 빌드 |
| 루트 | `npm run test:e2e` | 게스트 할 일과 일정의 로컬 저장 및 새로고침 |
| 루트 | `npm run test:session` | Chromium 두 프로필의 동시 수정, 409와 이력, 권한, 실시간 변경, 연결 복구와 세션 종료 |
| 루트 | `npm run build` 후 `npm run test:offline` | 포트 4173의 배포판에서 정적 캐시 범위와 실제 오프라인 새로고침, 로그인 계정의 재연결 및 편집 반영 |
| 루트 | `npm run test:sync-latency` | A의 저장 클릭 호출부터 B의 열린 날짜 목록에 새 제목이 표시될 때까지 100번 측정한다. 결과는 `playwright-report/agenda-performance`에 저장한다. |
| 루트 | `npm run test:agenda-performance` | 5173과 8080 포트를 비운 상태에서 실행한다. 프로덕션 빌드와 별도 PostgreSQL을 사용해 1,000건에서 할 일 완료와 월 전환을 각 100회 측정한다. [측정 결과와 재현 조건](../docs/dev-logs/TASK-026-UC2-UC3-1000건-성능-측정.md) |

브라우저가 설치되지 않았다면 루트에서 `npx playwright install chromium`을 실행한다. 로그인 E2E는 실행 중인 로컬 서버와 Vite를 재사용하거나 직접 시작한다. 일반 실행이 8080을 사용하고 있다면 먼저 종료한다. Google 인증 자동 테스트는 로컬 모의 제공자와 통신한다. 실제 OAuth 클라이언트의 동의 화면과 콜백은 2절에서 별도로 확인한다.

현재 대상은 PC 웹 개발 환경이다. 배포 환경에서 사용하려면 HTTPS와 같은 출처의 API 프록시, 실제 콜백 URL, 보안 쿠키를 구성해야 한다. 패키징한 Electron 앱의 Google 인증은 후속 범위다.
