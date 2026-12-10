import { bytesToCells, formatKBInt } from './format';
import { ROLE_LABELS, TRAFFIC_PROFILES } from './presets';
import type { CalculationResult, PlannerConfig, VendorId } from './types';

export interface GeneratedCliOutput {
  vendor: VendorId;
  title: string;
  filename: string;
  language: 'cli' | 'json';
  configText: string;
  verifyCommands: string;
  rnicChecklist: string;
  verificationSource: string;
  dialectWarning?: string;
}

function getPriorities(config: PlannerConfig): number[] {
  const unique = Array.from(new Set(config.losslessPriorities)).sort((a, b) => a - b);
  return unique.length > 0 ? unique : [3];
}

function buildRnicChecklist(config: PlannerConfig, result: CalculationResult): string {
  const prios = getPriorities(config);
  const primaryPrio = prios[0];
  const pfcMask = Array.from({ length: 8 }, (_, i) => (prios.includes(i) ? '1' : '0')).join(',');
  const firstGroup = result.portGroupResults[0];
  const mtu = firstGroup ? firstGroup.group.mtuBytes : 4200;

  return `# 端网协同核对清单（GPU / 服务器 RNIC 侧，以 NVIDIA ConnectX / DOCA-OFED 为例）
# 1. 确认网卡信任模式为 DSCP（三层 RoCEv2 必选，与交换机 dscp-mapping 对齐）
mlnx_qos -i <ethX> --trust=dscp

# 2. 确认网卡 PFC 掩码仅开启无损优先级（Priority ${prios.join('/')}），严禁对 CNP Priority ${config.cnpPriority} 开 PFC！
mlnx_qos -i <ethX> --pfc=${pfcMask}

# 3. 确认 RoCEv2 业务流 DSCP=${config.roceDscp} (TOS=${config.roceDscp * 4})，CNP 独立走 DSCP=${config.cnpDscp} -> Priority ${config.cnpPriority}
cma_roce_tos -d <mlx5_X> -t ${config.roceDscp * 4}
echo ${config.cnpDscp} > /sys/class/net/<ethX>/ecn/roce_np/cnp_dscp
echo ${config.cnpPriority} > /sys/class/net/<ethX>/ecn/roce_np/cnp_802p_prio

# 4. 确认开启 ECN / DCQCN 响应（RP + NP）
echo 1 > /sys/class/net/<ethX>/ecn/roce_np/enable/${primaryPrio}
echo 1 > /sys/class/net/<ethX>/ecn/roce_rp/enable/${primaryPrio}

# 5. 确认网卡 MTU 与交换机一致（当前规划 MTU=${mtu}B，RoCE 4KB 载荷建议线缆 MTU >= 4200B）
ip link set dev <ethX> mtu ${mtu}`;
}

export function generateVendorCli(
  vendor: VendorId,
  config: PlannerConfig,
  result: CalculationResult,
): GeneratedCliOutput {
  const prios = getPriorities(config);
  const prioStr = prios.join(' ');
  const profileLabel = TRAFFIC_PROFILES[config.trafficProfile].label;
  const rnicChecklist = buildRnicChecklist(config, result);

  if (vendor === 'huawei_ce') {
    const headroomPoolMB = Math.max(
      1,
      Math.ceil(result.budget.allocatedHeadroomPoolBytes / (1024 * 1024)),
    );
    const lines: string[] = [
      `# =========================================================================`,
      `# 华为 CloudEngine (V300R023~R025) RoCEv2 无损接口配置`,
      `# 芯片/机型: ${result.silicon.name} | 场景档位: ${profileLabel}`,
      `# 架构: ${result.silicon.architecture === 'voq_deep' ? 'VOQ 深缓存' : 'Shared-Memory MMU'} | Cell: ${result.silicon.cellSizeBytes}B`,
      `# 核对来源: 实机 CE6885L V300R025C00SPC500 配置 + 华为 CloudEngine ECN 官方指导`,
      `# =========================================================================`,
      `system-view`,
      `#`,
      `# 1. 全局 PFC 优先级与防死锁关停门限（严禁包含 CNP 优先级 ${config.cnpPriority}）`,
      `dcb pfc`,
      ` priority ${prioStr}`,
      ...prios.map((p) => ` priority ${p} turn-off threshold 90`),
      `quit`,
      `#`,
      `# 2. 三层 RoCEv2 DSCP 映射与 Slot 级 Headroom 共享池 & 溢出告警`,
      `dcb pfc dscp-mapping enable slot 1`,
      `qos buffer headroom-pool size ${headroomPoolMB} mbytes slot 1`,
      `qos buffer overrun threshold 80`,
      `qos buffer overrun alarm enable`,
      `#`,
      `# 3. ECN WRED 丢弃模板（注：部分 CE 款型/版本支持 buffer-size bytes 或 cells，上机用 ? 核对单位）`,
    ];

    result.portGroupResults.forEach((res, idx) => {
      const profName = `roce_ecn_g${idx + 1}`;
      const kminKB = formatKBInt(res.ecnKminBytes);
      const kmaxKB = formatKBInt(res.ecnKmaxBytes);
      lines.push(
        `drop-profile ${profName}`,
        ` # [${res.group.name}] ${res.group.speedGbps}G | Kmin=${kminKB}KB (${res.ecnKminDelayUs.toFixed(1)}us), Kmax=${kmaxKB}KB (${res.ecnKmaxDelayUs.toFixed(1)}us), Pmax=${res.ecnPmaxPercent}%`,
        ` color green buffer-size low-limit ${res.ecnKminBytes} high-limit ${res.ecnKmaxBytes} discard-percentage ${res.ecnPmaxPercent}`,
        `quit`,
      );
    });

    lines.push(
      `#`,
      `# 4. 分角色接口无损水线、ECN 绑定、有损队列压制与 DRR 调度`,
    );

    result.portGroupResults.forEach((res, idx) => {
      const g = res.group;
      const profName = `roce_ecn_g${idx + 1}`;
      const ifRange =
        g.interfaceRange?.trim() || `${g.speedGbps}GE1/0/1 to ${g.speedGbps}GE1/0/${g.portCount}`;
      const guarKB = formatKBInt(res.guaranteedBytes);
      const xonOffsetKB = formatKBInt(res.xonOffsetBytes);
      const hdrmKB = formatKBInt(res.headroom.totalHeadroomBytes);
      const xoffStaticKB = formatKBInt(res.xoffTypicalBytes);
      const activePrios = prios.slice(0, g.losslessQueues);
      const weightEach = Math.floor(90 / activePrios.length);

      lines.push(
        `# --- 角色: ${g.name} (${ROLE_LABELS[g.role]} | ${g.portCount}口 × ${g.speedGbps}G | ${g.cableLengthM}m | MTU ${g.mtuBytes}B) ---`,
        `interface range ${ifRange}`,
        ` trust dscp`,
        ` # 压低有损队列 0 动态共享门限，防止普通业务抢占无损共享池`,
        ` qos buffer queue 0 shared-threshold dynamic 1`,
        ` qos drr 0 ${activePrios.join(' ')}`,
        ` qos queue 0 drr weight 10`,
        ...activePrios.map((p) => ` qos queue ${p} drr weight ${weightEach}`),
      );

      for (const p of activePrios) {
        lines.push(` dcb pfc buffer ${p} guaranteed ${guarKB} kbytes`);
        if (config.xoffMode === 'dynamic') {
          lines.push(
            ` dcb pfc buffer ${p} xoff dynamic ${res.dialects.huaweiDynamicIndex} xon offset ${xonOffsetKB} kbytes`,
          );
        } else {
          lines.push(
            ` dcb pfc buffer ${p} xoff static ${xoffStaticKB} kbytes xon offset ${xonOffsetKB} kbytes`,
          );
        }
        lines.push(
          ` dcb pfc buffer ${p} hdrm ${hdrmKB} kbytes`,
          ` qos queue ${p} wred ${profName}`,
          ` qos queue ${p} ecn`,
        );
      }

      lines.push(
        ` dcb pfc enable mode manual`,
        `quit`,
        `#`,
      );
    });

    lines.push(`commit`);

    return {
      vendor,
      title: '华为 CloudEngine (V300R025) CLI',
      filename: 'huawei-ce-roce-pfc.cfg',
      language: 'cli',
      configText: lines.join('\n'),
      verifyCommands: `# 华为 CloudEngine 上机核验命令（对照实机可用缓存与实际生效字节）
display dcb pfc
display dcb pfc buffer interface <接口名>
display qos buffer usage slot 1
display qos buffer headroom-pool slot 1
display drop-profile <模板名>
display qos queue statistics interface <接口名> queue ${prios[0]}`,
      rnicChecklist,
      verificationSource: '已核对：CE6885L V300R025C00SPC500 实机命令 + 华为 CloudEngine ECN 官方文档',
      dialectWarning:
        '注意：不同 CE 硬件款型的 xoff dynamic <档位> 对应底层 α 比例可能相差 1 档，且部分 VRP 版本 drop-profile 单位为 bytes/kbytes/cells，上机刷入前请先用命令补全 ? 确认并执行 display dcb pfc buffer 核对。',
    };
  }

  if (vendor === 'h3c') {
    const headroomPoolCells = bytesToCells(
      result.budget.allocatedHeadroomPoolBytes,
      result.silicon.cellSizeBytes,
    );
    const lines: string[] = [
      `# =========================================================================`,
      `# H3C Comware (V7/V9) RoCEv2 无损网络参考配置`,
      `# 芯片/机型: ${result.silicon.name} | 场景档位: ${profileLabel}`,
      `# 核对来源: H3C 官网 Comware S6850/S9825 RoCEv2 配置指导（不同型号单位存在 cell/kbytes 差异）`,
      `# =========================================================================`,
      `system-view`,
      `# 1. 全局 PFC 死锁检测与共享缓存参考（按芯片 Cell=${result.silicon.cellSizeBytes}B 换算）`,
      `# 参考全局 Headroom 池需求: ${(result.budget.allocatedHeadroomPoolBytes / 1048576).toFixed(2)} MB (约 ${headroomPoolCells} cells)`,
      `priority-flow-control deadlock enable`,
      `priority-flow-control deadlock detect-time 100`,
      `priority-flow-control deadlock recovery-time 200`,
      `#`,
      `# 2. ECN 拥塞避免模板（Comware V7/V9 子版本命令可能为 qos wred queue table 或 qos congestion-avoidance drop-profile）`,
    ];

    result.portGroupResults.forEach((res, idx) => {
      const kminKB = formatKBInt(res.ecnKminBytes);
      const kmaxKB = formatKBInt(res.ecnKmaxBytes);
      const kminCells = bytesToCells(res.ecnKminBytes, result.silicon.cellSizeBytes);
      const kmaxCells = bytesToCells(res.ecnKmaxBytes, result.silicon.cellSizeBytes);
      lines.push(
        `# [${res.group.name}] 推荐 ECN 水线: Kmin=${kminKB}KB (${kminCells} cells), Kmax=${kmaxKB}KB (${kmaxCells} cells), Pmax=${res.ecnPmaxPercent}%, Weight=0`,
        `qos wred queue table roce_ecn_g${idx + 1}`,
        ` queue ${prios[0]} weighting-constant 0`,
        ` queue ${prios[0]} drop-level 0 low-limit ${kminCells} high-limit ${kmaxCells} discard-probability ${res.ecnPmaxPercent}`,
        ` queue ${prios[0]} ecn`,
        `quit`,
      );
    });

    lines.push(`#`, `# 3. 分角色接口 PFC 与 Headroom 配置`);
    result.portGroupResults.forEach((res, idx) => {
      const g = res.group;
      const ifRange =
        g.interfaceRange?.trim() || `${g.speedGbps}GE1/0/1 to 1/0/${g.portCount}`;
      const hdrmKB = formatKBInt(res.headroom.totalHeadroomBytes);
      const hdrmCells = res.headroom.totalHeadroomCells;
      const xonOffsetKB = formatKBInt(res.xonOffsetBytes);
      const activePrios = prios.slice(0, g.losslessQueues);
      lines.push(
        `# --- ${g.name} (${g.portCount}口 × ${g.speedGbps}G, ${g.cableLengthM}m, MTU ${g.mtuBytes}B) ---`,
        `# 参考参数: Headroom=${hdrmKB}KB (${hdrmCells} cells), XON Offset=${xonOffsetKB}KB, Alpha=${result.alphaLabel}`,
        `interface range ${ifRange}`,
        ` jumboframe enable ${g.mtuBytes}`,
        ` qos trust dscp`,
        ` priority-flow-control enable`,
        ` priority-flow-control no-drop dot1p ${activePrios.join(' ')}`,
        ...activePrios.map(
          (p) => ` priority-flow-control dot1p ${p} headroom ${hdrmCells}`,
        ),
        ` qos wred apply roce_ecn_g${idx + 1}`,
        `quit`,
      );
    });

    lines.push(
      `# 提示: 若需调整整机 Buffer 共享比例，请配合 buffer egress cell / buffer apply 下发`,
    );

    return {
      vendor,
      title: 'H3C Comware CLI (参考模板)',
      filename: 'h3c-comware-roce.cfg',
      language: 'cli',
      configText: lines.join('\n'),
      verifyCommands: `# H3C Comware 现网核验命令
display priority-flow-control
display priority-flow-control interface <接口名>
display buffer usage
display qos wred interface <接口名>`,
      rnicChecklist,
      verificationSource: '已核对：H3C 官网 Comware RoCEv2 文档（S6850/S9825 系列）',
      dialectWarning:
        '版本差异提醒：H3C Comware V7 与 V9 以及不同芯片款型对 headroom / WRED 门限单位（cells / kbytes / 百分比）存在语法差异，本模板已同时给出 KB 与 Cell 数，上机请以目标版本 ? 提示为准。',
    };
  }

  if (vendor === 'ruijie') {
    const lines: string[] = [
      `! =========================================================================`,
      `! 锐捷 RGOS (RG-S6980 系列) RoCEv2 无损网络参考配置`,
      `! 芯片/机型: ${result.silicon.name} | 场景档位: ${profileLabel}`,
      `! 核对来源: 锐捷官网 RGOS 智算 RoCEv2 配置指导（部分机型支持 roce-fabric 宏命令）`,
      `! =========================================================================`,
      `configure terminal`,
      `!`,
      `! 1. 全局开启 WRED 拥塞避免与 PFC 死锁检测`,
      `queueing wred`,
      ...prios.map((p) => `priority-flow-control deadlock cos ${p} interval 10`),
      `!`,
    ];

    result.portGroupResults.forEach((res) => {
      const g = res.group;
      const kminKB = formatKBInt(res.ecnKminBytes);
      const kmaxKB = formatKBInt(res.ecnKmaxBytes);
      const hdrmKB = formatKBInt(res.headroom.totalHeadroomBytes);
      const hdrmCells = res.headroom.totalHeadroomCells;
      const xonOffsetKB = formatKBInt(res.xonOffsetBytes);
      const ifRange = g.interfaceRange?.trim() || `FourHundredGigabitEthernet 0/1-${g.portCount}`;
      lines.push(
        `! --- ${g.name} (${g.portCount}口 × ${g.speedGbps}G, ${g.cableLengthM}m, MTU ${g.mtuBytes}B) ---`,
        `! 计算推荐值: Headroom=${hdrmKB}KB (${hdrmCells} cells), XON Offset=${xonOffsetKB}KB, Alpha=${result.alphaLabel}`,
        `! 计算推荐 ECN: Kmin=${kminKB}KB, Kmax=${kmaxKB}KB, Pmax=${res.ecnPmaxPercent}%, Weight=0`,
        `interface range ${ifRange}`,
        ` mtu ${g.mtuBytes}`,
        ` priority-flow-control on`,
        ...prios
          .slice(0, g.losslessQueues)
          .map((p) => ` priority-flow-control priority ${p} no-drop`),
        ` priority-flow-control deadlock precision high`,
        ` qos queue ${prios[0]} ecn`,
        `exit`,
      );
    });

    lines.push(
      `! 提示: 锐捷 RGOS 12.x 智算款型的底层 Pool/Headroom/WRED 阈值模板命令因芯片而异`,
      `! 请结合本机 roce-fabric ? 或 priority-flow-control poolID / qos wred 模板命令填入上方计算值`,
    );

    return {
      vendor,
      title: '锐捷 RGOS CLI (参考模板)',
      filename: 'ruijie-rgos-roce.cfg',
      language: 'cli',
      configText: lines.join('\n'),
      verifyCommands: `! 锐捷 RGOS 现网核验命令
show priority-flow-control interface <接口名>
show qos interface <接口名> buffer
show queueing wred`,
      rnicChecklist,
      verificationSource: '已核对：锐捷官网 RGOS S6980 系列文档（基础 PFC/ECN/死锁语法）',
      dialectWarning:
        '版本差异提醒：锐捷 RGOS 不同软件基线（RGOS 11.x/12.x）在底层 Headroom 与 WRED 字节阈值子命令上差异较大，本输出已保留官网核对过的核心命令，并将精确计算出的 KB/Cells 数值标注于注释中供按本机命令补全填入。',
    };
  }

  if (vendor === 'sonic_bcm' || vendor === 'sonic_mlnx') {
    const isMlnx = vendor === 'sonic_mlnx';
    const bufferPools: Record<string, Record<string, string>> = {
      ingress_lossless_pool: {
        mode: 'dynamic',
        size: String(Math.round(result.budget.perPipeRemainingSharedBytes)),
        type: 'ingress',
        xoff: String(Math.round(result.budget.allocatedHeadroomPoolBytes / result.budget.mmuPipes)),
      },
      egress_lossless_pool: {
        mode: 'dynamic',
        size: String(Math.round(result.budget.perPipeRemainingSharedBytes)),
        type: 'egress',
      },
    };

    const bufferProfiles: Record<string, Record<string, string>> = {};
    const wredProfiles: Record<string, Record<string, string>> = {};
    const pfcWd: Record<string, Record<string, string>> = {};

    result.portGroupResults.forEach((res, idx) => {
      const pgName = `pg_lossless_g${idx + 1}_${res.group.speedGbps}g_${res.group.cableLengthM}m`;
      const wredName = `AZURE_LOSSLESS_G${idx + 1}`;
      bufferProfiles[pgName] = {
        dynamic_th: String(res.dialects.sonicDynamicTh),
        pool: 'ingress_lossless_pool',
        size: String(isMlnx ? res.dialects.sonicMlnxSizeBytes : res.dialects.sonicBcmSizeBytes),
        xoff: String(res.dialects.sonicXoffBytes),
        xon: String(res.dialects.sonicXonBytes),
        ...(isMlnx ? {} : { xon_offset: String(res.dialects.sonicXonOffsetBytes) }),
      };

      wredProfiles[wredName] = {
        ecn: 'ecn_all',
        green_drop_probability: String(res.ecnPmaxPercent),
        green_max_threshold: String(res.ecnKmaxBytes),
        green_min_threshold: String(res.ecnKminBytes),
        wred_green_enable: 'true',
      };

      pfcWd[`GROUP_${idx + 1}_REF`] = {
        action: 'drop',
        detection_time: String(res.watchdogDetectMs),
        restoration_time: String(res.watchdogRestoreMs),
      };
    });

    const jsonDoc = {
      _meta: {
        generator: 'RoCEv2 Watermark Planner',
        silicon: result.silicon.name,
        profile: profileLabel,
        schema: 'sonic-net/sonic-swss swss-schema.md',
        note: isMlnx
          ? 'SONiC Mellanox 规范: size = xon + xoff，其中 xoff 为 Headroom 字节数，触发水线由 dynamic_th 动态计算'
          : 'SONiC Broadcom 规范: xoff 为 Headroom 字节数，size 为 PG Guaranteed，触发水线由 dynamic_th 动态计算',
      },
      BUFFER_POOL: bufferPools,
      BUFFER_PROFILE: bufferProfiles,
      WRED_PROFILE: wredProfiles,
      PFC_WD: pfcWd,
    };

    return {
      vendor,
      title: isMlnx ? 'SONiC (NVIDIA/Mellanox) CONFIG_DB JSON' : 'SONiC (Broadcom) CONFIG_DB JSON',
      filename: isMlnx ? 'sonic-mlnx-buffers.json' : 'sonic-bcm-buffers.json',
      language: 'json',
      configText: JSON.stringify(jsonDoc, null, 2),
      verifyCommands: `# SONiC 上机核验命令
show buffer configuration
show buffer information
show pfc priority
show pfc counters
show pfcwd config
show ecn`,
      rnicChecklist,
      verificationSource: '已核对：SONiC 官方 sonic-swss/doc/swss-schema.md 字段规范',
      dialectWarning:
        '重点防坑：在 SONiC BUFFER_PROFILE 中，xoff 字段 = Headroom 字节数（并非 XOFF 触发水线！），真正的触发水线由 dynamic_th (α = 2^dynamic_th) 决定；Mellanox 平台严格要求 size = xon + xoff。',
    };
  }

  if (vendor === 'nvidia_cumulus') {
    const lines: string[] = [
      `# =========================================================================`,
      `# NVIDIA Cumulus Linux (NVUE) RoCEv2 无损配置`,
      `# 芯片/机型: ${result.silicon.name} | 场景档位: ${profileLabel}`,
      `# 核对来源: docs.nvidia.com Cumulus Linux NVUE RoCE 官方文档`,
      `# =========================================================================`,
      `# 1. 一键开启无损 RoCE 宏（自动映射 Priority 3=RoCE 数据开启 PFC+ECN，Priority 6=CNP 严禁 PFC）`,
      `nv set qos roce mode lossless`,
      `#`,
      `# 2. 按端口组微调接口 MTU 与 ECN 绝对字节阈值`,
    ];

    result.portGroupResults.forEach((res) => {
      const g = res.group;
      const ifRange = g.interfaceRange?.trim() || `swp1-${g.portCount}`;
      lines.push(
        `# --- ${g.name} (${g.portCount}口 × ${g.speedGbps}G | ${g.cableLengthM}m | MTU ${g.mtuBytes}B) ---`,
        `# 物理计算参考: Headroom=${res.headroom.totalHeadroomBytes}B (${res.headroom.totalHeadroomCells} cells @ ${result.silicon.cellSizeBytes}B), XON Offset=${res.xonOffsetBytes}B`,
        `nv set interface ${ifRange} link mtu ${g.mtuBytes}`,
        `nv set interface ${ifRange} qos traffic-class ${prios[0]} congestion-control ecn`,
        `nv set interface ${ifRange} qos traffic-class ${prios[0]} minimum-absolute ${res.ecnKminBytes}`,
        `nv set interface ${ifRange} qos traffic-class ${prios[0]} maximum-absolute ${res.ecnKmaxBytes}`,
      );
    });
    lines.push(
      `# 提示: 若光纤超过默认 100m 需手动调整线长/Headroom 缓冲，请在 nv set qos pfc 下按当前 Cumulus 5.x 版本调整 cable-length / port-buffer`,
      `nv config apply`,
    );

    return {
      vendor,
      title: 'NVIDIA Cumulus Linux (NVUE)',
      filename: 'cumulus-nvue-roce.sh',
      language: 'cli',
      configText: lines.join('\n'),
      verifyCommands: `# NVIDIA Cumulus NVUE 核验命令
nv show qos roce
nv show interface <swpX> qos congestion-control
nv show interface <swpX> qos pfc
nv show interface <swpX> qos roce status
nv show interface <swpX> qos roce counters`,
      rnicChecklist,
      verificationSource: '已核对：NVIDIA 官方 docs.nvidia.com Cumulus Linux NVUE RoCE 指南',
      dialectWarning:
        '提示：Cumulus NVUE 执行 nv set qos roce mode lossless 会自动分配 Spectrum 芯片无损缓冲与 Priority 3(RoCE)/Priority 6(CNP) 队列，长距光纤(>100m)需额外核对线长缓冲配置。',
    };
  }

  // Arista EOS (official syntax verified against arista.com docs)
  const lines: string[] = [
    `! =========================================================================`,
    `! Arista EOS RoCEv2 无损网络配置 (${result.silicon.architecture === 'voq_deep' ? 'VOQ 深缓存 / Jericho' : 'Shared-Memory / Trident·Tomahawk'})`,
    `! 芯片/机型: ${result.silicon.name} | 场景档位: ${profileLabel}`,
    `! 核对来源: arista.com EOS QoS / PFC / ECN 官方配置指南`,
    `! =========================================================================`,
    `qos map traffic-class ${prios[0]} to dscp ${config.roceDscp}`,
    `qos map traffic-class ${config.cnpPriority} to dscp ${config.cnpDscp}`,
    `priority-flow-control watchdog default timeout 0.1`,
    `priority-flow-control watchdog default recovery-time 0.2`,
    `!`,
  ];

  if (result.silicon.architecture === 'shared_mmu' && result.portGroupResults[0]) {
    const refHdrm = result.portGroupResults[0].headroom.totalHeadroomBytes;
    lines.push(
      `! Broadcom 浅缓存平台 MMU Headroom 通过 platform mmu queue profile 下发（按实际芯片系列 trident/tomahawk 核对）：`,
      `! platform trident mmu queue profile ROCE_PFC ingress threshold ${result.alpha} ingress headroom ${refHdrm}`,
      `!`,
    );
  }

  result.portGroupResults.forEach((res) => {
    const g = res.group;
    const ifRange = g.interfaceRange?.trim() || `Ethernet1-${g.portCount}`;
    const hdrmKB = formatKBInt(res.headroom.totalHeadroomBytes);
    const kminKB = formatKBInt(res.ecnKminBytes);
    const kmaxKB = formatKBInt(res.ecnKmaxBytes);
    const kminSegs = bytesToCells(res.ecnKminBytes, result.silicon.cellSizeBytes);
    const kmaxSegs = bytesToCells(res.ecnKmaxBytes, result.silicon.cellSizeBytes);
    const xonOffsetKB = formatKBInt(res.xonOffsetBytes);
    lines.push(
      `! --- ${g.name} (${g.portCount}口 × ${g.speedGbps}G | ${g.cableLengthM}m | MTU ${g.mtuBytes}B) ---`,
      `! 参考物理值: Headroom=${hdrmKB}KB (${res.headroom.totalHeadroomCells} cells), XON Offset=${xonOffsetKB}KB, Alpha=${result.alphaLabel}`,
      `! 若目标 EOS 平台 ECN 单位为 segments (1 segment = ${result.silicon.cellSizeBytes}B): min=${kminSegs} segments, max=${kmaxSegs} segments`,
      `interface ${ifRange}`,
      ` mtu ${g.mtuBytes}`,
      ` qos trust dscp`,
      ` priority-flow-control mode on`,
      ...prios.slice(0, g.losslessQueues).map((p) => ` priority-flow-control priority ${p} no-drop`),
      ` uc-tx-queue ${prios[0]}`,
      `  random-detect ecn minimum-threshold ${kminKB} kbytes maximum-threshold ${kmaxKB} kbytes max-mark-probability ${res.ecnPmaxPercent} weight 0`,
      ` exit`,
      `exit`,
    );
  });

  return {
    vendor,
    title: 'Arista EOS CLI',
    filename: 'arista-eos-roce.cfg',
    language: 'cli',
    configText: lines.join('\n'),
    verifyCommands: `! Arista EOS 现网核验命令
show priority-flow-control
show priority-flow-control status
show qos interfaces <EthernetX>
show queue-monitor length`,
    rnicChecklist,
    verificationSource: '已核对：Arista 官方 EOS PFC / uc-tx-queue ECN 文档',
    dialectWarning:
      '提示：Arista EOS 的 Headroom 不在 interface 视图下直接配置，而是在 platform <asic> mmu queue profile 中配置；另外部分 Broadcom 平台 random-detect ecn 单位为 segments（已同步折算在注释中）。',
  };
}
