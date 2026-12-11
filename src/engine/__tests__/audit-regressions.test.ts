import { describe, expect, it } from 'vitest';
import { calculateRocePlan, createDefaultConfig } from '../calculator';
import { generateVendorCli } from '../cliGenerator';
import { auditHuaweiConfig } from '../configAuditor';
import { decodeConfigFromHash, encodeConfigToHash, exportMarkdownReport } from '../exporter';
import { expandPorts } from '../ports';
import type { PlannerConfig, VendorId } from '../types';

function generate(vendor: VendorId, cfg: PlannerConfig) {
  return generateVendorCli(vendor, cfg, calculateRocePlan(cfg));
}

describe('watermark limits and competition', () => {
  it('keeps an impossible static XOFF out of both CLI and LLD', () => {
    const cfg = createDefaultConfig();
    cfg.xoffMode = 'static';
    cfg.staticXoffKB = 65536;
    const plan = calculateRocePlan(cfg);
    expect(plan.healthScore).toBe('critical');
    expect(generate('huawei_ce', cfg).configText).toBe('');
    expect(exportMarkdownReport(cfg, plan, 'huawei_ce')).not.toContain('xoff static 65536 kbytes');
  });

  it('compares the 16:1 net burst against the available feedback margin', () => {
    const cfg = createDefaultConfig('bcm_tomahawk4');
    cfg.incastFanIn = 16;
    const plan = calculateRocePlan(cfg);
    const pg = plan.portGroupResults[0];
    expect(pg.incastRttBurstBytes).toBe(7500000);
    expect(pg.singlePortRttBurstBytes).toBeLessThan(pg.brakeDistanceBytes);
    expect(plan.diagnostics.some((d) => d.id === 'brake-short-' + pg.group.id)).toBe(true);
  });

  it('counts the active priorities on the actual S9825 ITM', () => {
    const cfg = createDefaultConfig('h3c_s9825_64d');
    cfg.portGroups = [cfg.portGroups[0]];
    cfg.losslessPriorities = [3, 4];
    cfg.portGroups[0].losslessQueues = 2;
    const pg = calculateRocePlan(cfg).portGroupResults[0];
    expect(pg.portsPerPipe).toBe(32);
    expect(pg.competingPgsPerPipe).toBe(64);
    expect(pg.decayCurve.at(-1)?.activePorts).toBe(64);
    const { budget, silicon } = calculateRocePlan(cfg);
    expect(budget.allocatedHeadroomPoolBytes).toBe(2 * budget.s9825HeadroomCellsPerItm! * silicon.cellSizeBytes);
    expect(generate('h3c', cfg).configText).toContain(
      `priority-flow-control poolID 0 headroom ${budget.s9825HeadroomCellsPerItm}`,
    );
  });
});

describe('ports, bindings and NOS-specific syntax', () => {
  it('uses documented Huawei hardware capacities and asks for actual CE9860 slots', () => {
    expect(calculateRocePlan(createDefaultConfig()).silicon.totalBufferMB).toBe(16);
    const cfg = createDefaultConfig('huawei_ce9860_4c');
    expect(calculateRocePlan(cfg).silicon.totalBufferMB).toBe(65);
    cfg.portGroups[0].interfaceRange = '400GE1/0/1 to 400GE1/0/16';
    expect(generate('huawei_ce', cfg).problems.join(' ')).toContain('当前识别 0 个');
  });

  it('requires a positive supported cable length in NVUE', () => {
    const cfg = createDefaultConfig('nvidia_spectrum3');
    cfg.portGroups[0].cableLengthM = 0;
    expect(generate('nvidia_cumulus', cfg).problems.join(' ')).toContain('cable-length');
  });

  it('checks the H3C WRED threshold ceiling in cells', () => {
    const cfg = createDefaultConfig('h3c_s9825_64d');
    const result = calculateRocePlan(cfg);
    result.portGroupResults[0].ecnKmaxBytes = 257863 * result.silicon.cellSizeBytes;
    expect(generateVendorCli('h3c', cfg, result).problems.join(' ')).toContain('WRED 门限');
  });

  it('flags obsolete Spectrum-3 connector numbering in a saved plan', () => {
    const cfg = createDefaultConfig('nvidia_spectrum3');
    cfg.portGroups[1].interfaceRange = 'swp33-48';
    const saved = decodeConfigFromHash('#plan=' + encodeConfigToHash(cfg))!;
    expect(generate('nvidia_cumulus', saved).problems.join(' ')).toContain('swp33');
  });

  it('blocks the older Jericho3 layout above the network-facing capacity', () => {
    const cfg = createDefaultConfig('bcm_jericho3');
    cfg.portGroups[0].portCount = 36;
    cfg.portGroups[1].portCount = 18;
    expect(calculateRocePlan(cfg).diagnostics.some(d => d.id === 'jericho3-port-capacity')).toBe(true);
  });

  it('requires a NOS-specific assignment and persists it through sharing', () => {
    const cfg = createDefaultConfig();
    expect(generate('nvidia_cumulus', cfg).configText).toBe('');
    cfg.portGroups[0].vendorInterfaces = { nvidia_cumulus: 'swp1-16' };
    cfg.portGroups[1].vendorInterfaces = { nvidia_cumulus: 'swp17-20' };
    const saved = decodeConfigFromHash('#plan=' + encodeConfigToHash(cfg))!;
    const cli = generate('nvidia_cumulus', saved);
    expect(cli.problems).toEqual([]);
    expect(cli.configText).toContain('qos congestion-control profile roce_ecn_g1');
    expect(cli.configText).not.toContain('25GE');
    cfg.portGroups[1].vendorInterfaces.nvidia_cumulus = 'swp1-4';
    expect(generate('nvidia_cumulus', cfg).configText).toBe('');
  });

  it.each([
    ['huawei_ce', 'huawei_ce6885l_48ys8cq', 'ip-dscp-inbound 10 phb af3 green'],
    ['h3c', 'h3c_s9825_64d', 'import 10 export 3'],
    ['ruijie', 'ruijie_s6980_64qc', 'mls qos map dscp-cos 10 to 3'],
    ['nvidia_cumulus', 'nvidia_spectrum4', 'dscp 10 switch-priority 3'],
    ['arista', 'bcm_jericho3', 'qos map dscp 10 to traffic-class 3'],
  ] as const)('renders the chosen DSCP for %s', (vendor, id, command) => {
    const cfg = createDefaultConfig(id);
    cfg.roceDscp = 10;
    if (vendor === 'huawei_ce') {
      for (const group of cfg.portGroups) group.huaweiDynamicLevel = 4;
    }
    const cli = generate(vendor, cfg);
    expect(cli.problems).toEqual([]);
    expect(cli.configText).toContain(command);
    if (vendor === 'h3c') {
      expect(cli.configText).toContain('interface range FourHundredGigE1/0/1 to FourHundredGigE1/0/32');
      expect(cli.configText).toMatch(
        /interface range[^\n]*\n(?: [^\n]*\n)* priority-flow-control deadlock enable/,
      );
    }
    if (vendor === 'ruijie') {
      expect(cli.configText).toContain('priority-flow-control nodrop 3 on');
      expect(cli.configText).toContain('qos queue 4 ecn');
      expect(cli.configText).toContain('wrr-queue random-detect sample-weight 4 0');
      expect(cli.dialectWarning).toContain('500');
    }
    if (vendor === 'arista') {
      expect(cli.configText).toContain('priority-flow-control pause watchdog default timeout');
      expect(cli.configText).toContain(' tx-queue 3');
      expect(cli.configText).toContain(' priority-flow-control on');
      expect(cli.configText).not.toContain('max-mark-probability');
    }
  });

  it('binds each true SONiC port/priority and exports static shared thresholds', () => {
    const cfg = createDefaultConfig('bcm_tomahawk4');
    cfg.xoffMode = 'static';
    cfg.staticXoffKB = 512;
    cfg.roceDscp = 10;
    cfg.portGroups[0].interfaceRange = 'Ethernet0..248'; // shared link from before explicit strides
    const result = calculateRocePlan(cfg);
    const data = JSON.parse(generateVendorCli('sonic_bcm', cfg, result).configText);
    expect(Object.keys(data.BUFFER_PG)).toHaveLength(64);
    expect(data.PFC_WD).toBeUndefined();
    cfg.sonicWatchdogPollMs = { sonic_bcm: 350 };
    const withWd = JSON.parse(generate('sonic_bcm', cfg).configText);
    expect(withWd.PFC_WD.Ethernet248).toEqual({ action: 'drop', detection_time: '350', restoration_time: '350' });
    expect(withWd.PFC_WD.Ethernet1).toBeUndefined();
    expect(withWd.PFC_WD.GLOBAL).toBeUndefined();
    expect(withWd.PFC_WD.Ethernet504.restoration_time).toBe('400');
    cfg.sonicWatchdogPollMs.sonic_bcm = 99;
    expect(generate('sonic_bcm', cfg).problems.join(' ')).toContain('100–1000');
    const profile = data.BUFFER_PROFILE[data.BUFFER_PG['Ethernet8|3'].profile];
    expect(data.BUFFER_POOL.ingress_lossless_pool.mode).toBe('static');
    expect(profile.dynamic_th).toBeUndefined();
    expect(+profile.static_th + +profile.size).toBe(result.portGroupResults[0].xoffTypicalBytes);
    expect(data.WRED_PROFILE[data.QUEUE['Ethernet8|3'].wred_profile]).toBeDefined();
    expect(data.DSCP_TO_TC_MAP[data.PORT_QOS_MAP.Ethernet8.dscp_to_tc_map]['10']).toBe('3');
  });
});

describe('audit and import', () => {
  const source = [
    'dcb pfc',
    ' priority 3',
    '#',
    'drop-profile mark3',
    ' color green buffer-size low-limit 10000 high-limit 50000 discard-percentage 20',
    '#',
    'interface 25GE1/0/3',
    ' dcb pfc enable mode manual',
    ' dcb pfc buffer 3 xoff dynamic 4 xon offset 6 kbytes',
    ' qos queue 3 ecn',
    ' qos queue 3 wred mark3',
    '#',
    'interface 25GE1/0/8',
    ' dcb pfc enable mode manual',
    ' dcb pfc buffer 3 xoff dynamic 5 xon offset 6 kbytes',
    '#',
    'interface 25GE1/0/4',
    ' dcb pfc buffer 3 hdrm 64 kbytes',
    '#',
  ].join('\n');

  it('preserves sparse membership and identifies the specific missing binding', () => {
    const audit = auditHuaweiConfig(source);
    expect(audit.summary.pfcPortCount).toBe(2);
    expect(audit.findings.find((f) => f.id === 'audit-ecn-missing')?.detail).toContain('25GE1/0/8');
    expect(audit.findings.some((f) => f.id === 'audit-ecn-ok')).toBe(false);
    expect(audit.summary.missingHeadroom).toBe(2);
    expect(audit.suggestedPlannerConfig?.portGroups.map(g => g.huaweiDynamicLevel)).toEqual([4, 5]);
    const cli = generate('huawei_ce', audit.suggestedPlannerConfig!);
    const roundTrip = auditHuaweiConfig(cli.configText);
    expect(roundTrip.pfcEnabledInterfaces.map(i => i.queues[0].xoffValue)).toEqual([4, 5]);
    expect(roundTrip.pfcEnabledInterfaces.map((p) => p.name)).toEqual(['25GE1/0/3', '25GE1/0/8']);
    expect(roundTrip.findings.some((f) => f.id === 'audit-ecn-ok')).toBe(true);
  });

  it('rejects ranges crossing slots and expands the default Huawei export exactly', () => {
    expect(expandPorts('huawei_ce', '25GE1/0/3 to 25GE2/0/8')).toEqual([]);
    const cfg = createDefaultConfig();
    const cli = generate('huawei_ce', cfg);
    expect(cli.configText).toBe('');
    expect(cli.problems.join(' ')).toContain('dynamic 档位');
    for (const group of cfg.portGroups) group.huaweiDynamicLevel = 4;
    cfg.dynamicTh = -2;
    const configured = generate('huawei_ce', cfg);
    expect(configured.configText).toContain('dcb pfc buffer 3 xoff dynamic 4 xon offset');
    const audit = auditHuaweiConfig(configured.configText);
    expect(audit.summary.pfcPortCount).toBe(20);
  });
});
