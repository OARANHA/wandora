import { statfsSync } from 'node:fs';
import { isTestCompanyName } from './office.mjs';

const SEVERITY_ORDER = { red: 0, yellow: 1, info: 2 };
const isTestCompany = (company) => company?.test === true || isTestCompanyName(company?.name);

export function collectDiskUsage(path, now = () => new Date()) {
  if (!path) return null;
  try {
    const stats = statfsSync(path);
    const blockSize = Number(stats.bsize);
    const totalBytes = Number(stats.blocks) * blockSize;
    const freeBytes = Number(stats.bavail) * blockSize;
    if (!Number.isFinite(totalBytes) || totalBytes <= 0 || !Number.isFinite(freeBytes) || freeBytes < 0) {
      return { available: false, path, error: 'invalid-statfs', checkedAt: now().toISOString() };
    }
    const usedBytes = Math.max(0, totalBytes - freeBytes);
    return {
      available: true,
      path,
      totalBytes,
      usedBytes,
      freeBytes,
      usedPercent: Math.round((usedBytes / totalBytes) * 1000) / 10,
      checkedAt: now().toISOString(),
    };
  } catch {
    return { available: false, path, error: 'statfs-unavailable', checkedAt: now().toISOString() };
  }
}

const formatGb = (bytes) => `${(bytes / 1024 ** 3).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} GB`;

export function computeAlerts(snapshot, { disk = null, billing = null } = {}) {
  const alerts = [];
  for (const company of snapshot?.companies ?? []) {
    const companyTest = isTestCompany(company);
    if (company.health.status === 'red') {
      alerts.push({
        code: 'company-critical',
        severity: 'red',
        category: 'empresa',
        title: `Empresa crítica: ${company.name}`,
        detail: company.health.reasons?.length ? company.health.reasons.join(' · ') : 'Situação crítica.',
        companyId: company.id,
        companyName: company.name,
        test: companyTest,
      });
    }
    for (const agent of company.agents) {
      if (agent.status === 'paused' || agent.status === 'error') {
        alerts.push({
          code: 'agent-stopped',
          severity: agent.status === 'error' ? 'red' : 'yellow',
          category: 'agente',
          title: `Agente parado: ${agent.name}`,
          detail: `${company.name} · ${agent.name} está ${agent.status === 'error' ? 'com erro' : 'pausado'}.`,
          companyId: company.id,
          companyName: company.name,
          agentId: agent.id,
          test: companyTest,
        });
      }
    }
    for (const connector of company.connectors) {
      const broken = connector.status === 'error'
        || (connector.enabled && connector.status !== 'active');
      if (broken) {
        alerts.push({
          code: 'connector-broken',
          severity: connector.status === 'error' ? 'red' : 'yellow',
          category: 'conexão',
          title: `Conexão com problema: ${connector.name}`,
          detail: `${company.name} · status ${connector.status}${connector.enabled ? ' · conexão ligada' : ''}.`,
          companyId: company.id,
          companyName: company.name,
          connectorId: connector.id,
          test: companyTest,
        });
      }
    }
  }

  if (disk && disk.available) {
    if (disk.usedPercent >= 92) {
      alerts.push({
        code: 'vps-disk',
        severity: 'red',
        category: 'infraestrutura',
        title: 'Disco do servidor crítico',
        detail: `${disk.usedPercent.toLocaleString('pt-BR')}% usado · ${formatGb(disk.freeBytes)} livres de ${formatGb(disk.totalBytes)}.`,
        test: false,
      });
    } else if (disk.usedPercent >= 85) {
      alerts.push({
        code: 'vps-disk',
        severity: 'yellow',
        category: 'infraestrutura',
        title: 'Disco do servidor em atenção',
        detail: `${disk.usedPercent.toLocaleString('pt-BR')}% usado · ${formatGb(disk.freeBytes)} livres de ${formatGb(disk.totalBytes)}.`,
        test: false,
      });
    }
  } else if (disk && disk.available === false) {
    alerts.push({
      code: 'vps-disk',
      severity: 'yellow',
      category: 'infraestrutura',
      title: 'Disco do servidor indisponível',
      detail: 'Não foi possível ler o uso de disco do servidor.',
      test: false,
    });
  }

  if (billing?.configured && billing.overdueCount > 0) {
    alerts.push({
      code: 'billing-overdue',
      severity: 'yellow',
      category: 'financeiro',
      title: `${billing.overdueCount} cliente(s) em atraso`,
      detail: 'Cobrança Stripe em modo teste com faturas ou assinaturas atrasadas.',
      test: true,
    });
  }

  return alerts.sort((left, right) => (SEVERITY_ORDER[left.severity] ?? 9) - (SEVERITY_ORDER[right.severity] ?? 9));
}
