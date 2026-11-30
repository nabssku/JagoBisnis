import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class KodeLokalSsoDto {
  @ApiProperty({
    description:
      'OAuth 2.1 access token issued by KodeLokal Auth used to verify identity via /oauth2/userinfo',
    example: 'eyJhbGciOiJFZERTQSIsInR5cCI6IkpXVCJ9...',
  })
  @IsString()
  @IsNotEmpty()
  accessToken: string;

  @ApiPropertyOptional({
    description:
      'Optional OIDC id_token issued by KodeLokal Auth (verified against EdDSA JWKS)',
    example: 'eyJhbGciOiJFZERTQSIsInR5cCI6IkpXVCJ9...',
  })
  @IsString()
  @IsOptional()
  idToken?: string;
}
