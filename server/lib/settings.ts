import { prisma } from './prisma.ts';
import { SettingsDTO } from '../../shared/contracts.ts';

export const DEFAULT_SETTINGS: SettingsDTO = {
  rateLimitDelta: 20,
  orderPrefix: 'GF',
  cutoffTime: '18:00',
};

export async function getSettings(): Promise<SettingsDTO> {
  const rows = await prisma.setting.findMany();
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const rawDelta = Number(map.get('rate_limit_delta'));
  return {
    rateLimitDelta: Number.isFinite(rawDelta) && rawDelta >= 0 ? rawDelta : DEFAULT_SETTINGS.rateLimitDelta,
    orderPrefix: map.get('order_prefix') || DEFAULT_SETTINGS.orderPrefix,
    cutoffTime: map.get('cutoff_time') || DEFAULT_SETTINGS.cutoffTime,
  };
}
