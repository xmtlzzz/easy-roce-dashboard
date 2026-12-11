import { generateVendorCli } from './cliGenerator';
import { formatBytes, formatKBInt, formatMB, formatPct } from './format';
import { MEDIA_PRESETS, PEER_LABELS, ROLE_LABELS, TRAFFIC_PROFILES, VENDOR_LABELS } from './presets';
import type { CalculationResult, PlannerConfig, VendorId } from './types';

/** Encode PlannerConfig cleanly into a URL-safe base64 hash string */
export function encodeConfigToHash(config: PlannerConfig): string {
  const json = JSON.stringify(config);
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Decode PlannerConfig from URL hash; returns null if missing or invalid */
export function decodeConfigFromHash(hash: string): PlannerConfig | null {
  try {
    const match = hash.match(/plan=([A-Za-z0-9\-_]+)/);
    if (!match) return null;
    let b64 = match[1].replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4 !== 0) b64 += '=';
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as PlannerConfig;
    if (!parsed || typeof parsed.deviceId !== 'string' || !Array.isArray(parsed.portGroups)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function exportMarkdownReport(
  config: PlannerConfig,
  result: CalculationResult,
  vendor: VendorId,
): string {
  const cli = generateVendorCli(vendor, config, result);
  const lines: string[] = [
    `# RoCEv2 无损网络水线规划报告`,
    ``,
    `- **目标机型/芯片**：${result.silicon.name}`,
    `- **芯片架构**：${result.silicon.architecture === 'voq_deep' ? `深缓存 VOQ（${result.silicon.totalBufferMB} MB SRAM + ${((result.silicon.hbmBufferMB ?? 0) / 1024).toFixed(0)} GB HBM）` : `浅缓存共享内存 MMU（${result.silicon.totalBufferMB} MB SRAM，${result.silicon.mmuPipes} Pipe/ITM）`}`,
    `- **MMU Cell 大小**：${result.silicon.cellSizeBytes} Bytes`,
    `- **业务场景档位**：${TRAFFIC_PROFILES[config.trafficProfile].label}`,
    `- **XOFF 模式**：${config.xoffMode === 'dynamic' ? `动态 Alpha (α = ${result.alphaLabel}, dynamic_th = ${config.dynamicTh}, 华为参考 dynamic ${result.huaweiDynamicIndex})` : '静态门限'}`,
    `- **Headroom 池策略**：${config.headroomPoolMode === 'shared_shp' ? `共享池 SHP（超分比 ${result.budget.effectiveOversubscription.toFixed(1)}:1）` : '每端口独占 Headroom'}`,
    `- **端网协同队列**：RoCE 数据 DSCP=${config.roceDscp} → Priority ${Math.min(...config.losslessPriorities)}（开启 PFC）；CNP DSCP=${config.cnpDscp} → Priority ${config.cnpPriority}（严禁 PFC）`,
    ``,
    `## 一、整机 Buffer 预算总账`,
    ``,
    `| 指标 | 数值 | 占比/说明 |`,
    `| :--- | ---: | :--- |`,
    `| 片上 SRAM 总量 | ${formatMB(result.budget.totalSramBytes)} | ${result.budget.mmuPipes} 个独立 MMU 池（单池 ${formatMB(result.budget.perPipeSramBytes)}） |`,
    `| 系统与控制面保留 | ${formatMB(result.budget.systemReservedBytes + result.budget.lossyMinBytes)} | 含系统保留与有损队列保底 |`,
    `| 无损队列保底 (Guaranteed) | ${formatMB(result.budget.losslessGuaranteedBytes)} | ${result.budget.totalLosslessPorts} 口 / ${result.budget.totalLogicalQueues} 队列实例 |`,
    `| 名义 Headroom 合计 | ${formatMB(result.budget.nominalHeadroomBytes)} | 实际池分配 ${formatMB(result.budget.allocatedHeadroomPoolBytes)} (${result.budget.effectiveOversubscription.toFixed(1)}:1) |`,
    `| **剩余动态共享池 (Shared Pool)** | **${formatMB(result.budget.remainingSharedBytes)}** | **占比 ${formatPct(result.budget.sharedPoolRatio)}**（单池 ${formatMB(result.budget.perPipeRemainingSharedBytes)}） |`,
    ``,
    `## 二、分角色水线规划明细`,
    ``,
    `| 端口组 | 角色 | 规模与介质 | Guaranteed | Headroom | 典型有效 XOFF | XON / Offset | ECN (Kmin / Kmax / Pmax) | Watchdog |`,
    `| :--- | :--- | :--- | ---: | ---: | ---: | ---: | :--- | :--- |`,
  ];

  for (const r of result.portGroupResults) {
    const g = r.group;
    lines.push(
      `| ${g.name} | ${ROLE_LABELS[g.role]} | ${g.portCount}×${g.speedGbps}G · ${MEDIA_PRESETS[g.mediaType].label} ${g.cableLengthM}m · ${PEER_LABELS[g.peerType].label.split(' ')[0]} · MTU ${g.mtuBytes}B | ${formatKBInt(r.guaranteedBytes)} KB (${r.guaranteedCells}c) | **${formatKBInt(r.headroom.totalHeadroomBytes)} KB** (${r.headroom.totalHeadroomCells}c) | ${formatKBInt(r.xoffTypicalBytes)} KB | ${formatKBInt(r.xonBytes)} KB / Δ${formatKBInt(r.xonOffsetBytes)} KB | ${formatKBInt(r.ecnKminBytes)} / ${formatKBInt(r.ecnKmaxBytes)} KB (${r.ecnPmaxPercent}%) | ${r.watchdogDetectMs}/${r.watchdogRestoreMs} ms |`,
    );
  }

  lines.push(
    ``,
    `## 三、健康度与边界诊断`,
    ``,
    ...result.diagnostics.map(
      (d) =>
        `- **[${d.severity.toUpperCase()}] ${d.title}**：${d.detail} *建议：${d.fix}*`,
    ),
    ``,
    `## 四、${VENDOR_LABELS[vendor]} 参考配置`,
    ``,
    `\`\`\`${cli.language === 'json' ? 'json' : 'text'}`,
    cli.configText || cli.problems.join('\n'),
    `\`\`\``,
    ``,
    cli.dialectWarning,
    `[参考文档 · ${cli.verificationSource}](${cli.referenceUrl})`,
    ``,
    `### 上机核验命令`,
    ``,
    `\`\`\`text`,
    cli.verifyCommands,
    `\`\`\``,
    ``,
    `### 端网协同（RNIC 侧核对）`,
    ``,
    `\`\`\`bash`,
    cli.rnicChecklist,
    `\`\`\``,
    ``,
    `> 生成时间：${new Date().toISOString()} · 数据口径参考：物理线速时延 + MMU Cell 对齐模型（${formatBytes(result.silicon.cellSizeBytes, 0)}/cell）`,
  );

  return lines.join('\n');
}

export function exportCsvTable(config: PlannerConfig, result: CalculationResult): string {
  const header = [
    '端口组',
    '角色',
    '端口数',
    '速率(Gbps)',
    '介质',
    '线长(m)',
    '对端类型',
    'MTU(B)',
    '无损队列数',
    'Guaranteed(KB)',
    'Headroom(KB)',
    'Headroom(Cells)',
    '64B验收Headroom(KB)',
    '单口XOFF(KB)',
    '典型并发XOFF(KB)',
    'XON推荐(KB)',
    'XON_Offset(KB)',
    'ECN_Kmin(KB)',
    'ECN_Kmax(KB)',
    'ECN_Pmax(%)',
    'Watchdog检测(ms)',
    'Watchdog恢复(ms)',
    '华为Dynamic档位',
    'SONiC_xoff_即Headroom(B)',
    'SONiC_dynamic_th',
  ];

  const rows = result.portGroupResults.map((r) => {
    const g = r.group;
    const h64 =
      r.profileComparisons.find((c) => c.profileId === 'tester_64b')?.headroomKB ?? 0;
    return [
      g.name,
      ROLE_LABELS[g.role],
      g.portCount,
      g.speedGbps,
      MEDIA_PRESETS[g.mediaType].label,
      g.cableLengthM,
      PEER_LABELS[g.peerType].label,
      g.mtuBytes,
      g.losslessQueues,
      formatKBInt(r.guaranteedBytes),
      formatKBInt(r.headroom.totalHeadroomBytes),
      r.headroom.totalHeadroomCells,
      h64,
      formatKBInt(r.xoffSinglePortBytes),
      formatKBInt(r.xoffTypicalBytes),
      formatKBInt(r.xonBytes),
      formatKBInt(r.xonOffsetBytes),
      formatKBInt(r.ecnKminBytes),
      formatKBInt(r.ecnKmaxBytes),
      r.ecnPmaxPercent,
      r.watchdogDetectMs,
      r.watchdogRestoreMs,
      config.xoffMode === 'dynamic' ? r.dialects.huaweiDynamicIndex : '',
      r.dialects.sonicXoffBytes,
      config.xoffMode === 'dynamic' ? config.dynamicTh : '',
    ]
      .map((cell) => `"${String(cell).replace(/"/g, '""')}"`)
      .join(',');
  });

  // UTF-8 BOM for direct clean opening in Windows Excel
  return '\uFEFF' + [header.join(','), ...rows].join('\n');
}

export function triggerDownload(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
