import { Matches } from 'class-validator';

export class MoveTreeDto {
  @Matches(/^\d+$/, { message: '要移动的市场编号不正确' })
  sourceUserId!: string;

  @Matches(/^\d+$/, { message: '目标上级编号不正确' })
  targetUserId!: string;

  @Matches(/^(move|remove)$/, { message: '操作类型不正确' })
  opType?: 'move' | 'remove' = 'move';
}

export class SeatTreeDto {
  @Matches(/^\d+$/, { message: '会员编号不正确' })
  userId!: string;

  @Matches(/^\d+$/, { message: '目标上级编号不正确' })
  targetUserId!: string;
}
