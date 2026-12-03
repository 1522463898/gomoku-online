#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
五子棋联机系统 —— 端到端接口测试。

用法：
    python tests/e2e_test.py [base_url]
默认 base_url = http://127.0.0.1:8099/api.php
"""
import json
import sys
import time
import urllib.request
import urllib.error
import http.cookiejar

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8099/api.php"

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
    """一个独立的浏览器会话（独立 Cookie）"""

    def __init__(self, label):
        self.label = label
        self.jar = http.cookiejar.CookieJar()
        # 显式禁用系统代理，否则本机测试会被 http_proxy 劫持
        self.opener = urllib.request.build_opener(
            urllib.request.ProxyHandler({}),
            urllib.request.HTTPCookieProcessor(self.jar),
        )

    def call(self, action, **params):
        data = json.dumps(params).encode("utf-8")
        req = urllib.request.Request(
            BASE + "?action=" + action,
            data=data,
            headers={"Content-Type": "application/json"},
        )
        try:
            with self.opener.open(req, timeout=40) as r:
                return json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            return {"ok": False, "error": f"HTTP {e.code}", "raw": e.read().decode("utf-8", "ignore")}
        except Exception as e:  # noqa
            return {"ok": False, "error": str(e)}

    def ok(self, action, **params):
        r = self.call(action, **params)
        if not r.get("ok"):
            raise AssertionError(f"[{self.label}] {action} 失败: {r}")
        return r


def section(title):
    print(f"\n\033[36m▌{title}\033[0m")


def main():
    ts = str(int(time.time()))
    a = Session("A")
    b = Session("B")
    c = Session("C")

    # ---------------------------------------------------------------
    section("1. 游客身份")
    r = a.ok("me")
    check("未登录时 user 为空", r.get("user") is None)
    r = a.ok("guest")
    check("可创建游客身份", r["user"]["isGuest"] is True, r)
    check("游客有默认昵称", len(r["user"]["name"]) > 0)
    guest_id = r["user"]["id"]

    # ---------------------------------------------------------------
    section("2. 注册 / 登录")
    r = a.ok("register", username="alice" + ts, password="pass1234", nickname="爱丽丝")
    check("注册成功并自动登录", r["user"]["username"] == "alice" + ts, r)
    check("游客战绩并入账号", r["user"]["id"] != guest_id)
    alice_id = r["user"]["id"]

    r = a.ok("me")
    check("me 返回已登录用户", r["user"]["id"] == alice_id)

    r = a.call("register", username="alice" + ts, password="pass1234")
    check("重复用户名被拒绝", not r.get("ok"), r)

    r = a.call("register", username="x", password="123")
    check("弱用户名被拒绝", not r.get("ok"))

    r = b.ok("register", username="bob" + ts, password="pass1234", nickname="鲍勃")
    bob_id = r["user"]["id"]
    check("第二个账号注册成功", r["user"]["id"] > 0)

    # 登出再登录
    a.ok("logout")
    r = a.ok("me")
    check("登出后身份为空", r["user"] is None)
    r = a.call("login", username="alice" + ts, password="wrongpass")
    check("错误密码被拒绝", not r.get("ok"))
    r = a.ok("login", username="alice" + ts, password="pass1234")
    check("正确密码登录成功", r["user"]["id"] == alice_id)

    # ---------------------------------------------------------------
    section("3. 建房 / 邀请加入")
    r = a.ok("create", mode="open", mySide=0, isPublic=True, allowSpectate=True)
    room = r["room"]
    code = room["code"]
    check("房间创建成功", len(code) == 6, room)
    check("初始状态为等待中", room["status"] == 0)
    check("房主执黑", room["black"]["id"] == alice_id)
    check("分享链接可用", code in r.get("url", ""), r.get("url"))

    r = b.ok("join", code=code)
    check("B 加入后成为玩家", r.get("joined") == "player", r)
    check("两方就位后自动开局", r["room"]["status"] == 1, r["room"])
    check("B 执白", r["room"]["white"]["id"] == bob_id)

    # 第三个人进来只能观战
    c.ok("guest")
    r = c.ok("join", code=code)
    check("第三个人成为观战者", r.get("joined") == "spectator", r)
    check("观战者没有座位", r["room"]["mySide"] == -1)

    # ---------------------------------------------------------------
    section("4. 落子 / 轮次 / 胜负")
    r = b.call("place", code=code, x=7, y=7)
    check("白方抢先落子被拒绝", not r.get("ok"), r)

    r = c.call("place", code=code, x=1, y=1)
    check("观战者不能落子", not r.get("ok"), r)

    # 黑方五连：(7,7)~(11,7)；白方 (7,8)~(10,8)
    moves = [
        (a, 7, 7), (b, 7, 8),
        (a, 8, 7), (b, 8, 8),
        (a, 9, 7), (b, 9, 8),
        (a, 10, 7), (b, 10, 8),
        (a, 11, 7),
    ]
    last = None
    for sess, x, y in moves:
        last = sess.ok("place", code=code, x=x, y=y)
    rm = last["room"]
    check("黑方连成五子获胜", rm["winner"] == 0, rm["winner"])
    check("结算原因正确", rm["winReason"] == "five", rm["winReason"])
    check("返回获胜连线坐标", isinstance(rm.get("winCells"), list) and len(rm["winCells"]) == 5, rm.get("winCells"))
    check("对局状态置为已结束", rm["status"] == 2)
    check("落子总数正确", rm["moveCount"] == 9, rm["moveCount"])

    r = a.call("place", code=code, x=0, y=0)
    check("结束后不能再落子", not r.get("ok"))

    # ---------------------------------------------------------------
    section("5. 战绩与胜率")
    r = a.ok("me")
    check("胜方 wins +1", r["user"]["wins"] == 1, r["user"])
    check("胜方胜率 100%", r["user"]["winRate"] == 1, r["user"]["winRate"])
    check("胜方积分上涨", r["user"]["rating"] > 1200, r["user"]["rating"])
    r = b.ok("me")
    check("败方 losses +1", r["user"]["losses"] == 1, r["user"])
    check("败方积分下降", r["user"]["rating"] < 1200, r["user"]["rating"])

    r = a.ok("my_games")
    check("我的对局记录有 1 条", len(r["games"]) == 1, r)
    check("记录结果为 win", r["games"][0]["result"] == "win", r["games"][0])

    r = a.ok("leaderboard")
    names = [x["username"] for x in r["list"]]
    check("排行榜包含 alice", ("alice" + ts) in names, names)
    check("排行榜不含游客", all(not x["guest"] for x in r["list"]))

    # ---------------------------------------------------------------
    section("6. 悔棋 / 重开 / 认输")
    a.ok("restart", code=code, swap=True)
    r = a.ok("state", code=code)
    check("重开后棋盘清空", r["room"]["moveCount"] == 0, r["room"]["moveCount"])
    check("重开后状态回到进行中", r["room"]["status"] == 1)
    check("重开后黑白互换", r["room"]["white"]["id"] == alice_id, r["room"]["white"])

    # 现在白方是 alice，黑方是 bob
    b.ok("place", code=code, x=7, y=7)
    a.ok("place", code=code, x=8, y=8)
    b.ok("place", code=code, x=7, y=8)

    r = a.ok("undo_request", code=code, plies=2)
    check("悔棋请求已挂起", r["room"]["undoRequest"] is not None, r["room"]["undoRequest"])
    check("请求人正确", r["room"]["undoRequest"]["by"] == alice_id)

    r = b.ok("undo_respond", code=code, accept=True)
    check("同意悔棋后手数减少", r["room"]["moveCount"] == 1, r["room"]["moveCount"])
    check("悔棋请求已清除", r["room"]["undoRequest"] is None)

    r = b.ok("resign", code=code)
    check("认输后对手获胜", r["room"]["winner"] == 1, r["room"]["winner"])
    check("结算原因 resign", r["room"]["winReason"] == "resign")

    # ---------------------------------------------------------------
    section("7. 聊天")
    r = a.ok("chat", code=code, text="你好呀")
    check("发送消息成功", r["id"] > 0)
    r = a.ok("state", code=code, chat=0)
    texts = [m["text"] for m in r["chat"]]
    check("能读回消息", "你好呀" in texts, texts)
    check("包含系统消息", any(m["kind"] == 1 for m in r["chat"]))
    r = a.call("chat", code=code, text="")
    check("空消息被拒绝", not r.get("ok"))

    # ---------------------------------------------------------------
    section("8. 长轮询")
    r = a.ok("create", mode="open", mySide=0, isPublic=True)
    code2 = r["room"]["code"]
    v = r["room"]["version"]
    chatSeq = r.get("chatSeq", 0)
    t0 = time.time()
    r = b.ok("poll", code=code2, v=v, chat=chatSeq, timeout=1)
    dt = time.time() - t0
    check("无变化时轮询会挂起", dt >= 0.9, f"{dt:.2f}s")
    check("changed 为 false", r.get("changed") is False, r.get("changed"))
    check("轮询带回落差时间", r.get("serverTime", 0) > 0)

    b.ok("join", code=code2)
    t0 = time.time()
    r = a.ok("poll", code=code2, v=v, chat=chatSeq, timeout=8)
    dt = time.time() - t0
    check("有变化时立即返回", dt < 3, f"{dt:.2f}s")
    check("changed 为 true", r.get("changed") is True)
    check("轮询返回最新状态", r["room"]["status"] == 1)

    # 乐观锁冲突
    stale = r["room"]["version"]
    a.ok("place", code=code2, x=7, y=7)
    r = b.call("place", code=code2, x=7, y=7, v=stale)
    check("占用已落子的点被拒绝", not r.get("ok"))

    # ---------------------------------------------------------------
    section("9. 人机对战")
    r = a.ok("create", mode="ai", mySide=0, aiSide=1, aiLevel=2, isPublic=True)
    aicode = r["room"]["code"]
    check("人机房间直接开局", r["room"]["status"] == 1)
    check("AI 座位已标记", r["room"]["white"]["isAI"] is True, r["room"]["white"])
    check("AI 名称含难度", "困难" in r["room"]["white"]["name"], r["room"]["white"]["name"])

    r = a.ok("place", code=aicode, x=7, y=7)
    check("人类落子成功", r["room"]["moveCount"] == 1)
    check("轮到 AI", r["room"]["turn"] == 1, r["room"]["turn"])

    r = a.call("place", code=aicode, x=0, y=0)
    check("轮到 AI 时人类不能直接落子", not r.get("ok"))

    r = a.ok("place", code=aicode, x=8, y=8, ai=True)
    check("可提交 AI 着法", r["room"]["moveCount"] == 2, r["room"]["moveCount"])
    check("回合交还人类", r["room"]["turn"] == 0, r["room"]["turn"])

    # 人机悔棋不需要同意
    r = a.ok("undo_request", code=aicode, plies=2)
    check("人机悔棋即时生效", r["room"]["moveCount"] == 0, r["room"]["moveCount"])
    check("人机悔棋无待确认请求", r["room"]["undoRequest"] is None)

    # ---------------------------------------------------------------
    section("10. 快速匹配 / 大厅")
    d = Session("D")
    e = Session("E")
    d.ok("guest")
    e.ok("guest")
    r = d.ok("quick")
    qcode = r["room"]["code"]
    check("无人可匹配时自动建房", r.get("matched") is False)
    r = e.ok("quick")
    check("第二个人匹配进同一房间", r.get("matched") is True, r)
    check("匹配后房间开局", r["room"]["status"] == 1)
    check("匹配到同一房间", r["room"]["code"] == qcode)

    r = a.ok("lobby")
    check("大厅返回房间列表", isinstance(r["rooms"], list) and len(r["rooms"]) > 0)
    check("大厅返回在线统计", "online" in r["stats"] and "playing" in r["stats"], r["stats"])
    codes = [x["code"] for x in r["rooms"]]
    check("大厅只列未结束的公开房", aicode in codes, codes)

    # ---------------------------------------------------------------
    section("11. 权限与边界")
    r = c.call("state", code="ZZZZZZ")
    check("不存在的房间返回错误", not r.get("ok"), r)

    r = b.call("restart", code=aicode)
    check("非本局玩家不能重开", not r.get("ok"))

    r = c.ok("join", code=code2, play=False)
    check("可以以观战身份加入", r.get("joined") == "spectator", r)

    print("\n" + "=" * 56)
    if FAIL == 0:
        print(f"\033[32m全部通过：{PASS} 项\033[0m")
    else:
        print(f"\033[31m失败 {FAIL} 项\033[0m / 通过 {PASS} 项")
        for f in FAILURES:
            print("   - " + f)
    print("=" * 56)
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
