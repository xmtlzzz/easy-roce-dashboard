import React, { useState } from 'react';
import { Calculator, Eye, Gauge, Layers } from 'lucide-react';
import { ceilToCell, formatKBInt, formatNs, formatUs } from '../engine/format';
import type {
  ArchitectureType,
  PortGroupResult,
  TrafficProfileId,
  XoffMode,
} from '../engine/types';

export type InspectTarget = 'headroom' | 'xoff' | 'xon' | 'ecn' | 'voq';

interface WatermarkRulerProps {
  res: PortGroupResult;
  cellSizeBytes: number;
  architecture: ArchitectureType;
  xoffMode: XoffMode;
  alpha: number;
  alphaLabel: string;
  activeProfile: TrafficProfileId;
  /** Simulated active congested ports N for live dynamic scrubbing */
  simConcurrency: number;
  onChangeSimConcurrency: (n: number) => void;
  onSelectProfile: (pid: TrafficProfileId) => void;
}

export const WatermarkRuler: React.FC<WatermarkRulerProps> = ({
  res,
  cellSizeBytes,
  architecture,
  xoffMode,
  alpha,
  alphaLabel,
  activeProfile,
  simConcurrency,
  onChangeSimConcurrency,
  onSelectProfile,
}) => {
  const [scaleMode, setScaleMode] = useState<'balanced' | 'linear'>('balanced');
  const [inspectTarget, setInspectTarget] = useState<InspectTarget>('headroom');

  // Compute live XOFF / XON at the probed concurrency N
  const liveXoffBytes =
    xoffMode === 'dynamic'
      ? ceilToCell(
          res.guaranteedBytes +
            (alpha / (1 + simConcurrency * alpha)) * res.effectivePoolForXoffBytes,
          cellSizeBytes,
        )
      : res.xoffTypicalBytes;

  const liveXonBytes = Math.max(
    res.guaranteedBytes,
    Math.min(
      liveXoffBytes - res.minHysteresisBytes,
      Math.max(res.xonResumeFloorBytes, liveXoffBytes - res.xonOffsetBytes),
    ),
  );
  const liveDropCeiling = liveXoffBytes + res.headroom.totalHeadroomBytes;
  const lineRateBPerUs = (res.group.speedGbps / 8) * 1000;
  const liveXoffDelayUs = liveXoffBytes / lineRateBPerUs;

  // Keep axis max stable against N=1 single-port ceiling OR current drop ceiling so XOFF visibly slides left as N grows!
  const axisCeiling = Math.max(
    res.xoffSinglePortBytes + res.headroom.totalHeadroomBytes,
    liveDropCeiling,
    res.ecnKmaxBytes * 1.4,
    (res.voqSramPerPortBoundaryBytes ?? 0) * 1.25,
    128 * 1024,
  );
  const scaleMax = axisCeiling * 1.05;

  const railX = 108;
  const railW = 612;

  // Dual scale mapping:
  // - 'linear': exact bytes/scaleMax
  // - 'balanced': power(0.46) compression so low-KB ECN and tight Headroom zones stay crisp & readable even when XOFF is 10MB+
  const norm = (bytes: number) => {
    const r = Math.max(0, Math.min(1, bytes / scaleMax));
    return scaleMode === 'balanced' ? Math.pow(r, 0.46) : r;
  };
  const xAt = (bytes: number) => railX + norm(bytes) * railW;

  const xGuar = xAt(res.guaranteedBytes);
  const xKmin = xAt(res.ecnKminBytes);
  const xKmax = xAt(res.ecnKmaxBytes);
  const xXon = xAt(liveXonBytes);
  const xXoff = xAt(liveXoffBytes);
  const xDrop = Math.max(xXoff + 10, xAt(liveDropCeiling));
  const xSramBound =
    architecture === 'voq_deep' && res.voqSramPerPortBoundaryBytes
      ? xAt(res.voqSramPerPortBoundaryBytes)
      : null;

  const isEcnBypassed = res.ecnKmaxBytes >= liveXoffBytes;
  const isXonInfeasible = liveXoffBytes < res.xonResumeFloorBytes + res.minHysteresisBytes;
  const ecnTight = xKmax - xKmin < 95;
  const liveBrakeKB = Math.max(0, Math.round((liveXoffBytes - res.ecnKminBytes) / 1024));

  // Scale tick positions
  const ticks =
    scaleMode === 'balanced'
      ? [0, 0.04, 0.16, 0.45, 1].map((f) => ({ bytes: scaleMax * f, x: xAt(scaleMax * f) }))
      : [0, 0.25, 0.5, 0.75, 1].map((f) => ({ bytes: scaleMax * f, x: xAt(scaleMax * f) }));

  // Formula transparency panel content
  const h = res.headroom;
  const formulaInfo: Record<
    InspectTarget,
    { title: string; formula: string; summary: string; accent: string }
  > = {
    headroom: {
      title: `Headroom 防丢包余量 = ${formatKBInt(h.totalHeadroomBytes)} KB (${h.totalHeadroomCells} cells)`,
      formula: `ceil_${cellSizeBytes}B( [线缆 ${(h.cableBytes / 1024).toFixed(1)}K + 光模块/FEC ${(h.fecBytes / 1024).toFixed(1)}K + 响应 ${(h.reactBytes / 1024).toFixed(1)}K + 3×MTU ${(h.mtuFrameBytes / 1024).toFixed(1)}K] × ${h.cellInflationFactor.toFixed(2)} Cell × ${h.safetyFactor.toFixed(2)} 安全 )`,
      summary: `触发 PFC PAUSE 后反应环路共 ${formatNs(h.totalLoopNs)}，该余量专门吸收在途报文防丢包。`,
      accent: 'var(--sig-hdm)',
    },
    xoff: {
      title: `有效 XOFF (N=${simConcurrency}  PG 并发) = ${formatKBInt(liveXoffBytes)} KB (排队 ${formatUs(liveXoffDelayUs)})`,
      formula:
        xoffMode === 'dynamic'
          ? `保底 ${formatKBInt(res.guaranteedBytes)}K + [ α(${alphaLabel}) / (1 + ${simConcurrency} × ${alphaLabel}) ] × 单池可用 ${(res.effectivePoolForXoffBytes / 1048576).toFixed(2)} MB`
          : `静态固定触发门限 = ${formatKBInt(liveXoffBytes)} KB`,
      summary: isEcnBypassed
        ? `警告：在 ${simConcurrency} 个 PG 同时拥塞时，有效 XOFF 已跌穿 ECN Kmax (${formatKBInt(res.ecnKmaxBytes)} KB)，请核对入口和出口占用。`
        : `位于 ECN Kmax 之后，仍保留 ${liveBrakeKB} KB DCQCN 降速刹车距离。`,
      accent: 'var(--sig-xoff)',
    },
    xon: {
      title: `XON 恢复水线 = ${formatKBInt(liveXonBytes)} KB · 迟滞 Offset Δ = ${formatKBInt(res.xonOffsetBytes)} KB`,
      formula: `XON = max( 防空泡下限 ${formatKBInt(res.xonResumeFloorBytes)}K, XOFF ${formatKBInt(liveXoffBytes)}K − 迟滞 Δ ${formatKBInt(res.xonOffsetBytes)}K )`,
      summary: `迟滞覆盖 ${(res.xonOffsetBytes / res.group.mtuBytes).toFixed(1)}×MTU（排空约 ${formatUs(res.xonOffsetBytes / lineRateBPerUs)}），兼顾防 PFC 乒乓振荡与防带宽空泡。`,
      accent: 'var(--sig-guar)',
    },
    ecn: {
      title: `ECN (WRED 瞬时队列) = Kmin ${formatKBInt(res.ecnKminBytes)}K → Kmax ${formatKBInt(res.ecnKmaxBytes)}K · Pmax ${res.ecnPmaxPercent}%`,
      formula: `Kmin 排队 ${formatUs(res.ecnKminDelayUs)} (≥ 12×MTU 防微突发误伤) → Kmax 排队 ${formatUs(res.ecnKmaxDelayUs)} (严格 ≤ 72% 典型 XOFF)`,
      summary: `出方向队列达到 Kmin 起线性标记 CE 位触发网卡发 CNP 降速，务必设 WRED 平滑权重 weight=0。`,
      accent: 'var(--sig-ecn)',
    },
    voq: {
      title: `VOQ 单口片上 SRAM 低时延边界 ≈ ${formatKBInt(res.voqSramPerPortBoundaryBytes ?? 0)} KB`,
      formula: `单口 SRAM 目标线 = (单 Pipe SRAM × 可用率 × 70%) / 典型并发 PG 数，ECN 必须严控在此线以内`,
      summary: `正常 AI 流量在片上 SRAM 内完成 ECN 调速保持微秒级低尾时延；仅极端长距/超强突发才溢入片外 HBM 防丢包。`,
      accent: 'var(--sig-voq)',
    },
  };

  const effectiveInspectTarget: InspectTarget =
    inspectTarget === 'voq' && architecture !== 'voq_deep' ? 'headroom' : inspectTarget;
  const activeFormula = formulaInfo[effectiveInspectTarget];

  return (
    <section className="panel p-4">
      {/* Header Row with Scale Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[14px] font-semibold tracking-tight text-[var(--ink-primary)]">
              交互式双账本 MMU 水线标尺
            </h2>
            <span className="font-mono-num text-[11px] px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--ink-secondary)] border border-[var(--border-hairline)]">
              {res.group.name} · {res.group.speedGbps}G · {res.group.cableLengthM}m · MTU {res.group.mtuBytes}B
            </span>
          </div>
          <p className="text-[11.5px] text-[var(--ink-muted)] mt-0.5">
            点击/悬停标尺各色块可透视计算公式；拖动下方「并发拥塞 PG 数 N」实时观察动态 XOFF 收缩过程
          </p>
        </div>

        {/* Scale Mode Switch */}
        <div className="flex items-center gap-1 bg-[var(--bg-subtle)] p-0.5 rounded-[4px] border border-[var(--border-hairline)] text-[11px]">
          <button
            type="button"
            onClick={() => setScaleMode('balanced')}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-[3px] font-medium cursor-pointer transition-colors ${
              scaleMode === 'balanced'
                ? 'bg-[var(--bg-panel)] text-[var(--ink-primary)] shadow-2xs'
                : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            }`}
            title="非线性均衡放大：让低 KB 的 ECN 区间与右侧 Headroom 清晰可见"
          >
            <Eye className="w-3 h-3" />
            智能放大视图
          </button>
          <button
            type="button"
            onClick={() => setScaleMode('linear')}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-[3px] font-medium cursor-pointer transition-colors ${
              scaleMode === 'linear'
                ? 'bg-[var(--bg-panel)] text-[var(--ink-primary)] shadow-2xs'
                : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            }`}
            title="严格 1:1 物理字节线性比例"
          >
            <Layers className="w-3 h-3" />
            严格线性比例
          </button>
        </div>
      </div>

      {/* Live Concurrency Scrubber Bar */}
      {xoffMode === 'dynamic' && (
        <div className="mb-3 px-3 py-2 rounded-[5px] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--ink-primary)] shrink-0">
            <Gauge className="w-3.5 h-3.5 text-[var(--accent)]" />
            实时压测并发 PG 数 N:
            <span className="font-mono-num px-1.5 py-0.5 rounded bg-[var(--accent)] text-white text-[11.5px]">
              {simConcurrency} PG
            </span>
          </div>
          <div className="flex-1 min-w-[160px]">
            <input
              type="range"
              min={1}
              max={res.competingPgsPerPipe}
              step={1}
              className="bench-slider"
              value={simConcurrency}
              onChange={(e) => onChangeSimConcurrency(Number(e.target.value))}
              aria-label="模拟单 MMU 池内同时拥塞的无损 PG 数"
            />
          </div>
          <div className="flex items-center gap-3 text-[11.5px] font-mono-num shrink-0">
            <span className="text-[var(--ink-secondary)]">
              实时 XOFF:{' '}
              <strong className={isEcnBypassed ? 'text-[var(--sig-xoff)]' : 'text-[var(--ink-primary)]'}>
                {formatKBInt(liveXoffBytes)} KB
              </strong>
            </span>
            <span className="text-[var(--ink-secondary)]">
              刹车裕量:{' '}
              <strong className={isEcnBypassed ? 'text-[var(--sig-xoff)]' : 'text-[var(--sig-pass)]'}>
                {isEcnBypassed ? 'ECN 已击穿!' : `${liveBrakeKB} KB`}
              </strong>
            </span>
            {simConcurrency !== res.typicalConcurrency && (
              <button
                type="button"
                onClick={() => onChangeSimConcurrency(res.typicalConcurrency)}
                className="text-[11px] font-sans text-[var(--accent)] hover:underline cursor-pointer"
              >
                回默认 (N={res.typicalConcurrency})
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main Interactive Dual-Track SVG Ruler */}
      <div className="panel-elevated p-3 overflow-x-auto">
        <svg
          viewBox="0 0 860 202"
          className="w-full min-w-[660px] h-auto block select-none"
          role="img"
          aria-label="RoCEv2 Egress ECN 与 Ingress PFC 双账本交互水线图"
        >
          <defs>
            <pattern
              id="hatch-brake"
              width="6"
              height="6"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <line
                x1="0"
                y1="0"
                x2="0"
                y2="6"
                stroke="var(--sig-ecn)"
                strokeWidth="1.2"
                strokeOpacity="0.28"
              />
            </pattern>
            <pattern
              id="hatch-hdm"
              width="6"
              height="6"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(-45)"
            >
              <line
                x1="0"
                y1="0"
                x2="0"
                y2="6"
                stroke="var(--sig-hdm)"
                strokeWidth="1.5"
                strokeOpacity="0.4"
              />
            </pattern>
          </defs>

          {/* Scale grid ticks */}
          {ticks.map((t, idx) => {
            const kb = Math.round(t.bytes / 1024);
            return (
              <g key={idx}>
                <line
                  x1={t.x}
                  y1={26}
                  x2={t.x}
                  y2={166}
                  stroke="var(--border-hairline)"
                  strokeWidth="1"
                  strokeDasharray={idx === 0 ? undefined : '2 3'}
                />
                <text
                  x={t.x}
                  y={192}
                  textAnchor="middle"
                  fill="var(--ink-muted)"
                  fontSize="10"
                  fontFamily="var(--font-mono)"
                >
                  {kb >= 1024 ? `${(kb / 1024).toFixed(1)}M` : `${kb} KB`}
                </text>
              </g>
            );
          })}

          {/* Track 1 Label */}
          <text
            x="6"
            y="50"
            fill="var(--ink-primary)"
            fontSize="11"
            fontWeight="600"
            fontFamily="var(--font-sans)"
          >
            Egress Queue
          </text>
          <text x="6" y="65" fill="var(--ink-muted)" fontSize="10" fontFamily="var(--font-sans)">
            ECN 主动标记
          </text>

          {/* Track 1 Base Rail */}
          <rect
            x={railX}
            y="36"
            width={railW}
            height="34"
            rx="3"
            fill="var(--bg-subtle)"
            stroke="var(--border-hairline)"
          />

          {/* ECN Unmarked Zone */}
          <rect
            x={railX}
            y="36"
            width={Math.max(2, xKmin - railX)}
            height="34"
            rx="3"
            fill="var(--sig-pass-soft)"
          />

          {/* Interactive ECN Zone */}
          <g
            className="cursor-pointer"
            onMouseEnter={() => setInspectTarget('ecn')}
            onClick={() => setInspectTarget('ecn')}
          >
            <rect
              x={xKmin}
              y="36"
              width={Math.max(8, xKmax - xKmin)}
              height="34"
              fill="var(--sig-ecn-soft)"
              stroke="var(--sig-ecn)"
              strokeWidth={inspectTarget === 'ecn' ? '2.2' : '1.3'}
            />
            {!isEcnBypassed && xXoff > xKmax && (
              <rect
                x={xKmax}
                y="36"
                width={xXoff - xKmax}
                height="34"
                fill="url(#hatch-brake)"
              />
            )}
          </g>

          {/* ECN markers */}
          <line x1={xKmin} y1={28} x2={xKmin} y2={75} stroke="var(--sig-ecn)" strokeWidth="1.5" />
          <line x1={xKmax} y1={28} x2={xKmax} y2={75} stroke="var(--sig-ecn)" strokeWidth="2" />

          {ecnTight ? (
            <text
              x={Math.max(railX, xKmin)}
              y={18}
              textAnchor="start"
              fill="var(--sig-ecn)"
              fontSize="10.5"
              fontWeight="600"
              fontFamily="var(--font-mono)"
            >
              ECN {formatKBInt(res.ecnKminBytes)}K → {formatKBInt(res.ecnKmaxBytes)}K ({res.ecnPmaxPercent}%)
            </text>
          ) : (
            <>
              <text
                x={xKmin}
                y={18}
                textAnchor="middle"
                fill="var(--sig-ecn)"
                fontSize="10"
                fontWeight="600"
                fontFamily="var(--font-mono)"
              >
                Kmin {formatKBInt(res.ecnKminBytes)}K
              </text>
              <text
                x={xKmax}
                y={18}
                textAnchor="middle"
                fill="var(--sig-ecn)"
                fontSize="10"
                fontWeight="600"
                fontFamily="var(--font-mono)"
              >
                Kmax {formatKBInt(res.ecnKmaxBytes)}K ({res.ecnPmaxPercent}%)
              </text>
            </>
          )}

          {/* Track 2 Label */}
          <text
            x="6"
            y="124"
            fill="var(--ink-primary)"
            fontSize="11"
            fontWeight="600"
            fontFamily="var(--font-sans)"
          >
            Ingress PG
          </text>
          <text x="6" y="139" fill="var(--ink-muted)" fontSize="10" fontFamily="var(--font-sans)">
            PFC 反压水线
          </text>

          {/* Track 2 Base Rail */}
          <rect
            x={railX}
            y="110"
            width={railW}
            height="38"
            rx="3"
            fill="var(--bg-subtle)"
            stroke="var(--border-hairline)"
          />

          {/* Guaranteed Zone */}
          <rect
            x={railX}
            y="110"
            width={Math.max(4, xGuar - railX)}
            height="38"
            rx="2"
            fill="var(--sig-guar)"
            fillOpacity="0.88"
          />

          {/* Shared Absorbing Zone: Guaranteed -> XON */}
          {xXon > xGuar && (
            <rect
              x={xGuar}
              y="110"
              width={xXon - xGuar}
              height="38"
              fill="var(--sig-guar-soft)"
              className="cursor-pointer"
              onMouseEnter={() => setInspectTarget('xon')}
              onClick={() => setInspectTarget('xon')}
            />
          )}

          {/* Hysteresis Zone: XON -> XOFF */}
          {xXoff > xXon && (
            <rect
              x={xXon}
              y="110"
              width={Math.max(5, xXoff - xXon)}
              height="38"
              fill="var(--sig-xoff-soft)"
              stroke="var(--sig-xoff)"
              strokeOpacity="0.6"
              strokeWidth={inspectTarget === 'xon' ? '2' : '1'}
              className="cursor-pointer"
              onMouseEnter={() => setInspectTarget('xon')}
              onClick={() => setInspectTarget('xon')}
            />
          )}

          {/* Interactive Headroom Zone: XOFF -> Drop Ceiling */}
          <g
            className="cursor-pointer"
            onMouseEnter={() => setInspectTarget('headroom')}
            onClick={() => setInspectTarget('headroom')}
          >
            <rect
              x={xXoff}
              y="110"
              width={Math.max(10, xDrop - xXoff)}
              height="38"
              fill="url(#hatch-hdm)"
              stroke="var(--sig-hdm)"
              strokeWidth={inspectTarget === 'headroom' ? '2.4' : '1.5'}
            />
          </g>

          {/* XON Line + Callout */}
          <line
            x1={xXon}
            y1={105}
            x2={xXon}
            y2={158}
            stroke="var(--sig-guar)"
            strokeWidth="1.6"
            strokeDasharray="3 2"
          />
          <text
            x={Math.max(railX + 64, xXon - 6)}
            y={170}
            textAnchor="end"
            fill="var(--sig-guar)"
            fontSize="10.5"
            fontWeight="600"
            fontFamily="var(--font-mono)"
          >
            XON {formatKBInt(liveXonBytes)}K
          </text>

          {/* Interactive XOFF Master Line & Pill */}
          <g
            className="cursor-pointer"
            onMouseEnter={() => setInspectTarget('xoff')}
            onClick={() => setInspectTarget('xoff')}
          >
            <line
              x1={xXoff}
              y1={30}
              x2={xXoff}
              y2={158}
              stroke="var(--sig-xoff)"
              strokeWidth={inspectTarget === 'xoff' ? '2.8' : '2.2'}
            />
            <rect
              x={Math.max(railX + 2, Math.min(railX + railW - 102, xXoff - 51))}
              y={81}
              width="102"
              height="19"
              rx="3"
              fill="var(--sig-xoff)"
            />
            <text
              x={Math.max(railX + 53, Math.min(railX + railW - 51, xXoff))}
              y={94}
              textAnchor="middle"
              fill="#ffffff"
              fontSize="10"
              fontWeight="600"
              fontFamily="var(--font-mono)"
            >
              XOFF {formatKBInt(liveXoffBytes)}K
            </text>
          </g>

          {/* Headroom Right Callout Column */}
          <g
            className="cursor-pointer"
            onMouseEnter={() => setInspectTarget('headroom')}
            onClick={() => setInspectTarget('headroom')}
          >
            <line x1={xDrop} y1={105} x2={xDrop} y2={158} stroke="var(--sig-hdm)" strokeWidth="2" />
            <line
              x1={xDrop}
              y1={129}
              x2={railX + railW + 14}
              y2={129}
              stroke="var(--sig-hdm)"
              strokeWidth="1.2"
              strokeDasharray="2 2"
            />
            <circle cx={xDrop} cy={129} r="2.8" fill="var(--sig-hdm)" />
            <text
              x={railX + railW + 18}
              y={124}
              textAnchor="start"
              fill="var(--sig-hdm)"
              fontSize="10.5"
              fontWeight="700"
              fontFamily="var(--font-mono)"
            >
              +HDM {formatKBInt(res.headroom.totalHeadroomBytes)}K
            </text>
            <text
              x={railX + railW + 18}
              y={139}
              textAnchor="start"
              fill="var(--ink-muted)"
              fontSize="9.5"
              fontFamily="var(--font-mono)"
            >
              ({res.headroom.totalHeadroomCells} cells)
            </text>
          </g>

          {/* VOQ Per-Port On-Chip SRAM Boundary Line — right-aligned pill at top-right so it never collides with ECN label */}
          {xSramBound !== null && (
            <g
              className="cursor-pointer"
              onMouseEnter={() => setInspectTarget('voq')}
              onClick={() => setInspectTarget('voq')}
            >
              <line
                x1={xSramBound}
                y1={24}
                x2={xSramBound}
                y2={166}
                stroke="var(--sig-voq)"
                strokeWidth="1.6"
                strokeDasharray="5 3"
              />
              <circle cx={xSramBound} cy={24} r="2.6" fill="var(--sig-voq)" />
              <text
                x={railX + railW}
                y={18}
                textAnchor="end"
                fill="var(--sig-voq)"
                fontSize="10"
                fontWeight="600"
                fontFamily="var(--font-mono)"
              >
                VOQ 单口 SRAM 边界 ({formatKBInt(res.voqSramPerPortBoundaryBytes ?? 0)}K)
              </text>
            </g>
          )}
        </svg>

        {/* Interactive Formula Transparency Inspector */}
        <div
          className="mt-2.5 p-2.5 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] border-l-[3px]"
          style={{ borderLeftColor: activeFormula.accent }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
            <div className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[var(--ink-primary)]">
              <Calculator className="w-3.5 h-3.5" style={{ color: activeFormula.accent }} />
              {activeFormula.title}
            </div>
            <div className="flex items-center gap-1">
              {(
                [
                  { id: 'headroom', label: 'Headroom' },
                  { id: 'xoff', label: 'XOFF' },
                  { id: 'xon', label: 'XON/迟滞' },
                  { id: 'ecn', label: 'ECN' },
                  ...(architecture === 'voq_deep' ? [{ id: 'voq' as const, label: 'VOQ边界' }] : []),
                ] as { id: InspectTarget; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setInspectTarget(tab.id)}
                  className={`px-1.5 py-0.5 rounded text-[10.5px] font-mono-num cursor-pointer border transition-colors ${
                    effectiveInspectTarget === tab.id
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent)] font-semibold'
                      : 'bg-[var(--bg-elevated)] text-[var(--ink-muted)] border-[var(--border-hairline)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
          <div className="font-mono-num text-[11.5px] text-[var(--ink-primary)] bg-[var(--bg-elevated)] px-2 py-1 rounded border border-[var(--border-hairline)] overflow-x-auto">
            {activeFormula.formula}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 mt-1.5 text-[11px] text-[var(--ink-muted)]">
            <span>{activeFormula.summary}</span>
            <span className="font-mono-num">
              {scaleMode === 'balanced' ? '非线性均衡标尺（清晰展示 ECN/HDM）' : '1:1 严格线性比例'} ·{' '}
              {isXonInfeasible ? 'XON 空间告警' : `单口反应环路 ${formatNs(h.totalLoopNs)}`}
            </span>
          </div>
        </div>
      </div>

      {/* 4-Scenario Instant Comparison Strip */}
      <div className="mt-3">
        <div className="text-[11px] font-semibold text-[var(--ink-muted)] mb-1.5">
          四档业务场景 Headroom 横向对比（点击一键切换档位）
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
          {res.profileComparisons.map((item) => {
            const isCurrent = item.profileId === activeProfile;
            return (
              <button
                key={item.profileId}
                type="button"
                onClick={() => onSelectProfile(item.profileId)}
                className={`text-left px-2.5 py-2 rounded-[4px] border transition-colors cursor-pointer ${
                  isCurrent
                    ? 'bg-[var(--accent-soft)] border-[var(--accent)]'
                    : 'bg-[var(--bg-elevated)] border-[var(--border-hairline)] hover:border-[var(--border-strong)]'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11.5px] font-semibold text-[var(--ink-primary)]">
                    {item.label}
                  </span>
                  <span className="font-mono-num text-[10.5px] text-[var(--ink-muted)]">
                    ×{item.cellInflationFactor.toFixed(2)}
                  </span>
                </div>
                <div className="font-mono-num text-[14px] font-semibold text-[var(--ink-primary)] mt-0.5">
                  {item.headroomKB} KB
                  <span className="text-[11px] font-normal text-[var(--ink-muted)] ml-1.5">
                    ({item.headroomCells} cells)
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
};
