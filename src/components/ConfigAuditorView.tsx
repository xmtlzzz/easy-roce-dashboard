import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Info,
  Lock,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  SAMPLE_HUAWEI_CE6885L_CONFIG,
  auditHuaweiConfig,
} from '../engine/configAuditor';
import type { DiagnosticSeverity, PlannerConfig } from '../engine/types';

interface ConfigAuditorViewProps {
  onImportToPlanner: (cfg: PlannerConfig) => void;
}

const SEVERITY_STYLE: Record<
  DiagnosticSeverity,
  { badge: string; border: string; icon: React.ReactNode; label: string }
> = {
  error: {
    badge: 'bg-[var(--sig-xoff-soft)] text-[var(--sig-xoff)]',
    border: 'border-l-[var(--sig-xoff)]',
    icon: <AlertCircle className="w-4 h-4 text-[var(--sig-xoff)] shrink-0 mt-0.5" />,
    label: '严重风险',
  },
  warning: {
    badge: 'bg-[var(--sig-ecn-soft)] text-[var(--sig-ecn)]',
    border: 'border-l-[var(--sig-ecn)]',
    icon: <AlertTriangle className="w-4 h-4 text-[var(--sig-ecn)] shrink-0 mt-0.5" />,
    label: '边界预警',
  },
  info: {
    badge: 'bg-[var(--accent-soft)] text-[var(--accent)]',
    border: 'border-l-[var(--accent)]',
    icon: <Info className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5" />,
    label: '工程提示',
  },
  pass: {
    badge: 'bg-[var(--sig-pass-soft)] text-[var(--sig-pass)]',
    border: 'border-l-[var(--sig-pass)]',
    icon: <CheckCircle2 className="w-4 h-4 text-[var(--sig-pass)] shrink-0 mt-0.5" />,
    label: '校核通过',
  },
};

export const ConfigAuditorView: React.FC<ConfigAuditorViewProps> = ({
  onImportToPlanner,
}) => {
  const [rawText, setRawText] = useState<string>(SAMPLE_HUAWEI_CE6885L_CONFIG);
  const [assumedMtu, setAssumedMtu] = useState<number>(4200);
  const [assumedLengthM, setAssumedLengthM] = useState<number>(30);
  const [scenario, setScenario] = useState<'ai_training' | 'storage'>('ai_training');

  const audit = useMemo(
    () => auditHuaweiConfig(rawText, assumedMtu, assumedLengthM, scenario),
    [rawText, assumedMtu, assumedLengthM, scenario],
  );

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Left Input Pane */}
      <div className="lg:col-span-5 flex flex-col gap-3">
        <div className="panel p-4 flex flex-col gap-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-semibold text-[var(--ink-primary)]">
                华为 CloudEngine 现网配置反向体检
              </h2>
              <p className="text-[11.5px] text-[var(--ink-muted)] mt-0.5">
                粘贴 <code className="font-mono-num">display current-configuration</code>（完整或 QoS/接口段均可），自动反算池超分、MTU 迟滞与漏配项
              </p>
            </div>
          </div>

          <div className="px-2.5 py-2 rounded-[4px] bg-[var(--sig-pass-soft)] border border-[var(--sig-pass)]/30 flex items-center gap-2 text-[11.5px] text-[var(--ink-primary)]">
            <Lock className="w-3.5 h-3.5 text-[var(--sig-pass)] shrink-0" />
            <span>
              <strong>100% 浏览器本地内存解析</strong>，配置原文不会上传任何服务器；仅读取 DCB/Buffer/接口段，自动忽略密码与密钥行。
            </span>
          </div>

          {/* Audit Assumptions */}
          <div className="grid grid-cols-3 gap-2">
            <div>
              <span className="field-label">假定业务 MTU</span>
              <select
                className="field-input font-mono-num !text-[12px]"
                value={assumedMtu}
                onChange={(e) => setAssumedMtu(Number(e.target.value))}
              >
                <option value={1500}>1500B</option>
                <option value={4200}>4200B (4KB)</option>
                <option value={9216}>9216B (巨帧)</option>
              </select>
            </div>
            <div>
              <span className="field-label">假定光纤长度</span>
              <select
                className="field-input font-mono-num !text-[12px]"
                value={assumedLengthM}
                onChange={(e) => setAssumedLengthM(Number(e.target.value))}
              >
                <option value={5}>5m (机柜内)</option>
                <option value={30}>30m (同列)</option>
                <option value={100}>100m (跨列)</option>
                <option value={300}>300m (跨机房)</option>
              </select>
            </div>
            <div>
              <span className="field-label">审计业务标准</span>
              <select
                className="field-input !text-[12px]"
                value={scenario}
                onChange={(e) => setScenario(e.target.value as 'ai_training' | 'storage')}
              >
                <option value="ai_training">AI 训练 RoCEv2</option>
                <option value="storage">存储无损网</option>
              </select>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setRawText(SAMPLE_HUAWEI_CE6885L_CONFIG)}
                className="btn-secondary !py-1 !px-2.5 text-[11.5px]"
              >
                <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
                载入 CE6885L 脱敏示例
              </button>
              <button
                type="button"
                onClick={() => setRawText('')}
                className="btn-secondary !py-1 !px-2 text-[11.5px]"
              >
                <Trash2 className="w-3.5 h-3.5" />
                清空
              </button>
            </div>
            <span className="font-mono-num text-[11px] text-[var(--ink-muted)]">
              {rawText.split(/\r?\n/).length} 行
            </span>
          </div>

          <textarea
            className="field-input font-mono-num !text-[11.5px] leading-[1.55] min-h-[380px] resize-y"
            placeholder="在此粘贴华为 CloudEngine 的 display current-configuration 输出..."
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            spellCheck={false}
          />
        </div>
      </div>

      {/* Right Audit Report Pane */}
      <div className="lg:col-span-7 flex flex-col gap-4">
        {/* Extracted Device & Pool Summary */}
        <div className="panel p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-[14px] font-semibold text-[var(--ink-primary)]">
                  {audit.sysname}
                </h3>
                <span className="font-mono-num text-[11px] px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--ink-secondary)]">
                  {audit.inferredModel}
                </span>
                <span className="font-mono-num text-[11px] text-[var(--ink-muted)]">
                  {audit.softwareVersion}
                </span>
              </div>
              <div className="text-[11.5px] text-[var(--ink-muted)] mt-0.5 font-mono-num">
                全局无损优先级: {audit.globalPriorities.join(', ') || '未检测到'} · DSCP 映射:{' '}
                {audit.dscpMappingEnabled ? '开启' : '未开启'} · M-LAG:{' '}
                {audit.hasMlag ? `已启用 (Peer-Link Eth-Trunk${audit.peerLinkTrunk ?? '?'})` : '否'}
              </div>
            </div>

            {audit.suggestedPlannerConfig && (
              <button
                type="button"
                onClick={() => onImportToPlanner(audit.suggestedPlannerConfig!)}
                className="btn-primary !py-1.5"
              >
                导入正向规划工作台调优
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="panel-elevated p-2.5">
              <div className="text-[10.5px] text-[var(--ink-muted)]">已开 PFC 端口 / 队列</div>
              <div className="font-mono-num text-[16px] font-semibold text-[var(--ink-primary)] mt-0.5">
                {audit.summary.pfcPortCount} 口 / {audit.summary.totalQueueInstances} 队
              </div>
            </div>
            <div className="panel-elevated p-2.5">
              <div className="text-[10.5px] text-[var(--ink-muted)]">名义 Headroom / 池上限</div>
              <div className="font-mono-num text-[16px] font-semibold text-[var(--sig-hdm)] mt-0.5">
                {audit.summary.missingHeadroom > 0 ? '≥' : ''}{audit.summary.nominalHeadroomMB.toFixed(1)} /{' '}
                {audit.headroomPoolMB !== null ? `${audit.headroomPoolMB} MB` : '默认'}
              </div>
            </div>
            <div className="panel-elevated p-2.5">
              <div className="text-[10.5px] text-[var(--ink-muted)]">单口最大 hdrm / 最小 Offset</div>
              <div className="font-mono-num text-[16px] font-semibold text-[var(--ink-primary)] mt-0.5">
                {audit.summary.maxConfiguredHdrmKB}K /{' '}
                {audit.summary.minConfiguredXonOffsetKB !== null
                  ? `${audit.summary.minConfiguredXonOffsetKB}K`
                  : '—'}
              </div>
            </div>
            <div className="panel-elevated p-2.5">
              <div className="text-[10.5px] text-[var(--ink-muted)]">推演 48 口满配 Headroom</div>
              <div
                className={`font-mono-num text-[16px] font-semibold mt-0.5 ${
                  audit.summary.simulated48PortHeadroomMB &&
                  audit.headroomPoolMB &&
                  audit.summary.simulated48PortHeadroomMB > audit.headroomPoolMB * 2
                    ? 'text-[var(--sig-xoff)]'
                    : 'text-[var(--ink-primary)]'
                }`}
              >
                {audit.summary.simulated48PortHeadroomMB
                  ? `${audit.summary.simulated48PortHeadroomMB.toFixed(1)} MB`
                  : '—'}
              </div>
            </div>
          </div>
        </div>

        {/* Findings List */}
        <div className="panel p-4">
          <h3 className="text-[13px] font-semibold text-[var(--ink-primary)] mb-2.5">
            体检诊断结论（{audit.findings.length} 项）
          </h3>
          <div className="flex flex-col gap-2">
            {audit.findings.map((f) => {
              const st = SEVERITY_STYLE[f.severity];
              return (
                <div
                  key={f.id}
                  className={`panel-elevated p-3 border-l-[3px] ${st.border} flex items-start gap-2.5`}
                >
                  {st.icon}
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`text-[10.5px] font-semibold px-1.5 py-0.5 rounded ${st.badge}`}>
                        {st.label}
                      </span>
                      <span className="text-[12.5px] font-semibold text-[var(--ink-primary)]">
                        {f.title}
                      </span>
                    </div>
                    <p className="text-[12px] text-[var(--ink-secondary)] mt-1 leading-relaxed">
                      {f.detail}
                    </p>
                    <p className="text-[11.5px] text-[var(--ink-muted)] mt-1">
                      <strong className="text-[var(--ink-secondary)]">处置建议：</strong>
                      {f.fix}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Parsed PFC Interfaces Table */}
        {audit.pfcEnabledInterfaces.length > 0 && (
          <div className="panel p-4">
            <h3 className="text-[13px] font-semibold text-[var(--ink-primary)] mb-2">
              已解析无损接口水线明细（{audit.pfcEnabledInterfaces.length} 口）
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[11.5px] font-mono-num">
                <thead>
                  <tr className="border-b border-[var(--border-strong)] text-[10.5px] font-sans text-[var(--ink-muted)]">
                    <th className="py-1.5 pr-2">接口</th>
                    <th className="py-1.5 px-2">描述 / Trunk</th>
                    <th className="py-1.5 px-2">队列水线</th>
                    <th className="py-1.5 px-2">队列0压制</th>
                    <th className="py-1.5 pl-2">ECN 绑定</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {audit.pfcEnabledInterfaces.map((iface) => (
                    <tr key={iface.name}>
                      <td className="py-1.5 pr-2 font-semibold text-[var(--ink-primary)]">
                        {iface.name}
                      </td>
                      <td className="py-1.5 px-2 font-sans text-[var(--ink-secondary)]">
                        {iface.description || (iface.ethTrunk ? `Eth-Trunk${iface.ethTrunk}` : '—')}
                      </td>
                      <td className="py-1.5 px-2">
                        {iface.queues.map((q) => (
                          <div key={q.queueId}>
                            Q{q.queueId}: guar {q.guaranteedKB ?? '-'}K · xoff{' '}
                            {q.xoffMode === 'dynamic' ? `dyn ${q.xoffValue}` : `${q.xoffValue ?? '-'}K`}{' '}
                            · off {q.xonOffsetKB ?? '-'}K · hdrm {q.hdrmKB ?? '-'}K
                          </div>
                        ))}
                      </td>
                      <td className="py-1.5 px-2 font-sans">
                        {iface.hasLossyQueue0Cap ? (
                          <span className="text-[var(--sig-pass)]">已压制</span>
                        ) : (
                          <span className="text-[var(--sig-ecn)]">未配置</span>
                        )}
                      </td>
                      <td className="py-1.5 pl-2 font-sans">
                        {iface.hasEcnDropProfile ? (
                          <span className="text-[var(--sig-pass)]">已绑定</span>
                        ) : (
                          <span className="text-[var(--sig-xoff)]">未绑定</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
