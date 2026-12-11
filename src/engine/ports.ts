import { getDevicePreset } from './presets';
import type { PlannerConfig, PortGroupInput, VendorId } from './types';

export const portExamples: Record<VendorId, string> = {
  huawei_ce: '25GE1/0/3,25GE1/0/8',
  h3c: 'FourHundredGigE1/0/1 to FourHundredGigE1/0/32',
  ruijie: 'FHGigabitEthernet 0/1-32',
  sonic_bcm: 'Ethernet0..248/8',
  sonic_mlnx: 'Ethernet0,Ethernet8',
  nvidia_cumulus: 'swp1-32',
  arista: 'Ethernet1-32',
};

export function portText(config: PlannerConfig, group: PortGroupInput, vendor: VendorId): string {
  const native = getDevicePreset(config.deviceId).vendor;
  const legacyCe9860 = config.deviceId === 'huawei_ce9860_4c' &&
    (group.interfaceRange === '400GE1/0/1 to 400GE1/0/16' || group.interfaceRange === '400GE1/0/17 to 400GE1/0/32');
  return group.vendorInterfaces?.[vendor] ??
    (native === vendor && !legacyCe9860 ? group.interfaceRange ?? '' : '');
}

const portSyntax: Record<VendorId, RegExp> = {
  huawei_ce: /^((?:25|50|100|200|400|800)GE\s*\d+\/\d+\/)(\d+)$/i,
  h3c: /^((?:Twenty-Five|TwentyFive|Fifty|Hundred|TwoHundred|FourHundred|EightHundred)GigE\s*\d+\/\d+\/)(\d+)$/i,
  ruijie: /^((?:\w*GigabitEthernet)\s+\d+\/(?:\d+\/)?)(\d+)$/i,
  nvidia_cumulus: /^(swp)(\d+)(s\d+)?$/,
  sonic_bcm: /^(Ethernet)(\d+)$/,
  sonic_mlnx: /^(Ethernet)(\d+)$/,
  arista: /^(Ethernet(?:\d+\/)*)(\d+)$/i,
};

/** Expand only ranges with a common physical prefix. Never widen a sparse list. */
export function expandPorts(vendor: VendorId, text: string): string[] {
  const ports: string[] = [];
  for (const item of text.trim().split(/\s*,\s*/)) {
    const strideMatch = item.match(/^(Ethernet\d+\.\.\d+)\/(\d+)$/);
    const range = strideMatch ? strideMatch[1] : item;
    const step = strideMatch ? Number(strideMatch[2]) : 1;
    // Match the whole first port before splitting, since NOS interface types may contain hyphens.
    const parts = range.split(/\s+to\s+|\.\.|(?<=\d)-(?=(?:\d|Ethernet|swp))/i);
    if (parts.length > 2 || !step) return [];
    const first = parts[0].match(portSyntax[vendor]);
    if (!first) return [];
    const prefix = first[1].replace(/\s+/g, vendor === 'ruijie' ? ' ' : '');
    const suffix = first[3] ?? '';
    const start = Number(first[2]);
    let end = start;
    if (parts.length === 2) {
      let last = parts[1];
      if (/^\d+(?:s\d+)?$/.test(last)) last = prefix + last;
      if (vendor === 'h3c' && /^\d+\/\d+\/\d+$/.test(last)) last = prefix.replace(/\d+\/\d+\/$/, '') + last;
      const match = last.match(portSyntax[vendor]);
      if (
        !match ||
        match[1].replace(/\s/g, '').toLowerCase() !== prefix.replace(/\s/g, '').toLowerCase() ||
        (match[3] ?? '') !== suffix
      )
        return [];
      end = Number(match[2]);
    }
    const count = (end - start) / step + 1;
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      !Number.isInteger(count) ||
      count < 1 ||
      count + ports.length > 4096
    )
      return [];
    for (let offset = 0; offset < count; offset++) ports.push(prefix + (start + offset * step) + suffix);
  }
  return ports;
}

export function resolveGroupPorts(config: PlannerConfig, g: PortGroupInput, vendor: VendorId): string[] {
  let value = portText(config, g, vendor);
  if (vendor === 'ruijie') value = value.replace(/\bFourHundredGigabitEthernet\b/gi, 'FHGigabitEthernet');
  // The original TH presets omitted the stride. Only migrate those exact, known preset ranges.
  if (vendor === 'sonic_bcm' && /^Ethernet\d+\.\.\d+$/.test(value)) {
    const presetRange = getDevicePreset(config.deviceId).defaultPortGroups.find(
      (p) => p.portCount === g.portCount && p.interfaceRange?.split('/')[0] === value,
    );
    if (presetRange?.interfaceRange) value = presetRange.interfaceRange;
  }
  return expandPorts(vendor, value);
}

/** Compact contiguous interfaces without crossing a gap, slot or port type. */
export function interfaceViews(vendor: VendorId, ports: string[]): string[] {
  const views: string[] = [];
  for (let i = 0; i < ports.length; i++) {
    const first = ports[i];
    const match = first.match(/^(.*\D)(\d+)$/)!;
    const prefix = match[1];
    let last = i;
    while (last + 1 < ports.length && ports[last + 1] === prefix + (Number(match[2]) + last + 1 - i)) last++;
    if (last === i) views.push('interface ' + first);
    else if (vendor === 'huawei_ce' || vendor === 'h3c')
      views.push('interface range ' + first + ' to ' + ports[last]);
    else if (vendor === 'ruijie')
      views.push('interface range ' + first + ' - ' + ports[last].slice(prefix.length));
    else views.push('interface ' + first + '-' + ports[last].slice(prefix.length));
    i = last;
  }
  return views;
}
