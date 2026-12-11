import { describe, expect, it } from 'vitest';
import { calcCellInflation, calculateRocePlan, createDefaultConfig } from '../calculator';
import { generateVendorCli } from '../cliGenerator';
import { SAMPLE_HUAWEI_CE6885L_CONFIG, auditHuaweiConfig } from '../configAuditor';
import { decodeConfigFromHash, encodeConfigToHash } from '../exporter';

describe('RoCEv2 Calibrated Physics & Dual-Architecture Calculator', () => {
  it('computes exact 64B cell inflation on 254B Broadcom cell', () => {
    const inf64 = calcCellInflation(64, 254, 0, 1.0);
    expect(inf64).toBeCloseTo(254 / 84, 3);

    const inf4200 = calcCellInflation(4200, 254, 0, 1.0);
    expect(inf4200).toBeCloseTo(4318 / 4220, 3);
  });

  it('enforces realistic 25G Headroom floor, ECN burst floor, and anti-chatter XON offset', () => {
    const cfg = createDefaultConfig('huawei_ce6885l_48ys8cq');
    const res = calculateRocePlan(cfg);
    const pg25 = res.portGroupResults[0];

    // 25G 15m fiber with 3xMTU + hardware floor should be >= 24KB (around 28KB)
    expect(pg25.headroom.totalHeadroomBytes).toBeGreaterThanOrEqual(24 * 1024);
    expect(pg25.headroom.totalHeadroomBytes).toBeLessThan(64 * 1024);

    // 25G ECN Kmin must NOT false-mark on 4 packets: >= 48KB (~12+ frames)
    expect(pg25.ecnKminBytes).toBeGreaterThanOrEqual(48 * 1024);
    expect(pg25.ecnKmaxBytes).toBeGreaterThanOrEqual(160 * 1024);
    expect(pg25.ecnKmaxBytes).toBeLessThan(pg25.xoffTypicalBytes);

    // XON offset must cover at least 3xMTU (~12.6KB)
    expect(pg25.xonOffsetBytes).toBeGreaterThanOrEqual(3 * 4200);
  });

  it('produces realistic 400G 100m fiber Headroom, high-speed XON offset, and multi-pipe decay on TH4', () => {
    const cfg = createDefaultConfig('bcm_tomahawk4');
    const res = calculateRocePlan(cfg);

    expect(res.silicon.mmuPipes).toBe(2);
    expect(res.budget.perPipeSramBytes).toBeCloseTo(res.budget.totalSramBytes / 2, 0);

    const uplink = res.portGroupResults[1];
    // Cable RTT = 2 * 100 * 5ns = 1000ns => 50 B/ns * 1000ns = 50,000 B exact!
    expect(uplink.headroom.cableBytes).toBeCloseTo(50000, 0);
    expect(uplink.headroom.totalHeadroomBytes % 254).toBe(0);
    expect(uplink.headroom.totalHeadroomBytes).toBeGreaterThan(150 * 1024);
    expect(uplink.headroom.totalHeadroomBytes).toBeLessThan(260 * 1024);

    // At 400G, XON offset must scale with line rate (>= 75 KB, never stuck at tiny 48 KB!)
    expect(uplink.xonOffsetBytes).toBeGreaterThanOrEqual(75 * 1024);

    // Dynamic decay must strictly decrease as N grows
    expect(uplink.xoffSinglePortBytes).toBeGreaterThan(uplink.xoffTypicalBytes);
    expect(uplink.xoffTypicalBytes).toBeGreaterThan(uplink.xoffAllPortsBytes);

    // 64B tester headroom must be significantly larger (~2.3x+) than AI training
    const aiH = uplink.profileComparisons.find((p) => p.profileId === 'ai_training')!.headroomBytes;
    const t64H = uplink.profileComparisons.find((p) => p.profileId === 'tester_64b')!.headroomBytes;
    expect(t64H / aiH).toBeGreaterThan(2.3);
  });

  it('handles VOQ Deep-Buffer per-port SRAM boundary (~2-6 MB) and keeps ECN inside SRAM', () => {
    const cfg = createDefaultConfig('huawei_ce16800_voq');
    const res = calculateRocePlan(cfg);

    expect(res.silicon.architecture).toBe('voq_deep');
    expect(res.budget.voq).toBeDefined();
    expect(res.budget.voq!.totalHbmBytes).toBe(8192 * 1024 * 1024);

    for (const pg of res.portGroupResults) {
      expect(pg.voqSramPerPortBoundaryBytes).toBeDefined();
      // Per-port SRAM boundary on 48MB OCB should be realistic (~2-6 MB, not 16.8 MB!)
      expect(pg.voqSramPerPortBoundaryBytes!).toBeGreaterThan(1.5 * 1024 * 1024);
      expect(pg.voqSramPerPortBoundaryBytes!).toBeLessThan(8 * 1024 * 1024);
      // ECN Kmax strictly below per-port SRAM boundary & below HBM-backed XOFF
      expect(pg.ecnKmaxBytes).toBeLessThan(pg.voqSramPerPortBoundaryBytes!);
      expect(pg.ecnKmaxBytes).toBeLessThan(pg.xoffTypicalBytes);
      expect(pg.ecnKmaxDelayUs).toBeLessThan(50);
    }
  });

  it('flags critical error when CNP priority overlaps PFC lossless priority', () => {
    const cfg = createDefaultConfig('huawei_ce6885l_48ys8cq');
    cfg.losslessPriorities = [3, 6];
    cfg.cnpPriority = 6;
    const res = calculateRocePlan(cfg);

    expect(res.healthScore).toBe('critical');
    expect(res.diagnostics.some((d) => d.id === 'cnp-pfc-conflict')).toBe(true);
  });
});

describe('Multi-Vendor CLI Generator & URL Share Roundtrip', () => {
  it.each(['shared_shp', 'dedicated'] as const)('rounds Mellanox reservations for %s', mode => {
    const cfg = createDefaultConfig('nvidia_spectrum3');
    cfg.headroomPoolMode = mode;
    const res = calculateRocePlan(cfg);
    const json = JSON.parse(generateVendorCli('sonic_mlnx', cfg, res).configText);
    for (const [i, port] of ['Ethernet0', 'Ethernet128'].entries()) {
      const profile = json.BUFFER_PROFILE[json.BUFFER_PG[port + '|3'].profile];
      const pg = res.portGroupResults[i];
      const aligned = (bytes: number) => Math.ceil(bytes / 1024) * 1024;
      expect(+profile.xoff).toBe(aligned(pg.headroom.totalHeadroomBytes));
      const overhead = pg.group.lanes === 8 ? pg.group.mtuBytes : 0;
      expect(+profile.size).toBe(mode === 'shared_shp' ? +profile.xon : aligned(+profile.xon + +profile.xoff + overhead));
    }
    expect(+json.BUFFER_POOL.ingress_lossless_pool.xoff > 0).toBe(mode === 'shared_shp');
  });

  it('generates calibrated Huawei V300R025 CLI syntax cleanly without management IPs', () => {
    const cfg = createDefaultConfig('huawei_ce6885l_48ys8cq');
    for (const group of cfg.portGroups) group.huaweiDynamicLevel = 4;
    const res = calculateRocePlan(cfg);
    const cli = generateVendorCli('huawei_ce', cfg, res);

    expect(cli.configText).toContain('dcb pfc dscp-mapping enable slot 1');
    expect(cli.configText).toContain('qos buffer headroom-pool size');
    expect(cli.configText).toContain('color green buffer-size low-limit');
    expect(cli.configText).toContain('qos queue 3 wred roce_ecn_g1');
    expect(cli.configText).toContain('qos queue 3 ecn');
    expect(cli.configText).toContain('qos buffer queue 0 shared-threshold dynamic 1');
    expect(cli.configText).not.toContain('ip address');
  });

  it('round-trips PlannerConfig via URL hash cleanly', () => {
    const cfg = createDefaultConfig('huawei_ce9860_4c');
    cfg.trafficProfile = 'tester_64b';
    cfg.shpOversubscription = 2.5;
    const encoded = encodeConfigToHash(cfg);
    const decoded = decodeConfigFromHash(`#plan=${encoded}`);
    expect(decoded).toEqual(cfg);
  });
});

describe('Huawei CloudEngine Config Auditor', () => {
  it('audits sample CE6885L config accurately across pool, offset, ECN, and M-LAG checks', () => {
    const audit = auditHuaweiConfig(SAMPLE_HUAWEI_CE6885L_CONFIG, 4200, 30, 'ai_training');

    expect(audit.sysname).toBe('Sample_Leaf_CE6885L');
    expect(audit.headroomPoolMB).toBe(6);
    expect(audit.dscpMappingEnabled).toBe(true);
    expect(audit.summary.pfcPortCount).toBe(4);
    expect(audit.summary.totalQueueInstances).toBe(8);
    expect(audit.summary.nominalHeadroomMB).toBeCloseTo(4.0, 2);
    expect(audit.summary.simulated48PortHeadroomMB).toBeCloseTo(48.0, 1);

    expect(audit.findings.some((f) => f.id === 'audit-xon-offset-small')).toBe(true);
    expect(audit.findings.some((f) => f.id === 'audit-ecn-missing' && f.severity === 'error')).toBe(true);
    expect(audit.findings.some((f) => f.id === 'audit-mlag-peerlink')).toBe(true);
    expect(audit.findings.some((f) => f.id === 'audit-ai-port-missed')).toBe(true);
    expect(audit.suggestedPlannerConfig).not.toBeNull();

    const audit1500 = auditHuaweiConfig(SAMPLE_HUAWEI_CE6885L_CONFIG, 1500, 30, 'storage');
    expect(audit1500.findings.some((f) => f.id === 'audit-xon-offset-ok')).toBe(true);
  });
});
