import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export class UpdateStorageSettingsDto {
  @IsOptional()
  @IsString()
  @MaxLength(128)
  secretId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  secretKey?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/, {
    message: 'Bucket 名称格式不正确（如 my-bucket-1250000000）',
  })
  bucket?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9-]+$/, { message: 'Region 格式不正确（如 ap-guangzhou）' })
  region?: string;

  /** 自定义 CDN 域名，如 https://img.example.com；留空则用 COS 默认域名。 */
  @IsOptional()
  @IsString()
  @MaxLength(256)
  customDomain?: string;

  /** 对象键前缀，用于同一 Bucket 下区分环境，如 staging/ 或 prod/。 */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  pathPrefix?: string;
}
