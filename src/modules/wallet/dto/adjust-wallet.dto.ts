import { IsIn, IsInt, IsOptional, IsString, MaxLength, Min, MinLength } from 'class-validator';

export class AdjustWalletDto {
  /** 只允许积分或消费账户。可提现账户涉及打款，不走调账。 */
  @IsIn(['points', 'consumption'], { message: '只能调整积分或消费账户' })
  walletType!: string;

  /** credit=加款 debit=扣款 */
  @IsIn(['credit', 'debit'], { message: '方向不正确' })
  direction!: string;

  /** 金额（分），十进制整数字符串，避免浮点误差。 */
  @IsString()
  @IsInt({ message: '金额不正确' })
  @Min(1, { message: '金额必须大于 0' })
  amountFen!: string;

  @IsString()
  @MinLength(1, { message: '请填写备注' })
  @MaxLength(200, { message: '备注不能超过 200 字' })
  remark!: string;

  /** 现金联动：none=不涉及；inflow=收到该用户线下现金；outflow=向该用户线下转出现金。 */
  @IsIn(['none', 'inflow', 'outflow'], { message: '现金方向不正确' })
  cashDirection!: string;

  /** 联动的现金金额（分），十进制整数字符串。涉及现金时必填且大于 0。 */
  @IsOptional()
  @IsString()
  @IsInt({ message: '现金金额不正确' })
  @Min(1, { message: '现金金额必须大于 0' })
  cashAmountFen?: string;
}
