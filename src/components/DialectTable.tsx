import React from 'react';
import { AlertTriangle, ShieldCheck } from 'lucide-react';
import { formatKBInt, formatUs } from '../engine/format';
import type { CalculationResult, PlannerConfig, PortGroupResult } from '../engine/types';

interface DialectTableProps {
  config: PlannerConfig;
  result: CalculationResult;
  activeRes: PortGroupResult;
}

export const DialectTable: React.FC<DialectTableProps> = ({ config, result, activeRes }) => {
  const c = result.silicon.cellSizeBytes;
  const d = activeRes.dialects;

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
          ? `α = ${result.alphaLabel} · 华为 dynamic ${d.huaweiDynamicIndex}`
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
              多厂商参数口径对照矩阵（消灭“同名不同义”坑）
            </h3>
            <p className="text-[11.5px] text-[var(--ink-muted)]">
              将同一套物理计算结果（Cell = {c}B）无歧义映射到各大厂商真实配置字段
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
                <th className="py-2 px-3 font-semibold">华为 CE (V300R025)</th>
                <th className="py-2 px-3 font-semibold">H3C / 锐捷</th>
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
                <td className="py-2 px-3">min {formatKBInt(activeRes.guaranteedBytes)} KB</td>
                <td className="py-2 px-3">size: {d.sonicBcmSizeBytes}</td>
                <td className="py-2 pl-3">
                  size: {d.sonicMlnxSizeBytes} <span className="text-[var(--ink-muted)]">(xon+xoff)</span>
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
                    ? `xoff dynamic ${d.huaweiDynamicIndex}`
                    : `xoff static ${formatKBInt(activeRes.xoffTypicalBytes)} kbytes`}
                </td>
                <td className="py-2 px-3">alpha {result.alphaLabel}</td>
                <td className="py-2 px-3">dynamic_th: {d.sonicDynamicTh}</td>
                <td className="py-2 pl-3">dynamic_th: {d.sonicDynamicTh}</td>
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
                  headroom {formatKBInt(d.h3cHeadroomBytes)} kbytes
                </td>
                <td className="py-2 px-3 font-semibold text-[var(--sig-ecn)]">
                  xoff: {d.sonicXoffBytes}
                </td>
                <td className="py-2 pl-3 font-semibold text-[var(--sig-ecn)]">
                  xoff: {d.sonicXoffBytes}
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
                  xon-offset {formatKBInt(activeRes.xonOffsetBytes)} KB
                </td>
                <td className="py-2 px-3">
                  xon: {d.sonicXonBytes} / off: {d.sonicXonOffsetBytes}
                </td>
                <td className="py-2 pl-3">xon: {d.sonicXonBytes}</td>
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
                  lower {formatKBInt(activeRes.ecnKminBytes)} upper {formatKBInt(activeRes.ecnKmaxBytes)}
                </td>
                <td className="py-2 px-3">
                  low {formatKBInt(activeRes.ecnKminBytes)} high {formatKBInt(activeRes.ecnKmaxBytes)}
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
            端网协同队列映射（防止流量错进队列 0 与 CNP 死锁）
          </div>
          <div className="space-y-1.5 text-[12px]">
            <div className="panel-elevated px-2.5 py-1.5 flex items-center justify-between font-mono-num">
              <span className="font-sans text-[var(--ink-secondary)]">普通业务 / 控制面</span>
              <span>DSCP 0 → Priority 0 · <strong className="text-[var(--ink-muted)]">压低 dyn 1 · 无 PFC</strong></span>
            </div>
            <div className="panel-elevated px-2.5 py-1.5 flex items-center justify-between font-mono-num">
              <span className="font-sans font-medium text-[var(--accent)]">RoCEv2 无损数据流</span>
              <span>
                DSCP {config.roceDscp} → Priority {config.losslessPriorities.join('/')} ·{' '}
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
