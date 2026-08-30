import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ActivityStatus } from '@org/shared';

export class ActivityView {
  @ApiProperty() id!: string;
  @ApiProperty() habitId!: string;
  @ApiProperty({ enum: ActivityStatus }) status!: ActivityStatus;
  @ApiProperty({ example: '2026-03-02' }) scheduledDate!: string;
  @ApiProperty({ nullable: true }) completedAt!: Date | null;
  @ApiProperty({ nullable: true }) notes!: string | null;
  @ApiProperty({ nullable: true, example: 4 }) mood!: number | null;
  @ApiProperty({ nullable: true }) proofUrl!: string | null;
}

export class StreakView {
  @ApiProperty({ example: 4 }) currentStreak!: number;
  @ApiProperty({ example: 12 }) longestStreak!: number;
  @ApiProperty({ example: 37 }) totalCompletions!: number;

  @ApiProperty({
    nullable: true,
    example: '2026-02-28',
    description: 'First day of the running streak; null when there is none.',
  })
  currentStreakStart!: string | null;
}

/** What a completion returns: the record written, and the streak it produced. */
export class ActivityResultView {
  @ApiProperty({ type: ActivityView }) activity!: ActivityView;
  @ApiProperty({ type: StreakView }) streak!: StreakView;
}

export class CalendarDayView {
  @ApiProperty({ example: '2026-03-02' }) date!: string;

  @ApiProperty({
    description: 'Whether the habit was due on this date under its schedule.',
  })
  scheduled!: boolean;

  @ApiPropertyOptional({
    enum: ActivityStatus,
    nullable: true,
    description: 'Null on a scheduled day with no record yet, and on any unscheduled day.',
  })
  status!: ActivityStatus | null;

  @ApiProperty({ nullable: true }) mood!: number | null;
}
