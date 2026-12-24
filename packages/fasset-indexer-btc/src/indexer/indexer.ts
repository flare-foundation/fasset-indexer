import { FAssetType } from "fasset-indexer-core"
import { DogeIndexer } from "fasset-indexer-doge"
import { BtcContext } from "../context"


export class BtcIndexer extends DogeIndexer {
  constructor(context: BtcContext) {
    super(context)
  }

  protected override get fasset(): FAssetType {
    return FAssetType.FBTC
  }
}