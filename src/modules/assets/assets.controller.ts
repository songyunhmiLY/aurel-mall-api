import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AdminJwtGuard } from '../../common/auth/admin-jwt.guard';
import type { AdminPrincipal } from '../../common/auth/admin-principal';
import { CurrentAdmin } from '../../common/auth/current-admin.decorator';
import { AssetsService } from './assets.service';
import { STORAGE_VIDEO_MAX_BYTES } from '../storage/storage.constants';

@Controller('admin/assets')
@UseGuards(AdminJwtGuard)
export class AssetsController {
  constructor(private readonly assets: AssetsService) {}

  /** 素材上传：图片或视频，multipart 字段名 file。 */
  @Post('upload')
  @HttpCode(200)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: STORAGE_VIDEO_MAX_BYTES, files: 1 },
    }),
  )
  upload(
    @UploadedFile() file: { mimetype: string; size: number; buffer: Buffer; originalname?: string } | undefined,
    @CurrentAdmin() admin: AdminPrincipal,
  ) {
    return this.assets.upload(file, file?.originalname ?? '', admin.id);
  }

  @Get()
  list(
    @Query('kind') kind?: string,
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.assets.list({ kind, search, page, pageSize });
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.assets.remove(id);
  }
}
