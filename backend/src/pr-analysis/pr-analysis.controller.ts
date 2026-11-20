import {
  Controller,
  Post,
  Get,
  Param,
  Body,
  HttpCode,
  HttpStatus,
  Req,
  Headers,
} from '@nestjs/common';
import { IsNotEmpty, IsString, IsNumber, IsOptional, IsArray } from 'class-validator';
import { PrAnalysisService, PrAnalysisResult } from './pr-analysis.service';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { PermissionsGuard } from '../../auth/guards/permissions.guard';
import { CurrentUser, CurrentOrg, Permissions, Permission } from '../../auth/decorators';
import { AuthUser, OrganizationContext } from '../../auth/auth.service';

export class AnalyzePrDto {
  @IsNotEmpty()
  @IsString()
  repoId: string;

  @IsNotEmpty()
  @IsString()
  repoUrl: string;

  @IsNotEmpty()
  @IsNumber()
  prNumber: number;

  @IsOptional()
  @IsString()
  githubToken?: string;
}

export class WebhookPrDto {
  @IsNotEmpty()
  @IsNumber()
  prNumber: number;

  @IsNotEmpty()
  @IsString()
  action: string;

  @IsNotEmpty()
  pullRequest: any;

  @IsNotEmpty()
  repository: any;
}

@Controller('api')
export class PrAnalysisController {
  constructor(private readonly prAnalysisService: PrAnalysisService) {}

  @Post('pr-analysis')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
  @Permissions(Permission.REPO_READ)
  async analyze(@Body() dto: AnalyzePrDto) {
    return this.prAnalysisService.analyze(dto);
  }

  @Post('repos/:repoId/pr-webhook')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  async handleWebhook(
    @Param('repoId') repoId: string,
    @Body() payload: WebhookPrDto,
    @Headers('x-github-token') githubToken: string,
  ) {
    return this.prAnalysisService.handleWebhook(repoId, payload, githubToken);
  }

  @Get('repos/:id/pr-analyses')
  @UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
  @Permissions(Permission.REPO_READ)
  listByRepo(@Param('id') id: string) {
    return this.prAnalysisService.listByRepo(id);
  }

  @Get('pr-analysis/:id')
  @UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
  @Permissions(Permission.REPO_READ)
  getById(@Param('id') id: string) {
    return this.prAnalysisService.getById(id);
  }

  @Post('repos/:repoId/pr-suggest-reviewers')
  @UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
  @Permissions(Permission.REPO_READ)
  async suggestReviewers(
    @Param('repoId') repoId: string,
    @Body() body: { filesChanged: string[]; maxReviewers?: number },
  ) {
    return this.prAnalysisService.suggestReviewers(
      repoId,
      body.filesChanged,
      body.maxReviewers,
    );
  }

  // ─── Summary Stats ─────────────────────────────────────────────────────────

  @Get('repos/:repoId/pr-stats')
  @UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
  @Permissions(Permission.REPO_READ)
  async getStats(@Param('repoId') repoId: string) {
    const analyses = this.prAnalysisService.listByRepo(repoId);

    const total = analyses.length;
    const criticalRisks = analyses.reduce(
      (acc, a) => acc + a.risks.filter((r) => r.severity === 'critical').length,
      0,
    );
    const highRisks = analyses.reduce(
      (acc, a) => acc + a.risks.filter((r) => r.severity === 'high').length,
      0,
    );
    const securityIssues = analyses.reduce(
      (acc, a) => acc + a.securityIssues.length,
      0,
    );
    const breakingChanges = analyses.reduce(
      (acc, a) => acc + a.breakingChanges.length,
      0,
    );

    const avgFilesChanged =
      analyses.reduce((acc, a) => acc + a.filesChanged.length, 0) / (total || 1);

    const recentAnalyses = analyses.slice(0, 10);

    return {
      total,
      criticalRisks,
      highRisks,
      securityIssues,
      breakingChanges,
      avgFilesChanged: Math.round(avgFilesChanged * 10) / 10,
      recentAnalyses: recentAnalyses.map((a) => ({
        id: a.id,
        prNumber: a.prNumber,
        title: a.title,
        author: a.author,
        createdAt: a.createdAt,
        riskCount: a.risks.length,
        criticalRiskCount: a.risks.filter((r) => r.severity === 'critical').length,
      })),
    };
  }
}