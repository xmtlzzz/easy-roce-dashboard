import { calculateRocePlan, createDefaultConfig } from './calculator';
import { formatKBInt } from './format';
import type { DiagnosticItem, LinkSpeedGbps, PlannerConfig, PortGroupInput } from './types';

export interface ParsedInterfacePfc {
  name: string;
  speedGbps: LinkSpeedGbps;
  ethTrunk?: string;
  description?: string;
  pfcEnabled: boolean;
  hasLossyQueue0Cap: boolean;
  hasDrr: boolean;
  hasEcnDropProfile: boolean;
  isPeerLinkMember: boolean;
  queues: {
    queueId: number;
    guaranteedKB?: number;
    xoffMode?: 'dynamic' | 'static';
    xoffValue?: number;
    xonOffsetKB?: number;
    hdrmKB?: number;
  }[];
}

export interface ConfigAuditResult {
  sysname: string;
  softwareVersion: string;
  inferredModel: string;
  globalPriorities: number[];
  turnOffThresholds: Record<number, number>;
  dscpMappingEnabled: boolean;
  headroomPoolMB: number | null;
  overrunThresholdPct: number | null;
  customDropProfiles: string[];
  hasMlag: boolean;
  peerLinkTrunk: string | null;
  interfaces: ParsedInterfacePfc[];
  pfcEnabledInterfaces: ParsedInterfacePfc[];
  summary: {
    pfcPortCount: number;
    totalQueueInstances: number;
    nominalHeadroomMB: number;
    poolOversubscription: number | null;
    simulated48PortHeadroomMB: number | null;
    maxConfiguredHdrmKB: number;
    minConfiguredXonOffsetKB: number | null;
    minConfiguredGuaranteedKB: number | null;
  };
  findings: DiagnosticItem[];
  suggestedPlannerConfig: PlannerConfig | null;
}

export const SAMPLE_HUAWEI_CE6885L_CONFIG = `!Software Version V300R025C00SPC500
!Device Type: CE6885L-48YS8CQ (脱敏示例模板)
#
sysname Sample_Leaf_CE6885L
#
dfs-group 1
 priority 150
#
dcb pfc
 priority 3 4
 priority 3 turn-off threshold 90
 priority 4 turn-off threshold 90
#
drop-profile default
#
dcb pfc dscp-mapping enable slot 1
qos buffer headroom-pool size 6 mbytes slot 1
qos buffer overrun threshold 80
qos buffer overrun alarm enable
#
interface Eth-Trunk0
 description Conn_To_Peer_CE6885L_PeerLink
 peer-link 1
#
interface Eth-Trunk1
 description Conn_To_AI_Server1
 mode lacp-static
 dfs-group 1 m-lag 1
#
interface Eth-Trunk3
 description Conn_To_EDS_Internal_Port1
 mode lacp-static
 dfs-group 1 m-lag 3
#
interface Eth-Trunk4
 description Conn_To_EDS_Internal_Port2
 mode lacp-static
 dfs-group 1 m-lag 4
#
interface Eth-Trunk5
 description Conn_To_EDS_Internal_Port3
 mode lacp-static
 dfs-group 1 m-lag 5
#
interface Eth-Trunk6
 description Conn_To_EDS_Internal_Port4
 mode lacp-static
 dfs-group 1 m-lag 6
#
interface 25GE1/0/1
 eth-trunk 1
 device transceiver 25GBASE-FIBER
#
interface 25GE1/0/3
 eth-trunk 3
 qos buffer queue 0 shared-threshold dynamic 1
 qos drr 0 3 to 4
 qos queue 0 drr weight 10
 qos queue 3 drr weight 45
 qos queue 4 drr weight 45
 dcb pfc buffer 3 guaranteed 5 kbytes
 dcb pfc buffer 3 xoff dynamic 4 xon offset 6 kbytes
 dcb pfc buffer 3 hdrm 512 kbytes
 dcb pfc buffer 4 guaranteed 5 kbytes
 dcb pfc buffer 4 xoff dynamic 4 xon offset 6 kbytes
 dcb pfc buffer 4 hdrm 512 kbytes
 dcb pfc enable mode manual
 device transceiver 25GBASE-FIBER
#
interface 25GE1/0/4
 eth-trunk 4
 qos buffer queue 0 shared-threshold dynamic 1
 qos drr 0 3 to 4
 qos queue 0 drr weight 10
 qos queue 3 drr weight 45
 qos queue 4 drr weight 45
 dcb pfc buffer 3 guaranteed 5 kbytes
 dcb pfc buffer 3 xoff dynamic 4 xon offset 6 kbytes
 dcb pfc buffer 3 hdrm 512 kbytes
 dcb pfc buffer 4 guaranteed 5 kbytes
 dcb pfc buffer 4 xoff dynamic 4 xon offset 6 kbytes
 dcb pfc buffer 4 hdrm 512 kbytes
 dcb pfc enable mode manual
 device transceiver 25GBASE-FIBER
#
interface 25GE1/0/5
 eth-trunk 5
 qos buffer queue 0 shared-threshold dynamic 1
 qos drr 0 3 to 4
 qos queue 0 drr weight 10
 qos queue 3 drr weight 45
 qos queue 4 drr weight 45
 dcb pfc buffer 3 guaranteed 5 kbytes
 dcb pfc buffer 3 xoff dynamic 4 xon offset 6 kbytes
 dcb pfc buffer 3 hdrm 512 kbytes
 dcb pfc buffer 4 guaranteed 5 kbytes
 dcb pfc buffer 4 xoff dynamic 4 xon offset 6 kbytes
 dcb pfc buffer 4 hdrm 512 kbytes
 dcb pfc enable mode manual
 device transceiver 25GBASE-FIBER
#
interface 25GE1/0/6
 eth-trunk 6
 qos buffer queue 0 shared-threshold dynamic 1
 qos drr 0 3 to 4
 qos queue 0 drr weight 10
 qos queue 3 drr weight 45
 qos queue 4 drr weight 45
 dcb pfc buffer 3 guaranteed 5 kbytes
 dcb pfc buffer 3 xoff dynamic 4 xon offset 6 kbytes
 dcb pfc buffer 3 hdrm 512 kbytes
 dcb pfc buffer 4 guaranteed 5 kbytes
 dcb pfc buffer 4 xoff dynamic 4 xon offset 6 kbytes
 dcb pfc buffer 4 hdrm 512 kbytes
 dcb pfc enable mode manual
 device transceiver 25GBASE-FIBER
#
interface 100GE1/0/1
 eth-trunk 0
 device transceiver 100GBASE-COPPER
#
interface 100GE1/0/2
 eth-trunk 0
 device transceiver 100GBASE-COPPER
#`;

function parseSpeedFromInterfaceName(ifName: string): LinkSpeedGbps {
  const upper = ifName.toUpperCase();
  if (upper.startsWith('800GE')) return 800;
  if (upper.startsWith('400GE')) return 400;
  if (upper.startsWith('200GE')) return 200;
  if (upper.startsWith('100GE')) return 100;
  if (upper.startsWith('50GE')) return 50;
  return 25;
}

export function auditHuaweiConfig(
  rawText: string,
  assumedMtuBytes = 4200,
  assumedCableLengthM = 30,
  targetScenario: 'ai_training' | 'storage' = 'ai_training',
): ConfigAuditResult {
  const lines = rawText.split(/\r?\n/);

  let sysname = '未识别设备';
  let softwareVersion = '未知版本';
  let explicitModel = '';
  const globalPriorities: number[] = [];
  const turnOffThresholds: Record<number, number> = {};
  let dscpMappingEnabled = false;
  let headroomPoolMB: number | null = null;
  let overrunThresholdPct: number | null = null;
  const customDropProfiles: string[] = [];
  let hasMlag = false;
  let peerLinkTrunk: string | null = null;

  const trunkDescriptions: Record<string, string> = {};
  const interfaces: ParsedInterfacePfc[] = [];

  let currentBlock: 'none' | 'dcb_pfc' | 'interface' | 'drop_profile' = 'none';
  let currentTrunkId: string | null = null;
  let currentIf: ParsedInterfacePfc | null = null;

  const flushInterface = () => {
    if (currentIf) {
      interfaces.push(currentIf);
      currentIf = null;
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // Metadata extraction
    const verMatch = trimmed.match(/Software Version\s+(\S+)/i);
    if (verMatch) softwareVersion = verMatch[1];

    const devMatch = trimmed.match(/Device Type\s*:\s*(\S+)/i);
    if (devMatch) explicitModel = devMatch[1];

    if (trimmed.startsWith('sysname ')) {
      sysname = trimmed.replace(/^sysname\s+/i, '').trim();
      continue;
    }

    if (trimmed.startsWith('dfs-group ')) {
      hasMlag = true;
      continue;
    }

    if (trimmed === '#' || trimmed === 'return') {
      flushInterface();
      currentBlock = 'none';
      currentTrunkId = null;
      continue;
    }

    if (/^dcb pfc dscp-mapping enable/i.test(trimmed)) {
      dscpMappingEnabled = true;
      continue;
    }

    const poolMatch = trimmed.match(/qos buffer headroom-pool size\s+(\d+(?:\.\d+)?)\s*(mbytes|kbytes)/i);
    if (poolMatch) {
      const val = parseFloat(poolMatch[1]);
      headroomPoolMB = poolMatch[2].toLowerCase() === 'mbytes' ? val : val / 1024;
      continue;
    }

    const overrunMatch = trimmed.match(/qos buffer overrun threshold\s+(\d+)/i);
    if (overrunMatch) {
      overrunThresholdPct = parseInt(overrunMatch[1], 10);
      continue;
    }

    if (trimmed === 'dcb pfc') {
      flushInterface();
      currentBlock = 'dcb_pfc';
      continue;
    }

    const dropMatch = trimmed.match(/^drop-profile\s+(\S+)/i);
    if (dropMatch) {
      flushInterface();
      currentBlock = 'drop_profile';
      if (dropMatch[1].toLowerCase() !== 'default') {
        customDropProfiles.push(dropMatch[1]);
      }
      continue;
    }

    const ifMatch = trimmed.match(/^interface\s+(\S+)/i);
    if (ifMatch) {
      flushInterface();
      const ifName = ifMatch[1];
      if (/^Eth-Trunk(\d+)/i.test(ifName)) {
        currentBlock = 'interface';
        currentTrunkId = ifName.match(/^Eth-Trunk(\d+)/i)![1];
        currentIf = null;
      } else if (/^(?:25GE|50GE|100GE|200GE|400GE|800GE)/i.test(ifName)) {
        currentBlock = 'interface';
        currentTrunkId = null;
        currentIf = {
          name: ifName,
          speedGbps: parseSpeedFromInterfaceName(ifName),
          pfcEnabled: false,
          hasLossyQueue0Cap: false,
          hasDrr: false,
          hasEcnDropProfile: false,
          isPeerLinkMember: false,
          queues: [],
        };
      } else {
        currentBlock = 'none';
        currentTrunkId = null;
      }
      continue;
    }

    // Inside blocks
    if (currentBlock === 'dcb_pfc') {
      const turnOffMatch = trimmed.match(/^priority\s+(\d+)\s+turn-off\s+threshold\s+(\d+)/i);
      if (turnOffMatch) {
        turnOffThresholds[parseInt(turnOffMatch[1], 10)] = parseInt(turnOffMatch[2], 10);
        continue;
      }
      const prioListMatch = trimmed.match(/^priority\s+([\d\s]+)$/i);
      if (prioListMatch) {
        for (const tok of prioListMatch[1].trim().split(/\s+/)) {
          const p = parseInt(tok, 10);
          if (!Number.isNaN(p) && !globalPriorities.includes(p)) globalPriorities.push(p);
        }
      }
      continue;
    }

    if (currentBlock === 'interface' && currentTrunkId !== null) {
      if (trimmed.startsWith('description ')) {
        trunkDescriptions[currentTrunkId] = trimmed.replace(/^description\s+/i, '').trim();
      }
      if (/^peer-link\s+/i.test(trimmed)) {
        peerLinkTrunk = currentTrunkId;
        hasMlag = true;
      }
      continue;
    }

    if (currentBlock === 'interface' && currentIf) {
      if (trimmed.startsWith('description ')) {
        currentIf.description = trimmed.replace(/^description\s+/i, '').trim();
      }
      const etMatch = trimmed.match(/^eth-trunk\s+(\d+)/i);
      if (etMatch) {
        currentIf.ethTrunk = etMatch[1];
      }
      if (/^dcb pfc enable/i.test(trimmed)) {
        currentIf.pfcEnabled = true;
      }
      if (/^qos buffer queue 0 shared-threshold dynamic/i.test(trimmed)) {
        currentIf.hasLossyQueue0Cap = true;
      }
      if (/^qos drr\s+/i.test(trimmed)) {
        currentIf.hasDrr = true;
      }
      if (/drop-profile\s+(?!default\b)\S+/i.test(trimmed) || /\becn\b/i.test(trimmed)) {
        currentIf.hasEcnDropProfile = true;
      }

      const bufMatch = trimmed.match(/^dcb pfc buffer\s+(\d+)\s+(.+)$/i);
      if (bufMatch) {
        const qid = parseInt(bufMatch[1], 10);
        const rest = bufMatch[2];
        let qEntry = currentIf.queues.find((q) => q.queueId === qid);
        if (!qEntry) {
          qEntry = { queueId: qid };
          currentIf.queues.push(qEntry);
        }
        const guarM = rest.match(/guaranteed\s+(\d+)\s*kbytes/i);
        if (guarM) qEntry.guaranteedKB = parseInt(guarM[1], 10);

        const xoffDynM = rest.match(/xoff\s+dynamic\s+(\d+)/i);
        if (xoffDynM) {
          qEntry.xoffMode = 'dynamic';
          qEntry.xoffValue = parseInt(xoffDynM[1], 10);
        }
        const xoffStatM = rest.match(/xoff\s+static\s+(\d+)\s*kbytes/i);
        if (xoffStatM) {
          qEntry.xoffMode = 'static';
          qEntry.xoffValue = parseInt(xoffStatM[1], 10);
        }
        const xonOffM = rest.match(/xon\s+offset\s+(\d+)\s*kbytes/i);
        if (xonOffM) qEntry.xonOffsetKB = parseInt(xonOffM[1], 10);

        const hdrmM = rest.match(/hdrm\s+(\d+)\s*kbytes/i);
        if (hdrmM) qEntry.hdrmKB = parseInt(hdrmM[1], 10);
      }
    }
  }
  flushInterface();

  // Enrich interfaces with Eth-Trunk descriptions & Peer-Link marker
  for (const iface of interfaces) {
    if (iface.ethTrunk) {
      if (!iface.description && trunkDescriptions[iface.ethTrunk]) {
        iface.description = trunkDescriptions[iface.ethTrunk];
      }
      if (peerLinkTrunk !== null && iface.ethTrunk === peerLinkTrunk) {
        iface.isPeerLinkMember = true;
      }
    }
  }

  // Infer device model
  const has400G = interfaces.some((i) => i.speedGbps === 400);
  const has25G = interfaces.some((i) => i.speedGbps === 25);
  const inferredModel =
    explicitModel ||
    (sysname.toUpperCase().includes('CE6885')
      ? 'CE6885L-48YS8CQ'
      : has400G
        ? 'CloudEngine 400G 系列 (如 CE9860)'
        : has25G
          ? 'CE6885L-48YS8CQ (推断)'
          : 'Huawei CloudEngine');

  const pfcEnabledInterfaces = interfaces.filter((i) => i.pfcEnabled || i.queues.length > 0);
  let totalQueueInstances = 0;
  let nominalHeadroomKB = 0;
  let maxConfiguredHdrmKB = 0;
  let minConfiguredXonOffsetKB: number | null = null;
  let minConfiguredGuaranteedKB: number | null = null;

  for (const iface of pfcEnabledInterfaces) {
    const qs: ParsedInterfacePfc['queues'] =
      iface.queues.length > 0
        ? iface.queues
        : globalPriorities.map((q) => ({ queueId: q }));
    for (const q of qs) {
      totalQueueInstances += 1;
      if (q.hdrmKB !== undefined) {
        nominalHeadroomKB += q.hdrmKB;
        maxConfiguredHdrmKB = Math.max(maxConfiguredHdrmKB, q.hdrmKB);
      }
      if (q.xonOffsetKB !== undefined) {
        minConfiguredXonOffsetKB =
          minConfiguredXonOffsetKB === null
            ? q.xonOffsetKB
            : Math.min(minConfiguredXonOffsetKB, q.xonOffsetKB);
      }
      if (q.guaranteedKB !== undefined) {
        minConfiguredGuaranteedKB =
          minConfiguredGuaranteedKB === null
            ? q.guaranteedKB
            : Math.min(minConfiguredGuaranteedKB, q.guaranteedKB);
      }
    }
  }

  const nominalHeadroomMB = nominalHeadroomKB / 1024;
  const poolOversubscription =
    headroomPoolMB && headroomPoolMB > 0 && nominalHeadroomMB > 0
      ? nominalHeadroomMB / headroomPoolMB
      : null;

  const avgHdrmPerPortKB =
    pfcEnabledInterfaces.length > 0 ? nominalHeadroomKB / pfcEnabledInterfaces.length : 0;
  const simulated48PortHeadroomMB =
    avgHdrmPerPortKB > 0 ? (avgHdrmPerPortKB * 48) / 1024 : null;

  // Build Findings
  const findings: DiagnosticItem[] = [];

  if (pfcEnabledInterfaces.length === 0) {
    findings.push({
      id: 'audit-no-pfc',
      severity: 'warning',
      category: 'topology',
      title: '未检测到任何开启 PFC 的物理接口',
      detail: '配置文本中未识别到包含 dcb pfc enable 或 dcb pfc buffer 的接口段。',
      fix: '请确认已粘贴完整的华为 CloudEngine display current-configuration 内容。',
    });
  } else {
    // 1. Headroom Pool Budget Check
    if (headroomPoolMB !== null) {
      if (nominalHeadroomMB > headroomPoolMB * 3) {
        findings.push({
          id: 'audit-pool-critical',
          severity: 'error',
          category: 'budget',
          title: `Headroom 池严重超分（名义 ${nominalHeadroomMB.toFixed(2)} MB vs 池 ${headroomPoolMB} MB，超分 ${poolOversubscription?.toFixed(1)}:1）`,
          detail: `当前 ${pfcEnabledInterfaces.length} 个口共 ${totalQueueInstances} 个无损队列实例，一旦发生多口并发反压极易击穿 Headroom Pool 丢包。`,
          fix: `按物理在途需求下调单口 hdrm，或调大 qos buffer headroom-pool size，并精简多余无损队列。`,
        });
      } else if (nominalHeadroomMB > headroomPoolMB) {
        findings.push({
          id: 'audit-pool-oversub',
          severity: 'warning',
          category: 'budget',
          title: `Headroom 池处于超分状态（名义 ${nominalHeadroomMB.toFixed(2)} MB vs 池 ${headroomPoolMB} MB，${poolOversubscription?.toFixed(2)}:1）`,
          detail: `共享池超分在 2:1 以内尚可接受，需结合业务最大同时拥塞口数评估风险。`,
          fix: `如按物理计算单口不需要这么大 hdrm，建议缩减单口 hdrm 释放安全余量。`,
        });
      } else {
        findings.push({
          id: 'audit-pool-ok',
          severity: 'pass',
          category: 'budget',
          title: `当前 Headroom 池账本充裕（已配 ${nominalHeadroomMB.toFixed(2)} MB ≤ 池 ${headroomPoolMB} MB）`,
          detail: `当前仅 ${pfcEnabledInterfaces.length} 个端口启用 PFC，尚未触发超分。${
            simulated48PortHeadroomMB && simulated48PortHeadroomMB > headroomPoolMB * 2
              ? `【扩容预警】但若将当前单口模板 (${Math.round(avgHdrmPerPortKB)} KB/口) 直接扩展到 48 口满配，名义 Headroom 将飙升至 ${simulated48PortHeadroomMB.toFixed(1)} MB（相对 ${headroomPoolMB} MB 池超分 ${(simulated48PortHeadroomMB / headroomPoolMB).toFixed(1)}:1）！`
              : ''
          }`,
          fix: '后续新增无损端口时，务必按实际端口速率和线长重新核算单口 hdrm，避免直接套用 512KB 固定大模板导致爆池。',
        });
      }
    } else {
      findings.push({
        id: 'audit-pool-missing',
        severity: 'info',
        category: 'budget',
        title: '未显式配置全局 qos buffer headroom-pool size',
        detail: `已检测到 ${pfcEnabledInterfaces.length} 个口名义 Headroom 合计 ${nominalHeadroomMB.toFixed(2)} MB，设备将使用默认 Headroom Pool 大小。`,
        fix: `建议显式规划并配置 qos buffer headroom-pool size <N> mbytes slot 1，同时上机用 display qos buffer headroom-pool 核实。`,
      });
    }

    // 2. Compare configured hdrm vs physics requirement for primary speed
    const primarySpeed = pfcEnabledInterfaces[0].speedGbps;
    const probeCfg = createDefaultConfig(
      inferredModel.includes('6885') ? 'huawei_ce6885l_48ys8cq' : 'huawei_ce9860_4c',
    );
    probeCfg.portGroups = [
      {
        id: 'probe',
        name: '探针口',
        role: 'leaf_downlink_nic',
        portCount: pfcEnabledInterfaces.length,
        speedGbps: primarySpeed,
        mediaType: 'sr_dr_fr_dsp',
        cableLengthM: assumedCableLengthM,
        peerType: 'rnic',
        mtuBytes: assumedMtuBytes,
        losslessQueues: Math.max(1, globalPriorities.length),
      },
    ];
    const probeRes = calculateRocePlan(probeCfg).portGroupResults[0];
    const physHdrmKB = formatKBInt(probeRes.headroom.totalHeadroomBytes);
    const phys64bKB =
      probeRes.profileComparisons.find((c) => c.profileId === 'tester_64b')?.headroomKB ??
      physHdrmKB * 2;

    if (maxConfiguredHdrmKB > 0) {
      if (maxConfiguredHdrmKB < physHdrmKB) {
        findings.push({
          id: 'audit-hdrm-low',
          severity: 'error',
          category: 'headroom',
          title: `单口 hdrm (${maxConfiguredHdrmKB} KB) 低于物理在途需求 (${physHdrmKB} KB)`,
          detail: `在 ${primarySpeed}G / ${assumedCableLengthM}m 光纤 / MTU ${assumedMtuBytes}B 条件下，PFC 触发后在途字节需要至少 ${physHdrmKB} KB，当前配置存在溢出丢包风险。`,
          fix: `将单口 hdrm 上调至至少 ${physHdrmKB} KB（若需过 64B 仪表验收则需 ${phys64bKB} KB）。`,
        });
      } else if (maxConfiguredHdrmKB > phys64bKB * 2.5) {
        findings.push({
          id: 'audit-hdrm-overkill',
          severity: 'info',
          category: 'headroom',
          title: `单口 hdrm (${maxConfiguredHdrmKB} KB) 显著高于 ${primarySpeed}G 物理需求（AI 训练仅需 ~${physHdrmKB} KB，64B 验收 ~${phys64bKB} KB）`,
          detail: `当前端口数少时不会暴露问题，但若后续整机扩容端口数，过大的单口 hdrm 会迅速榨干 Headroom Pool。`,
          fix: `端口扩密时可将 ${primarySpeed}G 口单队列 hdrm 收敛至 ${Math.max(physHdrmKB, 64)}–${Math.max(phys64bKB, 128)} KB，留出更多共享缓存给突发吸收。`,
        });
      }
    }

    // 3. XON Offset vs Assumed MTU Check
    if (minConfiguredXonOffsetKB !== null) {
      const minSafeOffsetKB = Math.ceil((2 * assumedMtuBytes) / 1024);
      const recOffsetKB = Math.ceil((3 * assumedMtuBytes) / 1024);
      if (minConfiguredXonOffsetKB * 1024 < 2 * assumedMtuBytes) {
        findings.push({
          id: 'audit-xon-offset-small',
          severity: assumedMtuBytes >= 9000 ? 'error' : 'warning',
          category: 'watermark',
          title: `xon offset (${minConfiguredXonOffsetKB} KB) 小于 2×MTU（按 MTU=${assumedMtuBytes}B 至少需 ${minSafeOffsetKB} KB）`,
          detail: `当业务使用 ${assumedMtuBytes}B 帧长时，${minConfiguredXonOffsetKB} KB 迟滞仅约 ${(
            (minConfiguredXonOffsetKB * 1024) /
            assumedMtuBytes
          ).toFixed(1)} 个报文，高载拥塞下极易引发 PFC Pause/Resume 乒乓振荡。（若该端口仅跑 1500B 帧则 6KB=4×MTU 无风险）`,
          fix: `若开启 4KB RoCE 或 9216B 巨帧，建议将 xon offset 调大至 ${recOffsetKB}–${Math.max(recOffsetKB, 24)} kbytes。`,
        });
      } else {
        findings.push({
          id: 'audit-xon-offset-ok',
          severity: 'pass',
          category: 'watermark',
          title: `xon offset (${minConfiguredXonOffsetKB} KB) 满足当前假定 MTU (${assumedMtuBytes}B) 防振荡要求`,
          detail: `迟滞覆盖约 ${((minConfiguredXonOffsetKB * 1024) / assumedMtuBytes).toFixed(1)} 个最大帧，可有效抑制 PFC 乒乓抖动。`,
          fix: '保持即可；如后续改用更大巨帧（如 9216B），需同步放大 xon offset。',
        });
      }
    }

    // 4. Guaranteed vs MTU
    if (minConfiguredGuaranteedKB !== null && minConfiguredGuaranteedKB * 1024 < assumedMtuBytes) {
      findings.push({
        id: 'audit-guaranteed-small',
        severity: 'warning',
        category: 'watermark',
        title: `guaranteed (${minConfiguredGuaranteedKB} KB) 小于假定单帧 MTU (${assumedMtuBytes}B)`,
        detail: `保底缓存不足以容纳 1 个完整最大帧，极端拥塞下需完全依赖动态池。`,
        fix: `建议将 guaranteed 调至至少 ${Math.ceil((assumedMtuBytes + 512) / 1024)} kbytes。`,
      });
    }

    // 5. ECN Missing Check
    const anyEcnBound = pfcEnabledInterfaces.some((i) => i.hasEcnDropProfile);
    if (!anyEcnBound) {
      findings.push({
        id: 'audit-ecn-missing',
        severity: targetScenario === 'ai_training' ? 'error' : 'warning',
        category: 'ecn',
        title: '无损接口未绑定 ECN / WRED 拥塞标记模板',
        detail:
          targetScenario === 'ai_training'
            ? 'AI 智算 RoCEv2 训练网若只开 PFC 不开 ECN + DCQCN，微突发会直接撞上 XOFF 触发大面积队头阻塞（HoLB）与 PFC 风暴。'
            : '分布式存储（如 EDS）有时仅靠 PFC 兜底，但开启 ECN 仍能显著降低尾部抖动与 PFC 触发频次。',
        fix: `创建带 ecn 与瞬时权重（weight 0）的 drop-profile，并在无损接口下绑定 qos queue <p> drop-profile。`,
      });
    } else {
      findings.push({
        id: 'audit-ecn-ok',
        severity: 'pass',
        category: 'ecn',
        title: '检测到无损接口已绑定 ECN 拥塞标记模板',
        detail: `已配置自定义模板：${customDropProfiles.join(', ') || '接口内已开启 ECN'}。`,
        fix: '上机核对 ECN Kmax 严格低于多口并发衰减后的有效 XOFF，并确认 WRED 平滑权重为 0。',
      });
    }

    // 6. DSCP mapping
    if (dscpMappingEnabled) {
      findings.push({
        id: 'audit-dscp-ok',
        severity: 'pass',
        category: 'topology',
        title: '已开启全局 dcb pfc dscp-mapping enable（三层 RoCEv2 就绪）',
        detail: '跨三层路由转发时可直接依据 IP 头 DSCP 识别无损优先级，避免依赖 802.1p VLAN Tag。',
        fix: '请同步确认服务器网卡侧也已配置 --trust=dscp 且 DSCP 值对齐。',
      });
    } else {
      findings.push({
        id: 'audit-dscp-missing',
        severity: 'warning',
        category: 'topology',
        title: '未开启 dcb pfc dscp-mapping enable',
        detail: '若 RoCEv2 流量跨三层转发或未携带 802.1Q VLAN Tag，交换机可能无法按 DSCP 命中无损队列。',
        fix: '三层 RoCEv2 场景建议在全局增加 dcb pfc dscp-mapping enable slot 1。',
      });
    }

    // 7. Lossy Queue 0 Cap & DRR
    const allHaveLossyCap = pfcEnabledInterfaces.every((i) => i.hasLossyQueue0Cap);
    if (allHaveLossyCap) {
      findings.push({
        id: 'audit-lossy-cap-ok',
        severity: 'pass',
        category: 'budget',
        title: '已规范配置有损队列 0 压制（shared-threshold dynamic 1）与 DRR 权重',
        detail: '这是非常好的华为现网最佳实践，可防止普通队列抢占无损共享缓存，并保障队列 0 控制面不被饿死。',
        fix: '继续保持。',
      });
    } else {
      findings.push({
        id: 'audit-lossy-cap-missing',
        severity: 'info',
        category: 'budget',
        title: '部分无损接口未压低有损队列 0 动态水线',
        detail: '当普通有损业务突发时，可能与无损队列争抢共享缓存。',
        fix: '建议在无损接口下增加 qos buffer queue 0 shared-threshold dynamic 1。',
      });
    }

    // 8. M-LAG Peer-Link check
    if (hasMlag && peerLinkTrunk !== null) {
      const peerMembers = interfaces.filter((i) => i.isPeerLinkMember);
      const peerMissingPfc = peerMembers.filter((i) => !i.pfcEnabled);
      if (peerMissingPfc.length > 0) {
        findings.push({
          id: 'audit-mlag-peerlink',
          severity: 'warning',
          category: 'topology',
          title: `M-LAG Peer-Link (Eth-Trunk${peerLinkTrunk}) 成员口未开启 PFC`,
          detail: `成员口 ${peerMissingPfc.map((p) => p.name).join(', ')} 尚未配置 PFC/ECN。如果双活接入中存在跨 Peer-Link 东西向绕行的无损流量，将在 Peer-Link 上发生丢包。`,
          fix: `确认无损流量是否允许经 Peer-Link 绕行；若会绕行需补齐 Peer-Link PFC/ECN 并核查防环死锁检测。`,
        });
      }
    }

    // 9. AI / Server ports without PFC
    const unconfiguredAiPorts = interfaces.filter(
      (i) =>
        !i.pfcEnabled &&
        !i.isPeerLinkMember &&
        i.description &&
        /(ai|gpu|roce|rdma|train)/i.test(i.description),
    );
    if (unconfiguredAiPorts.length > 0) {
      findings.push({
        id: 'audit-ai-port-missed',
        severity: 'info',
        category: 'topology',
        title: `发现 ${unconfiguredAiPorts.length} 个描述含 AI/GPU 的端口尚未配置 PFC`,
        detail: `涉及接口：${unconfiguredAiPorts.map((p) => `${p.name} (${p.description})`).join('、')}。`,
        fix: `如果这些端口承载 RoCEv2 训练/推理流量，请将其纳入无损规划并补齐 PFC + ECN。`,
      });
    }

    // 10. Multi-queue warning
    if (globalPriorities.length >= 2) {
      findings.push({
        id: 'audit-multi-prio',
        severity: 'info',
        category: 'budget',
        title: `全局开启了 ${globalPriorities.length} 个无损优先级（Priority ${globalPriorities.join(', ')}）`,
        detail: `每增加 1 个无损队列，整机 Headroom 占用都会成倍放大；其中 turn-off threshold 已设为 ${Object.values(turnOffThresholds)[0] ?? '默认'}。`,
        fix: `若无强隔离的存算双队列需求，AI 智算网建议收敛为单一无损队列以节省一半 Headroom 空间。`,
      });
    }
  }

  // Construct a suggested PlannerConfig so user can 1-click import into Planner!
  let suggestedPlannerConfig: PlannerConfig | null = null;
  if (pfcEnabledInterfaces.length > 0) {
    const baseCfg = createDefaultConfig(
      inferredModel.includes('6885')
        ? 'huawei_ce6885l_48ys8cq'
        : inferredModel.includes('9860') || has400G
          ? 'huawei_ce9860_4c'
          : 'huawei_ce8850_64cq',
    );
    baseCfg.topologyMode = hasMlag ? 'mlag_access' : 'l3_clos';
    baseCfg.trafficProfile =
      targetScenario === 'storage' ? 'storage_conservative' : 'ai_training';
    if (globalPriorities.length > 0) {
      baseCfg.losslessPriorities = [...globalPriorities];
    }

    // Group PFC interfaces by speed
    const bySpeed = new Map<LinkSpeedGbps, ParsedInterfacePfc[]>();
    for (const iface of pfcEnabledInterfaces) {
      const list = bySpeed.get(iface.speedGbps) ?? [];
      list.push(iface);
      bySpeed.set(iface.speedGbps, list);
    }

    const groups: PortGroupInput[] = [];
    let idx = 1;
    for (const [speed, list] of bySpeed.entries()) {
      const maxQs = Math.max(1, ...list.map((i) => Math.max(1, i.queues.length)));
      groups.push({
        id: `audit-pg-${idx++}`,
        name: `导入自 ${sysname} (${speed}GE 组)`,
        role: targetScenario === 'storage' ? 'storage_internal' : 'leaf_downlink_nic',
        portCount: list.length,
        speedGbps: speed,
        mediaType: 'sr_dr_fr_dsp',
        cableLengthM: assumedCableLengthM,
        peerType: targetScenario === 'storage' ? 'storage_node' : 'rnic',
        mtuBytes: assumedMtuBytes,
        losslessQueues: maxQs,
        interfaceRange:
          list.length === 1 ? list[0].name : `${list[0].name} to ${list[list.length - 1].name}`,
      });
    }

    // Also include Peer-Link if present
    const peerMembers = interfaces.filter((i) => i.isPeerLinkMember);
    if (peerMembers.length > 0) {
      groups.push({
        id: `audit-pg-${idx++}`,
        name: `M-LAG Peer-Link (${peerMembers[0].speedGbps}GE)`,
        role: 'mlag_peerlink',
        portCount: peerMembers.length,
        speedGbps: peerMembers[0].speedGbps,
        mediaType: 'dac',
        cableLengthM: 3,
        peerType: 'switch_asic',
        mtuBytes: assumedMtuBytes,
        losslessQueues: Math.max(1, globalPriorities.length),
        interfaceRange:
          peerMembers.length === 1
            ? peerMembers[0].name
            : `${peerMembers[0].name} to ${peerMembers[peerMembers.length - 1].name}`,
      });
    }

    baseCfg.portGroups = groups;
    suggestedPlannerConfig = baseCfg;
  }

  return {
    sysname,
    softwareVersion,
    inferredModel,
    globalPriorities,
    turnOffThresholds,
    dscpMappingEnabled,
    headroomPoolMB,
    overrunThresholdPct,
    customDropProfiles,
    hasMlag,
    peerLinkTrunk,
    interfaces,
    pfcEnabledInterfaces,
    summary: {
      pfcPortCount: pfcEnabledInterfaces.length,
      totalQueueInstances,
      nominalHeadroomMB,
      poolOversubscription,
      simulated48PortHeadroomMB,
      maxConfiguredHdrmKB,
      minConfiguredXonOffsetKB,
      minConfiguredGuaranteedKB,
    },
    findings,
    suggestedPlannerConfig,
  };
}
