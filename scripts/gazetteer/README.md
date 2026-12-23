# IONIZE 地名与显示层级

world.tsv 是城市标注、城市气温候选点和本地精确搜索共用的主表。每个地理实体一行，文件为 UTF-8，列以制表符分隔。浏览器按视野和搜索词分片读取，整张表只在构建时使用。

## 订正流程

1. 以 GeoNames 数字 id 定位。对照 country、original、经纬度和 parent。不要全局替换拼音。除非核实了位置，否则不要移动天气采样点。
2. 国内地名用统计用区划代码 division 校对，保留前导零，核对代码所属年份与驻地。城市、所在区和街道是不同实体。外文地名优先核对当地主管机关、正式译名对照资料，记录依据。没有可靠中文名就清空 zh，填 source 为 local，保留 english 英文或拉丁字母原名。aliases 以 | 分隔，只供搜索，不能作为译名依据。对未知人口填 0。
3. 核对 role 和 rank。改名时也要检查地名检索是否存在同名误跳。需排除的争议记录见编译器中的争议点清单。将可靠依据链接和例外原因记在这里或对应的变更记录中。
4. 在项目根目录执行 `python -X utf8 scripts/city-populations.py`（Python 3.10+），再运行 `npm run check` 和 `npm test`。编译不访问翻译服务，保留已有省界和省名。不要直接改 city-overview.ts 或 public/data/reference 下的生成数据。旧的 city-names-zh、city-seats-cn 与 city-names-provisional JSON 用于回归验证，最后一个文件里的候选译名不进入地图。若订正命中已有测试样例，请同步更新并补充依据。

## 优先级

rank 为 0 至 11，界面显示为 1 至 12 级，数字越小越先排布。先比较 rank，同级人口多的优先。级别和人口均相同的点位在镜头停稳后按距画面中心的远近分组，同组再按稳定 ID 排序。远景只加载前五级概览，区域数据覆盖前九级，最后三级随近景加载。密度、视野、控件避让、标签碰撞和气温查询预算进一步限制同屏数量。级别表示地图显示顺序，并非官方城市评级。

初始人口分档下限依次为 1000 万、500 万、200 万、100 万、50 万、20 万、10 万、5 万、1.5 万、5000、1000、0。行政职能和手工校正优先于单纯人口排序。capital 为首都或首府，government 为另设的政府或议会驻地，regional 为一级行政中心，prefecture 为区域中心，city 为普通城市，county 为县级中心，district 为城区，town 为城镇或街道，local 为居民点。海外各国的行政层级并不完全对应。编译器读取已经确定的等级，不会在每次发布时重新推算。

## 来源与范围

- [GeoNames](https://download.geonames.org/export/dump/) cities500、alternateNamesV2（CC BY 4.0）和 [Natural Earth](https://www.naturalearthdata.com/) 为初始地理资料。地图对人口、译名、类别与优先级做了本地校订。原始压缩包与当前主表摘要见 public/data/reference/geonames-source.json。
- admin 以 [统计用区划代码整理库](https://github.com/modood/Administrative-divisions-of-China) 2023 年版为基准，辅以[行政区坐标资料](https://github.com/simonkuang/cn-pcas-geo)区分同名地点。它不代表当前完整区划。仅将能匹配的代码关联到现有地图点，不能把每个村委会都视为独立城市。
- naer 加编号可追溯到[外国地名译名对照资料](https://data.gov.tw/dataset/15211)，筛选了名称和邻近坐标一致的条目。native 表示本地中文，jp 表示日文地名汉字与既有名称交叉比对，metro 表示沿用的主要城市名称，review 为专项订正。各来源的证据强度不同，不能将所有中文条目视为已逐一得到官方认证。
- [云南行政区划](https://sft.yn.gov.cn/tzgg/368618.jhtml)中的建水县为 532524，驻地对应 1806146。普洱方向的 9931406 同拼音且位置相距很远，保留原名 Jianshui，仅用于近景，不作为县城搜索结果。界头镇参照[腾冲市政府](https://www.tengchong.gov.cn/info/9501/5761413.htm)。
- 2035513 指向原盘山县城所在的[双台子区](https://panjin.gov.cn/sites/html/govstzqzf/9087/)，与盘锦市 10794003 分开标注。

- 11611609 取[相模原市官网公布的市役所基准点](https://www.city.sagamihara.kanagawa.jp/shisei/1026709/profile/1010888.html)。[相原](https://www.city.sagamihara.kanagawa.jp/shisei/1026875/faq/jyutaku/1018286.html)与相模原市分层，避免街区使用城市级人口。1848689 参照[山口市](https://www.city.yamaguchi.lg.jp/site/nanashimachi/152162.html)。

编译时同时生成 city-version.ts。主表或编译器变化时，浏览器会按新版本请求地名、标签和搜索分片。构建脚本按实际文件内容生成网页入口和样式的版本参数。

## 更新上游资料

在项目根目录运行下列命令。常规更新只需要 Python 3.10+ 和项目已有的 Node 依赖。主表、证据和编译结果分别保留，更新工具不会部署网站。

```powershell
npm run places:check
npm run places:test
npm run places:stage -- nbs mca wikidata geonames
```

- `data/sources.json` 固定统计局、[民政部资料](https://github.com/dataxiv/data-district)、GeoNames 和 Wikidata 的数据日期、输入摘要和表格摘要。统计用代码与民政部行政区划代码分开存放。名称与上级不一致时保留两条记录，不能根据代码相同推断是同一地点。建水临安镇的统计代码 532524101 对应 2025 民政部代码 532524100，民政部同号 532524101 已指向官厅镇。
- 可只写需要更新的源。更新统计版或民政版时同时传入 `--nbs-commit` 和 `--nbs-date` 或 `--mca-commit` 和 `--mca-date`，使用完整 40 位提交号和 YYYY-MM-DD 数据日期。只传来源名时沿用固定 Git 版本。GeoNames 和 Wikidata 联网时会读取新的快照。
- 离线重放时追加 `--cache .wrangler`，按 `sources.json` 中的文件名提供原始输入。GeoNames 或 Wikidata 离线输入有变化时须提供 `--snapshot-date`。需要一起复核拼音或坐标时，用 `--edits` 指向修订后的完整表所在目录。支持 pinyin.tsv、locations.tsv、village-review.tsv 和 village-inputs.json。
- 核对 `.wrangler/places-update/<Review ID>/` 内的 `changes.jsonl`、`plan.json` 和候选表。GeoNames 还会生成 `world-review.jsonl`，列出新增、缺失、位置与人口变化，逐条确认后单独修改主表。数据源短缺不能作为删除地点的依据。
- 通过复核后运行 `npm run places:apply -- <Review ID>`，将占位符换成打印的 64 位摘要。计划、当前目录、候选表或报告发生变化会拒绝应用。更新会备份旧表，出错时尝试恢复。主表和单点订正不会被上游覆盖。再运行 `npm run places:check`、`npm run places:test`、`npm run places:build`、`npm run check` 和 `npm test`，抽查新旧城区、跨省同名点和外文搜索。

## 记录人工校订

- `data/name-reviews.tsv` 保存地点 ID、原文、国家、坐标、中文、上级、角色、等级、别名及证据链接。核实后与 world.tsv 同步修改。行政区译名另记入 `data/admin-reviews.tsv`，保留所属国家和上级。仅有读音或机器翻译时继续显示英文或原文。证据不足的同名异地由 `reviews.py` 单独管理。
- `data/settlement-links.tsv` 只记录逐一核实的乡镇别名。编译时校验 GeoNames 类型、拼音、上级、坐标距离及已知中文别名。保留统计点位、等级和行政名称，接入居民点人口与原文检索。新增地点、不同上级、拆并或迁址时重新检查关联。同名县、镇和街道可以共存。已核实的民族乡简称须同时满足中文后缀、拼音后缀和关联表中的地点 ID。例如 Jiuhe 对应九河白族乡。仅凭拼音前缀不予合并。
- 暂无可靠坐标的代码可检索，地图不画虚构点。省市县乡各级覆盖情况见 `public/data/reference/geonames-source.json` 和 [地名资料页](https://ionize.club/data/places.html)。

## 复核村级坐标证据

这一步只在维护乡镇代表位置时需要。使用独立的 Python 环境安装 `scripts/gazetteer/requirements-villages.txt`。以下命令从锁定的历史区划和[村级资料](https://github.com/thedavidweng/china-village-boundaries/releases/tag/v2026.06)生成候选。缓存只保留所需字段和包围框，无边界几何，不要将缓存发布到网站。

```powershell
python -m pip install -r scripts/gazetteer/requirements-villages.txt
python -X utf8 -m scripts.gazetteer.fetch_villages --cache .wrangler
python -X utf8 -m scripts.gazetteer.fetch_villages --cache .wrangler --verify-only
$history = 2018..2022 | ForEach-Object { ".wrangler/historic-$_.json" }
python -X utf8 -m scripts.gazetteer.villages --villages .wrangler/nbs-villages.csv --bounds .wrangler/locations --history $history --out .wrangler/village-candidates.tsv
```

候选表同时输出同名 JSON，记录输入摘要与匹配数量。核对历史撤县设市、重号村、坐标范围、上级距离、跨区重叠及已有位置。仅将批准的行写入 `village-review.tsv`，以 LF 和 UTF-8 无 BOM 保存，在 `village-inputs.json` 同步 approved 摘要和排除原因。对照 `locations.tsv` 使用 area 和样本数。位置采用村级包围框中心的经纬度中位数，精度有限，不能据此推断政府驻地或行政边界。

## 归属、人口和跨应用更新

地名表按稳定编号连接地图、搜索、简介和采样位置。政府驻地（PPLG）单独复核。批次报告以 government-review 标明尚未收录的政府驻地。PPLH、PPLQ、PPLW、PPLCH 分别标识历史地名、废弃聚落、毁坏的聚落和历史首都。历史首都可能仍然有人居住。报告只生成候选，名称、位置和等级需要人工验收。

- 专项核对的译名、检索别名、坐标和级别写入 `data/name-reviews.tsv`。未核实的外文地点保留英语或拉丁字母拼法。上级行政区翻译用 `data/admin-reviews.tsv`，同时匹配国家、地区和原文。
- 在没有合适的现行城市记录时，可将核准的日本自治体 ADM2 或 ADM3 编号与驻地关联。保留 `data/municipal-seats.tsv` 的自治体代码、坐标依据、来源更新日和 `data/context-supplement.tsv` 的时区、上级等。勿将同名小聚落扩展为整个行政区。新出现的驻地需要再次对照。
- 有独立人口证据时写入 `data/population-reviews.tsv`，同时订正主表数字和已有的自治体记录。写明统计范围、资料中可核实的统计日期、机构和原始 URL。来源没有标注统计日期时不借用网页日期。人口口径可能是市区、行政辖区或整个直辖区，不直接作同口径排名。
- 使用同一份已核实地名发布地图助手时，在地图工程根目录执行 `python -X utf8 ../ionacs-llm-sso/scripts/build-map-cities.py`。该步骤根据公开地名和时区重新生成服务端地点索引，在 VEAIX 目录运行 `npm test`。在线答复按需读取城市公开预报，地名更新不会覆盖用户偏好。


## 合并记录和补录记录

- `data/review-cn.tsv` 中 action 为 merge 的行记录曾经并入区划的 GeoNames 编号。code 保留当时关联，corrected 指向现有统计版区划。复核时对照原名、国家、要素类型、经纬度和目标区划名。构建检查目标是否仍有坐标、旧编号是否重复进入主表。
- 预演清单用 `reviewed-merge` 标记与审核记录相符的编号。原名、国家或要素类型变化列入 identity，经纬度偏移超过 0.00001° 列入 coordinates。上游人口不会自动合并到行政区总人口。
- `data/context-supplement.tsv` 为全球 cities500 之外的记录补充时区等信息。除日本自治体和美国加州小城外，还核对了 GeoNames [CN.zip](https://download.geonames.org/export/dump/CN.zip) 在 2026-12-22 保存的中国分区快照（SHA-256 为 `768c1ddeb414a63e3193d5182f47c928901006290a6f65a0eeba8108ff92cde5`）。仅当国家、编号、原名、经纬度与主表相符时才可保留补录。已知的补录行单列为 supplement，其他失去来源的点仍列在 outside-snapshot。若重新进入 cities500，优先显示该版背景资料，审核时另查类别或时区变更。
- 中国居民点不得根据简称自动添加“市”作为检索别名。街道下的社区地名可通过审核过的 parent 展示属地，仍保留自己的居民点编号和层级，禁止占用所属街道的统计用区划代码。
