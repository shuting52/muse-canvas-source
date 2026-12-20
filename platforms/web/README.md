# Muse画布大王 · 网页版

## 打开方式

1. **私有画布（真生成，功能全）**：登录 [Muse](https://muse.ai) → 打开空间「Muse画布大王」。创作台首页（一句话全自动出片）、Skill 中心 218 技能、短剧工作室、Agent 全自动、电商大师/短剧大师、电商工坊、艺术字助手、工具箱、待发布中心、API Key 设置中心（各大厂商自有 Key）都在网页版里，手机与电脑同一套专业布局。
2. **公开体验版**：https://muse.ai/s/libtvshi-wu-xian-hua-bu-gong-kai-ban-lxr75xhxnxfxexuvxb/bHWreMPeRSXSTwNwsJ2nELylxtP0QmYHtSMCip_Jb5M
   本地形态，体验界面与节点操作；生成为预留接口（卡密+积分），待接入前明确提示、不扣分、不假生成。

## 源码与自部署说明

- 本仓库根目录即网页版完整源码：`client/`（React 前端）、`server/`（typed actions）、`drizzle/`（数据模型迁移）、`space.json`（空间元数据）。
- 它运行在 Muse 空间运行时之上（生成队列、后台 Agent 回填节点、数据库与媒体存储由运行时提供），**脱离 Muse 运行时不能独立生成**；员工/学员可在自己的 Muse 账号里按源码复刻同款私有画布。
- 仓库不含数据库、生成媒体、账号与任何密钥；各大厂商 API Key 只存在使用者自己的浏览器里。

## 三端总览

安卓 APK / Windows exe / 网页版下载与构建见上级 [`../README.md`](../README.md)。
