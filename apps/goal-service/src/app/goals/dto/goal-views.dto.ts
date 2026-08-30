import { ApiProperty } from '@nestjs/swagger';
import { GoalCategory, GoalStatus } from '@org/shared';

/**
 * The API's view of a goal. Built field by field rather than serialized from
 * `GoalEntity`, so a column added later cannot leak into a response.
 */
export class GoalView {
  @ApiProperty() id!: string;
  @ApiProperty() title!: string;
  @ApiProperty({ nullable: true }) description!: string | null;
  @ApiProperty({ enum: GoalCategory }) category!: GoalCategory;
  @ApiProperty({ enum: GoalStatus }) status!: GoalStatus;
  @ApiProperty({ nullable: true, example: '2027-06-01' }) targetDate!: string | null;

  @ApiProperty({
    example: 2,
    description:
      'Accountability priority, 1 (highest) to 5. Derived from the category, never client-set.',
  })
  callPriority!: number;

  @ApiProperty({ description: 'True once the goal has been archived.' })
  isArchived!: boolean;

  @ApiProperty() createdAt!: Date;
}
