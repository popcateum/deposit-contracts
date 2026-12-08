import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

function artifact(file, expected) {
  const bytes = readFileSync(new URL('../artifacts/' + file, import.meta.url))
  if (createHash('sha256').update(bytes).digest('hex') !== expected)
    throw new Error('Pinned artifact checksum mismatch: ' + file)
  return JSON.parse(bytes)
}

export const standardHash = '0x6c029a231254fadb724d63be769f75eedd66362df034a3e663252b49d062a666'
export const standard = artifact('deposit_contract.json', 'fbb573648e4fe96a6b731768cbf5165f5037d7bd29f43359c5316eeb9edc78e6')
export const batch = artifact('BatchDeposit.json', '97123592f411972f99257e072c28e4f4bf26d249cdaa9a7b3de746788be2a36d')

export function builtBatch() {
  const compiled = JSON.parse(readFileSync(new URL('../foundry/out/BatchDeposit.sol/BatchDeposit.json', import.meta.url)))
  if (compiled.bytecode.object !== batch.bytecode)
    throw new Error('Forge creation bytecode differs from the BatchDeposit pinned in gpop')
  return { abi: compiled.abi, bytecode: compiled.bytecode.object }
}

export const batchV2 = artifact('BatchDepositV2.json', 'c06c355dbe4502b014c99f16e95d816debbdf31fa22d68d30ba03f75b3fc5892')

export function builtBatchV2() {
  const source = readFileSync(new URL('../foundry/BatchDepositV2.sol', import.meta.url))
  if (createHash('sha256').update(source).digest('hex') !== batchV2.sourceSHA256)
    throw new Error('BatchDepositV2 source differs from generated artifact. Run deposit-page contracts:build.')
  const compiled = JSON.parse(readFileSync(new URL('../foundry/out/BatchDepositV2.sol/BatchDepositV2.json', import.meta.url)))
  if (compiled.bytecode.object !== batchV2.bytecode || compiled.deployedBytecode.object !== batchV2.deployedBytecode)
    throw new Error('Forge BatchDepositV2 differs from the page artifact')
  return { abi: compiled.abi, bytecode: compiled.bytecode.object }
}

export function batchV2Runtime(target) {
  const code = Buffer.from(batchV2.deployedBytecode.slice(2), 'hex')
  for (const refs of Object.values(batchV2.immutableReferences))
    for (const ref of refs)
      Buffer.from(target.slice(2).padStart(64, '0'), 'hex').copy(code, ref.start)
  return '0x' + code.toString('hex')
}
