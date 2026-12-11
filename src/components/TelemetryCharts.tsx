import React from 'react';
import { ceilToCell, formatKBInt, formatMB, formatNs, formatPct } from '../engine/format';
import type { BufferBudgetSummary, PortGroupResult, XoffMode } from '../engine/types';

interface TelemetryChartsProps {
  activeRes: PortGroupResult;
  budget: BufferBudgetSummary;
  xoffMode: XoffMode;
  alpha: number;
  alphaLabel: string;
  cellSizeBytes: number;
  simConcurrency: number;
  onChangeSimConcurrency: (n: number) => void;
}

export const TelemetryCharts: React.FC<TelemetryChartsProps> = ({
  activeRes,
  budget,
  xoffMode,
  alpha,
  alphaLabel,
  cellSizeBytes,
  simConcurrency,
  onChangeSimConcurrency,
}) => {
  // 1. Headroom physical breakdown segments
  const h = activeRes.headroom;
  const hSum = Math.max(1, h.totalHeadroomBytes);
  const hSegments = [
    {
      label: '线缆往返 BDP',
      bytes: h.cableBytes,
      color: '#2563eb',
      detail: `${formatNs(h.cableRttNs)} RTT`,
    },
    {
      label: '光模块 / FEC',
      bytes: h.fecBytes,
      color: '#0d9488',
      detail: `${formatNs(h.fecRttNs)} RTT`,
    },
    {
      label: '本端+对端响应',
      bytes: h.reactBytes,
      color: '#d97706',
      detail: `${formatNs(h.totalLoopNs - h.cableRttNs - h.fecRttNs)}`,
    },
    {
      label: '3×MTU 串行化',
      bytes: h.mtuFrameBytes,
      color: '#6366f1',
      detail: `MTU ${activeRes.group.mtuBytes}B`,
    },
    {
      label: 'Cell 膨胀+余量',
      bytes: Math.max(0, h.totalHeadroomBytes - h.rawInFlightBytes),
      color: '#64748b',
      detail: `×${h.cellInflationFactor.toFixed(2)} · ×${h.safetyFactor.toFixed(2)}`,
    },
  ];

  // 2. Dynamic Alpha Decay Curve SVG geometry with interactive crosshair scrub!
  const curve = activeRes.decayCurve;
  const maxY = Math.max(
    activeRes.xoffSinglePortBytes,
    activeRes.ecnKmaxBytes * 1.25,
    activeRes.xonResumeFloorBytes * 1.3,
    64 * 1024,
  );
  const maxN = Math.max(2, curve[curve.length - 1]?.activePorts ?? 16);
  const plotW = 360;
  const plotH = 152;
  const padL = 48;
  const padT = 14;
  const xPos = (n: number) => padL + ((n - 1) / Math.max(1, maxN - 1)) * plotW;
  const yPos = (bytes: number) => padT + (1 - Math.min(1, bytes / maxY)) * plotH;

  const probedXoffBytes =
    xoffMode === 'dynamic'
      ? ceilToCell(
          activeRes.guaranteedBytes +
            (alpha / (1 + simConcurrency * alpha)) * activeRes.effectivePoolForXoffBytes,
          cellSizeBytes,
        )
      : activeRes.xoffTypicalBytes;
  const probedNClamped = Math.max(1, Math.min(maxN, simConcurrency));
  const probeX = xPos(probedNClamped);
  const probeY = yPos(probedXoffBytes);
  const probeBelowEcn = probedXoffBytes <= activeRes.ecnKmaxBytes;

  const polylinePts = curve
    .map((pt) => `${xPos(pt.activePorts).toFixed(1)},${yPos(pt.effectiveXoffBytes).toFixed(1)}`)
    .join(' ');
  const areaPts =
    curve.length > 0
      ? `${xPos(curve[0].activePorts).toFixed(1)},${(padT + plotH).toFixed(1)} ${polylinePts} ${xPos(
          curve[curve.length - 1].activePorts,
        ).toFixed(1)},${(padT + plotH).toFixed(1)}`
      : '';

  const handleCurvePointer = (e: React.MouseEvent<SVGRectElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const rel = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const nextN = Math.max(1, Math.min(maxN, Math.round(1 + rel * (maxN - 1))));
    if (nextN !== simConcurrency) {
      onChangeSimConcurrency(nextN);
    }
  };

  // 3. Switch Buffer Budget segments
  const sramTotal = Math.max(1, budget.totalSramBytes);
  const budgetSegs = [
    {
      label: '系统与有损保留',
      bytes: budget.systemReservedBytes + budget.lossyMinBytes,
      color: '#64748b',
    },
    {
      label: '无损 Guaranteed',
      bytes: budget.losslessGuaranteedBytes,
      color: '#2563eb',
    },
    {
      label: `Headroom 池 (${budget.effectiveOversubscription.toFixed(1)}:1)`,
      bytes: budget.allocatedHeadroomPoolBytes,
      color: '#0d9488',
    },
    {
      label: '剩余动态共享池',
      bytes: budget.remainingSharedBytes,
      color: '#16a34a',
    },
  ];

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
      {/* Chart 1: Headroom Physical Breakdown + Buffer Total Ledger */}
      <div className="panel p-4 flex flex-col gap-4">
        <div>
          <div className="flex items-baseline justify-between gap-2 mb-2">
            <h3 className="text-[13px] font-semibold text-[var(--ink-primary)]">
              Headroom 物理组成拆解
            </h3>
            <span className="font-mono-num text-[12px] font-semibold text-[var(--sig-hdm)]">
              {formatKBInt(h.totalHeadroomBytes)} KB ({h.totalHeadroomCells} cells)
            </span>
          </div>

          <div className="h-5 w-full rounded-[3px] overflow-hidden flex border border-[var(--border-hairline)] bg-[var(--bg-subtle)]">
            {hSegments.map((seg) => {
              const wPct = (seg.bytes / hSum) * 100;
              if (wPct < 0.3) return null;
              return (
                <div
                  key={seg.label}
                  style={{ width: `${wPct}%`, backgroundColor: seg.color }}
                  title={`${seg.label}: ${(seg.bytes / 1024).toFixed(1)} KB (${wPct.toFixed(1)}%)`}
                  className="h-full transition-all"
                />
              );
            })}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 mt-2.5 text-[11.5px]">
            {hSegments.map((seg) => (
              <div key={seg.label} className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[var(--ink-secondary)]">
                  <span
                    className="w-2 h-2 rounded-[2px] shrink-0"
                    style={{ backgroundColor: seg.color }}
                  />
                  {seg.label}
                </span>
                <span className="font-mono-num text-[var(--ink-primary)] shrink-0">
                  {(seg.bytes / 1024).toFixed(1)} KB{' '}
                  <span className="text-[var(--ink-muted)]">
                    ({((seg.bytes / hSum) * 100).toFixed(0)}%)
                  </span>
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Switch Buffer Budget */}
        <div className="pt-3 border-t border-[var(--border-hairline)]">
          <div className="flex items-baseline justify-between gap-2 mb-2">
            <h3 className="text-[13px] font-semibold text-[var(--ink-primary)]">
              {budget.architecture === 'voq_deep'
                ? 'VOQ 双层缓存总账（片上 SRAM + 片外 HBM）'
                : `整机 SRAM 缓存预算（${budget.mmuPipes} Pipe/ITM）`}
            </h3>
            <span className="font-mono-num text-[11.5px] text-[var(--ink-muted)]">
              {budget.totalLosslessPorts} 口 · {budget.totalLogicalQueues} 队列实例
            </span>
          </div>

          <div className="text-[11px] text-[var(--ink-muted)] mb-1 flex justify-between font-mono-num">
            <span>片上 SRAM ({formatMB(budget.totalSramBytes, 0)})</span>
            <span>
              剩余共享池:{' '}
              <strong
                className={
                  budget.sharedPoolRatio < 0.35 && budget.architecture === 'shared_mmu'
                    ? 'text-[var(--sig-xoff)]'
                    : 'text-[var(--sig-pass)]'
                }
              >
                {formatMB(budget.remainingSharedBytes)} ({formatPct(budget.sharedPoolRatio)})
              </strong>
            </span>
          </div>

          <div className="h-5 w-full rounded-[3px] overflow-hidden flex border border-[var(--border-hairline)] bg-[var(--bg-subtle)]">
            {budgetSegs.map((seg) => {
              const wPct = Math.min(100, (seg.bytes / sramTotal) * 100);
              if (wPct < 0.3) return null;
              return (
                <div
                  key={seg.label}
                  style={{ width: `${wPct}%`, backgroundColor: seg.color }}
                  title={`${seg.label}: ${formatMB(seg.bytes)} (${wPct.toFixed(1)}%)`}
                  className="h-full"
                />
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-x-4 gap-y-1 mt-2 text-[11.5px]">
            {budgetSegs.map((seg) => (
              <div key={seg.label} className="flex items-center justify-between gap-1">
                <span className="inline-flex items-center gap-1.5 text-[var(--ink-secondary)] truncate">
                  <span
                    className="w-2 h-2 rounded-[2px] shrink-0"
                    style={{ backgroundColor: seg.color }}
                  />
                  <span className="truncate">{seg.label}</span>
                </span>
                <span className="font-mono-num text-[var(--ink-primary)] shrink-0">
                  {formatMB(seg.bytes)}
                </span>
              </div>
            ))}
          </div>

          {budget.mmuPipes > 1 && (
            <div className="mt-2 px-2.5 py-1.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[11px] font-mono-num text-[var(--ink-secondary)]">
              多 Pipe/ITM 架构：单池 SRAM {formatMB(budget.perPipeSramBytes, 1)} · 单池可用共享{' '}
              <strong>{formatMB(budget.perPipeRemainingSharedBytes, 2)}</strong>（动态 Alpha 按单池核算）
            </div>
          )}

          {budget.architecture === 'voq_deep' && budget.voq && (
            <div className="mt-2.5 p-2.5 rounded bg-[var(--sig-voq-soft)] border border-[var(--sig-voq)]/30">
              <div className="flex items-center justify-between text-[11.5px] font-mono-num">
                <span className="font-semibold text-[var(--sig-voq)]">
                  Tier 2 片外 HBM / DRAM 兜底池
                </span>
                <span className="font-semibold text-[var(--ink-primary)]">
                  {(budget.voq.totalHbmBytes / 1073741824).toFixed(1)} GB（峰值吸收{' '}
                  {budget.voq.maxBurstAbsorptionMsAtPeakRate.toFixed(1)} ms）
                </span>
              </div>
              <p className="text-[11px] text-[var(--ink-secondary)] mt-1">
                ECN Kmin/Kmax 已锁定在单口片上 SRAM ({formatKBInt(activeRes.voqSramPerPortBoundaryBytes ?? 0)} KB) 边界内，极端突发再落盘 HBM。
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Chart 2: Interactive Dynamic Alpha Multi-Port Decay Curve */}
      <div className="panel p-4 flex flex-col justify-between">
        <div>
          <div className="flex items-baseline justify-between gap-2 mb-1">
            <h3 className="text-[13px] font-semibold text-[var(--ink-primary)]">
              {xoffMode === 'dynamic'
                ? `动态 Alpha (α = ${alphaLabel}) 多 PG 并发衰减曲线`
                : '静态 XOFF vs ECN / XON 水线校核'}
            </h3>
            <span className="font-mono-num text-[11.5px] text-[var(--ink-muted)]">
              {activeRes.ecnCrossoverPorts !== null
                ? `穿破 Kmax 临界: ${activeRes.ecnCrossoverPorts} 口`
                : '全并发内未穿破 Kmax'}
            </span>
          </div>
          <p className="text-[11.5px] text-[var(--ink-muted)] mb-2.5">
            鼠标在曲线上滑动或点击，实时联动上方双账本标尺的 XOFF 位置
          </p>

          <div className="panel-elevated p-2">
            <svg
              viewBox="0 0 430 196"
              className="w-full h-auto block select-none"
              role="img"
              aria-label="动态 Alpha 有效 XOFF 随并发拥塞 PG 数衰减曲线（支持鼠标扫描联动）"
            >
              {/* Horizontal Y gridlines */}
              {[0, 0.25, 0.5, 0.75, 1].map((f) => {
                const y = padT + (1 - f) * plotH;
                const valKB = Math.round((maxY * f) / 1024);
                return (
                  <g key={f}>
                    <line
                      x1={padL}
                      y1={y}
                      x2={padL + plotW}
                      y2={y}
                      stroke="var(--border-hairline)"
                      strokeDasharray={f === 0 ? undefined : '2 3'}
                    />
                    <text
                      x={padL - 6}
                      y={y + 3}
                      textAnchor="end"
                      fill="var(--ink-muted)"
                      fontSize="9.5"
                      fontFamily="var(--font-mono)"
                    >
                      {valKB >= 1024 ? `${(valKB / 1024).toFixed(1)}M` : `${valKB}K`}
                    </text>
                  </g>
                );
              })}

              {/* Area fill */}
              {areaPts && <polygon points={areaPts} fill="var(--accent)" fillOpacity="0.1" />}

              {/* ECN Kmax reference dashed line */}
              <line
                x1={padL}
                y1={yPos(activeRes.ecnKmaxBytes)}
                x2={padL + plotW}
                y2={yPos(activeRes.ecnKmaxBytes)}
                stroke="var(--sig-ecn)"
                strokeWidth="1.5"
                strokeDasharray="4 3"
              />
              <text
                x={padL + plotW - 2}
                y={Math.max(padT + 10, yPos(activeRes.ecnKmaxBytes) - 4)}
                textAnchor="end"
                fill="var(--sig-ecn)"
                fontSize="9.5"
                fontWeight="600"
                fontFamily="var(--font-mono)"
              >
                ECN Kmax ({formatKBInt(activeRes.ecnKmaxBytes)} KB)
              </text>

              {/* Decay curve line */}
              <polyline
                fill="none"
                stroke="var(--accent)"
                strokeWidth="2.2"
                points={polylinePts}
              />

              {/* Sample nodes */}
              {curve.map((pt) => {
                const cx = xPos(pt.activePorts);
                const cy = yPos(pt.effectiveXoffBytes);
                return (
                  <g key={pt.activePorts}>
                    <circle
                      cx={cx}
                      cy={cy}
                      r="2.8"
                      fill={pt.belowEcnKmax ? 'var(--sig-xoff)' : 'var(--accent)'}
                      stroke="var(--bg-panel)"
                      strokeWidth="1"
                    />
                    <text
                      x={cx}
                      y={padT + plotH + 14}
                      textAnchor="middle"
                      fill="var(--ink-muted)"
                      fontSize="9.5"
                      fontFamily="var(--font-mono)"
                    >
                      {pt.activePorts}
                    </text>
                  </g>
                );
              })}

              {/* Active Interactive Crosshair & Live Readout Pill */}
              <line
                x1={probeX}
                y1={padT}
                x2={probeX}
                y2={padT + plotH}
                stroke={probeBelowEcn ? 'var(--sig-xoff)' : 'var(--accent)'}
                strokeWidth="1.2"
                strokeDasharray="3 2"
              />
              <circle
                cx={probeX}
                cy={probeY}
                r="5"
                fill={probeBelowEcn ? 'var(--sig-xoff)' : 'var(--accent)'}
                stroke="var(--bg-panel)"
                strokeWidth="2"
              />
              <g
                transform={`translate(${Math.min(padL + plotW - 118, Math.max(padL + 4, probeX + 8))}, ${Math.max(padT + 2, probeY - 22)})`}
              >
                <rect
                  width="114"
                  height="20"
                  rx="3"
                  fill="var(--bg-code)"
                  fillOpacity="0.92"
                />
                <text
                  x="57"
                  y="13"
                  textAnchor="middle"
                  fill="#ffffff"
                  fontSize="9.5"
                  fontWeight="600"
                  fontFamily="var(--font-mono)"
                >
                  N={probedNClamped}: {formatKBInt(probedXoffBytes)} KB
                </text>
              </g>

              {/* Transparent full-plot hit target for smooth mouse scrubbing */}
              <rect
                x={padL}
                y={padT}
                width={plotW}
                height={plotH}
                fill="transparent"
                className="cursor-crosshair"
                onMouseMove={(e) => {
                  if (xoffMode === 'dynamic') handleCurvePointer(e);
                }}
                onClick={(e) => {
                  if (xoffMode === 'dynamic') handleCurvePointer(e);
                }}
              />

              <text
                x={padL + plotW / 2}
                y={192}
                textAnchor="middle"
                fill="var(--ink-muted)"
                fontSize="9.5"
                fontFamily="var(--font-sans)"
              >
                单 MMU 池内同时拥塞无损 PG 数 N（滑动鼠标实时联动探针）
              </text>
            </svg>
          </div>
        </div>

        {/* Compact key points readout */}
        <div className="grid grid-cols-3 gap-2 mt-3 pt-2.5 border-t border-[var(--border-hairline)]">
          <div className="panel-elevated px-2.5 py-1.5">
            <div className="text-[10.5px] text-[var(--ink-muted)]">单口拥塞 (N=1)</div>
            <div className="font-mono-num text-[13.5px] font-semibold text-[var(--ink-primary)]">
              {formatKBInt(activeRes.xoffSinglePortBytes)} KB
            </div>
          </div>
          <div className="panel-elevated px-2.5 py-1.5 border-[var(--accent)]/40">
            <div className="text-[10.5px] text-[var(--accent)] font-medium">
              当前探针 (N={simConcurrency})
            </div>
            <div
              className={`font-mono-num text-[13.5px] font-semibold ${
                probeBelowEcn ? 'text-[var(--sig-xoff)]' : 'text-[var(--accent)]'
              }`}
            >
              {formatKBInt(probedXoffBytes)} KB
            </div>
          </div>
          <div className="panel-elevated px-2.5 py-1.5">
            <div className="text-[10.5px] text-[var(--ink-muted)]">满口拥塞 (All)</div>
            <div
              className={`font-mono-num text-[13.5px] font-semibold ${
                activeRes.xoffAllPortsBytes <= activeRes.ecnKmaxBytes
                  ? 'text-[var(--sig-xoff)]'
                  : 'text-[var(--ink-primary)]'
              }`}
            >
              {formatKBInt(activeRes.xoffAllPortsBytes)} KB
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
