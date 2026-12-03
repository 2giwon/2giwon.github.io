# 2giwon.github.io

https://2giwon.github.io/ 는 **나만 보는 작업노트**입니다. 이 repo 에는 화면 코드만 있고 문서는 한 글자도 없습니다.
브라우저가 사용자가 넣은 GitHub 토큰으로 비공개 문서 repo 를 직접 읽어 그 자리에서 그림으로 그립니다. 토큰이 없으면 토큰 입력 화면만 보입니다.

공개 블로그 [안드로이드 위클리 공부 노트](https://2giwon.github.io/android-weekly-study/)는 [2giwon/android-weekly-study](https://github.com/2giwon/android-weekly-study)에 있고, 주소는 그대로입니다.

## 명령

```bash
node --test test/*.test.mjs                       # 테스트 (디렉터리 대신 파일을 명시해야 Node 22에서도 돈다)
python3 -m http.server 5300                        # 로컬에서 띄우기 → http://localhost:5300/
node tools/notes-status.mjs <문서repo경로>          # 그림이 없거나 오래된 문서 목록 (그림 갱신 순서)
node tools/notes-check.mjs <문서repo경로>           # 그림 데이터 형식 검사
```

## 저장소 최신화 도우미 (12-03)

작업노트 `#/pull` 화면의 "최신화 실행"은 그 Mac 의 `tools/pull-agent.mjs` 가 `git pull --ff-only` 로 처리한다.
계속 켜 두는 서버가 아니다. macOS launchd 가 `127.0.0.1:5310` 을 지켜보다가 요청이 올 때만 켜고, 답하면 꺼진다.
Mac 의 브라우저(Chrome)에서 열었을 때만 동작한다. 대상 저장소는 공개 저장소에 두지 않고 Mac 의 설정 파일에만 적는다.

```bash
mkdir -p ~/.config/worknote-pull && echo '{ "repos": ["~/Documents/personal-docs"] }' > ~/.config/worknote-pull/repos.json
sed -e "s#__NODE__#$(which node)#" -e "s#__REPO__#$PWD#" tools/com.2giwon.worknote-pull.plist > ~/Library/LaunchAgents/com.2giwon.worknote-pull.plist
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.2giwon.worknote-pull.plist   # 끄기: launchctl bootout gui/$(id -u)/com.2giwon.worknote-pull
```

`package.json` 이 없다. 일부러다 — Node 내장 기능과 `vendor/` 고정 파일만 쓴다. 배포는 Pages legacy(main 루트 그대로)다.
