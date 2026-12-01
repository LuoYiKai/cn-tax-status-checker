# 纳税人状态批量查询（电子税务局 · 无头浏览器）

给一份企业名单（Excel 或 JSON），自动查回 **纳税人状态**（正常 / 非正常 / 注销 …）和 **主管税务机关**，并可一键回填到原表格。

- **无头运行**：不弹浏览器窗口，后台跑，可以正常用电脑
- **全自动**：验证码本地识别（无需打码平台、无第三方 API、无费用）
- **可续跑**：中断后重跑会跳过已完成的记录
- **可回填**：`--fill` 直接把状态写回 Excel 指定列

> 数据来源：国家税务总局全国统一规范电子税务局「纳税人状态查询」公开页面，无需登录。全国范围企业均可查（已实测含广西、广东、江苏、浙江、上海、北京、湖北、湖南、河北、河南、山东等地企业）。

---

## 一、环境要求

| 依赖 | 版本 | 说明 |
|---|---|---|
| Node.js | ≥ 20 | 跑浏览器与主流程 |
| Python | ≥ 3.9 | 验证码识别、Excel 读写 |
| 浏览器 | Edge 或 Chrome | **用你系统里已装的**，不需要另外下载 Chromium |

> 为什么不用 Playwright 自带的 Chromium：本机已装的 Edge/Chrome 足够用，省掉 100MB+ 下载。想用自带的也行，见「配置」一节的 `channel: "chromium"`。

## 二、快速开始

```bash
git clone https://github.com/LuoYiKai/cn-tax-status-checker.git
cd cn-tax-status-checker

# 1) Node 依赖（只有 playwright-core 一个包）
npm install

# 2) Python 依赖（建议放虚拟环境）
python -m venv .venv
# Windows:  .venv\Scripts\activate
# macOS/Linux: source .venv/bin/activate

# 国内网络直接用镜像（实测腾讯云 20 秒装完）
pip install -r requirements.txt -i https://mirrors.cloud.tencent.com/pypi/simple
# 或者让脚本自动挑一个能用的源：
#   Windows: scripts\install.bat     macOS/Linux: sh scripts/install.sh
```

> **模型不需要单独下载**：验证码识别用的三个 ONNX 模型已经打包在 `ddddocr` 这个 pip 包里，
> 装完依赖就在本地了。详见「六、模型与依赖来源」。

准备名单（Excel 第一行是表头，A 列企业名称、B 列统一社会信用代码）：

| 名称 | 统一社会信用代码 | 纳税人状态 |
|---|---|---|
| 示例科技有限公司 | 91360100XXXXXXXXXX | |

然后一条命令：

```bash
node src/index.mjs --xlsx 名单.xlsx --fill
```

跑完 Excel 的 C 列就被填上了。Windows 也可以直接双击 `run.bat`。

## 三、参数

| 参数 | 默认 | 说明 |
|---|---|---|
| `--xlsx <路径>` | — | 输入 Excel |
| `--json <路径>` | — | 或输入 JSON（`[{row,name,code}]`），二选一 |
| `--sheet <名称或序号>` | 第一个工作表 | 工作表 |
| `--name-col` / `--code-col` | `A` / `B` | 名称列、识别号列 |
| `--status-col` | `C` | 回填列 |
| `--header-row` | `1` | 表头所在行号（多行表头时改这里） |
| `--python <路径>` | 自动探测 | 指定 Python 解释器（会自动挑能 `import ddddocr` 的那个） |
| `--start` / `--end` | 0 / 全部 | 只跑某个区间（按条数，从 0 计） |
| `--out <路径>` | `results.json` | 原始结果输出 |
| `--fill` | 关 | 查询完回填到 Excel |
| `--force` | 关 | 忽略已有结果，全部重查 |
| `--headed` | 关 | 显示浏览器窗口（排查问题用） |
| `--config <路径>` | — | 读配置文件，见 `config.example.json` |
| `--channel` | `msedge` | `msedge` / `chrome` / `chromium` |
| `--scoreThreshold` | 6 | 验证码置信度阈值，越低越快但越容易错 |
| `--delayMs` | 300 | 每家间隔毫秒，建议别调到 0 |

## 四、输出

`results.json`，按 Excel 行号索引，保留全部登记记录（跨区域经营的企业会有多条）：

```json
{
  "2": {
    "row": 2,
    "name": "示例科技有限公司",
    "code": "91360100XXXXXXXXXX",
    "ok": true,
    "status": "正常",
    "captcha": "A1B2",
    "records": [
      { "主管税务机关": "国家税务总局XX县税务局", "状态": "正常", "名称": "示例科技有限公司" }
    ]
  }
}
```

状态含义：`正常` — 正常户；`非正常` — 非正常户（失联/逾期未申报，开票与抵扣有风险）；`注销` — 已注销；`核销报验` 等其他值按税务机关返回原样记录。

## 五、几个必须知道的坑

这三个是实测踩出来的，绕不过去，也是这个仓库存在的主要价值：

1. **无头浏览器必须伪装 UA。** 站点会直接断开 `User-Agent` 里含 `HeadlessChrome` 的请求（表现为 `net::ERR_EMPTY_RESPONSE`）。本项目已在代码里写死一个普通 Edge 的 UA。

2. **查的时候只填「统一社会信用代码」，不要同时填企业名称。** 两个字段都填时后端会漏记录：实测某企业双字段返回 0 条，只填代码能返回 1 条；另一家双字段 0 条，只填代码返回 3 条（跨区域报验登记）。只填名称则查不到任何结果。

3. **一张验证码只能提交一次，用过即废。** 所以不能靠「同一张码试几种写法」来兜底，只能一次读准。本项目的做法是：多模型投票 + 置信度不够就先刷新换一张（刷码不消耗机会），而不是硬猜。

## 六、模型与依赖来源（国内网络）

### 模型在哪？不用单独下

本仓库**不托管模型文件**。验证码识别用的模型（ONNX 格式）随 `ddddocr` 的 wheel 一起分发，`pip install` 装完就在 `site-packages/ddddocr/` 里：

| 文件 | 体积 | 用途 |
|---|---|---|
| `ddddocr/common.onnx` | 51.6 MB | 通用识别模型（默认） |
| `ddddocr/common_det.onnx` | 19.2 MB | 文字检测模型（本项目未使用） |
| `ddddocr/common_old.onnx` | 13.0 MB | 旧版识别模型（`old=True`） |

整个 wheel 约 84MB、39 个文件，全部纯本地推理，**运行时不联网**、不调用任何第三方 API。校验位置：

```bash
python -c "import ddddocr,os;print(os.path.dirname(ddddocr.__file__))"
```

### 国内镜像

`pip` 走官方源在国内通常 3~4 分钟，换镜像实测 **20 秒**。以下源均已验证提供 `ddddocr 1.6.1`：

```bash
# 腾讯云（推荐）
pip install -r requirements.txt -i https://mirrors.cloud.tencent.com/pypi/simple
# 阿里云
pip install -r requirements.txt -i https://mirrors.aliyun.com/pypi/simple/
# 华为云
pip install -r requirements.txt -i https://repo.huaweicloud.com/repository/pypi/simple/
# 中科大
pip install -r requirements.txt -i https://mirrors.ustc.edu.cn/pypi/simple/
# 清华
pip install -r requirements.txt -i https://pypi.tuna.tsinghua.edu.cn/simple
```

`scripts/install.bat`（Windows）/ `scripts/install.sh`（macOS/Linux）会按上面顺序自动尝试，全失败才回落官方源。

Node 侧同理，只有 `playwright-core` 一个依赖：

```bash
npm install --registry=https://registry.npmmirror.com
```

### 完全离线安装

目标机器不能联网时，在一台能联网的机器上把包和依赖下全，拷过去装：

```bash
# 联网机（同平台、同 Python 版本）
pip download -r requirements.txt -d wheels --only-binary=:all: \
  -i https://mirrors.cloud.tencent.com/pypi/simple

# 离线机
pip install --no-index --find-links=wheels -r requirements.txt
```

`ddddocr` 的 wheel 自带模型，所以离线包里就包含模型，不需要额外搬运。

## 七、配置

复制 `config.example.json` 改成自己的，用 `--config` 指定：

```json
{
  "channel": "msedge",
  "userAgent": "Mozilla/5.0 ...",
  "scoreThreshold": 6,
  "maxCaptchaDraws": 12,
  "delayMs": 300,
  "timeoutMs": 20000
}
```

- 机器上只有 Chrome：`"channel": "chrome"`
- 想用 Playwright 自带 Chromium：`"channel": "chromium"`，并先执行 `npx playwright install chromium`
- Python 不在 PATH：设环境变量 `PYTHON` 指向解释器，或 `--python /usr/bin/python3`

Linux 无桌面环境时，Edge/Chrome 路径可能需要 `apt install microsoft-edge-stable` 或 `google-chrome-stable`；纯服务器建议直接用 `"channel": "chromium"`。

## 八、目录结构

```
src/index.mjs          主流程：读名单 → 开浏览器 → 逐家查询 → 回填
src/ocr_ensemble.py    验证码识别：3 模型 × 3 预处理，按位投票给置信度
src/xlsx_io.py         Excel 读写：export 导名单 / fill 回填状态
scripts/install.bat    依次尝试国内镜像装 Python 依赖（Windows）
scripts/install.sh     同上（macOS/Linux）
docs/HOW-IT-WORKS.md   接口、模型与实现细节（想自己改的时候看）
run.bat                Windows 双击入口（纯 ASCII，避免 cmd 乱码）
```

## 九、合规与免责

- 本项目只读取税务机关**已对社会公开**的查询结果，不含任何登录态、税号密码、发票数据。
- 默认 `delayMs: 300`，请勿改成 0 高频轰炸；批量任务建议控制在几百家、单次运行内完成。
- 验证码识别仅用于把人工录入动作自动化，**不得**用于绕过风控、批量爬取数据或对外提供查询服务。
- 查询结果仅供参考，正式用途请以电子税务局、主管税务机关出具的凭证为准。
- 因使用本项目产生的任何后果由使用者自行承担；请自行确认符合当地法律法规与网站使用条款。

## 十、已知限制

- 站点结构变更需要同步改 `src/index.mjs` 里的选择器和接口路径（见 `docs/HOW-IT-WORKS.md`）。
- 同一信用代码有多条登记（跨区域报验户）时，`status` 用 `/` 连接；回填 Excel 时取第一条（一般为注册地），完整记录在 `results.json` 里复核。
- 不接受企业名称模糊查询，只认统一社会信用代码。

## License

MIT
