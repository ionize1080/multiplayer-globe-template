# IONIZE · 地球观测台

[访客首页](https://ionize.club/?guest=1) · [自由探索](https://ionize.club/?explore=1) · [地名数据](https://ionize.club/data/places.html) · [天气数据](https://ionize.club/data/weather-attribution.html)

地球观测台使用 Three.js 绘制访客地球，在 Cesium 地图提供城市天气、风场时间轴、自然图谱、卫星影像和物种名录。地图助手可以直接答题，也可在获得许可后按需读取视图、点位或矩形选区。

## 本地验证

建议使用 Node.js 24 LTS、npm 与 Python 3.10 以上版本。地名编译只用 Python 标准库。首次构建或订正源数据后，会按内容版本自动重建缺少的目录分片。

```sh
npm ci
npm run places:check
npm run places:test
npm run check
npm test
```

- `npm run dev` 使用本地 Wrangler。完整登录与助手依赖配置好的 IONACS、VEAIX 服务绑定。生产 D1、身份服务和路由不可用于本地试验。
- [更新地名与统计用区划代码](scripts/gazetteer/README.md)说明数据来源、城市层级、订正规则、候选更新审核与回退。
- [架构、验证与运行说明](docs/ionize-release-20261223.md)记录地图与 AI 对接方法、使用限制、性能测量和测试步骤。
- [VEAIX 检索组件](https://github.com/ionize1080/llm-chat-app-template/tree/codex/ionize-search-and-forecast-20261223/search-kit) 与应用组件由 `package-lock.json` 锁定。仓库内的 `vendor/` 已提供构建所需归档。

<details>
<summary>上游 Multiplayer Globe 模板说明</summary>

# Multiplayer Globe App

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/cloudflare/templates/tree/main/multiplayer-globe-template)

![Multiplayer Globe Template Preview](https://imagedelivery.net/wSMYJvS3Xw-n339CbDyDIA/43100bd9-8e11-4c20-cc00-3bec86253f00/public)

<!-- dash-content-start -->

Using the power of [Durable Objects](https://developers.cloudflare.com/durable-objects/), this example shows website visitor locations in real-time. Anyone around the world visiting the [demo website](https://multiplayer-globe-template.templates.workers.dev) will be displayed as a dot on the globe! This template is powered by [PartyKit](https://www.partykit.io/).

## How It Works

Each time someone visits the page, a WebSocket connection is opened with a Durable Object that manages the state of the globe. Visitors are placed on the globe based on the geographic location of their IP address, which is exposed as a [property on the initial HTTP request](https://developers.cloudflare.com/workers/runtime-apis/request/#incomingrequestcfproperties) that establishes the WebSocket connection.

The Durable Object instance that manages the state of the globe runs in one location, and handles all incoming WebSocket connections. When a new connection is established, the Durable Object broadcasts the location of the new visitor to all other active visitors, and the client adds the new visitor to the globe visualization. When someone leaves the page and their connection is closed, the Durable Object similarly broadcasts their removal. The Durable Object instance remains active as long as there is at least one open connection. If all open connections are closed, the Durable Object instance is purged from memory and remains inactive until a new visitor lands on the page, opens a connection, and restarts the lifecycle.

## More on Durable Objects

In this template, only one Durable Object instance is created, since all visitors should see updates from all other visitors, everywhere in the world. A more complex version of this application could instead show a map of the country the visitor is located in, and only display markers for other visitors who are located in the same country. In this case, a Durable Object instance would be created for each country, and the client would connect to and receive updates from the Durable Object instance corresponding to the visitor's country.

For this example, Durable Objects are used for synchronizing but not storing state. Since visitor connections are ephemeral, and tied to the in-memory lifespan of the Durable Object instance, there's no need to use persistent storage. However, a more complex version of this application could display the all-time visitor count, which needs to be persisted beyond the in-memory lifespan of the Durable Object. In this case, the Durable Object code would use the [Durable Object Storage API](https://developers.cloudflare.com/durable-objects/api/storage-api/) to persist the value of the counter.

<!-- dash-content-end -->

## Getting Started

Outside of this repo, you can start a new project with this template using [C3](https://developers.cloudflare.com/pages/get-started/c3/) (the `create-cloudflare` CLI):

```
npm create cloudflare@latest -- --template=cloudflare/templates/multiplayer-globe-template
```

A live public deployment of this template is available at [https://multiplayer-globe-template.templates.workers.dev](https://multiplayer-globe-template.templates.workers.dev)

## Setup Steps

1. Install the project dependencies with a package manager of your choice:
   ```bash
   npm install
   ```
2. Deploy the project!
   ```bash
   npx wrangler deploy
   ```

</details>
