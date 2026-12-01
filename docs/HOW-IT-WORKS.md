# 实现细节

给需要改代码的人看。所有结论都是实测得出，不是推测。

## 1. 页面与接口

查询页（SPA，hash 路由）：

```
https://etax.jiangxi.chinatax.gov.cn:8443/xxbg/view/zhsffw/#/query/nsrztcx
```

页面加载时和每次点「刷新验证码」时，会请求一次验证码：

```
POST /xxbg/api/zhsffw/sxsq/yzm/generate
body: {"Width":100,"Height":32,"CodeCount":4,"Thickness":2,"SxzlCode":"GGCX_NSRZTCX"}
resp: {"Response":{"Data":{"Result":{"id":"Captcha_xxxx","imageBase64Data":"data:image/png;base64,..."}}}}
```

查询接口：

```
POST /xxbg/api/zhsffw/ggcx/nsrztcx/queryNsrztcxList?_=<ts>
body: {"Nsrsbh":"<统一社会信用代码>","Nsrmc":"","Code":"<验证码>","Id":"Captcha_xxxx"}
```

成功：

```json
{"Response":{"Data":{"Success":true,"Error":null,
 "Result":[{"nsrsbh":"91360*********583","nsrmc":"某某公司",
            "swjgmc":"国家税务总局某某县税务局","nsrztMc":"正常"}]}}}
```

成功时 `Result` 是数组，可能多条（跨区域报验户）。

失败（验证码错）：`Data.Success=false`，`Data.Error.code="SFFW-304001"`，`message="请输入正确的验证码。"`。
识别失败后页面会用新验证码，并弹一个「提示 / 请输入正确的验证码」对话框，**必须点「确定」**，否则遮罩会挡住后续点击。

注意：`nsrsbh` 是打码返回（中间若干位显示为 `*`），只用来核对，不能当作回写数据。

## 2. 为什么只传 Nsrsbh

实测三种传法（同一信用代码）：

| 传法 | 返回记录数 |
|---|---|
| `Nsrsbh` + `Nsrmc` 都填 | 0（该企业实际有 1 条） |
| 只填 `Nsrsbh` | 1 |
| 只填 `Nsrmc` | 0 |

另一家跨区域施工企业：双字段 0 条，只填代码 3 条（武汉、上海嘉定、重庆沙坪坝三地报验登记）。
所以 `Nsrmc` 一律传空字符串。

## 3. 验证码

特征：4 位，每位单独随机旋转，笔画呈点状/波浪状，另有一条贯穿画面的干扰线。

识别策略（`src/ocr_ensemble.py`）：

1. 二值化取笔画，用 `MORPH_OPEN(22×1)` 分离出近水平的干扰线并减掉；
2. 三个模型（ddddocr 的 old / 默认 / beta）× 三种预处理（原灰度、去线、3 倍放大）＝ 9 次读取；
3. 只保留长度恰为 4 的 ASCII 字母数字结果，先整串投票，票数不足再逐位投票；
4. 输出 `score`（最高票数）。主流程用 `scoreThreshold`（默认 6）过滤——**不够就刷新换一张，绝不硬猜**。

为什么阈值比提高识别率更重要：验证码一次性，猜错就废掉一次机会还要重新读图，边际成本比刷新一张高得多。

`score` 经验值：±0 = 完全一致（9/9 或 8/9），6 分以上准确率很高；3~5 分经常错一位（如 `7` 与 `Z`、`f` 与 `F`），本项目直接丢弃不用。

## 4. 无头与 UA

`chromium.launch({ channel: "msedge", headless: true })` 在本机可用，但**请求会被服务端拒绝**：

```
net::ERR_EMPTY_RESPONSE
```

原因不是证书也不是网络，而是默认 UA 带 `HeadlessChrome`。`newContext({ userAgent: <普通 Edge UA> })` 后立刻 200。
`ignoreHTTPSErrors: true` 一并打开，部分环境证书链不完整。

## 5. 回填规则

- 只写 `status` 非空的记录；失败行保持原样，不写「未查到」之类占位值。
- 状态含 `/`（多条登记冲突）时取第一条，其余记录留在 `results.json`。
- 默认不新增列；C 列表头为空时补「纳税人状态」。

## 6. 限速

单进程串行、每家间隔 `delayMs`（默认 300ms）。83 家实测约 6 分 45 秒（≈4.9 秒/家，含验证码识别与重试）。
不建议并发：并发会显著提高验证码失败率，且对站点不友好。

## 7. 模型来自哪里

不使用任何云 OCR，全部本地推理。模型文件在 `ddddocr` 的 wheel 内（`site-packages/ddddocr/`）：

| 文件 | 体积 | 代码中的用法 |
|---|---|---|
| `common.onnx` | 51.6 MB | `DdddOcr(show_ad=False)` 默认模型；`beta=True` 也走它 |
| `common_det.onnx` | 19.2 MB | `detection()` 文字检测，本项目未使用 |
| `common_old.onnx` | 13.0 MB | `DdddOcr(old=True)`，输出张量结构不同 |

`ocr_ensemble.py` 会实例化 old / 默认 / beta 三个引擎，所以首次调用要加载 ~65MB 权重，
耗时约 1.5~2 秒（之后的调用在同一进程内复用）。单进程常驻内存约 300~400MB。

校验模型是否就位：

```bash
python -c "import ddddocr,os,glob;d=os.path.dirname(ddddocr.__file__);print([(os.path.basename(f), round(os.path.getsize(f)/1048576,1)) for f in glob.glob(d+'/*.onnx')])"
```

预期输出三行：`common.onnx 51.6` / `common_det.onnx 19.2` / `common_old.onnx 13.0`。

### 国内网络 / 离线

- 镜像：`pip install -r requirements.txt -i https://mirrors.cloud.tencent.com/pypi/simple`（实测 20 秒，官方源 3~4 分钟）
- 离线：联网机 `pip download -r requirements.txt -d wheels --only-binary=:all:`，离线机 `pip install --no-index --find-links=wheels -r requirements.txt`
- 模型随包分发，离线包里自带，无需单独搬运或申请下载地址

### 为什么不用 PyPI 上的打码 API / 云服务

不引入外部账号、密钥、计费与数据外传风险；验证码图像只在本机内存和临时文件里处理，
临时文件读完即删（`src/index.mjs` 里 `fs.rm(..., { force: true })`）。
