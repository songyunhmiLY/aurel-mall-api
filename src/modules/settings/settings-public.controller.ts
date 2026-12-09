import { Controller, Get } from '@nestjs/common';
import { SettingsService } from './settings.service';

/**
 * 商城开放开关的公开只读查询。
 *
 * 未登录用户（游客）也需要读到开关，用于隐藏钱包、每日福利、甄选专区等入口，
 * 因此这个查询不带任何鉴权守卫。管理端的读写接口仍在 admin/settings 下，
 * 受 AdminJwtGuard 保护，不受这里影响。
 */
@Controller('settings')
export class SettingsPublicController {
  constructor(private readonly settings: SettingsService) {}

  @Get('mall-open-to-non-members')
  async getMallOpen(): Promise<{ enabled: boolean }> {
    const setting = await this.settings.getMallOpenToNonMembers();
    return { enabled: setting.enabled };
  }
}
