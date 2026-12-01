#!/usr/bin/env sh
# 依次尝试国内镜像安装 Python 依赖，全部失败才回落官方源
set -u
cd "$(dirname "$0")/.." || exit 1

PY=${PYTHON:-python3}
command -v "$PY" >/dev/null 2>&1 || PY=python

MIRRORS="
https://mirrors.cloud.tencent.com/pypi/simple
https://mirrors.aliyun.com/pypi/simple/
https://repo.huaweicloud.com/repository/pypi/simple/
https://mirrors.ustc.edu.cn/pypi/simple/
https://pypi.tuna.tsinghua.edu.cn/simple
https://pypi.org/simple
"

for m in $MIRRORS; do
  echo "[pip] trying $m"
  if "$PY" -m pip install -r requirements.txt -i "$m" --timeout 30 --no-input; then
    echo "[ok] python deps installed"
    "$PY" -c "import ddddocr, openpyxl; print('[check] ddddocr + openpyxl ready')"
    exit 0
  fi
  echo "[pip] failed, next mirror ..."
done

echo "[error] all mirrors failed, check your python / network"
exit 1
