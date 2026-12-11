import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  FileCode2,
  Info,
  Moon,
  RotateCcw,
  Share2,
  ShieldAlert,
  Sliders,
  Sun,
  Zap,
} from 'lucide-react';
import { CliExportView } from './components/CliExportView';
import { ConfigAuditorView } from './components/ConfigAuditorView';
import { DialectTable } from './components/DialectTable';
import { ParameterRail } from './components/ParameterRail';
import { TelemetryCharts } from './components/TelemetryCharts';
import { WatermarkRuler } from './components/WatermarkRuler';
import { calculateRocePlan, createDefaultConfig } from './engine/calculator';
import { decodeConfigFromHash, encodeConfigToHash } from './engine/exporter';
import { getDevicePreset } from './engine/presets';
import type { DiagnosticSeverity, PlannerConfig, VendorId } from './engine/types';

type TabId = 'planner' | 'cli' | 'auditor';

interface QuickScenario {
  id: string;
  label: string;
  badge: string;
  build: () => { cfg: PlannerConfig; vendor: VendorId };
}

const QUICK_SCENARIOS: QuickScenario[] = [
  {
    id: 'ce6885l_mlag',
    label: 'CE6885L 25G/100G 接入',
    badge: '华为 M-LAG',
    build: () => ({
      cfg: createDefaultConfig('huawei_ce6885l_48ys8cq'),
      vendor: 'huawei_ce',
    }),
  },
  {
    id: 'th4_400g_leaf',
    label: 'TH4 64×400G AI Leaf',
    badge: '双 ITM',
    build: () => ({
      cfg: createDefaultConfig('bcm_tomahawk4'),
      vendor: 'sonic_bcm',
    }),
  },
  {
    id: 'sp4_800g_rail',
    label: 'Spectrum-4 800G 万卡 Rail',
    badge: '192B Cell',
    build: () => ({
      cfg: createDefaultConfig('nvidia_spectrum4'),
      vendor: 'nvidia_cumulus',
    }),
  },
  {
    id: 'ce16800_voq_dci',
    label: 'CE16800 VOQ 跨楼 2km DCI',
    badge: 'SRAM+HBM',
    build: () => ({
      cfg: createDefaultConfig('huawei_ce16800_voq'),
      vendor: 'huawei_ce',
    }),
  },
  {
    id: 'ce6885l_64b_stress',
    label: '48口 64B 仪表验收压测',
    badge: '极限 3×Cell',
    build: () => {
      const cfg = createDefaultConfig('huawei_ce6885l_48ys8cq');
      cfg.trafficProfile = 'tester_64b';
      cfg.headroomPoolMode = 'shared_shp';
      cfg.shpOversubscription = 2.0;
      cfg.portGroups = [
        {
          id: 'pg-stress-1',
          name: '48×25GE 全量无损验收口',
          role: 'leaf_downlink_nic',
          portCount: 48,
          speedGbps: 25,
          mediaType: 'sr_dr_fr_dsp',
          cableLengthM: 100,
          peerType: 'rnic',
          mtuBytes: 4200,
          losslessQueues: 1,
          interfaceRange: '25GE1/0/1 to 25GE1/0/48',
        },
        {
          id: 'pg-stress-2',
          name: '4×100GE 上行 / Peer-Link',
          role: 'mlag_peerlink',
          portCount: 4,
          speedGbps: 100,
          mediaType: 'sr_dr_fr_dsp',
          cableLengthM: 100,
          peerType: 'switch_asic',
          mtuBytes: 4200,
          losslessQueues: 1,
          interfaceRange: '100GE1/0/1 to 100GE1/0/4',
        },
      ];
      return { cfg, vendor: 'huawei_ce' };
    },
  },
];

const DIAG_STYLE: Record<DiagnosticSeverity, { icon: React.ReactNode; cls: string }> = {
  error: {
    icon: <AlertCircle className="w-4 h-4 text-[var(--sig-xoff)] shrink-0 mt-0.5" />,
    cls: 'border-l-[var(--sig-xoff)] bg-[var(--sig-xoff-soft)]/50',
  },
  warning: {
    icon: <AlertTriangle className="w-4 h-4 text-[var(--sig-ecn)] shrink-0 mt-0.5" />,
    cls: 'border-l-[var(--sig-ecn)] bg-[var(--sig-ecn-soft)]/50',
  },
  info: {
    icon: <Info className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5" />,
    cls: 'border-l-[var(--accent)] bg-[var(--accent-soft)]/40',
  },
  pass: {
    icon: <CheckCircle2 className="w-4 h-4 text-[var(--sig-pass)] shrink-0 mt-0.5" />,
    cls: 'border-l-[var(--sig-pass)] bg-[var(--sig-pass-soft)]/50',
  },
};

export function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof window === 'undefined') return 'light';
    return (window.localStorage.getItem('roce-theme') as 'light' | 'dark') || 'light';
  });

  const [config, setConfig] = useState<PlannerConfig>(() => {
    if (typeof window !== 'undefined' && window.location.hash) {
      const decoded = decodeConfigFromHash(window.location.hash);
      if (decoded) return decoded;
    }
    return createDefaultConfig('huawei_ce6885l_48ys8cq');
  });

  const [activeTab, setActiveTab] = useState<TabId>('planner');
  const [activeScenarioId, setActiveScenarioId] = useState<string>('ce6885l_mlag');
  const [activeGroupId, setActiveGroupId] = useState<string>(
    () => config.portGroups[0]?.id ?? 'pg-1',
  );
  const [vendor, setVendor] = useState<VendorId>(
    () => getDevicePreset(config.deviceId).vendor,
  );
  const [simConcurrency, setSimConcurrency] = useState<number>(8);
  const [shareToast, setShareToast] = useState<string | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    window.localStorage.setItem('roce-theme', theme);
  }, [theme]);

  useEffect(() => {
    if (!config.portGroups.some((g) => g.id === activeGroupId) && config.portGroups[0]) {
      setActiveGroupId(config.portGroups[0].id);
    }
  }, [config.portGroups, activeGroupId]);

  const result = useMemo(() => calculateRocePlan(config), [config]);

  const activeRes =
    result.portGroupResults.find((r) => r.group.id === activeGroupId) ??
    result.portGroupResults[0];

  // Keep simulated concurrency within valid bounds when switching devices/port counts
  const maxProbeN = activeRes.competingPgsPerPipe;
  const effectiveSimN = Math.max(1, Math.min(maxProbeN, simConcurrency));

  const handleSelectDevice = (deviceId: string) => {
    const next = createDefaultConfig(deviceId);
    next.trafficProfile = config.trafficProfile;
    setConfig(next);
    setActiveScenarioId('');
    setActiveGroupId(next.portGroups[0]?.id ?? 'pg-1');
    setVendor(getDevicePreset(deviceId).vendor);
    const nextRes = calculateRocePlan(next);
    setSimConcurrency(nextRes.portGroupResults[0]?.typicalConcurrency ?? 8);
  };

  const handleQuickScenario = (sc: QuickScenario) => {
    const { cfg, vendor: v } = sc.build();
    setConfig(cfg);
    setActiveScenarioId(sc.id);
    setActiveGroupId(cfg.portGroups[0]?.id ?? 'pg-1');
    setVendor(v);
    const nextRes = calculateRocePlan(cfg);
    setSimConcurrency(nextRes.portGroupResults[0]?.typicalConcurrency ?? 8);
  };

  const handleShareUrl = async () => {
    const encoded = encodeConfigToHash(config);
    const url = `${window.location.origin}${window.location.pathname}#plan=${encoded}`;
    window.history.replaceState(null, '', `#plan=${encoded}`);
    try {
      await navigator.clipboard.writeText(url);
      setShareToast('方案链接已复制');
    } catch {
      setShareToast('已写入地址栏 Hash');
    }
    setTimeout(() => setShareToast(null), 2200);
  };

  const handleReset = () => {
    const fresh = createDefaultConfig(config.deviceId);
    setConfig(fresh);
    setActiveGroupId(fresh.portGroups[0]?.id ?? 'pg-1');
    setSimConcurrency(8);
    window.history.replaceState(null, '', window.location.pathname);
  };

  const handleImportFromAudit = (imported: PlannerConfig) => {
    setConfig(imported);
    setActiveScenarioId('');
    setActiveGroupId(imported.portGroups[0]?.id ?? 'pg-1');
    setVendor('huawei_ce');
    setActiveTab('planner');
  };

  const errorCount = result.diagnostics.filter((d) => d.severity === 'error').length;
  const warnCount = result.diagnostics.filter((d) => d.severity === 'warning').length;

  return (
    <div className="min-h-screen flex flex-col">
      {/* Top Precision Instrument Header */}
      <header className="sticky top-0 z-30 bg-[var(--bg-panel)] border-b border-[var(--border-hairline)]">
        <div className="max-w-[1520px] mx-auto px-4 h-13 flex items-center justify-between gap-3">
          {/* Brand & Live Silicon Indicator */}
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex items-center gap-2 shrink-0">
              <img
                src="/favicon.svg"
                alt="RoCEv2 水线图标"
                className="w-7 h-7 rounded-[5px] shrink-0"
              />
              <div className="leading-tight">
                <h1 className="text-[13.5px] font-semibold tracking-tight text-[var(--ink-primary)]">
                  RoCEv2 无损水线规划台
                </h1>
                <div className="text-[10.5px] text-[var(--ink-muted)] font-mono-num hidden sm:block">
                  Headroom · XOFF/XON · ECN · VOQ / Shared-MMU
                </div>
              </div>
            </div>

            <div className="hidden lg:flex items-center gap-1.5 pl-3 border-l border-[var(--border-hairline)] text-[11px] font-mono-num">
              <span className="px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--ink-secondary)]">
                {result.silicon.name}
              </span>
              <span
                className={`px-1.5 py-0.5 rounded font-semibold ${
                  result.healthScore === 'critical'
                    ? 'bg-[var(--sig-xoff-soft)] text-[var(--sig-xoff)]'
                    : result.healthScore === 'warning'
                      ? 'bg-[var(--sig-ecn-soft)] text-[var(--sig-ecn)]'
                      : 'bg-[var(--sig-pass-soft)] text-[var(--sig-pass)]'
                }`}
              >
                {result.healthScore === 'critical'
                  ? `${errorCount} 严重冲突`
                  : result.healthScore === 'warning'
                    ? `${warnCount} 项预警`
                    : '水线健康'}
              </span>
            </div>
          </div>

          {/* Primary Navigation Tabs */}
          <nav className="flex items-center gap-1 bg-[var(--bg-subtle)] p-1 rounded-[5px] border border-[var(--border-hairline)]">
            <button
              type="button"
              onClick={() => setActiveTab('planner')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[3px] text-[12px] font-medium cursor-pointer transition-colors border ${
                activeTab === 'planner'
                  ? 'bg-[var(--bg-panel)] text-[var(--ink-primary)] border-[var(--border-strong)] shadow-2xs'
                  : 'text-[var(--ink-secondary)] border-transparent hover:text-[var(--ink-primary)]'
              }`}
            >
              <Sliders className="w-3.5 h-3.5" />
              水线规划
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('cli')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[3px] text-[12px] font-medium cursor-pointer transition-colors border ${
                activeTab === 'cli'
                  ? 'bg-[var(--bg-panel)] text-[var(--ink-primary)] border-[var(--border-strong)] shadow-2xs'
                  : 'text-[var(--ink-secondary)] border-transparent hover:text-[var(--ink-primary)]'
              }`}
            >
              <FileCode2 className="w-3.5 h-3.5" />
              配置与导出
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('auditor')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[3px] text-[12px] font-medium cursor-pointer transition-colors border ${
                activeTab === 'auditor'
                  ? 'bg-[var(--bg-panel)] text-[var(--ink-primary)] border-[var(--border-strong)] shadow-2xs'
                  : 'text-[var(--ink-secondary)] border-transparent hover:text-[var(--ink-primary)]'
              }`}
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              配置体检
            </button>
          </nav>

          {/* Utility Controls */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleShareUrl}
              className="btn-secondary !py-1 !px-2.5 text-[12px]"
              title="将当前方案参数编码至 URL 链接并复制"
            >
              {shareToast ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[var(--sig-pass)]" />
                  <span className="hidden sm:inline">{shareToast}</span>
                </>
              ) : (
                <>
                  <Share2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">分享方案</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleReset}
              className="btn-secondary !p-1.5"
              title="重置当前机型默认参数"
              aria-label="重置参数"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
              className="btn-secondary !p-1.5"
              title={theme === 'light' ? '切换机房暗色模式' : '切换日间图纸模式'}
              aria-label="切换明暗主题"
            >
              {theme === 'light' ? (
                <Moon className="w-3.5 h-3.5" />
              ) : (
                <Sun className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 max-w-[1520px] w-full mx-auto px-4 py-3.5">
        {activeTab === 'planner' && (
          <div className="flex flex-col gap-3.5">
            {/* Quick Benchmark Scenario Strip */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[var(--ink-muted)] mr-1">
                <Zap className="w-3.5 h-3.5 text-[var(--accent)]" />
                典型智算快选:
              </span>
              {QUICK_SCENARIOS.map((sc) => {
                const active = activeScenarioId === sc.id;
                return (
                  <button
                    key={sc.id}
                    type="button"
                    onClick={() => handleQuickScenario(sc)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[4px] border text-[11.5px] font-medium cursor-pointer transition-colors ${
                      active
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent)] font-semibold'
                        : 'bg-[var(--bg-panel)] text-[var(--ink-secondary)] border-[var(--border-hairline)] hover:border-[var(--border-strong)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    <span>{sc.label}</span>
                    <span className="font-mono-num text-[10px] opacity-75">{sc.badge}</span>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              {/* Left Parameter Rail */}
              <div className="lg:col-span-4 xl:col-span-3">
                <ParameterRail
                  config={config}
                  result={result}
                  activeGroupId={activeRes.group.id}
                  onSelectGroup={setActiveGroupId}
                  onChangeConfig={(next) => {
                    setConfig(next);
                    setActiveScenarioId('');
                  }}
                  onSelectDevice={handleSelectDevice}
                />
              </div>

              {/* Right Telemetry & Visualization Workspace */}
              <div className="lg:col-span-8 xl:col-span-9 flex flex-col gap-4 min-w-0">
                {/* Role Quick-Switcher Bar when multiple port groups exist */}
                {result.portGroupResults.length > 1 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11.5px] font-medium text-[var(--ink-muted)] mr-1">
                      当前观测端口组:
                    </span>
                    {result.portGroupResults.map((r) => {
                      const active = r.group.id === activeRes.group.id;
                      return (
                        <button
                          key={r.group.id}
                          type="button"
                          onClick={() => setActiveGroupId(r.group.id)}
                          className={`px-2.5 py-1 rounded-[4px] border text-[12px] font-medium cursor-pointer transition-colors ${
                            active
                              ? 'bg-[var(--accent)] text-white border-[var(--accent)]'
                              : 'bg-[var(--bg-panel)] text-[var(--ink-secondary)] border-[var(--border-hairline)] hover:border-[var(--border-strong)]'
                          }`}
                        >
                          {r.group.name}
                          <span className="font-mono-num text-[11px] opacity-80 ml-1.5">
                            {r.group.portCount}×{r.group.speedGbps}G
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Hero Signature: Interactive Dual-Ledger Watermark Ruler */}
                <WatermarkRuler
                  res={activeRes}
                  cellSizeBytes={result.silicon.cellSizeBytes}
                  architecture={result.silicon.architecture}
                  xoffMode={config.xoffMode}
                  alpha={result.alpha}
                  alphaLabel={result.alphaLabel}
                  activeProfile={config.trafficProfile}
                  simConcurrency={effectiveSimN}
                  onChangeSimConcurrency={setSimConcurrency}
                  onSelectProfile={(pid) => {
                    setConfig({ ...config, trafficProfile: pid });
                    setActiveScenarioId('');
                  }}
                />

                {/* KPI Strip + Multi-Vendor Dialect Matrix + End-to-End DSCP/Watchdog */}
                <DialectTable config={config} result={result} activeRes={activeRes} />

                {/* Headroom Breakdown + Buffer Budget + Interactive Alpha Decay Curve */}
                <TelemetryCharts
                  activeRes={activeRes}
                  budget={result.budget}
                  xoffMode={config.xoffMode}
                  alpha={result.alpha}
                  alphaLabel={result.alphaLabel}
                  cellSizeBytes={result.silicon.cellSizeBytes}
                  simConcurrency={effectiveSimN}
                  onChangeSimConcurrency={setSimConcurrency}
                />

                {/* Engineering Diagnostics Panel */}
                <section className="panel p-4">
                  <div className="flex items-center justify-between gap-2 mb-2.5">
                    <h3 className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[var(--ink-primary)]">
                      <Activity className="w-4 h-4 text-[var(--accent)]" />
                      实时边界约束与工程防呆校验（{result.diagnostics.length} 项）
                    </h3>
                    <button
                      type="button"
                      onClick={() => setActiveTab('cli')}
                      className="btn-primary !py-1 !px-2.5 text-[11.5px]"
                    >
                      <FileCode2 className="w-3.5 h-3.5" />
                      查看厂商 CLI 与导出报告
                    </button>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {result.diagnostics.map((d) => {
                      const st = DIAG_STYLE[d.severity];
                      return (
                        <div
                          key={d.id}
                          className={`p-3 rounded-[4px] border border-[var(--border-hairline)] border-l-[3px] flex items-start gap-2.5 ${st.cls}`}
                        >
                          {st.icon}
                          <div className="min-w-0">
                            <div className="text-[12.5px] font-semibold text-[var(--ink-primary)]">
                              {d.title}
                            </div>
                            <p className="text-[11.5px] text-[var(--ink-secondary)] mt-0.5 leading-relaxed">
                              {d.detail}
                            </p>
                            <p className="text-[11px] text-[var(--ink-muted)] mt-1">
                              <strong className="text-[var(--ink-secondary)]">建议：</strong>
                              {d.fix}
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'cli' && (
          <CliExportView
            config={config}
            result={result}
            vendor={vendor}
            onChangeVendor={setVendor}
            onChangeConfig={next => { setConfig(next); setActiveScenarioId(''); }}
          />
        )}

        {activeTab === 'auditor' && (
          <ConfigAuditorView onImportToPlanner={handleImportFromAudit} />
        )}
      </main>

      <footer className="border-t border-[var(--border-hairline)] bg-[var(--bg-panel)] mt-6">
        <div className="max-w-[1520px] mx-auto px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--ink-muted)]">
          <span>
            RoCEv2 无损水线规划台 · 100% 浏览器本地计算（无数据上传）· 适配 Cloudflare Workers Static Assets
          </span>
          <span className="font-mono-num">
            物理公式模型仅供参考，生产变更前请务必以设备实测 display buffer / Cell 参数复核
          </span>
        </div>
      </footer>
    </div>
  );
}

export default App;
