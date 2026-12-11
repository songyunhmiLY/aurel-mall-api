import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { OptionalMiniProgramTokenGuard } from '../../common/auth/optional-mini-program-token.guard';
import { parsePage, parsePageSize, parseRouteId } from '../../common/http/parse-id';
import { CmsService } from './cms.service';

/**
 * 首页只读内容。游客无需登录即可浏览；带了 token 时解析用户但接口本身不依赖身份。
 */
@Controller('home')
@UseGuards(OptionalMiniProgramTokenGuard)
export class HomePublicController {
  constructor(private readonly cms: CmsService) {}

  @Get('banners')
  banners() {
    return this.cms.listCurrentBanners();
  }

  @Get('tickers')
  tickers() {
    return this.cms.listCurrentTickers();
  }

  @Get('articles')
  articles(
    @Query('kind') kind?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.cms.listCurrentArticles({
      kind: blankToUndefined(kind),
      page: parsePage(page),
      pageSize: parsePageSize(pageSize),
    });
  }

  @Get('articles/:id')
  article(@Param('id') id: string) {
    return this.cms.getCurrentArticle(parseRouteId(id));
  }

  @Get('faqs')
  faqs() {
    return this.cms.listCurrentFaqs();
  }

  @Get('agreements/:kind')
  agreement(@Param('kind') kind: string, @Query('platform') platform?: string) {
    return this.cms.getCurrentAgreement(kind, blankToUndefined(platform));
  }
}

function blankToUndefined(value: string | undefined): string | undefined {
  if (value === undefined || value.trim() === '') {
    return undefined;
  }
  return value.trim();
}
