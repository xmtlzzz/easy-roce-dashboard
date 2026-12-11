import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Cpu,
  Plus,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { formatKBInt } from '../engine/format';
import {
  DEVICE_PRESETS,
  MEDIA_PRESETS,
  PEER_LABELS,
  ROLE_LABELS,
  TRAFFIC_PROFILES,
  getDevicePreset,
} from '../engine/presets';
import type {
  ArchitectureType,
  CalculationResult,
  EcnStyle,
  LinkSpeedGbps,
  MediaType,
  PeerType,
  PlannerConfig,
  PortGroupInput,
  PortRoleId,
  TopologyMode,
  TrafficProfileId,
} from '../engine/types';

interface ParameterRailProps {
  config: PlannerConfig;
  result: CalculationResult;
  activeGroupId: string;
  onSelectGroup: (id: string) => void;
  onChangeConfig: (next: PlannerConfig) => void;
  onSelectDevice: (deviceId: string) => void;
}

const SPEED_OPTIONS: LinkSpeedGbps[] = [25, 50, 100, 200, 400, 800];
const MTU_OPTIONS = [
  { value: 1500, label: '1500B (标准)' },
  { value: 4200, label: '4200B (RoCE 4KB)' },
  { value: 9000, label: '9000B' },
  { value: 9216, label: '9216B (巨帧)' },
];
const QUICK_LENGTHS = [3, 15, 100, 300, 2000];
const QUICK_ALPHA_STEPS = [
  { th: -4, label: '1/16' },
  { th: -3, label: '1/8' },
  { th: -2, label: '1/4' },
  { th: -1, label: '1/2' },
  { th: 0, label: '1' },
  { th: 1, label: '2' },
];

// Logarithmic mapping for smooth 1m -> 5000m cable length slider
function lengthToSlider(m: number): number {
  const clamped = Math.max(1, Math.min(5000, m));
  return Math.round((Math.log10(clamped) / Math.log10(5000)) * 100);
}
function sliderToLength(val: number): number {
  const raw = Math.pow(5000, val / 100);
  if (raw < 10) return Math.round(raw);
  if (raw < 100) return Math.round(raw / 5) * 5;
  if (raw < 1000) return Math.round(raw / 25) * 25;
  return Math.round(raw / 100) * 100;
}

export const ParameterRail: React.FC<ParameterRailProps> = ({
  config,
  result,
  activeGroupId,
  onSelectGroup,
  onChangeConfig,
  onSelectDevice,
}) => {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const preset = getDevicePreset(config.deviceId);
  const effectiveArch: ArchitectureType = config.customSilicon.enabled
    ? config.customSilicon.architecture
    : preset.architecture;

  const updateGroup = (id: string, patch: Partial<PortGroupInput>) => {
    onChangeConfig({
      ...config,
      portGroups: config.portGroups.map((g) => (g.id === id ? { ...g, ...patch } : g)),
    });
  };

  const addGroup = () => {
    const newId = `pg-${Date.now()}`;
    const nextGroup: PortGroupInput = {
      id: newId,
      name: `新增端口组 ${config.portGroups.length + 1}`,
      role: 'leaf_uplink_spine',
      portCount: 8,
      speedGbps: 100,
      mediaType: 'sr_dr_fr_dsp',
      cableLengthM: 100,
      peerType: 'switch_asic',
      mtuBytes: 4200,
      losslessQueues: 1,
      interfaceRange: '',
    };
    onChangeConfig({
      ...config,
      portGroups: [...config.portGroups, nextGroup],
    });
    onSelectGroup(newId);
  };

  const removeGroup = (id: string) => {
    if (config.portGroups.length <= 1) return;
    const remaining = config.portGroups.filter((g) => g.id !== id);
    onChangeConfig({ ...config, portGroups: remaining });
    if (activeGroupId === id && remaining.length > 0) {
      onSelectGroup(remaining[0].id);
    }
  };

  const togglePriority = (prio: number) => {
    const exists = config.losslessPriorities.includes(prio);
    const next = exists
      ? config.losslessPriorities.filter((p) => p !== prio)
      : [...config.losslessPriorities, prio].sort((a, b) => a - b);
    if (next.length === 0) return;
    onChangeConfig({ ...config, losslessPriorities: next });
  };

  return (
    <aside className="flex flex-col gap-3">
      {/* 1. Device & Silicon Preset */}
      <div className="panel p-3.5">
        <div className="flex items-center justify-between gap-2 mb-2">
          <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--ink-primary)]">
            <Cpu className="w-3.5 h-3.5 text-[var(--accent)]" />
            交换机 / 芯片型号
          </span>
          <span
            className={`font-mono-num text-[10.5px] font-semibold px-1.5 py-0.5 rounded border ${
              effectiveArch === 'voq_deep'
                ? 'bg-[var(--sig-voq-soft)] text-[var(--sig-voq)] border-[var(--sig-voq)]/30'
                : 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent-border)]'
            }`}
          >
            {effectiveArch === 'voq_deep' ? 'VOQ 深缓存' : 'Shared-MMU'}
          </span>
        </div>

        <select
          className="field-input font-medium"
          value={config.deviceId}
          onChange={(e) => onSelectDevice(e.target.value)}
          aria-label="选择交换机或芯片预设"
        >
          <optgroup label="华为 CloudEngine（含深缓存 VOQ）">
            {DEVICE_PRESETS.filter((d) => d.vendor === 'huawei_ce').map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} · {d.totalBufferMB}MB{d.hbmBufferMB ? `+${d.hbmBufferMB / 1024}GB HBM` : ''}
              </option>
            ))}
          </optgroup>
          <optgroup label="Broadcom 通用芯片（Tomahawk / Jericho VOQ）">
            {DEVICE_PRESETS.filter((d) => d.id.startsWith('bcm_')).map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} · {d.totalBufferMB}MB{d.hbmBufferMB ? `+${d.hbmBufferMB / 1024}GB HBM` : ''}
              </option>
            ))}
          </optgroup>
          <optgroup label="NVIDIA Spectrum">
            {DEVICE_PRESETS.filter((d) => d.id.startsWith('nvidia_')).map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} · {d.totalBufferMB}MB / {d.cellSizeBytes}B Cell
              </option>
            ))}
          </optgroup>
          <optgroup label="H3C / 锐捷国产智算主力">
            {DEVICE_PRESETS.filter((d) => d.vendor === 'h3c' || d.vendor === 'ruijie').map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} · {Number(d.totalBufferMB.toFixed(2))} MB
              </option>
            ))}
          </optgroup>
        </select>

        <div className="mt-2 px-2.5 py-1.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[11px] font-mono-num text-[var(--ink-secondary)] flex flex-wrap justify-between gap-1">
          <span>{preset.portSpec.split('（')[0]}</span>
          <span>
            模型 Cell {result.silicon.cellSizeBytes}B · {result.silicon.mmuPipes} Pipe
          </span>
        </div>
        <p className="mt-1.5 text-[11px] text-[var(--ink-muted)]">
          {preset.notes}
          {preset.hardwareReference && (
            <> <a href={preset.hardwareReference} target="_blank" rel="noreferrer" className="text-[var(--accent)] underline">厂商规格</a></>
          )}
        </p>

        <label className="mt-2 inline-flex items-center gap-2 text-[11.5px] text-[var(--ink-secondary)] cursor-pointer select-none">
          <input
            type="checkbox"
            checked={config.customSilicon.enabled}
            onChange={(e) =>
              onChangeConfig({
                ...config,
                customSilicon: {
                  ...config.customSilicon,
                  enabled: e.target.checked,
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
              })
            }
          />
          自定义覆写芯片缓存 / Cell / VOQ
        </label>

        {config.customSilicon.enabled && (
          <div className="mt-2 pt-2 border-t border-[var(--border-hairline)] grid grid-cols-2 gap-2">
            <div className="col-span-2">
              <span className="field-label">芯片架构模式</span>
              <select
                className="field-input"
                value={config.customSilicon.architecture}
                onChange={(e) =>
                  onChangeConfig({
                    ...config,
                    customSilicon: {
                      ...config.customSilicon,
                      architecture: e.target.value as ArchitectureType,
                    },
                  })
                }
              >
                <option value="shared_mmu">浅缓存共享内存 (Shared-Memory MMU)</option>
                <option value="voq_deep">深缓存 VOQ (SRAM OCB + HBM/DRAM)</option>
              </select>
            </div>
            <div>
              <span className="field-label">片上 SRAM (MB)</span>
              <input
                type="number"
                min={4}
                max={1024}
                className="field-input font-mono-num"
                value={config.customSilicon.totalBufferMB}
                onChange={(e) =>
                  onChangeConfig({
                    ...config,
                    customSilicon: {
                      ...config.customSilicon,
                      totalBufferMB: Number(e.target.value) || 32,
                    },
                  })
                }
              />
            </div>
            <div>
              <span className="field-label">Cell 大小 (Bytes)</span>
              <input
                type="number"
                min={64}
                max={1024}
                className="field-input font-mono-num"
                value={config.customSilicon.cellSizeBytes}
                onChange={(e) =>
                  onChangeConfig({
                    ...config,
                    customSilicon: {
                      ...config.customSilicon,
                      cellSizeBytes: Number(e.target.value) || 254,
                    },
                  })
                }
              />
            </div>
            <div>
              <span className="field-label">独立 Pipe/ITM 数</span>
              <input
                type="number"
                min={1}
                max={8}
                className="field-input font-mono-num"
                value={config.customSilicon.mmuPipes}
                onChange={(e) =>
                  onChangeConfig({
                    ...config,
                    customSilicon: {
                      ...config.customSilicon,
                      mmuPipes: Math.max(1, Number(e.target.value) || 1),
                    },
                  })
                }
              />
            </div>
            {config.customSilicon.architecture === 'voq_deep' && (
              <div>
                <span className="field-label">片外 HBM (MB)</span>
                <input
                  type="number"
                  min={512}
                  max={65536}
                  step={1024}
                  className="field-input font-mono-num"
                  value={config.customSilicon.hbmBufferMB}
                  onChange={(e) =>
                    onChangeConfig({
                      ...config,
                      customSilicon: {
                        ...config.customSilicon,
                        hbmBufferMB: Number(e.target.value) || 8192,
                      },
                    })
                  }
                />
              </div>
            )}
          </div>
        )}
      </div>

      {/* 2. Accordion Multi-Role Port Groups (Compact & Tactile) */}
      <div className="panel p-3.5">
        <div className="flex items-center justify-between gap-2 mb-2.5">
          <div>
            <h3 className="text-[12.5px] font-semibold text-[var(--ink-primary)]">
              端口角色组（点击切换并编辑）
            </h3>
          </div>
          <button type="button" onClick={addGroup} className="btn-secondary !px-2 !py-0.5 text-[11.5px]">
            <Plus className="w-3.5 h-3.5" />
            添加组
          </button>
        </div>

        <div className="flex flex-col gap-2">
          {config.portGroups.map((g) => {
            const isSelected = g.id === activeGroupId;
            const gRes = result.portGroupResults.find((r) => r.group.id === g.id);
            return (
              <div
                key={g.id}
                className={`rounded-[5px] border transition-colors ${
                  isSelected
                    ? 'bg-[var(--bg-elevated)] border-[var(--accent)]'
                    : 'bg-[var(--bg-panel)] border-[var(--border-hairline)] hover:border-[var(--border-strong)]'
                }`}
              >
                {/* Accordion Header Row */}
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => onSelectGroup(g.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectGroup(g.id);
                    }
                  }}
                  className="px-2.5 py-2 flex items-center justify-between gap-2 cursor-pointer"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    {isSelected ? (
                      <ChevronDown className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="text-[12px] font-semibold text-[var(--ink-primary)] truncate">
                        {g.name}
                      </div>
                      <div className="font-mono-num text-[10.5px] text-[var(--ink-muted)]">
                        {g.portCount}×{g.speedGbps}G · {g.cableLengthM}m · MTU {g.mtuBytes}B
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {gRes && (
                      <span className="font-mono-num text-[10.5px] font-semibold px-1.5 py-0.5 rounded bg-[var(--sig-hdm-soft)] text-[var(--sig-hdm)]">
                        HDM {formatKBInt(gRes.headroom.totalHeadroomBytes)}K
                      </span>
                    )}
                    {config.portGroups.length > 1 && (
                      <button
                        type="button"
                        title="删除该端口组"
                        onClick={(e) => {
                          e.stopPropagation();
                          removeGroup(g.id);
                        }}
                        className="p-1 rounded text-[var(--ink-muted)] hover:text-[var(--sig-xoff)] hover:bg-[var(--sig-xoff-soft)] cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Expanded Inline Controls ONLY for active group */}
                {isSelected && (
                  <div className="px-2.5 pb-3 pt-2 border-t border-[var(--border-hairline)] flex flex-col gap-2.5">
                    <input
                      type="text"
                      className="field-input !py-1 !text-[12px] font-medium"
                      value={g.name}
                      onChange={(e) => updateGroup(g.id, { name: e.target.value })}
                      aria-label="端口组名称"
                    />

                    {/* Live Cable Length Slider + Quick Presets */}
                    <div className="p-2 rounded bg-[var(--bg-panel)] border border-[var(--border-hairline)]">
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <span className="text-[11px] font-semibold text-[var(--ink-secondary)]">
                          最大线缆长度（实时联动 Headroom）
                        </span>
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            min={1}
                            max={40000}
                            className="field-input font-mono-num !w-[68px] !py-0.5 !px-1.5 !text-[11.5px] text-right"
                            value={g.cableLengthM}
                            onChange={(e) =>
                              updateGroup(g.id, {
                                cableLengthM: Math.max(0, Number(e.target.value) || 0),
                              })
                            }
                            aria-label="最大线缆长度（米）"
                          />
                          <span className="font-mono-num text-[11px] text-[var(--ink-muted)]">m</span>
                        </div>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        className="bench-slider"
                        value={lengthToSlider(g.cableLengthM)}
                        onChange={(e) =>
                          updateGroup(g.id, {
                            cableLengthM: sliderToLength(Number(e.target.value)),
                          })
                        }
                        aria-label="拖动调整线缆长度"
                      />
                      <div className="flex gap-1 mt-1.5">
                        {QUICK_LENGTHS.map((len) => (
                          <button
                            key={len}
                            type="button"
                            onClick={() => updateGroup(g.id, { cableLengthM: len })}
                            className={`flex-1 py-0.5 rounded text-[10.5px] font-mono-num border cursor-pointer transition-colors ${
                              g.cableLengthM === len
                                ? 'bg-[var(--accent)] text-white border-[var(--accent)]'
                                : 'bg-[var(--bg-elevated)] text-[var(--ink-secondary)] border-[var(--border-hairline)] hover:border-[var(--border-strong)]'
                            }`}
                          >
                            {len >= 1000 ? `${len / 1000}km` : `${len}m`}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <span className="field-label">端口数量</span>
                        <input
                          type="number"
                          min={1}
                          max={256}
                          className="field-input font-mono-num !text-[12px]"
                          value={g.portCount}
                          onChange={(e) =>
                            updateGroup(g.id, { portCount: Math.max(1, Number(e.target.value) || 1) })
                          }
                        />
                      </div>
                      <div>
                        <span className="field-label">端口速率</span>
                        <select
                          className="field-input font-mono-num !text-[12px]"
                          value={g.speedGbps}
                          onChange={(e) =>
                            updateGroup(g.id, { speedGbps: Number(e.target.value) as LinkSpeedGbps })
                          }
                        >
                          {SPEED_OPTIONS.map((sp) => (
                            <option key={sp} value={sp}>
                              {sp} GE
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <span className="field-label">链路角色</span>
                        <select
                          className="field-input !text-[11.5px]"
                          value={g.role}
                          onChange={(e) => {
                            const role = e.target.value as PortRoleId;
                            const autoPeer: PeerType =
                              role === 'leaf_downlink_nic'
                                ? 'rnic'
                                : role === 'storage_internal'
                                  ? 'storage_node'
                                  : 'switch_asic';
                            updateGroup(g.id, { role, peerType: autoPeer });
                          }}
                        >
                          {(Object.keys(ROLE_LABELS) as PortRoleId[]).map((rk) => (
                            <option key={rk} value={rk}>
                              {ROLE_LABELS[rk]}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <span className="field-label">对端类型</span>
                        <select
                          className="field-input !text-[11.5px]"
                          value={g.peerType}
                          onChange={(e) =>
                            updateGroup(g.id, { peerType: e.target.value as PeerType })
                          }
                        >
                          {(Object.keys(PEER_LABELS) as PeerType[]).map((pk) => (
                            <option key={pk} value={pk}>
                              {PEER_LABELS[pk].label.split(' ')[0]}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <span className="field-label">光模块 / 介质</span>
                        <select
                          className="field-input !text-[11.5px]"
                          value={g.mediaType}
                          onChange={(e) =>
                            updateGroup(g.id, { mediaType: e.target.value as MediaType })
                          }
                        >
                          {(Object.keys(MEDIA_PRESETS) as MediaType[]).map((mk) => (
                            <option key={mk} value={mk}>
                              {MEDIA_PRESETS[mk].label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <span className="field-label">三层 MTU</span>
                        <select
                          className="field-input font-mono-num !text-[11.5px]"
                          value={g.mtuBytes}
                          onChange={(e) => updateGroup(g.id, { mtuBytes: Number(e.target.value) })}
                        >
                          {MTU_OPTIONS.map((m) => (
                            <option key={m.value} value={m.value}>
                              {m.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="col-span-2">
                        <span className="field-label">无损队列数（单队列最省缓存）</span>
                        <div className="grid grid-cols-3 gap-1">
                          {[1, 2, 3].map((q) => (
                            <button
                              key={q}
                              type="button"
                              onClick={() => updateGroup(g.id, { losslessQueues: q, losslessPriorities: undefined })}
                              className={`py-1 rounded text-[11px] font-mono-num border cursor-pointer ${
                                g.losslessQueues === q
                                  ? 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent)] font-semibold'
                                  : 'bg-[var(--bg-panel)] text-[var(--ink-secondary)] border-[var(--border-hairline)]'
                              }`}
                            >
                              {q} 队列{q === 1 ? ' (推荐)' : ''}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* 3. Live Tactile Knobs: Traffic Profile, Alpha Stepper, SHP Slider, ECN Style */}
      <div className="panel p-3.5 flex flex-col gap-3">
        <div>
          <span className="field-label">业务负载档位（实时对比 Cell 膨胀）</span>
          <div className="grid grid-cols-2 gap-1.5">
            {(Object.keys(TRAFFIC_PROFILES) as TrafficProfileId[]).map((pid) => {
              const p = TRAFFIC_PROFILES[pid];
              const active = config.trafficProfile === pid;
              return (
                <button
                  key={pid}
                  type="button"
                  onClick={() => onChangeConfig({ ...config, trafficProfile: pid })}
                  className={`px-2 py-1.5 text-left rounded-[4px] border text-[11.5px] font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--accent)] text-white border-[var(--accent)]'
                      : 'bg-[var(--bg-elevated)] text-[var(--ink-secondary)] border-[var(--border-hairline)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  {p.shortLabel}
                </button>
              );
            })}
          </div>
        </div>

        {/* Direct Dynamic Alpha Stepper */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <span className="field-label !mb-0">动态 XOFF 模型系数 α</span>
            <button
              type="button"
              onClick={() =>
                onChangeConfig({
                  ...config,
                  xoffMode: config.xoffMode === 'dynamic' ? 'static' : 'dynamic',
                })
              }
              className="text-[10.5px] font-mono-num text-[var(--accent)] hover:underline cursor-pointer"
            >
              {config.xoffMode === 'dynamic' ? '切静态KB' : '切动态α'}
            </button>
          </div>
          {config.xoffMode === 'dynamic' ? (
            <div className="grid grid-cols-6 gap-1">
              {QUICK_ALPHA_STEPS.map((st) => {
                const active = config.dynamicTh === st.th;
                return (
                  <button
                    key={st.th}
                    type="button"
                    onClick={() => onChangeConfig({ ...config, dynamicTh: st.th })}
                    title={`α = ${st.label}, SONiC dynamic_th = ${st.th}`}
                    className={`py-1 rounded border text-center cursor-pointer transition-colors ${
                      active
                        ? 'bg-[var(--accent)] text-white border-[var(--accent)]'
                        : 'bg-[var(--bg-elevated)] text-[var(--ink-secondary)] border-[var(--border-hairline)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <div className="font-mono-num text-[11px] font-semibold leading-tight">
                      {st.label}
                    </div>
                    <div className={`font-mono-num text-[9px] ${active ? 'text-white/80' : 'text-[var(--ink-muted)]'}`}>
                      {st.th}
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={0}
                max={65536}
                placeholder="0 = 自动推荐"
                className="field-input font-mono-num"
                value={config.staticXoffKB}
                onChange={(e) =>
                  onChangeConfig({ ...config, staticXoffKB: Number(e.target.value) || 0 })
                }
              />
              <span className="font-mono-num text-[11.5px] text-[var(--ink-muted)] shrink-0">
                KB (0=自动)
              </span>
            </div>
          )}
        </div>

        {/* Live SHP Oversubscription Slider */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <span className="field-label !mb-0">
              Headroom 池策略（{config.headroomPoolMode === 'shared_shp' ? `SHP ${config.shpOversubscription.toFixed(1)}:1` : '独占 1:1'}）
            </span>
            <button
              type="button"
              onClick={() =>
                onChangeConfig({
                  ...config,
                  headroomPoolMode:
                    config.headroomPoolMode === 'shared_shp' ? 'dedicated' : 'shared_shp',
                })
              }
              className="text-[10.5px] font-mono-num text-[var(--accent)] hover:underline cursor-pointer"
            >
              {config.headroomPoolMode === 'shared_shp' ? '切独占' : '切共享SHP'}
            </button>
          </div>
          {config.headroomPoolMode === 'shared_shp' && (
            <input
              type="range"
              min={1}
              max={5}
              step={0.5}
              className="bench-slider"
              value={config.shpOversubscription}
              onChange={(e) =>
                onChangeConfig({ ...config, shpOversubscription: Number(e.target.value) })
              }
              aria-label="共享 Headroom 池超分比"
            />
          )}
        </div>

        {/* ECN Style & Topology Mode */}
        <div className="grid grid-cols-1 gap-2">
          <div>
            <span className="field-label">ECN 拥塞标记策略</span>
            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  { id: 'low_latency', label: '低时延 20%' },
                  { id: 'balanced', label: '标准 20%' },
                  { id: 'burst_tolerant', label: '宽区间 100%' },
                ] as { id: EcnStyle; label: string }[]
              ).map((e) => (
                <button
                  key={e.id}
                  type="button"
                  onClick={() => onChangeConfig({ ...config, ecnStyle: e.id })}
                  className={`py-1 rounded border text-[11px] font-medium cursor-pointer ${
                    config.ecnStyle === e.id
                      ? 'bg-[var(--sig-ecn-soft)] text-[var(--sig-ecn)] border-[var(--sig-ecn)] font-semibold'
                      : 'bg-[var(--bg-elevated)] text-[var(--ink-secondary)] border-[var(--border-hairline)]'
                  }`}
                >
                  {e.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <span className="field-label">组网形态</span>
            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  { id: 'l3_clos', label: '纯三层 Clos' },
                  { id: 'mlag_access', label: 'M-LAG 双活' },
                  { id: 'direct', label: '单机直连' },
                ] as { id: TopologyMode; label: string }[]
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onChangeConfig({ ...config, topologyMode: t.id })}
                  className={`py-1 rounded border text-[11px] font-medium cursor-pointer ${
                    config.topologyMode === t.id
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent)] font-semibold'
                      : 'bg-[var(--bg-elevated)] text-[var(--ink-secondary)] border-[var(--border-hairline)]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* 4. Collapsible Low-Frequency Fine Tuning Drawer */}
      <div className="panel overflow-hidden">
        <button
          type="button"
          onClick={() => setShowAdvanced((v) => !v)}
          className="w-full px-3.5 py-2.5 flex items-center justify-between text-[12px] font-semibold text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
        >
          <span className="inline-flex items-center gap-1.5">
            <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--accent)]" />
            底层微调（Incast / NIC 时延 / DSCP）
          </span>
          {showAdvanced ? (
            <ChevronDown className="w-4 h-4 text-[var(--ink-muted)]" />
          ) : (
            <ChevronRight className="w-4 h-4 text-[var(--ink-muted)]" />
          )}
        </button>

        {showAdvanced && (
          <div className="px-3.5 pb-3.5 pt-2 border-t border-[var(--border-hairline)] flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <span className="field-label">Incast 扇入度 (N:1)</span>
                <input
                  type="number"
                  min={2}
                  max={64}
                  className="field-input font-mono-num"
                  value={config.incastFanIn}
                  onChange={(e) =>
                    onChangeConfig({
                      ...config,
                      incastFanIn: Math.max(2, Number(e.target.value) || 8),
                    })
                  }
                />
              </div>
              <div>
                <span className="field-label">Fabric RTT (μs)</span>
                <input
                  type="number"
                  min={2}
                  max={200}
                  className="field-input font-mono-num"
                  value={config.fabricRttUs}
                  onChange={(e) =>
                    onChangeConfig({
                      ...config,
                      fabricRttUs: Math.max(2, Number(e.target.value) || 10),
                    })
                  }
                />
              </div>
              <div>
                <span className="field-label">对端网卡响应 (ns)</span>
                <input
                  type="number"
                  min={300}
                  max={5000}
                  step={100}
                  className="field-input font-mono-num"
                  value={config.nicPeerLatencyNs}
                  onChange={(e) =>
                    onChangeConfig({
                      ...config,
                      nicPeerLatencyNs: Math.max(300, Number(e.target.value) || 1500),
                    })
                  }
                />
              </div>
              <div>
                <span className="field-label">安全系数覆写 (0=默认)</span>
                <input
                  type="number"
                  min={0}
                  max={2.5}
                  step={0.05}
                  className="field-input font-mono-num"
                  value={config.safetyFactorOverride}
                  onChange={(e) =>
                    onChangeConfig({
                      ...config,
                      safetyFactorOverride: Math.max(0, Number(e.target.value) || 0),
                    })
                  }
                />
              </div>
            </div>

            <div className="pt-2 border-t border-[var(--border-hairline)]">
              <span className="field-label">PFC 无损优先级（严禁勾选橙色 CNP 优先级）</span>
              <div className="flex gap-1 mb-2">
                {[0, 1, 2, 3, 4, 5, 6, 7].map((p) => {
                  const isPfc = config.losslessPriorities.includes(p);
                  const isCnp = config.cnpPriority === p;
                  return (
                    <button
                      key={p}
                      type="button"
                      onClick={() => togglePriority(p)}
                      className={`flex-1 py-1 text-[11.5px] font-mono-num rounded border cursor-pointer ${
                        isPfc && isCnp
                          ? 'bg-[var(--sig-xoff)] text-white border-[var(--sig-xoff)]'
                          : isPfc
                            ? 'bg-[var(--accent)] text-white border-[var(--accent)]'
                            : isCnp
                              ? 'bg-[var(--sig-ecn-soft)] text-[var(--sig-ecn)] border-[var(--sig-ecn)]'
                              : 'bg-[var(--bg-elevated)] text-[var(--ink-muted)] border-[var(--border-hairline)]'
                      }`}
                    >
                      {p}
                    </button>
                  );
                })}
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <span className="field-label">RoCE DSCP</span>
                  <input
                    type="number"
                    min={0}
                    max={63}
                    className="field-input font-mono-num"
                    value={config.roceDscp}
                    onChange={(e) =>
                      onChangeConfig({ ...config, roceDscp: Math.min(63, Math.max(0, Number(e.target.value))) })
                    }
                  />
                </div>
                <div>
                  <span className="field-label">CNP DSCP</span>
                  <input
                    type="number"
                    min={0}
                    max={63}
                    className="field-input font-mono-num"
                    value={config.cnpDscp}
                    onChange={(e) =>
                      onChangeConfig({ ...config, cnpDscp: Math.min(63, Math.max(0, Number(e.target.value))) })
                    }
                  />
                </div>
                <div>
                  <span className="field-label">CNP Priority</span>
                  <input
                    type="number"
                    min={0}
                    max={7}
                    className="field-input font-mono-num"
                    value={config.cnpPriority}
                    onChange={(e) =>
                      onChangeConfig({ ...config, cnpPriority: Math.min(7, Math.max(0, Number(e.target.value))) })
                    }
                  />
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
