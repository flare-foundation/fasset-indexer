// A coinbase input has `coinbase` and no `txid`, `vout` or `scriptSig`.
export interface IDogeVin {
  txid?: string
  vout?: number
  coinbase?: string
  scriptSig?: {
    asm: string
    hex: string
  }
  sequence: number
}

export interface IDogeVout {
  value: number
  n: number
  scriptPubKey: {
    asm: string
    hex: string
    type: string
    // Bitcoin Core 22 and later return a single `address` and no `addresses`/`reqSigs`;
    // dogecoind still returns `addresses`. Outputs without an address (nonstandard, bare
    // multisig, OP_RETURN) have neither.
    address?: string
    addresses?: string[]
    reqSigs?: number
  }
}

export interface IDogeTx {
  hex: string
  txid: string
  hash: string
  size: number
  vsize: number
  version: number
  locktime: number
  blockhash: string
  time: number
  blocktime: number
  confirmations: number
  vin: IDogeVin[]
  vout: IDogeVout[]
}

export interface IDogeBlock {
  hash: string
  tx: string[]
  size: number
  height: number
  version: number
  confirmations: number
  time: number
}