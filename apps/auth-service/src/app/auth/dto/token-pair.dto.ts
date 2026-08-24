import { ApiProperty } from '@nestjs/swagger';

export class TokenPairDto {
  @ApiProperty()
  accessToken!: string;

  @ApiProperty()
  refreshToken!: string;

  @ApiProperty({ description: 'Access token lifetime in seconds.' })
  expiresIn!: number;
}

export class AuthResultDto extends TokenPairDto {
  @ApiProperty()
  userId!: string;

  @ApiProperty({ description: 'true if this call created a new account.' })
  isNewUser!: boolean;
}
