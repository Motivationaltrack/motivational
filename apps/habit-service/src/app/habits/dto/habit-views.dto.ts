import { ApiProperty } from '@nestjs/swagger';
import { HabitFrequency } from '@org/shared';

/** The API's view of a habit, built field by field rather than serialized. */
export class HabitView {
  @ApiProperty() id!: string;
  @ApiProperty() goalId!: string;
  @ApiProperty() title!: string;
  @ApiProperty({ nullable: true }) description!: string | null;
  @ApiProperty({ enum: HabitFrequency }) frequency!: HabitFrequency;

  @ApiProperty({
    nullable: true,
    example: [1, 3, 5],
    description: 'Populated only for the "custom" frequency; null otherwise.',
  })
  customDays!: number[] | null;

  @ApiProperty({ example: '06:00:00' }) scheduledTime!: string;
  @ApiProperty({ example: 30 }) reminderOffsetMins!: number;
  @ApiProperty({ example: 4 }) currentStreak!: number;
  @ApiProperty({ example: 12 }) longestStreak!: number;
  @ApiProperty({ example: 37 }) totalCompletions!: number;

  @ApiProperty({ description: 'False while tracking is paused.' })
  isActive!: boolean;

  @ApiProperty() isArchived!: boolean;
  @ApiProperty() createdAt!: Date;
}
