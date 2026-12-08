import { existsSync, linkSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import password from '@inquirer/password'
import { validateMnemonic } from '@scure/bip39'
import { wordlist } from '@scure/bip39/wordlists/english.js'
import {
  createPublicClient, defineChain, encodeDeployData, formatEther, getAddress,
  getContractAddress, http, keccak256, parseTransaction, recoverTransactionAddress,
  TransactionNotFoundError,
} from 'viem'
import { mnemonicToAccount } from 'viem/accounts'
import { batch, builtBatch, builtBatchV2, batchV2Runtime, standard, standardHash } from './artifacts.mjs'

if (existsSync('.env')) process.loadEnvFile('.env')
const rpc = process.env.POP_RPC_URL || (process.argv[2] === 'deploy-v2' ? 'https://dataseed.popcateum.org' : 'http://192.168.0.81:9506')
const chain = defineChain({ id: 1213, name: 'Popcateum', nativeCurrency: { name: 'POP', symbol: 'POP', decimals: 18 }, rpcUrls: { default: { http: [rpc] } } })
const client = createPublicClient({ chain, transport: http(rpc), pollingInterval: 2000 })
const genesis = '0x07fd751edea3b3a2d790002e4712b14e2d0e43670f25952d4734ee31b526fa1b'

async function accountFromInput() {
  const index = Number(process.env.ADDRESS_INDEX || 0)
  if (!Number.isInteger(index) || index < 0 || index >= 2 ** 31) throw Error('Invalid ADDRESS_INDEX')
  const input = process.env.DEPLOYER_MNEMONIC || await password({ message: '12 English mnemonic words (hidden)' })
  const words = input.trim().normalize('NFKD').split(/\s+/).join(' ')
  if (words.split(' ').length !== 12 || !validateMnemonic(words, wordlist)) throw Error('Expected 12 valid English BIP-39 words with checksum')
  const account = mnemonicToAccount(words, { addressIndex: index })
  console.log("m/44'/60'/0'/0/" + index, account.address)
  if (process.env.EXPECTED_DEPLOYER && getAddress(process.env.EXPECTED_DEPLOYER) !== account.address)
    throw Error('Derived address differs from EXPECTED_DEPLOYER')
  return account
}

async function checkStandard(address) {
  const code = await client.getCode({ address })
  const hash = code && code !== '0x' ? keccak256(code) : 'NO CODE'
  console.log('DepositContract', address, 'runtime', hash)
  if (hash !== standardHash) throw Error('Target differs from the canonical DepositContract. Expected ' + standardHash)
}

// Publish complete journal files without replacing an existing transaction intent.
function saveIntent(file, value) {
  const tmp = file + '.' + randomUUID()
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
  try { linkSync(tmp, file) } finally { unlinkSync(tmp) }
}

async function deployOne(name, data, account, directory, confirmations) {
  const file = join(directory, name + '.json')
  if (!existsSync(file)) {
    const nonce = await client.getTransactionCount({ address: account.address, blockTag: 'pending' })
    const price = await client.getGasPrice()
    const estimate = await client.estimateGas({ account: account.address, data, gasPrice: price, value: 0n })
    const gas = (estimate * 120n + 99n) / 100n
    const balance = await client.getBalance({ address: account.address })
    if (balance < gas * price) throw Error('Insufficient POP for deployment gas')
    const signed = await account.signTransaction({ chainId: chain.id, type: 'legacy', nonce, gas, gasPrice: price, data, value: 0n })
    saveIntent(file, { name, deployer: account.address, hash: keccak256(signed), signed })
  }
  const { signed, hash } = JSON.parse(readFileSync(file, 'utf8'))
  const tx = parseTransaction(signed)
  if (keccak256(signed) !== hash || await recoverTransactionAddress({ serializedTransaction: signed }) !== account.address ||
      tx.data !== data || tx.chainId !== chain.id || tx.to || (tx.value ?? 0n) !== 0n)
    throw Error('Deployment journal differs from the requested contract/account/chain')
  const address = getContractAddress({ from: account.address, nonce: BigInt(tx.nonce) })
  console.log(name, 'transaction', hash, 'expected address', address)
  try { await client.getTransaction({ hash }) }
  catch (error) {
    if (!(error instanceof TransactionNotFoundError)) throw error
    await client.sendRawTransaction({ serializedTransaction: signed })
  }
  const receipt = await client.waitForTransactionReceipt({ hash, confirmations, timeout: 180000 })
  if (receipt.transactionHash !== hash || receipt.status !== 'success' || receipt.contractAddress?.toLowerCase() !== address.toLowerCase())
    throw Error('Deployment failed. Inspect the receipt for ' + hash)
  console.log(name, 'mined at block', receipt.blockNumber.toString())
  return { address, transactionHash: hash, block: Number(receipt.blockNumber), blockHash: receipt.blockHash }
}

async function main() {
  const cmd = process.argv[2]
  if (cmd === 'account') { await accountFromInput(); return }
  if (!['check', 'deploy', 'deploy-v2'].includes(cmd)) throw Error('Use npm run check, account, deploy or deploy:v2')
  if (await client.getChainId() !== chain.id || (await client.getBlock({ blockNumber: 0n })).hash !== genesis)
    throw Error('Expected Popcateum chain ID 1213 and Popcateum genesis')
  console.log('Popcateum 1213, head', String(await client.getBlockNumber()))
  const existing = process.env.DEPOSIT_ADDRESS ? getAddress(process.env.DEPOSIT_ADDRESS) :
    cmd === 'deploy-v2' ? getAddress('0x909ca70000000000000000000000000000000001') : undefined
  if (existing) await checkStandard(existing)
  if (cmd === 'check') return
  const compiled = cmd === 'deploy-v2' ? builtBatchV2() : builtBatch()
  const confirmations = Number(process.env.CONFIRMATIONS || 3)
  if (!Number.isSafeInteger(confirmations) || confirmations < 1 || confirmations > 64) throw Error('Invalid CONFIRMATIONS')
  const account = await accountFromInput()
  console.log('Balance', formatEther(await client.getBalance({ address: account.address })), 'POP')
  const dir = resolve('deployments', '1213', account.address)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const deposit = existing ? { address: existing } : await deployOne('DepositContract', standard.bytecode, account, dir, confirmations)
  await checkStandard(deposit.address)
  if (cmd === 'deploy-v2') {
    const wrapper = await deployOne('BatchDepositV2', encodeDeployData({ ...compiled, args: [deposit.address] }), account, dir, confirmations)
    const code = await client.getCode({ address: wrapper.address })
    if (code?.toLowerCase() !== batchV2Runtime(deposit.address).toLowerCase())
      throw Error('BatchDepositV2 runtime or deposit target mismatch')
    if ((await client.getBlock({ blockNumber: BigInt(wrapper.block) })).hash !== wrapper.blockHash)
      throw Error('BatchDepositV2 deployment was reorganized')
    const manifest = {
      schema: 'popcateum-deposit-deployment-v1', phase: 'verified',
      chain_id: '1213', genesis_hash: genesis, confirmations,
      contract_kind: 'batch-v2', deposit_contract_address: deposit.address,
      batch_contract_address: wrapper.address, runtime_code_keccak256: keccak256(code),
      deployment_block: wrapper.block, deployment_block_hash: wrapper.blockHash,
      transaction_hash: wrapper.transactionHash,
    }
    const manifestPath = join(dir, 'batch-v2.json')
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n')
    console.log('Verified V2 manifest:', manifestPath)
    console.log(JSON.stringify(manifest, null, 2))
    return
  }
  const wrapper = await deployOne('BatchDeposit', encodeDeployData({ ...compiled, args: [deposit.address] }), account, dir, confirmations)
  const target = await client.readContract({ address: wrapper.address, abi: batch.abi, functionName: 'depositContract' })
  if (getAddress(target) !== deposit.address) throw Error('Unexpected batch target')
  const result = { chainId: chain.id, genesis, deployer: account.address, deposit, batch: wrapper }
  writeFileSync(join(dir, 'addresses.json'), JSON.stringify(result, null, 2) + '\n')
  console.log(JSON.stringify(result, null, 2))
}
main().catch(error => {
  console.error(error.shortMessage || error.message)
  process.exitCode = 1
})
