import { prisma } from './prisma.ts';

export async function writeAuditLog(params: {
  actorId: string;
  action: string;
  entity: string;
  entityId: string;
  diff: unknown;
}) {
  await prisma.auditLog.create({
    data: {
      actorId: params.actorId,
      action: params.action,
      entity: params.entity,
      entityId: params.entityId,
      diff: JSON.stringify(params.diff),
    },
  });
}
