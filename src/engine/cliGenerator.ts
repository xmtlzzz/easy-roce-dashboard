import { bytesToCells, formatKBInt } from './format';
import { getDevicePreset, h3cR932xDynamicRatio, VENDOR_LABELS } from './presets';
import { interfaceViews, resolveGroupPorts } from './ports';
import type { CalculationResult, PlannerConfig, PortGroupResult, VendorId } from './types';

export interface GeneratedCliOutput {
  vendor: VendorId;
  title: string;
  filename: string;
  language: 'cli' | 'json';
  configText: string;
  verifyCommands: string;
  rnicChecklist: string;
  verificationSource: string;
  referenceUrl: string;
  dialectWarning: string;
  problems: string[];
}

const references: Record<VendorId, [string, string, string, string]> = {
  huawei_ce: [
    'huawei-ce-roce-pfc.cfg',
    'CloudEngine CE6863 官方配置示例',
    'https://www.hikunpeng.com/document/detail/en/boostsds/rdmanwaccel/docs/en/rdma_network_acceleration_feature_guide.md',
    'display dcb\ndisplay dcb pfc buffer\ndisplay dcb pfc-profile default\ndisplay drop-profile <模板名>\ndisplay diffserv domain roce_plan',
  ],
  h3c: [
    'h3c-comware-roce.cfg',
    'S9825 / S9855 R932x',
    'https://www.h3c.com/en/d_202509/2657499_294551_0.htm',
    'display priority-flow-control interface\ndisplay buffer usage interface <接口名> verbose\ndisplay qos wred interface <接口名>\ndisplay qos map-table dscp-dot1p\ndisplay qos map-table dot1p-lp',
  ],
  ruijie: [
    'ruijie-rgos-roce.cfg',
    'S6980 RGOS 12.5(1)B0606',
    'https://www.ruijie.com.cn/fw/wd/92429/',
    'show priority-flow-control ability global\nshow priority-flow-control status\nshow mmu buffer-config interface <接口名>\nshow mls qos queueing\nshow queueing wred',
  ],
  sonic_bcm: [
    'sonic-bcm-buffers.json',
    'SONiC CONFIG_DB',
    'https://github.com/sonic-net/sonic-buildimage/blob/master/src/sonic-yang-models/doc/Configuration.md',
    'show interfaces status\nshow pfc priority\nshow pfc counters\nshow pfcwd config\nshow ecn',
  ],
  sonic_mlnx: [
    'sonic-mlnx-buffers.json',
    'SONiC Mellanox buffer manager',
    'https://github.com/sonic-net/sonic-swss/blob/master/cfgmgr/buffer_headroom_mellanox.lua',
    'show interfaces status\nshow pfc priority\nshow pfc counters\nshow pfcwd config\nshow ecn',
  ],
  nvidia_cumulus: [
    'cumulus-nvue-roce.sh',
    'Cumulus Linux 5.14 NVUE',
    'https://docs.nvidia.com/networking-ethernet-software/cumulus-linux-514/Layer-1-and-Switch-Ports/Quality-of-Service/',
    'nv show qos roce\nnv show interface <swp> qos congestion-control\nnv show interface <swp> qos roce status\nnv show interface <swp> qos roce counters',
  ],
  arista: [
    'arista-eos-roce.cfg',
    'EOS DCBX / QoS',
    'https://www.arista.com/en/um-eos/eos-dcbx-and-flow-control',
    'show priority-flow-control status\nshow qos maps\nshow qos interfaces <EthernetX>',
  ],
};

interface Target {
  result: PortGroupResult;
  ports: string[];
  priorities: number[];
  profile: string;
}

function rnicCommands(c: PlannerConfig, priorities: number[], mtu: number): string {
  const mask = Array.from({ length: 8 }, (_, i) => Number(priorities.includes(i))).join(',');
  return [
    '# ConnectX / MLNX_OFED：替换网口、RDMA 设备和端口号；每组核对实际主机与交换机的 MTU。',
    '# 读取当前配置',
    'mlnx_qos -i <ethX>',
    'cma_roce_tos -d <mlx5_X> -p <port>',
    'ip link show dev <ethX>',
    '',
    '# 配置目标网口（写操作）',
    'mlnx_qos -i <ethX> --trust=dscp',
    `mlnx_qos -i <ethX> --dscp2prio=set,${c.roceDscp},${Math.min(...c.losslessPriorities)}`,
    `mlnx_qos -i <ethX> --dscp2prio=set,${c.cnpDscp},${c.cnpPriority}`,
    `mlnx_qos -i <ethX> --pfc=${mask}`,
    '# 仅设置 RDMA-CM 创建的 QP 的默认 ToS',
    `cma_roce_tos -d <mlx5_X> -p <port> -t ${c.roceDscp * 4}`,
    `echo ${c.cnpDscp} > /sys/class/net/<ethX>/ecn/roce_np/cnp_dscp`,
    `echo ${c.cnpPriority} > /sys/class/net/<ethX>/ecn/roce_np/cnp_802p_prio`,
    ...priorities.flatMap((p) =>
      ['np', 'rp'].map((role) => `echo 1 > /sys/class/net/<ethX>/ecn/roce_${role}/enable/${p}`),
    ),
    `ip link set dev <ethX> mtu ${mtu}`,
  ].join('\n');
}

function huawei(c: PlannerConfig, r: CalculationResult, targets: Target[], notes: string[]): string {
  const phb = ['be', 'af1', 'af2', 'af3', 'af4', 'ef', 'cs6', 'cs7'];
  const priorities = [...new Set(targets.flatMap((t) => t.priorities))].sort((a, b) => a - b);
  const lines = [
    'system-view',
    'diffserv domain roce_plan',
    ` ip-dscp-inbound ${c.roceDscp} phb ${phb[priorities[0]]} green`,
    ` ip-dscp-inbound ${c.cnpDscp} phb ${phb[c.cnpPriority]} green`,
    'quit',
  ];
  // Bind a named PFC profile only when a group needs a subset of the global priorities.
  const prioritySets = new Map<string, string>();
  for (const { priorities: active } of targets) {
    const key = active.join(' ');
    if (prioritySets.has(key)) continue;
    const name =
      prioritySets.size === 0 && targets.every((t) => t.priorities.join(' ') === key)
        ? ''
        : 'roce_pfc_' + active.join('_');
    prioritySets.set(key, name);
    lines.push(
      name ? 'dcb pfc ' + name : 'dcb pfc',
      ' priority ' + key,
      ...active.map((p) => ` priority ${p} turn-off threshold 90`),
      'quit',
    );
  }
  const slotCounts = new Map<string, number>();
  for (const { ports, result: pg } of targets) {
    for (const port of ports) {
      const slot = port.match(/GE(\d+)\//i)![1];
      slotCounts.set(
        slot,
        (slotCounts.get(slot) ?? 0) + pg.group.losslessQueues * pg.headroom.totalHeadroomBytes,
      );
    }
  }
  for (const [slot, nominal] of slotCounts) {
    lines.push(`dcb pfc dscp-mapping enable slot ${slot}`);
    if (c.headroomPoolMode === 'shared_shp' && r.silicon.supportsShp) {
      lines.push(
        `qos buffer headroom-pool size ${Math.ceil(nominal / r.budget.effectiveOversubscription / 1048576)} mbytes slot ${slot}`,
      );
    }
  }
  lines.push('qos buffer overrun threshold 80', 'qos buffer overrun alarm enable');
  for (const { result: pg, priorities: active, ports, profile } of targets) {
    lines.push(
      'drop-profile ' + profile,
      ` color green buffer-size low-limit ${pg.ecnKminBytes} high-limit ${pg.ecnKmaxBytes} discard-percentage ${pg.ecnPmaxPercent}`,
      'quit',
    );
    const pfcProfile = prioritySets.get(active.join(' '));
    for (const view of interfaceViews('huawei_ce', ports)) {
      lines.push(view, ' trust dscp', ' trust upstream roce_plan');
      const hasLossyZero = !active.includes(0) && c.cnpPriority !== 0;
      if (hasLossyZero) lines.push(' qos buffer queue 0 shared-threshold dynamic 1');
      const drr = hasLossyZero ? [0, ...active] : active;
      lines.push(' qos drr ' + drr.join(' '));
      if (hasLossyZero) lines.push(' qos queue 0 drr weight 10');
      for (const p of active) {
        const xoff =
          c.xoffMode === 'dynamic'
            ? 'dynamic ' + pg.group.huaweiDynamicLevel
            : 'static ' + formatKBInt(pg.xoffTypicalBytes) + ' kbytes';
        lines.push(
          ` qos queue ${p} drr weight ${Math.floor((hasLossyZero ? 90 : 100) / active.length)}`,
          ` dcb pfc buffer ${p} guaranteed ${formatKBInt(pg.guaranteedBytes)} kbytes`,
          ` dcb pfc buffer ${p} xoff ${xoff} xon offset ${formatKBInt(pg.xonOffsetBytes)} kbytes`,
          ` dcb pfc buffer ${p} hdrm ${formatKBInt(pg.headroom.totalHeadroomBytes)} kbytes`,
          ` qos queue ${p} wred ${profile}`,
          ` qos queue ${p} ecn`,
        );
      }
      lines.push(` dcb pfc enable ${pfcProfile ? pfcProfile + ' ' : ''}mode manual`, 'quit');
    }
  }
  notes.push(
    '华为动态档位采用目标接口组输入。上机前按型号与 VRP 版本核对缓冲命令单位、ECN 水线、PHB→队列映射和每槽实际可用缓存。',
  );
  return [...lines, 'commit'].join('\n');
}

function comware(c: PlannerConfig, r: CalculationResult, targets: Target[], notes: string[]): string {
  const priorities = [...new Set(targets.flatMap((t) => t.priorities))].sort((a, b) => a - b);
  const primary = priorities[0];
  const lines = [
    'system-view',
    'qos map-table dscp-dot1p',
    ` import ${c.roceDscp} export ${primary}`,
    ` import ${c.cnpDscp} export ${c.cnpPriority}`,
    'quit',
    'qos map-table dot1p-lp',
    ...[...priorities, c.cnpPriority].map((p) => ` import ${p} export ${p}`),
    'quit',
    'priority-flow-control deadlock precision high',
    ...priorities.map((p) => `priority-flow-control deadlock cos ${p} interval 10`),
  ];
  const dynamicRatio = h3cR932xDynamicRatio(c.dynamicTh);
  const perItmHeadroom = r.budget.s9825HeadroomCellsPerItm;
  if (perItmHeadroom !== undefined) {
    lines.push(`priority-flow-control poolID 0 headroom ${perItmHeadroom}`);
  } else {
    notes.push('Headroom 池总量须按目标设备的 ITM 分布配置。');
  }

  for (const { result: pg, ports, priorities: active, profile } of targets) {
    const cells = (n: number) => bytesToCells(n, r.silicon.cellSizeBytes);
    lines.push('qos wred queue table ' + profile);
    for (const p of active)
      lines.push(
        ` queue ${p} weighting-constant 0`,
        ` queue ${p} drop-level 0 low-limit ${cells(pg.ecnKminBytes)} high-limit ${cells(pg.ecnKmaxBytes)} discard-probability ${pg.ecnPmaxPercent}`,
        ` queue ${p} ecn`,
      );
    lines.push('quit');
    for (const view of interfaceViews('h3c', ports)) {
      // H3C frame length is an L2 ceiling; 14-byte header + one VLAN tag + FCS.
      lines.push(
        view,
        ' jumboframe enable ' + Math.max(1536, pg.group.mtuBytes + 22),
        ' qos trust dscp',
        ' priority-flow-control enable',
        ' priority-flow-control no-drop dot1p ' + active.join(' '),
        ' priority-flow-control deadlock enable',
      );
      for (const p of active) {
        const prefix = ` priority-flow-control dot1p ${p} `;
        lines.push(
          prefix + 'headroom ' + pg.headroom.totalHeadroomCells,
          prefix + 'reserved-buffer ' + pg.guaranteedCells,
          prefix +
            (c.xoffMode === 'dynamic'
              ? 'ingress-buffer dynamic ' + dynamicRatio
              : 'ingress-buffer static ' + cells(pg.xoffTypicalBytes)),
          prefix + 'ingress-threshold-offset ' + cells(pg.xonOffsetBytes),
        );
      }
      lines.push(' qos wred apply ' + profile, 'quit');
    }
  }
  notes.push('S9825 R932x 参考。死锁检测周期按 CoS 全局统一设置。帧长按单层 VLAN 换算；隧道与多层标签另计。');
  return lines.join('\n');
}

function rgos(c: PlannerConfig, r: CalculationResult, targets: Target[], notes: string[]): string {
  const priorities = [...new Set(targets.flatMap((t) => t.priorities))].sort((a, b) => a - b);
  const lines = [
    'configure terminal',
    'queueing wred',
    `mls qos map dscp-cos ${c.roceDscp} to ${priorities[0]}`,
    `mls qos map dscp-cos ${c.cnpDscp} to ${c.cnpPriority}`,
    ...priorities.map((p) => `priority-flow-control deadlock cos-value ${p}`),
  ];
  for (const { result: pg, ports, priorities: active } of targets) {
    const hdrm = pg.headroom.totalHeadroomCells;
    if (hdrm > 500)
      notes.push(
        `${pg.group.name} 的 Headroom 为 ${hdrm} cells，超过该版命令上限 500。此组保留设备原有 Headroom，须重新校准。`,
      );
    for (const view of interfaceViews('ruijie', ports)) {
      lines.push(
        view,
        ' mls qos trust dscp',
        ` priority-flow-control nodrop ${active.join(',')} on`,
        ` priority-flow-control deadlock cos-value ${active.join(',')} enable`,
      );
      for (const p of active) {
        const q = p + 1; // B0606 default internal CoS 0..7 -> egress queue 1..8.
        if (hdrm >= 1 && hdrm <= 500) lines.push(` mmu headroom-threshold pg ${p} set ${hdrm}`);
        lines.push(
          ` wrr-queue random-detect max-threshold cell ${q} ${bytesToCells(pg.ecnKmaxBytes, r.silicon.cellSizeBytes)}`,
          ` wrr-queue random-detect min-threshold cell ${q} ${bytesToCells(pg.ecnKminBytes, r.silicon.cellSizeBytes)}`,
          ` wrr-queue random-detect probability ${q} ${pg.ecnPmaxPercent}`,
          ` wrr-queue random-detect sample-weight ${q} 0`,
          ` qos queue ${q} ecn`,
        );
      }
      lines.push('exit');
    }
  }
  notes.push(
    '按 B0606 缺省 CoS→出口队列与优先级→PG 映射生成。请先回读映射和 nodrop 支持的视图。先按接口当前门限核对 WRED 写入顺序与 Cell 单位。MTU、XOFF/XON 与池配额按目标芯片配置。',
  );
  return lines.join('\n');
}

function sonic(
  vendor: 'sonic_bcm' | 'sonic_mlnx',
  c: PlannerConfig,
  r: CalculationResult,
  targets: Target[],
  notes: string[],
): string {
  const pollMs = c.sonicWatchdogPollMs?.[vendor];
  const mellanox = vendor === 'sonic_mlnx';
  const shared = c.headroomPoolMode === 'shared_shp' && r.silicon.supportsShp;
  const table = (): Record<string, Record<string, string>> => ({});
  const profiles = table(),
    pgs = table(),
    wred = table(),
    queues = table(),
    ports = table(),
    watchdog = table();
  const primary = Math.min(...c.losslessPriorities);
  const identity = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [i, String(i)]));
  for (const { result: pg, priorities, ports: ifnames, profile } of targets) {
    const name = profile + '_pg';
    const size = mellanox ? pg.dialects.sonicMlnxSizeBytes : pg.dialects.sonicBcmSizeBytes;
    const kbAligned = (bytes: number) => (mellanox ? Math.ceil(bytes / 1024) * 1024 : bytes);
    profiles[name] = {
      pool: 'ingress_lossless_pool',
      size: String(size),
      xon: String(kbAligned(pg.dialects.sonicXonBytes)),
      xoff: String(kbAligned(pg.dialects.sonicXoffBytes)),
    };
    if (!mellanox) profiles[name].xon_offset = String(pg.dialects.sonicXonOffsetBytes);
    if (c.xoffMode === 'dynamic') profiles[name].dynamic_th = String(c.dynamicTh);
    else profiles[name].static_th = String(pg.xoffTypicalBytes - size);
    wred[profile] = {
      ecn: 'ecn_all',
      wred_green_enable: 'true',
      green_min_threshold: String(pg.ecnKminBytes),
      green_max_threshold: String(pg.ecnKmaxBytes),
      green_drop_probability: String(pg.ecnPmaxPercent),
    };
    for (const port of ifnames) {
      ports[port] = {
        dscp_to_tc_map: 'ROCE_PLAN',
        tc_to_pg_map: 'ROCE_PLAN',
        tc_to_queue_map: 'ROCE_PLAN',
        pfc_to_queue_map: 'ROCE_PLAN',
        pfc_enable: priorities.join(','),
      };
      if (pollMs !== undefined) {
        watchdog[port] = {
          action: 'drop',
          detection_time: String(Math.max(pollMs, pg.watchdogDetectMs)),
          restoration_time: String(Math.max(pollMs, pg.watchdogRestoreMs)),
        };
      }
      for (const p of priorities) {
        pgs[port + '|' + p] = { profile: name };
        queues[port + '|' + p] = { wred_profile: profile };
      }
    }
  }
  notes.push(
    'CONFIG_DB 增量片段。核对 HwSKU、PORT、已有 QoS 映射和缓冲管理模式。合并未规划 DSCP 的原映射，替换重叠的 PG／QUEUE 范围项。池 size 沿用目标 ASIC 的实际配置。先核实池内各 profile 的阈值模式以及 ASIC 缓冲管理器回读的 xon、xoff 和 size。共享池按 ASIC 核准 xoff；关闭 SHP 时须同步清零现有 over_subscribe_ratio。',
  );
  notes.push(pollMs === undefined
    ? '当前片段省略 PFC_WD。填入目标设备 PFC_WD|GLOBAL 的软件轮询周期后可生成端口项。'
    : `PFC_WD 使用目标轮询周期 ${pollMs} ms 作为检测与恢复时间的下限。请回读端口实际配置。`);
  const pool = {
    type: 'ingress',
    mode: c.xoffMode,
    xoff: String(shared ? Math.ceil(r.budget.allocatedHeadroomPoolBytes) : 0),
  };
  return JSON.stringify(
    {
      BUFFER_POOL: { ingress_lossless_pool: pool },
      BUFFER_PROFILE: profiles,
      BUFFER_PG: pgs,
      DSCP_TO_TC_MAP: { ROCE_PLAN: { [c.roceDscp]: String(primary), [c.cnpDscp]: String(c.cnpPriority) } },
      TC_TO_PRIORITY_GROUP_MAP: { ROCE_PLAN: identity },
      TC_TO_QUEUE_MAP: { ROCE_PLAN: identity },
      MAP_PFC_PRIORITY_TO_QUEUE: { ROCE_PLAN: identity },
      PORT_QOS_MAP: ports,
      WRED_PROFILE: wred,
      QUEUE: queues,
      ...(pollMs === undefined ? {} : { PFC_WD: watchdog }),
    },
    null,
    2,
  );
}

function cumulus(c: PlannerConfig, targets: Target[], notes: string[]): string {
  const priorities = [...new Set(targets.flatMap((t) => t.priorities))].sort((a, b) => a - b);
  const lines = [
    'set -e',
    '# 全局 RoCE 宏配置',
    'nv set qos roce mode lossless',
    'nv config apply',
    'nv set qos mapping default-global trust both',
    `nv set qos mapping default-global dscp ${c.roceDscp} switch-priority ${priorities[0]}`,
    `nv set qos mapping default-global dscp ${c.cnpDscp} switch-priority ${c.cnpPriority}`,
    `nv set qos egress-queue-mapping default-global switch-priority ${priorities.join(',')} traffic-class 3`,
    `nv set qos egress-queue-mapping default-global switch-priority ${c.cnpPriority} traffic-class 6`,
    `nv set qos pfc default-global switch-priority ${priorities.join(',')}`,
  ];
  const displaced = [3, 6].filter((p) => !priorities.includes(p) && p !== c.cnpPriority);
  if (displaced.length)
    lines.push(
      `nv set qos egress-queue-mapping default-global switch-priority ${displaced.join(',')} traffic-class 0`,
    );
  for (const { result: pg, ports, priorities: active, profile } of targets) {
    const ifaces = ports.join(',');
    const ecn = `nv set qos congestion-control ${profile} traffic-class 3`;
    const pfc = 'nv set qos pfc ' + profile;
    lines.push(
      `${ecn} ecn enable`,
      `${ecn} min-threshold ${pg.ecnKminBytes}`,
      `${ecn} max-threshold ${pg.ecnKmaxBytes}`,
      `${ecn} probability ${pg.ecnPmaxPercent}`,
      `${pfc} switch-priority ${active.join(',')}`,
      `${pfc} tx enable`,
      `${pfc} rx enable`,
      `${pfc} cable-length ${Math.ceil(pg.group.cableLengthM)}`,
    );
    if (c.xoffMode === 'static')
      lines.push(
        `${pfc} port-buffer ${pg.xoffTypicalBytes + pg.headroom.totalHeadroomBytes}`,
        `${pfc} xoff-threshold ${pg.xoffTypicalBytes}`,
        `${pfc} xon-threshold ${pg.xonOffsetBytes}`,
      );
    lines.push(
      `nv set interface ${ifaces} link mtu ${pg.group.mtuBytes}`,
      `nv set interface ${ifaces} qos pfc profile ${profile}`,
      `nv set interface ${ifaces} qos congestion-control profile ${profile}`,
    );
  }
  notes.push(
    '5.14 lossless 宏作用于整机。PFC 按接口优先级配置，RoCE 数据共用出口 TC3，CNP 使用 TC6；动态缓冲由系统按链路属性计算。',
  );
  return [...lines, 'nv config apply'].join('\n');
}

function eos(c: PlannerConfig, r: CalculationResult, targets: Target[], notes: string[]): string {
  const primary = Math.min(...c.losslessPriorities);
  const lines = [
    'configure terminal',
    `qos map dscp ${c.roceDscp} to traffic-class ${primary}`,
    `qos map dscp ${c.cnpDscp} to traffic-class ${c.cnpPriority}`,
    'priority-flow-control pause watchdog default timeout 0.2',
    'priority-flow-control pause watchdog default recovery-time 0.4',
  ];
  const jericho = r.silicon.architecture === 'voq_deep';
  const documentedPmax = c.deviceId === 'bcm_jericho2';
  for (const { result: pg, ports, priorities } of targets) {
    for (const view of interfaceViews('arista', ports)) {
      lines.push(view, ' mtu ' + pg.group.mtuBytes, ' qos trust dscp', ' priority-flow-control on');
      for (const p of priorities) {
        lines.push(
          ` priority-flow-control priority ${p} no-drop`,
          ` ${jericho ? 'tx-queue' : 'uc-tx-queue'} ${p}`,
          jericho
            ? `  random-detect ecn minimum-threshold ${formatKBInt(pg.ecnKminBytes)} kbytes maximum-threshold ${formatKBInt(pg.ecnKmaxBytes)} kbytes` +
                (documentedPmax ? ` max-mark-probability ${pg.ecnPmaxPercent}` : '')
            : `  random-detect ecn minimum-threshold ${pg.ecnKminBytes} bytes maximum-threshold ${pg.ecnKmaxBytes} bytes`,
          ' exit',
        );
      }
      lines.push('exit');
    }
  }
  if (!documentedPmax) notes.push('当前 EOS 参考段使用阈值语法，ECN 最大标记概率按目标硬件支持的语法和回读值确认。');
  notes.push(
    '按目标 ASIC 核对 TC→TX 队列映射、ECN 概率支持和 watchdog 队列带宽保证。Headroom、XOFF/XON 与池配额须用目标 EOS 平台的 MMU 配置。',
  );
  return lines.join('\n');
}

export function generateVendorCli(
  vendor: VendorId,
  config: PlannerConfig,
  result: CalculationResult,
): GeneratedCliOutput {
  const priorities = [...new Set(config.losslessPriorities)].sort((a, b) => a - b);
  const targets = result.portGroupResults.map((pg, i) => ({
    result: pg,
    ports: resolveGroupPorts(config, pg.group, vendor),
    priorities:
      pg.group.losslessPriorities?.slice().sort((a, b) => a - b) ??
      priorities.slice(0, pg.group.losslessQueues),
    profile: 'roce_ecn_g' + (i + 1),
  }));
  const problems = result.diagnostics.filter((d) => d.severity === 'error').map((d) => d.title);
  const notes: string[] = [];
  if (vendor === 'h3c') {
    if (config.xoffMode === 'dynamic' && h3cR932xDynamicRatio(config.dynamicTh) === undefined) {
      problems.push('当前规划 α 在 H3C R932x 导出模板的对照档位之外。');
    }
    if ((result.budget.s9825HeadroomCellsPerItm ?? 0) > 257862) {
      problems.push('S9825 每个 ITM 的 Headroom 池超出 R932x poolID 命令的 257862 cells 上限。');
    }
  }
  if (vendor === 'sonic_bcm' || vendor === 'sonic_mlnx') {
    const poll = config.sonicWatchdogPollMs?.[vendor];
    if (poll !== undefined && (!Number.isInteger(poll) || poll < 100 || poll > 1000)) {
      problems.push('SONiC PFC Watchdog 软件轮询周期须为 100–1000 ms 的整数。');
    }
    if (config.xoffMode === 'dynamic' && (!Number.isInteger(config.dynamicTh) || config.dynamicTh < -8 || config.dynamicTh > 7)) {
      problems.push('SONiC BUFFER_PROFILE 的 dynamic_th 须为 -8–7 的整数。');
    }
  }
  const used = new Set<string>();
  const parents = new Set<string>();
  for (const { result: pg, ports } of targets) {
    if (!ports.length || ports.length !== pg.group.portCount) {
      problems.push(
        `${pg.group.name} 需要 ${pg.group.portCount} 个 ${VENDOR_LABELS[vendor]} 实际接口，当前识别 ${ports.length} 个。`,
      );
    }
    if (vendor === 'huawei_ce' && config.xoffMode === 'dynamic') {
      const level = pg.group.huaweiDynamicLevel;
      if (level === undefined || !Number.isSafeInteger(level) || level < 0) {
        problems.push(pg.group.name + ' 需要填写已在目标 VRP 核对的 Huawei XOFF dynamic 档位。');
      }
    }
    if (vendor === 'nvidia_cumulus') {
      const cableLength = Math.ceil(pg.group.cableLengthM);
      if (!Number.isFinite(cableLength) || cableLength < 1 || cableLength > 100000) {
        problems.push(pg.group.name + ' 的 NVUE PFC cable-length 须为 1–100000 m。');
      }
    }
    for (const port of ports) {
      const key = port.toLowerCase();
      if (vendor === 'nvidia_cumulus') {
        const maxConnector = config.deviceId === 'nvidia_spectrum3' ? 32 : config.deviceId === 'nvidia_spectrum4' ? 64 : undefined;
        const connector = Number(key.match(/^swp(\d+)/)?.[1]);
        if (maxConnector && (connector < 1 || connector > maxConnector))
          problems.push(port + ' 超出所选型号的物理端口范围 1–' + maxConnector + '。请核对端口拆分。');
      }
      if (used.has(key)) problems.push('端口重复分配：' + port);
      used.add(key);
      if (vendor === 'nvidia_cumulus' && /^swp\d+s\d+$/.test(key)) parents.add(key.replace(/s\d+$/, ''));
    }
    if (vendor === 'h3c') {
      if (pg.group.mtuBytes + 22 > 9216)
        problems.push(pg.group.name + ' 的单 VLAN 帧长超出 9216 B 模板范围，请核实目标版本或调整三层 MTU。');
      const cells = (bytes: number) => bytesToCells(bytes, result.silicon.cellSizeBytes);
      const xoffCells = cells(pg.xoffTypicalBytes);
      const kmin = cells(pg.ecnKminBytes);
      const kmax = cells(pg.ecnKmaxBytes);
      if (kmin < 0 || kmax > 257862 || kmax <= kmin) {
        problems.push(pg.group.name + ' 的 R932x WRED 门限须在 0–257862 cells 范围内，且高门限大于低门限。');
      }
      if (config.xoffMode === 'static' && (xoffCells < 48 || xoffCells > 257862))
        problems.push(pg.group.name + ' 的静态 XOFF 超出 R932x 的 48–257862 cells 范围。');
      if (
        [
          pg.headroom.totalHeadroomCells,
          pg.guaranteedCells,
          cells(pg.xonOffsetBytes),
        ].some((n) => n > 257862)
      )
        problems.push(pg.group.name + ' 的 PFC 缓冲参数超出 R932x 范围。');
    }
    if (vendor === 'arista' && result.silicon.architecture === 'shared_mmu' &&
      (pg.ecnKminBytes < 1 || pg.ecnKmaxBytes > 9584640 || pg.ecnKminBytes >= pg.ecnKmaxBytes)) {
      problems.push(pg.group.name + ' 的 EOS Tomahawk ECN 门限须在 1–9584640 B 范围内，且高门限大于低门限。');
    }
    if (
      vendor === 'sonic_mlnx' &&
      (config.headroomPoolMode === 'dedicated' || !result.silicon.supportsShp) &&
      !pg.group.lanes
    )
      problems.push(pg.group.name + ' 的独占模式需要实际端口 lane 数。');
    if ((vendor === 'sonic_bcm' || vendor === 'sonic_mlnx') && config.xoffMode === 'static') {
      const reserved =
        vendor === 'sonic_mlnx' ? pg.dialects.sonicMlnxSizeBytes : pg.dialects.sonicBcmSizeBytes;
      if (pg.xoffTypicalBytes < reserved) problems.push(pg.group.name + ' 的静态 XOFF 小于 PG 保留量。');
    }
  }
  for (const parent of parents) if (used.has(parent)) problems.push('拆分子口和父口同时被选中：' + parent);
  const rnicByMaskAndMtu = new Map<string, string>();
  for (const { result: pg, priorities: active } of targets) {
    if (pg.group.peerType === 'switch_asic') continue;
    const key = 'Priority ' + active.join('/') + ' · MTU ' + pg.group.mtuBytes;
    if (!rnicByMaskAndMtu.has(key))
      rnicByMaskAndMtu.set(key, '# ' + key + '\n' + rnicCommands(config, active, pg.group.mtuBytes));
  }
  const [filename, verificationSource, referenceUrl, verifyCommands] = references[vendor];
  const isJson = vendor === 'sonic_bcm' || vendor === 'sonic_mlnx';
  let configText = '';
  if (!problems.length) {
    switch (vendor) {
      case 'huawei_ce':
        configText = huawei(config, result, targets, notes);
        break;
      case 'h3c':
        configText = comware(config, result, targets, notes);
        break;
      case 'ruijie':
        configText = rgos(config, result, targets, notes);
        break;
      case 'sonic_bcm':
      case 'sonic_mlnx':
        configText = sonic(vendor, config, result, targets, notes);
        break;
      case 'nvidia_cumulus':
        configText = cumulus(config, targets, notes);
        break;
      case 'arista':
        configText = eos(config, result, targets, notes);
        break;
    }
  }
  if (getDevicePreset(config.deviceId).vendor !== vendor)
    notes.push('使用所选设备的物理参数；核对目标 NOS 与 ASIC 是否匹配。');
  if (!isJson && configText) {
    const prefix = vendor === 'arista' || vendor === 'ruijie' ? '! ' : '# ';
    configText = notes.map((note) => prefix + note.replace(/[\r\n]+/g, ' ')).join('\n') + '\n' + configText;
  }
  return {
    vendor,
    title: VENDOR_LABELS[vendor] + (isJson ? ' CONFIG_DB 增量配置' : ' 参考配置'),
    filename,
    language: isJson ? 'json' : 'cli',
    configText,
    verifyCommands,
    verificationSource,
    referenceUrl,
    dialectWarning: notes.join(' '),
    problems: [...new Set(problems)],
    rnicChecklist: problems.length
      ? ''
      : [...rnicByMaskAndMtu.values()].join('\n\n') || '# 当前方案只包含交换机互联口。',
  };
}
