import { Entity, PrimaryKey, Property, BigIntType } from "@mikro-orm/core"


@Entity()
export class EvmBlock {

  @PrimaryKey({ type: "number" })
  index!: number

  @Property({ type: new BigIntType('number'), index: true })
  timestamp!: number
}