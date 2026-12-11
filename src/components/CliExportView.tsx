import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  Terminal,
} from 'lucide-react';
import { generateVendorCli } from '../engine/cliGenerator';
import { exportCsvTable, exportMarkdownReport, triggerDownload } from '../engine/exporter';
import { VENDOR_LABELS } from '../engine/presets';
import { portExamples, portText } from '../engine/ports';
import type { CalculationResult, PlannerConfig, VendorId } from '../engine/types';

interface CliExportViewProps {
  config: PlannerConfig;
  result: CalculationResult;
  vendor: VendorId;
  onChangeVendor: (v: VendorId) => void;
  onChangeConfig: (config: PlannerConfig) => void;
}

const VENDORS: VendorId[] = [
  'huawei_ce',
  'h3c',
  'ruijie',
  'sonic_bcm',
  'sonic_mlnx',
  'nvidia_cumulus',
  'arista',
];

export const CliExportView: React.FC<CliExportViewProps> = ({
  config,
  result,
  vendor,
  onChangeVendor,
  onChangeConfig,
}) => {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const cli = generateVendorCli(vendor, config, result);
  const sonic = vendor === 'sonic_bcm' || vendor === 'sonic_mlnx';

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Fallback
    }
  };

  const handleExportMd = () => {
    const md = exportMarkdownReport(config, result, vendor);
    triggerDownload(`roce-plan-${config.deviceId}.md`, md, 'text/markdown;charset=utf-8');
  };

  const handleExportCsv = () => {
    const csv = exportCsvTable(config, result);
    triggerDownload(`roce-watermarks-${config.deviceId}.csv`, csv, 'text/csv;charset=utf-8');
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Top Action & Vendor Selector Strip */}
      <div className="panel p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[14px] font-semibold text-[var(--ink-primary)]">
            多厂商接口 RoCE 配置生成与 LLD 交付导出
          </h2>
          <p className="text-[12px] text-[var(--ink-muted)] mt-0.5">
            仅输出全局 DCB/Buffer 与接口 RoCEv2 无损配置段（不含管理 IP、密码等敏感项），附带现网核验命令与网卡侧核对清单
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={handleExportMd} className="btn-primary">
            <FileText className="w-3.5 h-3.5" />
            导出 Markdown 规划报告
          </button>
          <button type="button" onClick={handleExportCsv} className="btn-secondary">
            <FileSpreadsheet className="w-3.5 h-3.5" />
            导出 CSV 参数表 (Excel)
          </button>
        </div>
      </div>

      {/* Vendor Switch Tabs */}
      <div className="flex flex-wrap gap-1.5">
        {VENDORS.map((v) => {
          const active = v === vendor;
          return (
            <button
              key={v}
              type="button"
              onClick={() => onChangeVendor(v)}
              className={`px-3 py-1.5 rounded-[4px] border text-[12px] font-medium cursor-pointer transition-colors ${
                active
                  ? 'bg-[var(--accent)] text-white border-[var(--accent)]'
                  : 'bg-[var(--bg-panel)] text-[var(--ink-secondary)] border-[var(--border-hairline)] hover:border-[var(--border-strong)]'
              }`}
            >
              {VENDOR_LABELS[v]}
            </button>
          );
        })}
      </div>

      <fieldset className="panel p-4 grid gap-2">
        <legend className="text-[13px] font-semibold">目标接口 · {VENDOR_LABELS[vendor]}</legend>
        {config.portGroups.map(group => (
          <div key={group.id} className="flex flex-wrap items-end gap-2">
            <label className="flex-1 min-w-48 text-xs">{group.name}（{group.portCount} 口）
              <input className="field-input font-mono-num w-full" value={portText(config, group, vendor)}
                placeholder={portExamples[vendor]}
                onChange={e => onChangeConfig({...config, portGroups: config.portGroups.map(g => g.id !== group.id ? g :
                  {...g, vendorInterfaces: {...g.vendorInterfaces, [vendor]: e.target.value}})})} />
            </label>
            {vendor === 'huawei_ce' && config.xoffMode === 'dynamic' && (
              <label className="text-xs">Huawei XOFF dynamic 档位
                <input
                  type="number" min="0" step="1" className="field-input w-full"
                  value={group.huaweiDynamicLevel ?? ''} placeholder="按目标 VRP 核对"
                  onChange={e => {
                    const level = e.target.value === '' ? undefined : e.target.valueAsNumber;
                    onChangeConfig({
                      ...config,
                      portGroups: config.portGroups.map(g => g.id === group.id ? {...g, huaweiDynamicLevel: level} : g),
                    });
                  }}
                />
              </label>
            )}
            {vendor === 'sonic_mlnx' && (config.headroomPoolMode === 'dedicated' || !result.silicon.supportsShp) && (
              <label className="text-xs">每口 lanes
                <select className="field-input" value={group.lanes ?? ''} onChange={e => onChangeConfig({
                  ...config, portGroups: config.portGroups.map(g => g.id === group.id ? {...g, lanes: Number(e.target.value) || undefined} : g),
                })}>
                  <option value="">选择</option>{[1, 2, 4, 8].map(n => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
            )}
          </div>
        ))}
        {sonic && (
          <label className="text-xs w-fit">设备 PFC Watchdog 软件轮询周期（ms）
            <input
              type="number" min="100" max="1000" step="1" className="field-input w-full"
              value={config.sonicWatchdogPollMs?.[vendor] ?? ''} placeholder="PFC_WD|GLOBAL · POLL_INTERVAL"
              onChange={e => {
                const poll = e.target.value === '' ? undefined : e.target.valueAsNumber;
                onChangeConfig({...config, sonicWatchdogPollMs: {...config.sonicWatchdogPollMs, [vendor]: poll}});
              }}
            />
          </label>
        )}
      </fieldset>
      {cli.problems.length > 0 && <div className="panel p-4" role="alert">
        <strong>请更正以下项目后生成配置</strong>
        <ul className="list-disc pl-5">{cli.problems.map(problem => <li key={problem}>{problem}</li>)}</ul>
      </div>}
      {cli.dialectWarning && (
        <div className="px-3.5 py-2.5 rounded-[5px] border border-[var(--sig-ecn)]/40 bg-[var(--sig-ecn-soft)] text-[12px] text-[var(--ink-primary)] flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-[var(--sig-ecn)] shrink-0 mt-0.5" />
          <span>{cli.dialectWarning}</span>
        </div>
      )}

      {/* Main CLI / JSON Output */}
      <div className="panel overflow-hidden">
        <div className="px-4 py-2.5 bg-[var(--bg-elevated)] border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Terminal className="w-4 h-4 text-[var(--accent)]" />
            <span className="text-[12.5px] font-semibold text-[var(--ink-primary)]">
              {cli.title}
            </span>
            <span className="font-mono-num text-[11px] text-[var(--ink-muted)]">
              {cli.filename}
            </span>
            <a href={cli.referenceUrl} target="_blank" rel="noreferrer" className="text-[11px] text-[var(--accent)] underline">{cli.verificationSource}</a>
            <a href="https://github.com/xmtlzzz/easy-roce-dashboard/blob/main/vendor-parameters.md" target="_blank" rel="noreferrer" className="text-[11px] text-[var(--accent)] underline">厂商参数核对表</a>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!cli.configText}
              onClick={() => copyText('main', cli.configText)}
              className="btn-secondary !py-1 !px-2.5 text-[11.5px]"
            >
              {copiedKey === 'main' ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[var(--sig-pass)]" />
                  已复制
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  复制配置
                </>
              )}
            </button>
            <button
              type="button"
              disabled={!cli.configText}
              onClick={() => triggerDownload(cli.filename, cli.configText, cli.language === 'json' ? 'application/json' : undefined)}
              className="btn-secondary !py-1 !px-2.5 text-[11.5px]"
            >
              <Download className="w-3.5 h-3.5" />
              下载文件
            </button>
          </div>
        </div>
        <pre
          className="m-0 p-4 overflow-x-auto text-[12px] leading-[1.6] font-mono-num"
          style={{ backgroundColor: 'var(--bg-code)', color: 'var(--ink-code)' }}
        >
          <code>{cli.configText}</code>
        </pre>
      </div>

      {/* Verification & RNIC Side-by-Side */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="panel overflow-hidden">
          <div className="px-3.5 py-2 bg-[var(--bg-elevated)] border-b border-[var(--border-hairline)] flex items-center justify-between">
            <span className="text-[12px] font-semibold text-[var(--ink-primary)]">
              上机核验与排错命令
            </span>
            <button
              type="button"
              onClick={() => copyText('verify', cli.verifyCommands)}
              className="btn-secondary !py-0.5 !px-2 text-[11px]"
            >
              {copiedKey === 'verify' ? '已复制' : '复制'}
            </button>
          </div>
          <pre
            className="m-0 p-3.5 overflow-x-auto text-[11.5px] leading-[1.6] font-mono-num"
            style={{ backgroundColor: 'var(--bg-code)', color: 'var(--ink-code)' }}
          >
            <code>{cli.verifyCommands}</code>
          </pre>
        </div>

        <div className="panel overflow-hidden">
          <div className="px-3.5 py-2 bg-[var(--bg-elevated)] border-b border-[var(--border-hairline)] flex items-center justify-between">
            <span className="text-[12px] font-semibold text-[var(--ink-primary)]">
              端网协同：服务器 RNIC 侧核对命令
            </span>
            <button
              type="button"
              disabled={!cli.rnicChecklist}
              onClick={() => copyText('rnic', cli.rnicChecklist)}
              className="btn-secondary !py-0.5 !px-2 text-[11px]"
            >
              {copiedKey === 'rnic' ? '已复制' : '复制'}
            </button>
          </div>
          <pre
            className="m-0 p-3.5 overflow-x-auto text-[11.5px] leading-[1.6] font-mono-num"
            style={{ backgroundColor: 'var(--bg-code)', color: 'var(--ink-code)' }}
          >
            <code>{cli.rnicChecklist}</code>
          </pre>
        </div>
      </div>
    </div>
  );
};
