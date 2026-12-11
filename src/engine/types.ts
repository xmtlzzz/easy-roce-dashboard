export type ArchitectureType = 'shared_mmu' | 'voq_deep';

export type TrafficProfileId =
  | 'ai_training'
  | 'ai_inference'
  | 'tester_64b'
  | 'storage_conservative';

export type TopologyMode = 'l3_clos' | 'mlag_access' | 'direct';

export type VendorId =
  | 'huawei_ce'
  | 'h3c'
  | 'ruijie'
  | 'sonic_bcm'
  | 'sonic_mlnx'
  | 'nvidia_cumulus'
  | 'arista';

export type LinkSpeedGbps = 25 | 50 | 100 | 200 | 400 | 800;

export type MediaType = 'dac' | 'aoc' | 'sr_dr_fr_dsp' | 'lpo' | 'zr_coherent';

export type PeerType = 'rnic' | 'switch_asic' | 'storage_node';

export type PortRoleId =
  | 'leaf_downlink_nic'
  | 'leaf_uplink_spine'
  | 'spine_downlink'
  | 'mlag_peerlink'
  | 'storage_internal'
  | 'custom';

export type XoffMode = 'dynamic' | 'static';

export type HeadroomPoolMode = 'shared_shp' | 'dedicated';

export type EcnStyle = 'low_latency' | 'balanced' | 'burst_tolerant';

export interface PortGroupInput {
  id: string;
  name: string;
  role: PortRoleId;
  portCount: number;
  speedGbps: LinkSpeedGbps;
  mediaType: MediaType;
  cableLengthM: number;
  peerType: PeerType;
  mtuBytes: number;
  losslessQueues: number;
  /** Exact priorities from an audited named PFC profile. */
  losslessPriorities?: number[];
  /** Ports on the preset's native NOS. Preserve imported port identities. */
  interfaceRange?: string;
  /** Explicit port assignments when exporting the same plan to another NOS. */
  vendorInterfaces?: Partial<Record<VendorId, string>>;
  /** Used by the Mellanox dedicated headroom calculation for 8-lane ports. */
  lanes?: number;
  /** Huawei XOFF setting read from the target device or its version-specific reference. */
  huaweiDynamicLevel?: number;
}

export interface DevicePreset {
  id: string;
  name: string;
  vendor: VendorId;
  vendorLabel: string;
  series: string;
  architecture: ArchitectureType;
  /** On-chip SRAM buffer in MB */
  totalBufferMB: number;
  /** Independent MMU/ITM/Core pipes (1 = unified shared pool) */
  mmuPipes: number;
  /** Usable pool ratio after system / multicast / descriptor overhead */
  usableRatio: number;
  /** MMU allocation cell size in bytes */
  cellSizeBytes: number;
  /** Per-packet internal metadata bytes counted into cell rounding */
  internalHeaderBytes: number;
  /** Local switch MMU detection + PAUSE generation latency in ns */
  switchRxLatencyNs: number;
  /** Switch-side PFC reaction latency when acting as peer in ns */
  switchPeerLatencyNs: number;
  supportsShp: boolean;
  /** Off-chip HBM/DRAM size in MB for VOQ deep-buffer chips */
  hbmBufferMB?: number;
  /** Fraction of on-chip SRAM targeted for low-latency ECN operation in VOQ */
  voqSramTargetRatio?: number;
  /** Default dynamic_th exponent (alpha = 2^dynamicTh) */
  defaultDynamicTh: number;
  portSpec: string;
  hardwareReference?: string;
  notes: string;
  defaultTopology: TopologyMode;
  defaultPortGroups: Omit<PortGroupInput, 'id'>[];
}

export interface PlannerConfig {
  deviceId: string;
  /** Custom overrides when tweaking silicon specs */
  customSilicon: {
    enabled: boolean;
    architecture: ArchitectureType;
    totalBufferMB: number;
    hbmBufferMB: number;
    mmuPipes: number;
    usableRatio: number;
    cellSizeBytes: number;
    internalHeaderBytes: number;
    switchRxLatencyNs: number;
    switchPeerLatencyNs: number;
    supportsShp: boolean;
  };
  trafficProfile: TrafficProfileId;
  topologyMode: TopologyMode;
  xoffMode: XoffMode;
  /** Mathematical exponent k where alpha = 2^k (e.g. -3 => 1/8, -2 => 1/4, -1 => 1/2, 0 => 1) */
  dynamicTh: number;
  /** Static XOFF in KB (used only when xoffMode === 'static'; 0 = auto recommended) */
  staticXoffKB: number;
  headroomPoolMode: HeadroomPoolMode;
  /** Shared headroom pool oversubscription ratio (1.0 = no oversubscription, 2.0 = 2:1) */
  shpOversubscription: number;
  ecnStyle: EcnStyle;
  /** Expected N:1 incast fan-in degree */
  incastFanIn: number;
  /** End-to-end fabric RTT in microseconds for DCQCN braking check */
  fabricRttUs: number;
  /** Safety margin multiplier override (0 = use traffic profile default) */
  safetyFactorOverride: number;
  /** NIC peer reaction time in ns */
  nicPeerLatencyNs: number;
  /** Lossless priorities (e.g. [3] or [3, 4]) */
  losslessPriorities: number[];
  /** CNP priority (must never enable PFC) */
  cnpPriority: number;
  /** RoCEv2 DSCP value */
  roceDscp: number;
  /** CNP DSCP value */
  cnpDscp: number;
  portGroups: PortGroupInput[];
  /** Existing software PFC watchdog polling interval on the target SONiC device. */
  sonicWatchdogPollMs?: Partial<Record<'sonic_bcm' | 'sonic_mlnx', number>>;
}

export interface HeadroomBreakdown {
  cableBytes: number;
  fecBytes: number;
  reactBytes: number;
  mtuFrameBytes: number;
  rawInFlightBytes: number;
  cellInflationFactor: number;
  cellOverheadBytes: number;
  safetyFactor: number;
  safetyMarginBytes: number;
  totalHeadroomBytes: number;
  totalHeadroomCells: number;
  cableRttNs: number;
  fecRttNs: number;
  totalLoopNs: number;
}

export interface DecayPoint {
  activePorts: number;
  effectiveXoffBytes: number;
  effectiveXoffKB: number;
  belowEcnKmax: boolean;
  belowXonFloor: boolean;
}

export interface ProfileComparisonItem {
  profileId: TrafficProfileId;
  label: string;
  headroomBytes: number;
  headroomKB: number;
  headroomCells: number;
  cellInflationFactor: number;
}

export interface PortGroupResult {
  group: PortGroupInput;
  guaranteedBytes: number;
  guaranteedCells: number;
  headroom: HeadroomBreakdown;
  profileComparisons: ProfileComparisonItem[];
  /** Effective XOFF at N=1 active port (Bytes) */
  xoffSinglePortBytes: number;
  /** Effective XOFF at typical concurrency (Bytes) */
  xoffTypicalBytes: number;
  /** Effective XOFF when all ports in pipe are congested (Bytes) */
  xoffAllPortsBytes: number;
  /** Recommended resume floor (Bytes) to avoid bandwidth bubble */
  xonResumeFloorBytes: number;
  /** Minimum hysteresis offset (Bytes) to prevent PFC ping-pong */
  minHysteresisBytes: number;
  /** Recommended XON Offset (Bytes) */
  xonOffsetBytes: number;
  /** Recommended absolute XON watermark (Bytes) */
  xonBytes: number;
  /** ECN WRED recommendations */
  ecnKminBytes: number;
  ecnKmaxBytes: number;
  ecnPmaxPercent: number;
  ecnKminDelayUs: number;
  ecnKmaxDelayUs: number;
  /** DCQCN brake distance between Kmin and typical XOFF */
  brakeDistanceBytes: number;
  /** Incast 1-RTT burst injection at egress */
  incastRttBurstBytes: number;
  /** Single-port 1-RTT burst injection at ingress */
  singlePortRttBurstBytes: number;
  /** Dynamic decay curve points */
  decayCurve: DecayPoint[];
  /** Concurrency N where dynamic XOFF falls below ECN Kmax (null if never) */
  ecnCrossoverPorts: number | null;
  /** VOQ per-port on-chip SRAM low-latency spill boundary (undefined for shared_mmu) */
  voqSramPerPortBoundaryBytes?: number;
  /** Concurrency N used as typical baseline */
  typicalConcurrency: number;
  /** Maximum lossless ports competing in one MMU pipe */
  portsPerPipe: number;
  competingPgsPerPipe: number;
  /** Effective shared pool size for this pipe (for live concurrency scrubbing) */
  effectivePoolForXoffBytes: number;
  /** Recommended PFC watchdog timers */
  watchdogDetectMs: number;
  watchdogRestoreMs: number;
  huaweiTurnOffThreshold: number;
  /** Nominal total headroom across all ports & queues in this group */
  groupNominalHeadroomBytes: number;
  /** Nominal total guaranteed across all ports & queues in this group */
  groupGuaranteedBytes: number;
  /** Vendor dialect translated fields */
  dialects: {
    sonicDynamicTh: number;
    sonicXoffBytes: number; // Headroom in SONiC!
    sonicXonBytes: number;
    sonicXonOffsetBytes: number;
    sonicBcmSizeBytes: number;
    sonicMlnxSizeBytes: number;
    h3cHeadroomBytes: number;
    ruijieAlpha: number;
  };
}

export type DiagnosticSeverity = 'error' | 'warning' | 'info' | 'pass';

export interface DiagnosticItem {
  id: string;
  severity: DiagnosticSeverity;
  category: 'headroom' | 'watermark' | 'ecn' | 'budget' | 'topology' | 'voq';
  title: string;
  detail: string;
  fix: string;
  portGroupId?: string;
}

export interface BufferBudgetSummary {
  architecture: ArchitectureType;
  totalSramBytes: number;
  mmuPipes: number;
  perPipeSramBytes: number;
  systemReservedBytes: number;
  lossyMinBytes: number;
  losslessGuaranteedBytes: number;
  nominalHeadroomBytes: number;
  allocatedHeadroomPoolBytes: number;
  /** R932x poolID 0 applies a single headroom cell limit to both S9825 ITMs. */
  s9825HeadroomCellsPerItm?: number;
  effectiveOversubscription: number;
  remainingSharedBytes: number;
  perPipeRemainingSharedBytes: number;
  sharedPoolRatio: number;
  headroomPoolRatio: number;
  totalLosslessPorts: number;
  totalLogicalQueues: number;
  /** VOQ-only off-chip HBM metrics */
  voq?: {
    totalHbmBytes: number;
    perPipeHbmBytes: number;
    sramTargetBudgetBytes: number;
    sramEcnHeadroomPressureRatio: number;
    maxBurstAbsorptionMsAtPeakRate: number;
  };
}

export interface CalculationResult {
  silicon: {
    name: string;
    architecture: ArchitectureType;
    totalBufferMB: number;
    hbmBufferMB?: number;
    mmuPipes: number;
    usableRatio: number;
    cellSizeBytes: number;
    internalHeaderBytes: number;
    switchRxLatencyNs: number;
    switchPeerLatencyNs: number;
    supportsShp: boolean;
  };
  alpha: number;
  alphaLabel: string;
  budget: BufferBudgetSummary;
  portGroupResults: PortGroupResult[];
  diagnostics: DiagnosticItem[];
  healthScore: 'healthy' | 'warning' | 'critical';
}
