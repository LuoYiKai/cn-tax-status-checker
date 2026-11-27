# -*- coding: utf-8 -*-
"""验证码集成识别：3 个模型 × 3 种预处理 = 9 次读取，按位投票。

用法：python ocr_ensemble.py <captcha.png>
输出：{"best": "A1B2", "score": 6, "reads": [...]}

score 表示「得票最高的那个完整读法得到的票数」，票数越高越可信；
调用方用阈值（默认 6）过滤，低分就刷新验证码换一张，不要硬猜。
"""
import sys, json
from collections import Counter
import cv2
import ddddocr


def main(src):
    bgr = cv2.imread(src, cv2.IMREAD_UNCHANGED)
    if bgr is None:
        return {"best": "", "score": 0, "reads": []}
    if bgr.ndim == 3 and bgr.shape[2] == 4:
        bgr = cv2.cvtColor(bgr, cv2.COLOR_BGRA2BGR)

    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    # 去掉贯穿字符的那条干扰线（近似水平的细长结构）
    _, strokes = cv2.threshold(gray, 200, 255, cv2.THRESH_BINARY_INV)
    horiz = cv2.morphologyEx(strokes, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (22, 1)))
    delline = 255 - cv2.subtract(strokes, horiz)

    variants = [gray, delline, cv2.resize(gray, None, fx=3, fy=3, interpolation=cv2.INTER_CUBIC)]

    models = []
    for kw in ({"old": True}, {}, {"beta": True}):
        try:
            models.append(ddddocr.DdddOcr(show_ad=False, **kw))
        except Exception:
            pass

    reads = []
    for v in variants:
        ok, buf = cv2.imencode(".png", v)
        if not ok:
            continue
        b = buf.tobytes()
        for m in models:
            try:
                t = m.classification(b)
            except Exception:
                t = ""
            t = "".join(ch for ch in t if ch.isascii() and ch.isalnum())
            if t:
                reads.append(t)

    four = [c.upper() for c in reads if len(c) == 4]
    best, score = "", 0
    if four:
        # 整串投票优先，票数相同时退化为逐位投票
        common = Counter(four).most_common(1)[0]
        best, score = common[0], common[1]
        if score < len(four) / 2:
            per = []
            for i in range(4):
                c = Counter(x[i] for x in four).most_common(1)[0]
                per.append(c)
            best = "".join(p[0] for p in per)
            score = min(p[1] for p in per)

    return {"best": best, "score": score, "n_four": len(four), "reads": reads}


if __name__ == "__main__":
    src = sys.argv[1] if len(sys.argv) > 1 else ""
    print(json.dumps(main(src), ensure_ascii=False))
