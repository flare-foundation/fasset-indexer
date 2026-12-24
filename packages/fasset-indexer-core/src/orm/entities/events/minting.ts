import { Entity, Property, ManyToOne, OneToOne, Unique, Enum, BigIntType } from '@mikro-orm/core'
import { CollateralReservationResolution } from '../../../shared'
import { uint256 } from '../../custom/uint'
import { EvmAddress } from '../evm/address'
import { UnderlyingAddress } from '../underlying/address'
import { AgentEventBound, FAssetEventBound } from './_bound'
import { BYTES32_LENGTH } from '../../../config/constants'


@Entity()
@Unique({ properties: ['fasset', 'paymentReference'] })
@Unique({ properties: ['fasset', 'collateralReservationId'] })
export class CollateralReserved extends AgentEventBound {

  @Property({ type: new BigIntType('number'), index: true })
  collateralReservationId!: number

  @ManyToOne({ entity: () => EvmAddress })
  minter!: EvmAddress

  @Property({ type: new uint256() })
  valueUBA!: bigint

  @Property({ type: new uint256() })
  feeUBA!: bigint

  @Property({ type: new BigIntType('number') })
  firstUnderlyingBlock!: number

  @Property({ type: new BigIntType('number') })
  lastUnderlyingBlock!: number

  @Property({ type: new BigIntType('number') })
  lastUnderlyingTimestamp!: number

  @ManyToOne({ entity: () => UnderlyingAddress})
  paymentAddress!: UnderlyingAddress

  @Property({ type: 'text', length: BYTES32_LENGTH, index: true })
  paymentReference!: string

  @ManyToOne({ entity: () => EvmAddress })
  executor!: EvmAddress

  @Property({ type: new uint256() })
  executorFeeNatWei!: bigint

  @Enum({ type: () => CollateralReservationResolution, nullable: true, index: true })
  resolution!: CollateralReservationResolution
}

@Entity()
export class MintingExecuted extends FAssetEventBound {

  @OneToOne({ entity: () => CollateralReserved, owner: true })
  collateralReserved!: CollateralReserved

  @Property({ type: new uint256() })
  poolFeeUBA!: bigint
}

@Entity()
export class MintingPaymentDefault extends FAssetEventBound {

  @OneToOne({ entity: () => CollateralReserved, owner: true })
  collateralReserved!: CollateralReserved
}

// The agent released the reservation because its payment came from a forbidden
// address or its minter is forbidden: nothing was minted, the payment is unaccounted.
@Entity()
export class MintingPaymentForbidden extends FAssetEventBound {

  @OneToOne({ entity: () => CollateralReserved, owner: true })
  collateralReserved!: CollateralReserved

  @Property({ type: 'text', length: BYTES32_LENGTH, index: true })
  transactionId!: string

  @Property({ type: new uint256() })
  receivedAmountUBA!: bigint

  @Property({ type: new uint256() })
  reservedAmountUBA!: bigint
}

@Entity()
export class CollateralReservationDeleted extends FAssetEventBound {

  @OneToOne({ entity: () => CollateralReserved, owner: true })
  collateralReserved!: CollateralReserved
}

@Entity()
export class SelfMint extends AgentEventBound {

  @Property({ type: 'boolean' })
  mintFromFreeUnderlying!: boolean

  @Property({ type: new uint256() })
  mintedUBA!: bigint

  @Property({ type: new uint256() })
  depositedUBA!: bigint

  @Property({ type: new uint256() })
  poolFeeUBA!: bigint
}