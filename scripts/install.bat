@echo off
chcp 65001 >nul
cd /d "%~dp0.."
rem Try domestic pypi mirrors in order. Keep this file ASCII-only:
rem cmd.exe mis-parses UTF-8 batch files (garbled + truncated commands).
for %%m in (
  "https://mirrors.cloud.tencent.com/pypi/simple"
  "https://mirrors.aliyun.com/pypi/simple/"
  "https://repo.huaweicloud.com/repository/pypi/simple/"
  "https://mirrors.ustc.edu.cn/pypi/simple/"
  "https://pypi.tuna.tsinghua.edu.cn/simple"
  "https://pypi.org/simple"
) do (
  echo [pip] trying %%~m
  python -m pip install -r requirements.txt -i %%~m --timeout 30 --no-input
  if not errorlevel 1 goto :ok
  echo [pip] failed, next mirror ...
)
echo [error] all mirrors failed, check your python / network
exit /b 1

:ok
echo [ok] python deps installed
python -c "import ddddocr, openpyxl; print('[check] ddddocr + openpyxl ready')"
exit /b 0
