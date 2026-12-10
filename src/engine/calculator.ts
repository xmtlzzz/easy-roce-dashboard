import { bytesToCells, ceilToCell } from './format';
import {
  DEVICE_PRESETS,
  MEDIA_PRESETS,
  TRAFFIC_PROFILES,
  dynamicThToAlphaLabel,
  dynamicThToHuaweiIndex,
  getDevicePreset,
} from './presets';
import type {
  BufferBudgetSummary,
  CalculationResult,
  DecayPoint,
  DiagnosticItem,
  HeadroomBreakdown,
  PlannerConfig,
  PortGroupInput,
  PortGroupResult,
  ProfileComparisonItem,
  TrafficProfileId,
} from './types';

export function createDefaultConfig(deviceId = 'huawei_ce6885l_48ys8cq'): PlannerConfig {
  const preset = getDevicePreset(deviceId);
  return {
    deviceId: preset.id,
    customSilicon: {
      enabled: false,
      architecture: preset.architecture,
      totalBufferMB: preset.totalBufferMB,
      hbmBufferMB: preset.hbmBufferMB ?? 8192,
      mmuPipes: preset.mmuPipes,
      usableRatio: preset.usableRatio,
      cellSizeBytes: preset.cellSizeBytes,
      internalHeaderBytes: preset.internalHeaderBytes,
      switchRxLatencyNs: preset.switchRxLatencyNs,
      switchPeerLatencyNs: preset.switchPeerLatencyNs,
      supportsShp: preset.supportsShp,
    },
    trafficProfile: 'ai_training',
    topologyMode: preset.defaultTopology,
    xoffMode: 'dynamic',
    dynamicTh: preset.defaultDynamicTh,
    staticXoffKB: 0,
    headroomPoolMode: preset.supportsShp ? 'shared_shp' : 'dedicated',
    shpOversubscription: 2.0,
    ecnStyle: 'balanced',
    incastFanIn: 8,
    fabricRttUs: 10,
    safetyFactorOverride: 0,
    nicPeerLatencyNs: 1500,
    losslessPriorities: [3],
    cnpPriority: 6,
    roceDscp: 26,
    cnpDscp: 48,
    portGroups: preset.defaultPortGroups.map((pg, idx) => ({
      ...pg,
      id: `pg-${idx + 1}`,
    })),
  };
}

export function calcCellInflation(
  pktBytes: number,
  cellSize: number,
  internalHeaderBytes: number,
  minInflation = 1.0,
): number {
  const occupied = ceilToCell(pktBytes + internalHeaderBytes, cellSize);
  const wireBytes = pktBytes + 20; // 12B IFG + 8B Preamble/SFD
  return Math.max(minInflation, occupied / wireBytes);
}

function calcHeadroomForProfile(
  group: PortGroupInput,
  profileId: TrafficProfileId,
  silicon: CalculationResult['silicon'],
  nicPeerLatencyNs: number,
  safetyFactorOverride: number,
): HeadroomBreakdown {
  const profile = TRAFFIC_PROFILES[profileId];
  const media = MEDIA_PRESETS[group.mediaType];
  const lineRateBPerNs = group.speedGbps / 8;

  const cableRttNs = 2 * Math.max(0, group.cableLengthM) * media.nsPerMeter;
  const fecRttNs = media.getPhyFecRttNs(group.speedGbps);
  const peerReactNs =
    group.peerType === 'switch_asic'
      ? silicon.switchPeerLatencyNs
      : group.peerType === 'storage_node'
        ? Math.round(nicPeerLatencyNs * 1.15)
        : nicPeerLatencyNs;
  const reactTotalNs = silicon.switchRxLatencyNs + peerReactNs;
  const totalLoopNs = cableRttNs + fecRttNs + reactTotalNs;

  const cableBytes = lineRateBPerNs * cableRttNs;
  const fecBytes = lineRateBPerNs * fecRttNs;
  const reactBytes = lineRateBPerNs * reactTotalNs;
  // 3 * MTU covers local TX frame waiting before PAUSE + peer TX frame + MAC/FIFO serialization jitter
  const mtuFrameBytes = 3 * Math.max(1500, group.mtuBytes) + 84;

  const rawInFlightBytes = cableBytes + fecBytes + reactBytes + mtuFrameBytes;

  const cellInflationFactor = calcCellInflation(
    profile.refPacketBytes,
    silicon.cellSizeBytes,
    silicon.internalHeaderBytes,
    profile.minInflation,
  );
  const safetyFactor =
    safetyFactorOverride > 0 ? safetyFactorOverride : profile.defaultSafetyFactor;

  const afterCellBytes = rawInFlightBytes * cellInflationFactor;
  const cellOverheadBytes = Math.max(0, afterCellBytes - rawInFlightBytes);
  const afterSafetyBytes = afterCellBytes * safetyFactor;
  const safetyMarginBytes = Math.max(0, afterSafetyBytes - afterCellBytes);

  // Practical minimum hardware headroom floor (24KB) to prevent razor-thin drop risk on short 25G links
  const totalHeadroomBytes = ceilToCell(
    Math.max(24576, afterSafetyBytes),
    silicon.cellSizeBytes,
  );
  const totalHeadroomCells = bytesToCells(totalHeadroomBytes, silicon.cellSizeBytes);

  return {
    cableBytes,
    fecBytes,
    reactBytes,
    mtuFrameBytes,
    rawInFlightBytes,
    cellInflationFactor,
    cellOverheadBytes,
    safetyFactor,
    safetyMarginBytes,
    totalHeadroomBytes,
    totalHeadroomCells,
    cableRttNs,
    fecRttNs,
    totalLoopNs,
  };
}

function getEcnDelayTargets(style: PlannerConfig['ecnStyle']) {
  switch (style) {
    case 'low_latency':
      return { tMinUs: 4, tMaxUs: 16, pMax: 20, minKminBytes: 49152, minKmaxBytes: 163840 };
    case 'burst_tolerant':
      return { tMinUs: 12, tMaxUs: 48, pMax: 100, minKminBytes: 65536, minKmaxBytes: 262144 };
    case 'balanced':
    default:
      return { tMinUs: 8, tMaxUs: 32, pMax: 20, minKminBytes: 57344, minKmaxBytes: 204800 };
  }
}

export function calculateRocePlan(config: PlannerConfig): CalculationResult {
  const preset = getDevicePreset(config.deviceId);
  const silicon: CalculationResult['silicon'] = config.customSilicon.enabled
    ? {
        name: `${preset.name}（自定义硅片参数）`,
        architecture: config.customSilicon.architecture,
        totalBufferMB: Math.max(4, config.customSilicon.totalBufferMB),
        hbmBufferMB:
          config.customSilicon.architecture === 'voq_deep'
            ? Math.max(256, config.customSilicon.hbmBufferMB)
            : undefined,
        mmuPipes: Math.max(1, Math.round(config.customSilicon.mmuPipes)),
        usableRatio: Math.min(0.95, Math.max(0.5, config.customSilicon.usableRatio)),
        cellSizeBytes: Math.max(64, Math.round(config.customSilicon.cellSizeBytes)),
        internalHeaderBytes: Math.max(0, Math.round(config.customSilicon.internalHeaderBytes)),
        switchRxLatencyNs: Math.max(100, config.customSilicon.switchRxLatencyNs),
        switchPeerLatencyNs: Math.max(100, config.customSilicon.switchPeerLatencyNs),
        supportsShp: config.customSilicon.supportsShp,
      }
    : {
        name: preset.name,
        architecture: preset.architecture,
        totalBufferMB: preset.totalBufferMB,
        hbmBufferMB: preset.hbmBufferMB,
        mmuPipes: preset.mmuPipes,
        usableRatio: preset.usableRatio,
        cellSizeBytes: preset.cellSizeBytes,
        internalHeaderBytes: preset.internalHeaderBytes,
        switchRxLatencyNs: preset.switchRxLatencyNs,
        switchPeerLatencyNs: preset.switchPeerLatencyNs,
        supportsShp: preset.supportsShp,
      };

  const alpha = Math.pow(2, config.dynamicTh);
  const alphaLabel = dynamicThToAlphaLabel(config.dynamicTh);
  const huaweiDynamicIndex = dynamicThToHuaweiIndex(config.dynamicTh);

  const safeGroups: PortGroupInput[] =
    config.portGroups.length > 0
      ? config.portGroups.map((g) => ({
          ...g,
          portCount: Math.max(1, Math.round(g.portCount)),
          cableLengthM: Math.max(0, g.cableLengthM),
          mtuBytes: Math.max(1500, Math.round(g.mtuBytes)),
          losslessQueues: Math.max(1, Math.min(4, Math.round(g.losslessQueues))),
        }))
      : DEVICE_PRESETS[0].defaultPortGroups.map((g, i) => ({ ...g, id: `pg-${i + 1}` }));

  // Pass 1: compute Headroom & Guaranteed per group to establish switch-level buffer budget
  const precomputed = safeGroups.map((group) => {
    const guaranteedBytes = ceilToCell(
      Math.max(group.mtuBytes + 512, 4096),
      silicon.cellSizeBytes,
    );
    const headroom = calcHeadroomForProfile(
      group,
      config.trafficProfile,
      silicon,
      config.nicPeerLatencyNs,
      config.safetyFactorOverride,
    );
    const profileComparisons: ProfileComparisonItem[] = (
      Object.keys(TRAFFIC_PROFILES) as TrafficProfileId[]
    ).map((pid) => {
      const h = calcHeadroomForProfile(
        group,
        pid,
        silicon,
        config.nicPeerLatencyNs,
        0,
      );
      return {
        profileId: pid,
        label: TRAFFIC_PROFILES[pid].shortLabel,
        headroomBytes: h.totalHeadroomBytes,
        headroomKB: Math.ceil(h.totalHeadroomBytes / 1024),
        headroomCells: h.totalHeadroomCells,
        cellInflationFactor: h.cellInflationFactor,
      };
    });
    return { group, guaranteedBytes, headroom, profileComparisons };
  });

  const totalLosslessPorts = precomputed.reduce((sum, p) => sum + p.group.portCount, 0);
  const totalLogicalQueues = precomputed.reduce(
    (sum, p) => sum + p.group.portCount * p.group.losslessQueues,
    0,
  );
  const losslessGuaranteedBytes = precomputed.reduce(
    (sum, p) => sum + p.group.portCount * p.group.losslessQueues * p.guaranteedBytes,
    0,
  );
  const nominalHeadroomBytes = precomputed.reduce(
    (sum, p) => sum + p.group.portCount * p.group.losslessQueues * p.headroom.totalHeadroomBytes,
    0,
  );

  const effectiveOversubscription =
    config.headroomPoolMode === 'shared_shp' && silicon.supportsShp
      ? Math.max(1, config.shpOversubscription)
      : 1;
  const allocatedHeadroomPoolBytes = nominalHeadroomBytes / effectiveOversubscription;

  const totalSramBytes = silicon.totalBufferMB * 1024 * 1024;
  const perPipeSramBytes = totalSramBytes / silicon.mmuPipes;
  const systemReservedBytes = totalSramBytes * (1 - silicon.usableRatio);
  const lossyMinBytes = totalLosslessPorts * ceilToCell(4096, silicon.cellSizeBytes);

  const remainingSharedBytes = Math.max(
    0,
    totalSramBytes -
      systemReservedBytes -
      lossyMinBytes -
      losslessGuaranteedBytes -
      allocatedHeadroomPoolBytes,
  );
  const perPipeRemainingSharedBytes = remainingSharedBytes / silicon.mmuPipes;
  const sharedPoolRatio = remainingSharedBytes / totalSramBytes;
  const headroomPoolRatio = allocatedHeadroomPoolBytes / totalSramBytes;

  const peakTotalSpeedGbps = precomputed.reduce(
    (sum, p) => sum + p.group.portCount * p.group.speedGbps,
    0,
  );

  let voqBudget: BufferBudgetSummary['voq'];
  if (silicon.architecture === 'voq_deep') {
    const totalHbmBytes = (silicon.hbmBufferMB ?? 8192) * 1024 * 1024;
    const perPipeHbmBytes = totalHbmBytes / silicon.mmuPipes;
    const sramTargetRatio = preset.voqSramTargetRatio ?? 0.7;
    const sramTargetBudgetBytes = totalSramBytes * sramTargetRatio;
    const sramEcnHeadroomPressureRatio =
      (allocatedHeadroomPoolBytes + losslessGuaranteedBytes) / Math.max(1, sramTargetBudgetBytes);
    const maxBurstAbsorptionMsAtPeakRate =
      peakTotalSpeedGbps > 0
        ? (totalHbmBytes * 8) / (peakTotalSpeedGbps * 1e6)
        : 0;
    voqBudget = {
      totalHbmBytes,
      perPipeHbmBytes,
      sramTargetBudgetBytes,
      sramEcnHeadroomPressureRatio,
      maxBurstAbsorptionMsAtPeakRate,
    };
  }

  const budget: BufferBudgetSummary = {
    architecture: silicon.architecture,
    totalSramBytes,
    mmuPipes: silicon.mmuPipes,
    perPipeSramBytes,
    systemReservedBytes,
    lossyMinBytes,
    losslessGuaranteedBytes,
    nominalHeadroomBytes,
    allocatedHeadroomPoolBytes,
    effectiveOversubscription,
    remainingSharedBytes,
    perPipeRemainingSharedBytes,
    sharedPoolRatio,
    headroomPoolRatio,
    totalLosslessPorts,
    totalLogicalQueues,
    voq: voqBudget,
  };

  // Pass 2: compute per-group XOFF, XON, ECN, decay curves, watchdog, dialects
  const portsPerPipe = Math.max(1, Math.ceil(totalLosslessPorts / silicon.mmuPipes));
  const typicalConcurrency = Math.min(portsPerPipe, Math.max(2, Math.min(8, Math.ceil(portsPerPipe / 2))));
  const ecnTargets = getEcnDelayTargets(config.ecnStyle);

  const portGroupResults: PortGroupResult[] = precomputed.map(
    ({ group, guaranteedBytes, headroom, profileComparisons }) => {
      const lineRateBPerNs = group.speedGbps / 8;
      const lineRateBPerUs = lineRateBPerNs * 1000;

      // Resume floor: queue needs enough bytes to feed egress while Resume travels to peer and first packets return
      const xonResumeFloorBytes = ceilToCell(
        headroom.cableBytes + headroom.fecBytes + headroom.reactBytes,
        silicon.cellSizeBytes,
      );

      // Minimum hysteresis offset to prevent PFC ping-pong chatter:
      // Must cover at least 3×MTU AND >= 1.5us of line-rate drain so PFC does not toggle faster than link RTT
      const minHysteresisBytes = ceilToCell(
        Math.max(
          3 * group.mtuBytes,
          lineRateBPerUs * 1.5,
          group.speedGbps >= 100 ? 18432 : 8192,
        ),
        silicon.cellSizeBytes,
      );

      // Per-port on-chip SRAM low-latency spill boundary for VOQ deep-buffer chips
      const voqSramPerPortBoundaryBytes =
        silicon.architecture === 'voq_deep'
          ? ceilToCell(
              (perPipeSramBytes * silicon.usableRatio * (preset.voqSramTargetRatio ?? 0.7)) /
                Math.max(4, typicalConcurrency),
              silicon.cellSizeBytes,
            )
          : undefined;

      // Effective shared pool that this port draws from for XOFF
      let effectivePoolForXoff = perPipeRemainingSharedBytes;
      if (silicon.architecture === 'voq_deep' && voqBudget) {
        // In VOQ deep-buffer, XOFF is backed by HBM quota targeted at ~200-500us burst absorption per port
        const voqTargetBurstPool = lineRateBPerUs * 600 * Math.max(2, typicalConcurrency * 0.5);
        const fairHbmShare = voqBudget.perPipeHbmBytes / Math.max(1, portsPerPipe);
        effectivePoolForXoff = Math.min(
          fairHbmShare,
          Math.max(voqTargetBurstPool, perPipeSramBytes * 1.5),
        );
      }

      const calcDynamicXoffAtN = (n: number) => {
        const sharedShare = (alpha / (1 + n * alpha)) * effectivePoolForXoff;
        return ceilToCell(guaranteedBytes + sharedShare, silicon.cellSizeBytes);
      };

      // Baseline target ECN before XOFF clamping (respects physical minimum burst floor so 25G/50G never false-marks on 4 frames!)
      const rawEcnKmin = ceilToCell(
        Math.max(lineRateBPerUs * ecnTargets.tMinUs, ecnTargets.minKminBytes, group.mtuBytes * 12),
        silicon.cellSizeBytes,
      );
      const rawEcnKmax = ceilToCell(
        Math.max(lineRateBPerUs * ecnTargets.tMaxUs, ecnTargets.minKmaxBytes, rawEcnKmin * 3),
        silicon.cellSizeBytes,
      );

      let xoffSinglePortBytes: number;
      let xoffTypicalBytes: number;
      let xoffAllPortsBytes: number;

      if (config.xoffMode === 'dynamic') {
        xoffSinglePortBytes = calcDynamicXoffAtN(1);
        xoffTypicalBytes = calcDynamicXoffAtN(typicalConcurrency);
        xoffAllPortsBytes = calcDynamicXoffAtN(portsPerPipe);
      } else {
        const autoStatic = ceilToCell(
          Math.max(
            rawEcnKmax / 0.72,
            xonResumeFloorBytes + minHysteresisBytes * 1.5,
          ),
          silicon.cellSizeBytes,
        );
        const cappedAutoStatic =
          silicon.architecture === 'shared_mmu' && perPipeRemainingSharedBytes > 0
            ? Math.min(autoStatic, ceilToCell(perPipeRemainingSharedBytes * 0.4, silicon.cellSizeBytes))
            : autoStatic;
        const chosenStatic =
          config.staticXoffKB > 0
            ? ceilToCell(config.staticXoffKB * 1024, silicon.cellSizeBytes)
            : cappedAutoStatic;
        xoffSinglePortBytes = chosenStatic;
        xoffTypicalBytes = chosenStatic;
        xoffAllPortsBytes = chosenStatic;
      }

      // ECN calculation: strictly below typical XOFF; for VOQ also anchored firmly inside per-port on-chip SRAM boundary!
      const sramEcnCap =
        voqSramPerPortBoundaryBytes !== undefined
          ? ceilToCell(voqSramPerPortBoundaryBytes * 0.75, silicon.cellSizeBytes)
          : Number.POSITIVE_INFINITY;
      const xoffEcnCap = ceilToCell(xoffTypicalBytes * 0.72, silicon.cellSizeBytes);
      const ecnKmaxBytes = Math.max(
        ceilToCell(group.mtuBytes * 4, silicon.cellSizeBytes),
        Math.min(rawEcnKmax, xoffEcnCap, sramEcnCap),
      );
      const ecnKminBytes = Math.max(
        ceilToCell(group.mtuBytes * 2, silicon.cellSizeBytes),
        Math.min(rawEcnKmin, ceilToCell(ecnKmaxBytes * 0.4, silicon.cellSizeBytes)),
      );
      const ecnPmaxPercent =
        ecnTargets.pMax >= 100
          ? 100
          : config.incastFanIn >= 16
            ? Math.min(50, Math.round(ecnTargets.pMax * 1.5))
            : ecnTargets.pMax;
      const ecnKminDelayUs = ecnKminBytes / lineRateBPerUs;
      const ecnKmaxDelayUs = ecnKmaxBytes / lineRateBPerUs;

      // XON & XON Offset: scales proportionally with speed & headroom (never capped at 64KB for 400G/800G!)
      const targetOffset = Math.max(
        minHysteresisBytes,
        Math.min(
          Math.max(headroom.totalHeadroomBytes * 0.45, lineRateBPerUs * 2.5),
          lineRateBPerUs * 6,
        ),
      );
      const maxFeasibleOffset = Math.max(
        minHysteresisBytes,
        xoffTypicalBytes - xonResumeFloorBytes,
      );
      const xonOffsetBytes = ceilToCell(
        Math.min(targetOffset, maxFeasibleOffset),
        silicon.cellSizeBytes,
      );
      const xonBytes = Math.max(
        guaranteedBytes,
        Math.min(
          xoffTypicalBytes - minHysteresisBytes,
          Math.max(xonResumeFloorBytes, xoffTypicalBytes - xonOffsetBytes),
        ),
      );

      // Braking distance vs 1-RTT bursts
      const brakeDistanceBytes = Math.max(0, xoffTypicalBytes - ecnKminBytes);
      const singlePortRttBurstBytes = lineRateBPerUs * config.fabricRttUs;
      const incastRttBurstBytes =
        lineRateBPerUs * Math.max(1, config.incastFanIn - 1) * config.fabricRttUs;

      // Build dynamic decay curve
      const sampleNs = Array.from(
        new Set(
          [1, 2, 4, 8, 12, 16, 24, 32, 48, 64, portsPerPipe]
            .filter((n) => n >= 1 && n <= Math.max(portsPerPipe, 16))
            .sort((a, b) => a - b),
        ),
      );

      const decayCurve: DecayPoint[] = sampleNs.map((n) => {
        const eff = config.xoffMode === 'dynamic' ? calcDynamicXoffAtN(n) : xoffTypicalBytes;
        return {
          activePorts: n,
          effectiveXoffBytes: eff,
          effectiveXoffKB: Math.round(eff / 1024),
          belowEcnKmax: eff <= ecnKmaxBytes,
          belowXonFloor: eff <= xonResumeFloorBytes + minHysteresisBytes,
        };
      });

      // Exact concurrency N where dynamic XOFF crosses below ECN Kmax
      let ecnCrossoverPorts: number | null = null;
      if (config.xoffMode === 'dynamic' && effectivePoolForXoff > 0) {
        const targetShared = ecnKmaxBytes - guaranteedBytes;
        if (targetShared > 0) {
          const nCross = effectivePoolForXoff / targetShared - 1 / alpha;
          if (nCross > 0 && nCross <= portsPerPipe * 2) {
            ecnCrossoverPorts = Math.max(1, Math.floor(nCross));
          }
        }
      }

      const isSpineRole =
        group.role === 'spine_downlink' || group.role === 'leaf_uplink_spine';
      const watchdogDetectMs = isSpineRole ? 200 : 100;
      const watchdogRestoreMs = watchdogDetectMs * 2;
      const huaweiTurnOffThreshold = isSpineRole ? 90 : 90;

      // Vendor dialect mapping (explicitly preventing SONiC xoff == headroom confusion!)
      const sonicXoffBytes = headroom.totalHeadroomBytes;
      const sonicXonBytes = Math.max(
        ceilToCell(18432, silicon.cellSizeBytes),
        Math.min(xonResumeFloorBytes, Math.round(headroom.totalHeadroomBytes * 0.7)),
      );
      const sonicXonOffsetBytes = xonOffsetBytes;
      const sonicBcmSizeBytes = guaranteedBytes;
      const sonicMlnxSizeBytes = sonicXonBytes + sonicXoffBytes;

      return {
        group,
        guaranteedBytes,
        guaranteedCells: bytesToCells(guaranteedBytes, silicon.cellSizeBytes),
        headroom,
        profileComparisons,
        xoffSinglePortBytes,
        xoffTypicalBytes,
        xoffAllPortsBytes,
        xonResumeFloorBytes,
        minHysteresisBytes,
        xonOffsetBytes,
        xonBytes,
        ecnKminBytes,
        ecnKmaxBytes,
        ecnPmaxPercent,
        ecnKminDelayUs,
        ecnKmaxDelayUs,
        brakeDistanceBytes,
        incastRttBurstBytes,
        singlePortRttBurstBytes,
        decayCurve,
        ecnCrossoverPorts,
        voqSramPerPortBoundaryBytes,
        typicalConcurrency,
        portsPerPipe,
        effectivePoolForXoffBytes: effectivePoolForXoff,
        watchdogDetectMs,
        watchdogRestoreMs,
        huaweiTurnOffThreshold,
        groupNominalHeadroomBytes:
          group.portCount * group.losslessQueues * headroom.totalHeadroomBytes,
        groupGuaranteedBytes: group.portCount * group.losslessQueues * guaranteedBytes,
        dialects: {
          huaweiDynamicIndex,
          sonicDynamicTh: config.dynamicTh,
          sonicXoffBytes,
          sonicXonBytes,
          sonicXonOffsetBytes,
          sonicBcmSizeBytes,
          sonicMlnxSizeBytes,
          h3cHeadroomBytes: headroom.totalHeadroomBytes,
          ruijieAlpha: alpha,
        },
      };
    },
  );

  // Pass 3: Comprehensive Engineering Diagnostics
  const diagnostics: DiagnosticItem[] = [];

  if (config.losslessPriorities.includes(config.cnpPriority)) {
    diagnostics.push({
      id: 'cnp-pfc-conflict',
      severity: 'error',
      category: 'topology',
      title: `严重冲突：CNP 优先级 (${config.cnpPriority}) 开启了 PFC！`,
      detail: `DCQCN 的 CNP 拥塞通告包所在队列严禁启用 PFC，否则拥塞时反压帧会把降速信号本身堵死，引发严重 PFC 风暴。`,
      fix: `将 CNP 映射到独立高优先级队列（如 Priority 6 / DSCP 48），并确保仅对 RoCE 数据队列（如 Priority 3）开启 PFC。`,
    });
  }

  if (silicon.architecture === 'shared_mmu') {
    if (remainingSharedBytes <= 0) {
      diagnostics.push({
        id: 'budget-overflow',
        severity: 'error',
        category: 'budget',
        title: '整机 SRAM 缓存溢出（剩余 Shared Pool ≤ 0）',
        detail: `Headroom 池 (${(allocatedHeadroomPoolBytes / 1048576).toFixed(2)} MB) + 保底缓存已耗尽全部可用片上 SRAM (${silicon.totalBufferMB} MB × ${Math.round(silicon.usableRatio * 100)}%)。`,
        fix: `开启共享 Headroom 池（SHP 超分 2:1–3:1）、将无损队列精简为 1 个、缩短光纤长度，或改用更大缓存/VOQ 芯片。`,
      });
    } else if (sharedPoolRatio < 0.35) {
      diagnostics.push({
        id: 'budget-tight',
        severity: 'warning',
        category: 'budget',
        title: `剩余共享缓存占比偏低（仅 ${(sharedPoolRatio * 100).toFixed(1)}%）`,
        detail: `Headroom 池占用了总缓存的 ${(headroomPoolRatio * 100).toFixed(1)}%，留给动态共享池的空间不足 35%，高并发 Incast 下易提前触发 PFC 或饿死普通业务队列。`,
        fix: `建议开启 SHP 并适度提高超分比（2.0–3.0），或检查是否不必要地开启了 2 个及以上无损队列。`,
      });
    }
  } else if (voqBudget) {
    if (voqBudget.sramEcnHeadroomPressureRatio > 0.85) {
      diagnostics.push({
        id: 'voq-sram-spill',
        severity: 'warning',
        category: 'voq',
        title: `VOQ 片上 SRAM (OCB) 压力较高（${(voqBudget.sramEcnHeadroomPressureRatio * 100).toFixed(0)}%）`,
        detail: `Headroom 与保底缓存接近片上 SRAM 目标线，常规微突发可能更频繁落盘到 HBM/DRAM（虽不丢包，但会增加微秒级尾时延抖动）。`,
        fix: `确认长距接口 Headroom 允许借用 HBM 兜底，并将 ECN Kmin/Kmax 严格保持在片上 SRAM 微秒级水线内。`,
      });
    } else {
      diagnostics.push({
        id: 'voq-sram-healthy',
        severity: 'info',
        category: 'voq',
        title: `VOQ 双层缓冲健康（HBM 峰值吸收可达 ${voqBudget.maxBurstAbsorptionMsAtPeakRate.toFixed(1)} ms）`,
        detail: `已将 ECN 锚定在片上 SRAM (OCB) 低时延区内，同时保留 ${(voqBudget.totalHbmBytes / 1073741824).toFixed(1)} GB HBM 作为极端突发与长距防丢包兜底。`,
        fix: `上机核对 VOQ 的 SRAM→DRAM 溢出阈值与 ECN 标记阈值，避免按总内存百分比误配造成 Bufferbloat。`,
      });
    }
  }

  if (effectiveOversubscription > 3.2) {
    diagnostics.push({
      id: 'shp-oversub-high',
      severity: 'warning',
      category: 'budget',
      title: `SHP 共享 Headroom 池超分比过高（${effectiveOversubscription.toFixed(1)}:1）`,
      detail: `当全机超过 ${Math.round(100 / effectiveOversubscription)}% 的无损端口同时进入 PFC 反压时，共享 Headroom 池将被击穿导致丢包。`,
      fix: `AI 集合通信 AllToAll 易引发多口同时拥塞，建议将 SHP 超分比控制在 1.5:1–3.0:1 以内。`,
    });
  }

  if (config.xoffMode === 'dynamic' && config.dynamicTh >= 1) {
    diagnostics.push({
      id: 'alpha-aggressive',
      severity: 'warning',
      category: 'watermark',
      title: `动态 Alpha 偏激进（α = ${alphaLabel}，单口可占 ${Math.round((alpha / (1 + alpha)) * 100)}% 共享池）`,
      detail: `单口拥塞时可能霸占超过三分之二的共享缓存，导致同芯片其他正常端口或 BGP/LLDP 控制面队列丢包。`,
      fix: `高密智算交换机通常推荐 α = 1/8 至 1/2（dynamic_th = -3 ~ -1，华为约 dynamic 4 ~ 6），并压低有损队列 0 权重。`,
    });
  }

  if (
    config.topologyMode === 'mlag_access' &&
    !safeGroups.some((g) => g.role === 'mlag_peerlink')
  ) {
    diagnostics.push({
      id: 'mlag-peerlink-missing',
      severity: 'warning',
      category: 'topology',
      title: 'M-LAG 组网未纳管 Peer-Link 端口组',
      detail: `M-LAG 场景下跨框绕行流量会经过 Peer-Link，若 Peer-Link 漏配 PFC/ECN 将形成隐蔽丢包点；配置后亦需核查双活故障防死锁策略。`,
      fix: `添加一个角色为「M-LAG Peer-Link」的端口组参与总账与 CLI 生成，或在万卡智算网优先采用纯三层 Clos。`,
    });
  }

  for (const res of portGroupResults) {
    const g = res.group;
    if (res.xoffTypicalBytes < res.xonResumeFloorBytes + res.minHysteresisBytes) {
      diagnostics.push({
        id: `xon-infeasible-${g.id}`,
        severity: 'error',
        category: 'watermark',
        title: `[${g.name}] XOFF 空间不足以同时满足防空泡与防振荡`,
        detail: `当前典型有效 XOFF (${Math.round(res.xoffTypicalBytes / 1024)} KB) 小于「恢复防空泡下限 (${Math.round(res.xonResumeFloorBytes / 1024)} KB) + 最小迟滞 (${Math.round(res.minHysteresisBytes / 1024)} KB)」。`,
        fix: `增大剩余共享缓存（开启 SHP / 提高 Alpha / 换用更大缓存或 VOQ 设备），或缩短该组光纤长度。`,
        portGroupId: g.id,
      });
    }

    if (res.ecnKmaxBytes >= res.xoffTypicalBytes) {
      diagnostics.push({
        id: `ecn-above-xoff-${g.id}`,
        severity: 'error',
        category: 'ecn',
        title: `[${g.name}] ECN Kmax 击穿有效 XOFF（PFC 先于 ECN 触发）`,
        detail: `ECN Kmax (${Math.round(res.ecnKmaxBytes / 1024)} KB) ≥ 典型并发有效 XOFF (${Math.round(res.xoffTypicalBytes / 1024)} KB)，DCQCN 无法抢先降速。`,
        fix: `降低 ECN Kmax 或释放更多 Shared Pool / 适度调高动态 Alpha。`,
        portGroupId: g.id,
      });
    } else if (res.ecnCrossoverPorts !== null && res.ecnCrossoverPorts <= 6) {
      diagnostics.push({
        id: `ecn-crossover-early-${g.id}`,
        severity: 'warning',
        category: 'ecn',
        title: `[${g.name}] 仅 ${res.ecnCrossoverPorts} 口并发拥塞时，动态 XOFF 即会跌穿 ECN Kmax`,
        detail: `多口 Incast 时共享池动态收缩较快，并发超过 ${res.ecnCrossoverPorts} 口后将跳过 ECN 直接触发 PFC。`,
        fix: `可切到「低时延」ECN 档位压低 Kmax，或通过 SHP 释放更多剩余共享池。`,
        portGroupId: g.id,
      });
    }

    if (res.brakeDistanceBytes < res.singlePortRttBurstBytes) {
      diagnostics.push({
        id: `brake-short-${g.id}`,
        severity: 'warning',
        category: 'ecn',
        title: `[${g.name}] ECN 到 XOFF 刹车距离短于 1×Fabric RTT`,
        detail: `从 Kmin 到典型 XOFF 仅有 ${Math.round(res.brakeDistanceBytes / 1024)} KB 缓冲，小于 1 个 Fabric RTT (${config.fabricRttUs} μs) 的单口注入量 (${Math.round(res.singlePortRttBurstBytes / 1024)} KB)。`,
        fix: `将 ECN Kmin 下调以提前发 CNP，或增大可用 XOFF 空间（若为高扇入 ${config.incastFanIn}:1 Incast，建议同步调高 Pmax）。`,
        portGroupId: g.id,
      });
    }

    if (silicon.architecture === 'shared_mmu' && g.cableLengthM >= 500 && g.speedGbps >= 200) {
      diagnostics.push({
        id: `long-haul-shallow-${g.id}`,
        severity: 'warning',
        category: 'headroom',
        title: `[${g.name}] 高速长距链路（${g.speedGbps}G / ${g.cableLengthM}m）运行在浅缓存芯片`,
        detail: `仅线缆往返在途即消耗 ${Math.round(res.headroom.cableBytes / 1024)} KB/口，单口 Headroom 高达 ${Math.round(res.headroom.totalHeadroomBytes / 1024)} KB，极易挤压整机 SRAM。`,
        fix: `长距跨楼宇/园区互联建议采用深缓存 VOQ 设备（如 Jericho2/3、CE16800），或在长距段评估关闭 PFC 改纯 ECN + 自适应路由。`,
        portGroupId: g.id,
      });
    }

    if (g.losslessQueues >= 2) {
      diagnostics.push({
        id: `multi-pg-${g.id}`,
        severity: 'info',
        category: 'budget',
        title: `[${g.name}] 开启了 ${g.losslessQueues} 个无损队列，Headroom 占用成倍放大`,
        detail: `该端口组共占用名义 Headroom ${(res.groupNominalHeadroomBytes / 1048576).toFixed(2)} MB（若仅保留 1 个无损队列可立刻省出 ${((res.groupNominalHeadroomBytes * (g.losslessQueues - 1)) / g.losslessQueues / 1048576).toFixed(2)} MB）。`,
        fix: `AI 训练网推荐仅开 1 个无损队列（如 Priority 3）；仅在存算混跑隔离需求明确时开启 2 个。`,
        portGroupId: g.id,
      });
    }
  }

  const hasError = diagnostics.some((d) => d.severity === 'error');
  const hasWarning = diagnostics.some((d) => d.severity === 'warning');
  if (!hasError && !hasWarning) {
    diagnostics.unshift({
      id: 'all-healthy',
      severity: 'pass',
      category: 'watermark',
      title: '全链路水线、ECN 刹车距离与整机 Buffer 预算校验通过',
      detail: `所有端口组均满足 0 < ECN Kmin < Kmax < XOFF 与 XON 防空泡/防振荡双侧约束，整机剩余共享缓存占比 ${(sharedPoolRatio * 100).toFixed(1)}%。`,
      fix: '建议上机配置后结合对应厂商的核验命令确认芯片实测可用缓存与 Cell 大小。',
    });
  }

  return {
    silicon,
    alpha,
    alphaLabel,
    huaweiDynamicIndex,
    budget,
    portGroupResults,
    diagnostics,
    healthScore: hasError ? 'critical' : hasWarning ? 'warning' : 'healthy',
  };
}
