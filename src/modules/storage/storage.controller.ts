import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Post,
  Put,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AdminJwtGuard } from '../../common/auth/admin-jwt.guard';
import type { AdminPrincipal } from '../../common/auth/admin-principal';
import { CurrentAdmin } from '../../common/auth/current-admin.decorator';
import { CosClientPort } from './cos.client';
import { UpdateStorageSettingsDto } from './dto/update-storage-settings.dto';
import { StorageService } from './storage.service';
import { StorageSettingsService } from './storage-settings.service';
import { STORAGE_IMAGE_MAX_BYTES } from './storage.constants';

@Controller('admin/storage')
@UseGuards(AdminJwtGuard)
export class StorageController {
  constructor(
    private readonly settings: StorageSettingsService,
    private readonly storage: StorageService,
    private readonly cosClient: CosClientPort,
  ) {}

  @Get('settings')
  getSettings() {
    return this.settings.getView();
  }

  @Put('settings')
  updateSettings(@CurrentAdmin() admin: AdminPrincipal, @Body() body: UpdateStorageSettingsDto) {
    return this.settings.update(body, admin.id);
  }

  @Delete('settings')
  clearSettings() {
    return this.settings.clear();
  }

  /** 连接测试用独立提交的凭据，不依赖已保存的配置。 */
  @Post('settings/test')
  @HttpCode(200)
  async testSettings(@Body() body: UpdateStorageSettingsDto) {
    const credentials = {
      secretId: (body.secretId ?? '').trim(),
      secretKey: (body.secretKey ?? '').trim(),
      bucket: (body.bucket ?? '').trim(),
      region: (body.region ?? '').trim(),
    };
    if (!credentials.secretId || !credentials.secretKey || !credentials.bucket || !credentials.region) {
      return { ok: false, message: '请先填写 SecretId、SecretKey、Bucket 和 Region' };
    }
    try {
      await this.cosClient.headBucket(credentials);
      return { ok: true, message: '连接成功，Bucket 可访问' };
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return { ok: false, message: `连接失败：${detail}` };
    }
  }

  /** 通用图片上传：multipart 字段名 file。 */
  @Post('uploads/image')
  @HttpCode(200)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: STORAGE_IMAGE_MAX_BYTES, files: 1 },
    }),
  )
  uploadImage(@UploadedFile() file?: { mimetype: string; size: number; buffer: Buffer }) {
    return this.storage.uploadImage(file ?? { mimetype: '', size: 0, buffer: Buffer.alloc(0) });
  }
}
