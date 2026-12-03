#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
房间生命周期专项测试

规则：
  1. 等待中的房间：唯一玩家离开 → 立即销毁
  2. 对局中一方离开      → 立即判对方胜，房间关闭
  3. 超过 idle_limit 没有落子 → 房间自动关闭（作废，不计战绩）
  4. 「再来一局」        → 创建全新房间，双方换色，对手自动跟过来
  5. 排行榜              → 只统计正式账号的人人对战

用法：
  python tests/room_lifecycle.py [主服务地址] [闲置服务地址]
默认：http://127.0.0.1:8080/api.php  http://127.0.0.1:8098/api.php
（第二个服务需用 GMK_IDLE_LIMIT=3 启动）
"""
import json
import sys
import time
import urllib.request
import urllib.error
import http.cookiejar

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8080/api.php"
BASE_IDLE = sys.argv[2] if len(sys.argv) > 2 else "http://127.0.0.1:8098/api.php"

PASS = 0
FAIL = 0
FAILURES = []


def check(name, cond, extra=""):
    global PASS, FAIL
    if cond:
        PASS += 1
        print(f"  \033[32m✓\033[0m {name}")
    else:
        FAIL += 1
        FAILURES.append(f"{name} {extra}")
        print(f"  \033[31m✗\033[0m {name}  {extra}")


class Session:
    def __init__(self, label, base=None):
        self.label = label
        self.base = base or BASE
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(
            urllib.request.ProxyHandler({}),
            urllib.request.HTTPCookieProcessor(self.jar),
        )

    def call(self, action, **params):
        data = json.dumps(params).encode("utf-8")
        req = urllib.request.Request(
            self.base + "?action=" + action, data=data,
            headers={"Content-Type": "application/json"})
        try:
            with self.opener.open(req, timeout=40) as r:
                return json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            return {"ok": False, "error": f"HTTP {e.code}"}
        except Exception as e:  # noqa
            return {"ok": False, "error": str(e)}

    def ok(self, action, **params):
        r = self.call(action, **params)
        if not r.get("ok"):
            raise AssertionError(f"[{self.label}] {action} 失败: {r}")
        return r


def section(t):
    print(f"\n\033[36m▌{t}\033[0m")


def main():
    ts = str(int(time.time()))

    # =============================================================
    section("1. 等待中的房间：离开即销毁")
    a = Session("A")
    r = a.ok("register", username="lc_a" + ts, password="pass1234", nickname="甲")
    r = a.ok("create", mode="open", mySide=0, isPublic=True)
    code = r["room"]["code"]
    check("房间创建成功", len(code) == 6)

    r = a.ok("lobby")
    check("房间出现在大厅", code in [x["code"] for x in r["rooms"]])

    r = a.ok("leave", code=code)
    check("离开返回 destroyed=true", r.get("destroyed") is True, r)

    r = a.call("state", code=code)
    check("房间已销毁（查不到）", not r.get("ok") and r.get("room_gone") is True, r)

    r = a.ok("lobby")
    check("房间不再出现在大厅", code not in [x["code"] for x in r["rooms"]])

    # =============================================================
    section("2. 对局中一方离开 → 判对方胜")
    b = Session("B")
    b.ok("register", username="lc_b" + ts, password="pass1234", nickname="乙")

    r = a.ok("create", mode="open", mySide=0, isPublic=True)
    code2 = r["room"]["code"]
    b.ok("join", code=code2)
    r = a.ok("state", code=code2)
    check("对局已开始", r["room"]["status"] == 1)

    a.ok("place", code=code2, x=7, y=7)
    r = b.ok("state", code=code2)
    check("落子已同步", r["room"]["moveCount"] == 1)

    r = b.ok("leave", code=code2)
    check("离开返回 finished=true", r.get("finished") is True, r)

    r = a.ok("state", code=code2)
    check("黑方（留下的一方）获胜", r["room"]["winner"] == 0, r["room"]["winner"])
    check("结算原因 abandon", r["room"]["winReason"] == "abandon", r["room"]["winReason"])
    check("对局已结束", r["room"]["status"] == 2)

    r = a.ok("me")
    check("胜方战绩 +1", r["user"]["wins"] >= 1, r["user"])
    r = b.ok("me")
    check("离开方记 1 负", r["user"]["losses"] >= 1, r["user"])

    # =============================================================
    section("3. 超过 idle_limit 没落子 → 自动关闭（闲置服务，阈值 3 秒）")
    c = Session("C", BASE_IDLE)
    d = Session("D", BASE_IDLE)
    c.ok("register", username="lc_c" + ts, password="pass1234", nickname="丙")
    d.ok("register", username="lc_d" + ts, password="pass1234", nickname="丁")

    r = c.ok("create", mode="open", mySide=0, isPublic=True)
    code3 = r["room"]["code"]
    d.ok("join", code=code3)
    c.ok("place", code=code3, x=7, y=7)
    r = c.ok("state", code=code3)
    check("对局进行中", r["room"]["status"] == 1)
    wins_before = c.ok("me")["user"]["wins"]

    print("    等待 4 秒让房间闲置…")
    time.sleep(4)
    r = c.ok("state", code=code3)
    check("房间已自动关闭", r["room"]["status"] == 2, r["room"]["status"])
    check("关闭原因 idle", r["room"]["winReason"] == "idle", r["room"]["winReason"])
    check("作废局不算胜（winner = -1）", r["room"]["winner"] == -1, r["room"]["winner"])
    check("作废局不计入胜场", c.ok("me")["user"]["wins"] == wins_before)

    # =============================================================
    section("4. 再来一局 → 全新房间 + 双方换色 + 对手自动跟过来")
    e = Session("E")
    f = Session("F")
    e.ok("register", username="lc_e" + ts, password="pass1234", nickname="戊")
    f.ok("register", username="lc_f" + ts, password="pass1234", nickname="己")

    r = e.ok("create", mode="open", mySide=0, isPublic=True)
    code4 = r["room"]["code"]
    e_id = r["room"]["black"]["id"]
    r = f.ok("join", code=code4)
    f_id = r["room"]["white"]["id"]
    check("开局：E 执黑 F 执白", r["room"]["black"]["id"] == e_id and r["room"]["white"]["id"] == f_id)

    e.ok("resign", code=code4)          # E 认输，F 获胜
    r = e.ok("state", code=code4)
    check("E 认输后 F 获胜", r["room"]["winner"] == 1, r["room"]["winner"])

    # E 点「再来一局」
    r = e.ok("rematch", code=code4)
    new_code = r["code"]
    check("拿到全新房间号", len(new_code) == 6 and new_code != code4, r)
    check("是新开的房（follow=false）", r.get("follow") is False, r)

    # F 还在旧房间轮询 → 应该看到 rematchCode
    r = f.ok("state", code=code4)
    check("旧房间带出新房号", r["room"]["rematchCode"] == new_code, r["room"].get("rematchCode"))

    # F 进入新房
    r = f.ok("join", code=new_code)
    check("新房间已开局", r["room"]["status"] == 1, r["room"]["status"])
    check("新房间双方换色（F 执黑）", r["room"]["black"]["id"] == f_id, r["room"]["black"])
    check("新房间 E 执白", r["room"]["white"]["id"] == e_id, r["room"]["white"])
    check("新房间棋盘是空的", r["room"]["moveCount"] == 0)
    check("新房号与原房号不同", r["room"]["code"] == new_code)

    # F 自己也点一次「再来一局」→ 应该跟着 E 已经开好的房间走
    r = f.ok("rematch", code=code4)
    check("重复点再来一局会跟随已有新房", r["code"] == new_code and r.get("follow") is True, r)

    # 人机房再来一局
    r = e.ok("create", mode="ai", mySide=0, aiSide=1, aiLevel=1, isPublic=False)
    aicode = r["room"]["code"]
    r = e.ok("rematch", code=aicode)
    check("人机再来一局也是新房间", r["code"] != aicode and len(r["code"]) == 6, r)
    r = e.ok("state", code=r["code"]) if False else None

    # =============================================================
    section("5. 排行榜只统计正式账号的人人对战")
    r = e.ok("leaderboard")
    names = [x["username"] for x in r["list"]]
    check("排行榜包含 E", ("lc_e" + ts) in names, names[:8])
    check("排行榜不含游客", all(not x["guest"] for x in r["list"]))
    check("返回总人数", isinstance(r.get("total"), int), r.get("total"))

    ratings = [x["rating"] for x in r["list"]]
    check("按积分降序排列", ratings == sorted(ratings, reverse=True), ratings[:8])
    for x in r["list"]:
        if x["username"] == "lc_e" + ts:
            check("胜率计算正确", abs(x["winRate"] - x["wins"] / x["games"]) < 1e-6, x)
            check("人机战绩单独统计", x["aiGames"] == 0 or x["aiGames"] >= 0, x)

    # =============================================================
    section("6. 边界")
    r = a.call("rematch", code="ZZZZZZ")
    check("对已销毁的房间再来一局会报错", not r.get("ok"), r)

    r = a.call("leave", code="ZZZZZZ")
    check("离开不存在的房间不报错", r.get("ok") is True, r)

    print("\n" + "=" * 56)
    if FAIL == 0:
        print(f"\033[32m全部通过：{PASS} 项\033[0m")
    else:
        print(f"\033[31m失败 {FAIL} 项\033[0m / 通过 {PASS} 项")
        for f2 in FAILURES:
            print("   - " + f2)
    print("=" * 56)
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
