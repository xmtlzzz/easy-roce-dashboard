import React from 'react';
import { AlertTriangle, ShieldCheck } from 'lucide-react';
import { bytesToCells, formatKBInt, formatUs } from '../engine/format';
import { h3cR932xDynamicRatio } from '../engine/presets';
import type { CalculationResult, PlannerConfig, PortGroupResult } from '../engine/types';

interface DialectTableProps {
  config: PlannerConfig;
  result: CalculationResult;
  activeRes: PortGroupResult;
}

export const DialectTable: React.FC<DialectTableProps> = ({ config, result, activeRes }) => {
  const c = result.silicon.cellSizeBytes;
  const d = activeRes.dialects;
  const ratio = h3cR932xDynamicRatio(config.dynamicTh);

  const kpis = [
    {
      label: 'Headroom（防丢包余量）',
      value: `${formatKBInt(activeRes.headroom.totalHeadroomBytes)} KB`,
      sub: `${activeRes.headroom.totalHeadroomCells} cells · ${activeRes.headroom.totalHeadroomBytes.toLocaleString()} B`,
      tone: 'text-[var(--sig-hdm)]',
    },
    {
      label: config.xoffMode === 'dynamic' ? '有效 XOFF（典型并发）' : '静态 XOFF 水线',
      value: `${formatKBInt(activeRes.xoffTypicalBytes)} KB`,
      sub:
        config.xoffMode === 'dynamic'
          ? `模型 α = ${result.alphaLabel}`
          : '静态固定门限',
      tone: 'text-[var(--sig-xoff)]',
    },
    {
      label: 'XON 恢复 / Offset 迟滞',
      value: `${formatKBInt(activeRes.xonBytes)} KB`,
      sub: `Offset Δ = ${formatKBInt(activeRes.xonOffsetBytes)} KB · 防空泡下限 ${formatKBInt(activeRes.xonResumeFloorBytes)} KB`,
      tone: 'text-[var(--sig-guar)]',
    },
    {
      label: 'ECN (Kmin / Kmax / Pmax)',
      value: `${formatKBInt(activeRes.ecnKminBytes)} / ${formatKBInt(activeRes.ecnKmaxBytes)} KB`,
      sub: `Pmax ${activeRes.ecnPmaxPercent}% · 瞬时权重=0 (${formatUs(activeRes.ecnKminDelayUs)}→${formatUs(activeRes.ecnKmaxDelayUs)})`,
      tone: 'text-[var(--sig-ecn)]',
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      {/* 4 Precision KPI Cards */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        {kpis.map((k) => (
          <div key={k.label} className="panel p-3">
            <div className="text-[11px] font-medium text-[var(--ink-muted)]">{k.label}</div>
            <div className={`font-mono-num text-[18px] font-semibold mt-1 tracking-tight ${k.tone}`}>
              {k.value}
            </div>
            <div className="font-mono-num text-[11px] text-[var(--ink-muted)] mt-1 leading-snug">
              {k.sub}
            </div>
          </div>
        ))}
      </div>

      {/* Multi-Vendor Dialect Mapping Matrix */}
      <div className="panel p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h3 className="text-[13px] font-semibold text-[var(--ink-primary)]">
              多厂商水线参数对照
            </h3>
            <p className="text-[11.5px] text-[var(--ink-muted)]">
              基于 {c} B Cell 的估算值，硬件单位和生效范围以目标平台为准
            </p>
          </div>
          <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-[var(--sig-ecn-soft)] text-[var(--sig-ecn)] font-medium">
            <AlertTriangle className="w-3 h-3" />
            SONiC 中 xoff 字段 = Headroom，切勿填反
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-[12px]">
            <thead>
              <tr className="border-b border-[var(--border-strong)] text-[11px] text-[var(--ink-muted)]">
                <th className="py-2 pr-3 font-semibold">物理含义</th>
                <th className="py-2 px-3 font-semibold">统一物理值</th>
                <th className="py-2 px-3 font-semibold">华为 CE（参考）</th>
                <th className="py-2 px-3 font-semibold">H3C R932x</th>
                <th className="py-2 px-3 font-semibold">SONiC (Broadcom)</th>
                <th className="py-2 pl-3 font-semibold">SONiC (Mellanox)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)] font-mono-num">
              <tr>
                <td className="py-2 pr-3 font-sans font-medium text-[var(--ink-primary)]">
                  保底缓存 (B_min)
                </td>
                <td className="py-2 px-3">
                  {formatKBInt(activeRes.guaranteedBytes)} KB ({activeRes.guaranteedCells}c)
                </td>
                <td className="py-2 px-3 text-[var(--accent)]">
                  guaranteed {formatKBInt(activeRes.guaranteedBytes)} kbytes
                </td>
                <td className="py-2 px-3">reserved-buffer {activeRes.guaranteedCells} cells</td>
                <td className="py-2 px-3">size: {d.sonicBcmSizeBytes}</td>
                <td className="py-2 pl-3">
                  size: {d.sonicMlnxSizeBytes} <span className="text-[var(--ink-muted)]">{config.headroomPoolMode === 'shared_shp' && result.silicon.supportsShp ? '共享池 · xon' : '独占 · 含 lane 补偿'}</span>
                </td>
              </tr>
              <tr>
                <td className="py-2 pr-3 font-sans font-medium text-[var(--ink-primary)]">
                  反压触发水线 (B_pause)
                </td>
                <td className="py-2 px-3">
                  {config.xoffMode === 'dynamic'
                    ? `α=${result.alphaLabel} (典型 ${formatKBInt(activeRes.xoffTypicalBytes)}K)`
                    : `${formatKBInt(activeRes.xoffTypicalBytes)} KB`}
                </td>
                <td className="py-2 px-3 text-[var(--sig-xoff)]">
                  {config.xoffMode === 'dynamic'
                    ? (activeRes.group.huaweiDynamicLevel === undefined ? '档位待核对' : `xoff dynamic ${activeRes.group.huaweiDynamicLevel}（设备输入）`)
                    : `xoff static ${formatKBInt(activeRes.xoffTypicalBytes)} kbytes`}
                </td>
                <td className="py-2 px-3">
                  {config.xoffMode === 'dynamic'
                    ? (ratio === undefined ? '档位待核对' : `ingress-buffer dynamic ${ratio}`)
                    : `static ${bytesToCells(activeRes.xoffTypicalBytes, c)} cells`}
                </td>
                {[d.sonicBcmSizeBytes, d.sonicMlnxSizeBytes].map((reserved, i) => <td key={i} className="py-2 px-3">{config.xoffMode === 'dynamic' ? 'dynamic_th: ' + d.sonicDynamicTh : 'static_th: ' + (activeRes.xoffTypicalBytes >= reserved ? activeRes.xoffTypicalBytes - reserved : '超出可配置范围')}</td>)}
              </tr>
              <tr>
                <td className="py-2 pr-3 font-sans font-medium text-[var(--ink-primary)]">
                  在途防丢包余量 (B_hdm)
                </td>
                <td className="py-2 px-3 font-semibold text-[var(--sig-hdm)]">
                  {formatKBInt(activeRes.headroom.totalHeadroomBytes)} KB (
                  {activeRes.headroom.totalHeadroomCells}c)
                </td>
                <td className="py-2 px-3 text-[var(--sig-hdm)]">
                  hdrm {formatKBInt(activeRes.headroom.totalHeadroomBytes)} kbytes
                </td>
                <td className="py-2 px-3">
                  Headroom {activeRes.headroom.totalHeadroomCells} cells
                </td>
                <td className="py-2 px-3 font-semibold text-[var(--sig-ecn)]">
                  xoff: {d.sonicXoffBytes}
                </td>
                <td className="py-2 pl-3 font-semibold text-[var(--sig-ecn)]">
                  xoff: {Math.ceil(d.sonicXoffBytes / 1024) * 1024}
                </td>
              </tr>
              <tr>
                <td className="py-2 pr-3 font-sans font-medium text-[var(--ink-primary)]">
                  恢复水线 / 迟滞 (B_resume)
                </td>
                <td className="py-2 px-3">
                  {formatKBInt(activeRes.xonBytes)} KB / Δ{formatKBInt(activeRes.xonOffsetBytes)} KB
                </td>
                <td className="py-2 px-3">
                  xon offset {formatKBInt(activeRes.xonOffsetBytes)} kbytes
                </td>
                <td className="py-2 px-3">
                  ingress-threshold-offset {bytesToCells(activeRes.xonOffsetBytes, c)} cells
                </td>
                <td className="py-2 px-3">
                  xon: {d.sonicXonBytes} / off: {d.sonicXonOffsetBytes}
                </td>
                <td className="py-2 pl-3">xon: {Math.ceil(d.sonicXonBytes / 1024) * 1024}</td>
              </tr>
              <tr>
                <td className="py-2 pr-3 font-sans font-medium text-[var(--ink-primary)]">
                  ECN WRED (瞬时 weight=0)
                </td>
                <td className="py-2 px-3 text-[var(--sig-ecn)]">
                  {formatKBInt(activeRes.ecnKminBytes)} / {formatKBInt(activeRes.ecnKmaxBytes)} KB (
                  {activeRes.ecnPmaxPercent}%)
                </td>
                <td className="py-2 px-3">
                  {activeRes.ecnKminBytes} / {activeRes.ecnKmaxBytes} B（参考）
                </td>
                <td className="py-2 px-3">
                  {Math.ceil(activeRes.ecnKminBytes / c)} / {Math.ceil(activeRes.ecnKmaxBytes / c)} cells
                </td>
                <td className="py-2 px-3">
                  {activeRes.ecnKminBytes} / {activeRes.ecnKmaxBytes} B
                </td>
                <td className="py-2 pl-3">
                  {activeRes.ecnKminBytes} / {activeRes.ecnKmaxBytes} B
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* End-to-End DSCP/CNP & Watchdog Alignment Card */}
      <div className="panel p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--ink-primary)] mb-2">
            <ShieldCheck className="w-4 h-4 text-[var(--sig-pass)]" />
            规划的端网优先级映射
          </div>
          <div className="space-y-1.5 text-[12px]">
            <div className="panel-elevated px-2.5 py-1.5 flex items-center justify-between font-mono-num">
              <span className="font-sans text-[var(--ink-secondary)]">普通业务 / 控制面</span>
              <span>按目标设备已有 QoS 策略核对</span>
            </div>
            <div className="panel-elevated px-2.5 py-1.5 flex items-center justify-between font-mono-num">
              <span className="font-sans font-medium text-[var(--accent)]">RoCEv2 无损数据流</span>
              <span>
                DSCP {config.roceDscp} → Priority {Math.min(...config.losslessPriorities)} ·{' '}
                <strong className="text-[var(--sig-hdm)]">开启 PFC + ECN</strong>
              </span>
            </div>
            <div className="panel-elevated px-2.5 py-1.5 flex items-center justify-between font-mono-num">
              <span className="font-sans font-medium text-[var(--sig-ecn)]">DCQCN CNP 拥塞通知</span>
              <span>
                DSCP {config.cnpDscp} → Priority {config.cnpPriority} ·{' '}
                <strong className="text-[var(--sig-xoff)]">高优严禁开 PFC</strong>
              </span>
            </div>
          </div>
        </div>

        <div>
          <div className="text-[12.5px] font-semibold text-[var(--ink-primary)] mb-2">
            Incast 刹车距离 & PFC Watchdog 死锁建议
          </div>
          <div className="grid grid-cols-2 gap-2 text-[11.5px] font-mono-num">
            <div className="panel-elevated px-2.5 py-2">
              <div className="font-sans text-[11px] text-[var(--ink-muted)]">
                单口 1×RTT 注入 ({config.fabricRttUs}μs)
              </div>
              <div className="text-[13px] font-semibold text-[var(--ink-primary)] mt-0.5">
                {formatKBInt(activeRes.singlePortRttBurstBytes)} KB
              </div>
            </div>
            <div className="panel-elevated px-2.5 py-2">
              <div className="font-sans text-[11px] text-[var(--ink-muted)]">
                {config.incastFanIn}:1 出向 Incast 1-RTT
              </div>
              <div className="text-[13px] font-semibold text-[var(--sig-ecn)] mt-0.5">
                {formatKBInt(activeRes.incastRttBurstBytes)} KB
              </div>
            </div>
            <div className="panel-elevated px-2.5 py-2">
              <div className="font-sans text-[11px] text-[var(--ink-muted)]">
                Watchdog 检测 / 恢复
              </div>
              <div className="text-[13px] font-semibold text-[var(--ink-primary)] mt-0.5">
                {activeRes.watchdogDetectMs} ms / {activeRes.watchdogRestoreMs} ms
              </div>
            </div>
            <div className="panel-elevated px-2.5 py-2">
              <div className="font-sans text-[11px] text-[var(--ink-muted)]">
                华为 Turn-Off 阈值
              </div>
              <div className="text-[13px] font-semibold text-[var(--ink-primary)] mt-0.5">
                threshold {activeRes.huaweiTurnOffThreshold}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
