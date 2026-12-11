# Easy RoCE Dashboard (`easy-roce-dashboard`)

> 线上访问地址：https://roce.xmtlz.dev

100% 纯前端浏览器本地计算的智算网络 RoCEv2 无损水线（Headroom / XOFF / XON / 动态 Alpha / ECN / Watchdog）规划与配置审计工具，基于 **Vite + React + TypeScript**，部署于 **Cloudflare Workers + Static Assets**。

## 核心能力

- **双架构物理引擎**：同时支持 **浅缓存共享内存 MMU**（华为 CE6885L/CE8850/CE9860、Broadcom TH3/4/5、NVIDIA Spectrum-3/4、H3C、锐捷）与 **深缓存 VOQ**（华为 CE16800、Broadcom Jericho2/3，片上 SRAM OCB + 片外 HBM 双层总账与 ECN 防 Bufferbloat 约束）。
- **四档业务包长假设**：默认 AI 训练大模型（4KB RDMA 大包），支持一键切换推理混合、64B 仪表极限验收、存储保守档并排对比。
- **多厂商口径映射与接口级 CLI 生成**：覆盖华为 CloudEngine、H3C Comware、锐捷 RGOS、SONiC Broadcom/Mellanox (`buffers.json`)、NVIDIA Cumulus NVUE、Arista EOS，并附带核验命令与服务器 RNIC 侧核对清单。
- **现网配置反向体检（零上传）**：直接粘贴华为 `display current-configuration`，本地解析并核查 Headroom 池超分、48 口扩容风险、`xon offset` vs MTU 振荡、ECN 缺失、M-LAG Peer-Link 漏配等。
- **URL 方案分享与交付导出**：支持 URL Hash 复现、Markdown LLD 设计报告导出与 Excel 兼容 CSV 参数表导出。

## 使用导出配置

[厂商文档与参数核对表](vendor-parameters.md) 汇总硬件规格、适用版本、命令单位及回读方法。

在“配置与导出”中选择目标 NOS，逐组填写目标接口。逗号可分隔不连续端口，例如 `25GE1/0/3,25GE1/0/8`。SONiC 范围 `Ethernet0..248/8` 表示每隔 8 个编号取一个接口。接口数量应与规划一致。导入的华为配置会保留每个已启用 PFC 的物理口及其优先级。华为动态 XOFF 导出采用端口组填写的 VRP 档位，或从现网配置导入同组无损队列一致的档位。

静态 XOFF 超出可用缓冲会阻止生成配置。Incast 告警用同速满发、单出口模型估算反馈期间的净积压，部署时应分别回读入口 PG 和出口队列占用。S9825-64D 按 1–32、33–64 口所属 ITM 计算，其余缺少端口拓扑的多池设备按均匀分布估算。[H3C 无损网络最佳实践](https://www.h3c.com/en/Support/Resource_Center/EN/Home/Public/00-Public/Technical_Documents/Configure___Deploy/Best_Practices/Lossless_Network_BP-Long/)

SONiC 导出的是 CONFIG_DB 增量片段。合并现网 DSCP 映射和重叠的 PG／QUEUE 键前，需核实 HwSKU、端口拆分、池模式及可用容量。填写设备实际的软件 Watchdog 轮询周期后，片段会包含端口 Watchdog 项。Mellanox 独占模式下的保留量还取决于端口 lane 数。各厂商导出页提供对应版本的命令参考。[CONFIG_DB 手册](https://github.com/sonic-net/sonic-buildimage/blob/master/src/sonic-yang-models/doc/Configuration.md)

## 本地开发与测试

```bash
npm install
npm run dev      # 启动本地开发服务器
npm test         # 运行物理计算与审计引擎单元测试
npm run build    # TypeScript 检查 + 生产打包至 dist/
```

## 自动部署到 Cloudflare Workers (Workers Builds)

本项目采用 **GitHub Actions（PR 测试构建校验）+ Cloudflare 原生 Workers Builds（合并 `main` 自动部署）** 模式，无需维护额外的 Cloudflare API Token：

- **Cloudflare Dashboard 配置路径**：**Workers & Pages → `easy-roce-dashboard` → Settings → Build → Connect**
- **仓库**：`xmtlzzz/easy-roce-dashboard`（生产分支：`main`）
- **Build command**：`npm test && npm run build`
- **Deploy command**：`npx wrangler deploy`
- **Root directory**：`/`（留空默认）

本地如需手动一键部署：

```bash
npm run cf:deploy
```
