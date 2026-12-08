# Popcateum 예치 계약 배포

Viem이 영문 BIP-39 12단어에서 실행 지갑을 파생하고 로컬에서 서명한다. 표준 예치 계약을 배포한 뒤 그 주소를 생성자 인자로 넘겨 BatchDeposit을 배포한다. 두 생성자에 보내는 금액은 0 POP이며 배포 지갑에는 가스비가 필요하다.

## 준비

이 디렉터리에서 Node.js 22.16 이상과 npm을 사용한다. npm이 버전 고정된 Foundry 도구도 함께 설치한다.

```sh
npm ci
npm run build
npm run check
npm run account
```

- `build`는 Foundry와 solc 0.8.19로 [BatchDeposit](foundry/BatchDeposit.sol)을 빌드하고 생성 바이트코드를 gpop에 포함된 산출물과 비교한다. 표준 계약은 [공식 Solidity 0.6.11 산출물](artifacts/deposit_contract.json)의 SHA-256을 검사해 그대로 배포한다. 표준 [소스와 컴파일 정보](standard/provenance.json)는 `standard/`에 있다.
- `check`는 기본 RPC `http://192.168.0.81:9506`에 접속해 chain ID 1213, Popcateum genesis, 현재 높이를 확인한다.
- `account`에서 12단어를 숨김 프롬프트에 입력하고 출력 주소를 MetaMask의 배포 계정과 비교한다. 기본 파생 경로는 `m/44'/60'/0'/0/0`이다. 실행마다 다시 입력하며 니모닉을 파일에 저장하지 않는다. 자동화에서는 `DEPLOYER_MNEMONIC` 환경변수를 사용할 수 있다.

기본 설정으로 바로 실행할 수 있다. 변경하려면 [.env.example](.env.example)을 `.env`로 복사한다. MetaMask의 두 번째 파생 계정이면 `ADDRESS_INDEX=1`을 설정한다. `EXPECTED_DEPLOYER`에 기대하는 공개 주소를 넣으면 서명 전에 실제 파생 주소와 비교한다.

## 배포

### 가변 금액 BatchDepositV2

[BatchDepositV2](foundry/BatchDepositV2.sol)는 검증자마다 서명된 gwei 금액을 받아 최대 100개를 한 거래로 예치한다. `0x00`·`0x01`은 32 POP, `0x02`는 32~2,048 POP을 지원하며 합계와 `msg.value`가 정확히 일치해야 한다. 2,048 POP × 100개는 총 204,800 POP이다. 공개키 중복이나 잘못된 예치 루트 등 하나라도 실패하면 전체 호출이 취소된다. BLS 검증과 다른 경로의 예치 이력 검사는 페이지에서 수행한다.

V2는 기존 표준 예치 계약을 대상으로 새 주소에 배포한다. 기존 V1 계약 및 표준 계약을 교체하지 않으며 관리자·프록시·환불·출금 기능이 없다.

MetaMask로 승인하려면 `../deposit-page`에서 `npm run deploy:local`을 실행하고 `http://127.0.0.1:5181/deploy.html`을 연다. 지갑 연결·배포 검토·승인 후 검증된 manifest와 network.json을 내려받을 수 있다. [로컬 배포 페이지 안내](../deposit-page/README.md#로컬-페이지에서-metamask로-배포)를 참고한다. 아래 CLI는 니모닉을 로컬에서 입력해 서명하는 별도 방식이다.

```sh
# deposit-page에서 양쪽의 V2 산출물을 생성한다.
npm --prefix ../deposit-page run contracts:build
npm run build
POP_RPC_URL=https://dataseed.popcateum.org npm run deploy:v2
```

`deploy:v2`의 기본 표준 대상은 메인넷 `0x909ca70000000000000000000000000000000001`이며 `DEPOSIT_ADDRESS`로 검증된 다른 표준 계약을 지정할 수 있다. 기존 `deploy`와 달리 표준 계약을 새로 생성하지 않는다. RPC를 따로 설정하지 않았다면 V2 명령은 공개 메인넷 RPC를 사용한다. 기존 `.env`의 `POP_RPC_URL`이 있으면 그 값을 사용하므로 운영 시 위와 같이 명시할 수 있다.

성공하면 `deployments/1213/<배포지갑>/batch-v2.json`에 확인된 배포 manifest를 저장한다. 거래 기록은 `BatchDepositV2.json`이며 재실행하면 동일 거래를 확인한다. 페이지에서 `npm run config -- --network popstar --batch-v2 <manifest 경로>`로 적용하고 빌드·게시한다. 기존 `batchAddress`는 V1 기록 복구용으로 그대로 둔다.

`npm run build`는 Forge의 V2 생성·런타임 바이트코드가 페이지용 산출물과 일치하는지 확인한다. V2 소스 변경 후에는 `contracts:build`를 실행하고 `scripts/artifacts.mjs`의 검토된 SHA-256도 갱신한다. 계약 테스트는 `npm --prefix ../deposit-page run test:contracts`를 사용한다. 메인넷 복제 테스트와 페이지 검증 절차는 [예치 페이지 안내](../deposit-page/README.md#검증--개발)에 있다.

### 기존 32 POP BatchDeposit

```sh
npm run deploy
```

니모닉을 입력하면 먼저 표준 계약을 배포하고 기본 3 confirmations를 기다린다. 표준 계약의 런타임 해시가 `0x6c029a231254fadb724d63be769f75eedd66362df034a3e663252b49d062a666`과 일치하면 BatchDeposit을 배포한다. 마지막으로 배치 계약의 `depositContract()`가 표준 주소인지 검사한다. PoW 테스트 노드에서 채굴을 중지했다면 거래 채굴과 확인에 필요한 만큼 블록을 생성한다.

이미 배포한 표준 계약을 재사용하려면 `.env`의 `DEPOSIT_ADDRESS`에 주소를 넣고 `npm run check`로 코드 해시를 검사한 뒤 `npm run deploy`를 실행한다. 해시가 다르면 배포 전에 종료된다. 두 계약을 새로 배포할 때는 `DEPOSIT_ADDRESS`를 비워 둔다.

성공 시 `deployments/1213/<배포지갑>/addresses.json`에 주소가 저장된다. 이번 실행에서 생성한 계약에는 거래 해시, 배포 블록 번호와 블록 해시도 포함된다.

| 출력 | 사용하는 곳 |
|---|---|
| `deposit.address` | Prysm의 표준 예치 계약 주소, 예치 페이지의 `depositAddress` |
| `batch.address` | 예치 페이지의 `batchAddress` |

각 거래는 전송 직전에 같은 디렉터리에 기록된다. 대기 시간이 초과되면 기록을 보존하고 같은 계정과 설정으로 `npm run deploy`를 다시 실행한다. 도구가 같은 거래 해시로 상태를 확인하므로 첫 계약이 이미 성공했으면 두 번째 단계로 이어진다. 실패 영수증이 확정된 경우에는 해당 거래 해시로 원인을 확인한다.

기존 Prysm 설정 생성기의 `phase: verified` manifest가 필요하면 각 계약의 **배포 거래 해시**에 대해 gpop의 `depositctl verify`를 실행한다. 기존 표준 계약을 재사용했다면 그 계약의 원래 배포 거래 해시를 사용한다.

```sh
depositctl verify --rpc http://192.168.0.81:9506 --tx <표준_배포_TX> --out deposit.json
depositctl verify --rpc http://192.168.0.81:9506 --tx <배치_배포_TX> --out batch.json
```
