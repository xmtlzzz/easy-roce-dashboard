# Easy RoCE Dashboard (`easy-roce-dashboard`)

> 线上访问地址：https://roce.xmtlz.dev

100% 纯前端浏览器本地计算的智算网络 RoCEv2 无损水线（Headroom / XOFF / XON / 动态 Alpha / ECN / Watchdog）规划与配置审计工具，基于 **Vite + React + TypeScript**，部署于 **Cloudflare Workers + Static Assets**。

## 核心能力

- **双架构物理引擎**：同时支持 **浅缓存共享内存 MMU**（华为 CE6885L/CE8850/CE9860、Broadcom TH3/4/5、NVIDIA Spectrum-3/4、H3C、锐捷）与 **深缓存 VOQ**（华为 CE16800、Broadcom Jericho2/3，片上 SRAM OCB + 片外 HBM 双层总账与 ECN 防 Bufferbloat 约束）。
- **四档业务包长假设**：默认 AI 训练大模型（4KB RDMA 大包），支持一键切换推理混合、64B 仪表极限验收、存储保守档并排对比。
- **多厂商口径映射与接口级 CLI 生成**：覆盖华为 CloudEngine V300R025、H3C Comware、锐捷 RGOS、SONiC Broadcom/Mellanox (`buffers.json`)、NVIDIA Cumulus NVUE、Arista EOS，并附带核验命令与服务器 RNIC 侧核对清单。
- **现网配置反向体检（零上传）**：直接粘贴华为 `display current-configuration`，本地解析并核查 Headroom 池超分、48 口扩容风险、`xon offset` vs MTU 振荡、ECN 缺失、M-LAG Peer-Link 漏配等。
- **URL 方案分享与交付导出**：支持 URL Hash 复现、Markdown LLD 设计报告导出与 Excel 兼容 CSV 参数表导出。

## 本地开发与测试

```bash
npm install
npm run dev      # 启动本地开发服务器
npm test         # 运行物理计算与审计引擎单元测试
npm run build    # TypeScript 检查 + 生产打包至 dist/
```

## 部署到 Cloudflare Workers (Static Assets)

项目根目录已配置标准 `wrangler.jsonc`（使用 Cloudflare 推荐的 Workers Static Assets 模式，SPA 自动回退）：

```bash
# 方式 1：本地直接部署（首次需先 wrangler login）
npm run cf:deploy

# 方式 2：推送至 GitHub，在 Cloudflare Dashboard -> Workers & Pages -> Create Worker
# 连接仓库，构建命令填 `npm run build`，部署命令填 `npx wrangler deploy` 即可自动持续部署
```
